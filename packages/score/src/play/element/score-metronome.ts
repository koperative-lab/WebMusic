// <score-metronome> — a click on every beat, a tempo to type or tap (DEC-108).
//
// Alone on a page it keeps its own tempo (`bpm`, `beats`) and clicks while it
// runs. Inside a module scope that lends the Session's musical time — a graph,
// an app — it follows that Session instead: it clicks on the Session's beats
// while the Session plays, shows its tempo and meter, and a tempo typed or
// tapped into it becomes the Session's, which every timer that follows
// musical time then keeps.
//
// Clicks are scheduled ahead on the audio clock (a short lookahead driven by
// the Kernel tick source), so they keep time whatever the main thread does;
// the beat shown follows them. They play into the scope's destination, or the
// context's own.
//
// Ownership: the Element owns its tick source, the click oscillators it has
// scheduled and, alone, the audio context it makes. It borrows the scope and
// its musical time, and never starts or stops the Session.
//
// Its interface is composed from UI Kit objects (DEC-110, DEC-131): a toggle
// that starts and stops it, the steps of the bar with the beat that sounded,
// a number for the tempo and a button to tap it. The strip is its own.

import {GridReader, MUSICAL_TIME, createProviderScope, messageClockFor, nextTempoPlace, type ModuleContext, type MusicalTimeSource, type ProviderScope, type TransportChange} from '@webmusic/kernel/module';
import {observeModuleContext} from '@webmusic/kernel/element';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import {mountButton, mountNumber, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountSteps, type SignalHandle} from '@webmusic/ui/signal';
import {appendTap, tapTempo} from '../core/tempo';
import {WebMusicElement, defineOnce, numAttr} from './internal/base';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

/**
 * The strip's look: the frame, and the slots the objects sit in. The toggle
 * and the tap are a toolbar's: no face and no frame until hovered or on.
 * Groups are parted by hairlines. Every rule is inside `:where()`.
 */
const METRONOME_STYLE = [
  ':host{display:block;min-width:0;max-width:100%}',
  ':host([hidden]){display:none}',
  ':where(.wsm-strip){display:flex;align-items:stretch;box-sizing:border-box;min-width:0;min-height:var(--wm-control-size,2rem);' +
    'border:var(--wm-component-border,var(--wm-line-width,1px) solid var(--wm-border,light-dark(#d8d8d8,#333)));' +
    'border-radius:var(--wm-component-radius,0);background:var(--wm-component-background,var(--wm-surface,light-dark(#fff,#111)));' +
    // Read here, before a place hands the shared roles over to the object in it.
    '--wsm-strip-ink:var(--wm-foreground,light-dark(#111,#eee));' +
    'color:var(--wm-foreground,light-dark(#111,#eee))}',
  // Each place is one control tall, so the frame grows round the controls rather than squeezing them.
  ':where(.wsm-strip > *){display:flex;box-sizing:border-box;min-width:0;min-height:var(--wm-control-size,2rem)}',
  ':where(.wsm-strip__toggle,.wsm-strip__tap){flex:none;width:var(--wm-control-size,2rem);' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--wm-foreground-muted,light-dark(#777,#aaa))}',
  ':where(.wsm-strip__toggle > [data-on="true"]){--wm-control-background:var(--wsm-strip-ink);' +
    '--wm-surface-muted:var(--wsm-strip-ink);--wm-foreground:var(--wm-accent-foreground,light-dark(#fff,#111))}',
  ':where(.wsm-strip__beats){flex:1 1 auto;min-width:2rem}',
  // The dividers are the frame's hairline, not a control's border: the tempo and the tap set their objects' border transparent.
  ':where(.wsm-strip__beats,.wsm-strip__tempo,.wsm-strip__tap){border-inline-start:var(--wm-line-width,1px) solid var(--wm-border,light-dark(#d8d8d8,#333))}',
  ':where(.wsm-strip__tempo){flex:none;align-items:stretch;width:calc(var(--wm-control-size,2rem) * 2.5);--wm-control-border:transparent}',
].join('\n');

/** How far ahead clicks are scheduled, in seconds, and how often the schedule is looked at, in ms. */
const LOOKAHEAD = 0.12;
const TICK_MS = 25;
/** A click this many seconds behind its beat is not made: it would sound beside the beat and not on it. Only a beat that a new tempo has just passed over clicks at once. */
const LATE = 0.01;
/** A click this many seconds ahead is on its way, and can be taken back; one that is nearer sounds. */
const AHEAD = 1e-5;
const MIN_BPM = 20;
const MAX_BPM = 300;

let metronomeSequence = 0;

/** The beat a `webscore:beat` event reports as its click sounds. */
export interface ScoreMetronomeBeatDetail {
  /** The beat in its bar, from 1. */
  readonly beat: number;
  /** The bar, from 1 on the Session's axis or from the start of this run. */
  readonly bar: number;
  /** The AudioContext time the click sounded. */
  readonly time: number;
}

/** The events of `<score-metronome>`, by name. */
export interface ScoreMetronomeEventMap {
  'webscore:beat': CustomEvent<ScoreMetronomeBeatDetail>;
  'webscore:tempochange': CustomEvent<{bpm: number}>;
  'webscore:error': CustomEvent<Error>;
}

/** One click scheduled ahead: which it is, when it sounds, and the beat of its bar (from 0) and the bar (from 1) it is. */
interface Scheduled { readonly key: number; readonly time: number; readonly source: OscillatorNode; readonly beat: number; readonly bar: number }

/** The `<score-metronome>` Element: a click on each beat of its own tempo, or of the Session it is placed in. */
export class ScoreMetronomeElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-metronome'];
  static get observedAttributes(): string[] { return ['bpm', 'beats']; }

  readonly #id = `score-metronome-${++metronomeSequence}`;
  #scope?: ModuleContext;
  #owned?: ProviderScope;
  #musical?: MusicalTimeSource;
  #unmusical?: () => void;
  /** What takes back the look at the tempo where playback comes to another one. */
  #cancelTempo?: () => void;
  #ticks?: TickSource;
  #running = false;
  /** Standalone: the index and time of the next beat to schedule. */
  #next?: {index: number; time: number};
  /** Session: its beats, as playback reaches them. */
  #lines?: GridReader;
  #scheduled: Scheduled[] = [];
  /** Counts the clicks scheduled, so each is told from the one before it whatever beat it is. */
  #clicks = 0;
  /** The click whose beat is shown, and that beat in its bar, from 0; -1 for none. */
  #shown = -1;
  #shownBeat = -1;
  #taps: number[] = [];
  #controls: ControlHandle[] = [];
  #steps?: SignalHandle;
  /** The objects' subscribers: told on every change the strip shows. */
  #listeners = new Set<() => void>();

  /** Quarter notes per minute: the Session's when it follows one, else its own `bpm` (default 120, 20–300). */
  get bpm(): number {
    if (this.#musical) return this.#musical.tempo().bpm;
    return Math.min(MAX_BPM, Math.max(MIN_BPM, numAttr(this, 'bpm', 120)));
  }
  /**
   * Set the tempo: the Session's, where it may be changed, else the Element's
   * own `bpm`. Clamped to 20–300; takes effect from the next beat.
   */
  set bpm(value: number) {
    if (!Number.isFinite(value)) return;
    const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(value * 10) / 10));
    if (this.#musical) {
      if (!this.#musical.setTempo) return;
      try { this.#musical.setTempo({bpm}); } catch (error) { this.#report(error); return; }
    } else this.setAttribute('bpm', String(bpm));
    this.dispatchEvent(new CustomEvent('webscore:tempochange', {detail: {bpm}, bubbles: true, composed: true}));
  }

  /** Beats in a bar: the Session's meter when it follows one, else its own `beats` (default 4, 1–16). */
  get beats(): number {
    if (this.#musical) return this.#musical.tempo().beatsPerBar;
    return Math.min(16, Math.max(1, Math.round(numAttr(this, 'beats', 4))));
  }

  /** True while it clicks, or would click whenever the Session it follows plays. */
  get running(): boolean { return this.#running; }
  /** True when it follows a Session's musical time rather than its own tempo. */
  get followsSession(): boolean { return !!this.#musical; }

  /** Start clicking. Inside a Session's scope it clicks while that Session plays. */
  start(): void {
    if (this.#running || !this.isConnected) return;
    this.#running = true;
    try {
      const audio = this.#context().audio.prepare() as AudioContext;
      if (audio.state === 'suspended') void audio.resume?.().catch(() => {});
      this.#reset();
      const environment = this.#context().audio;
      const ticks = this.#ticks = environment.createTickSource?.(TICK_MS) ?? createTickSource({intervalMs: TICK_MS});
      ticks.start(() => this.#schedule());
      this.#schedule();
    } catch (error) {
      this.#running = false;
      this.#report(error);
    }
    this.#paint();
  }

  /** Stop clicking; a click already scheduled ahead is silenced. */
  stop(): void {
    this.#running = false;
    this.#ticks?.dispose();
    this.#ticks = undefined;
    this.#reset();
    this.#paint();
  }

  /** A tap: two or more within two seconds of each other set the tempo, rounded, from the median of their intervals (Kernel's `tapTempo`). */
  tap(atSeconds = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000): void {
    this.#taps = appendTap(this.#taps, atSeconds);
    const tempo = tapTempo(this.#taps);
    if (tempo !== undefined) this.bpm = Math.round(tempo);
  }

  protected override onMount(): void {
    const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
    const document = root.ownerDocument;
    const strip = document.createElement('div');
    strip.className = 'wsm-strip';
    strip.setAttribute('part', 'score-metronome-strip');
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', this.getAttribute('aria-label') ?? 'Metronome');
    const slot = (className: string, part: string): HTMLElement => {
      const node = document.createElement('div');
      node.className = className;
      node.setAttribute('part', part);
      strip.append(node);
      return node;
    };
    const toggleHost = slot('wsm-strip__toggle', 'score-metronome-toggle');
    const beatsHost = slot('wsm-strip__beats', 'score-metronome-beats');
    const tempoHost = slot('wsm-strip__tempo', 'score-metronome-tempo');
    const tapHost = slot('wsm-strip__tap', 'score-metronome-tap');
    root.replaceChildren(strip);
    const subscribe = (notify: () => void): (() => void) => { this.#listeners.add(notify); return () => { this.#listeners.delete(notify); }; };
    const tempoFixed = (): boolean => !!this.#musical && !this.#musical.setTempo;
    const common = {stylesheet: 'shared' as const, fill: true, onError: (error: unknown) => this.#report(error)};
    this.#controls = [
      mountToggle(toggleHost, {
        snapshot: () => ({on: this.#running}),
        setOn: (on) => { if (on) this.start(); else this.stop(); },
        subscribe,
      }, {...common, glyph: {off: 'play', on: 'stop'}, labels: {off: 'Start the metronome', on: 'Stop the metronome'}}),
      mountNumber(tempoHost, {
        snapshot: () => ({value: this.bpm, min: MIN_BPM, max: MAX_BPM, step: 1, disabled: tempoFixed()}),
        setValue: (value) => { this.bpm = value; },
        subscribe,
      }, {...common, label: 'Tempo, beats per minute'}),
      mountButton(tapHost, {
        snapshot: () => ({disabled: tempoFixed()}),
        press: () => { if (!tempoFixed()) this.tap(); },
        subscribe,
      }, {...common, glyph: 'tap', label: 'Tap the tempo'}),
    ];
    // The beats are a picture for the eye; the toggle's name says whether it runs.
    this.#steps = mountSteps(beatsHost, {
      read: () => ({count: this.beats, current: this.#shownBeat, accents: [0]}),
    }, {fill: true, animate: false, surface: 'none', label: 'Beat', onError: common.onError});
    beatsHost.setAttribute('aria-hidden', 'true');
    // The strip's own rules come after the objects' shared sheet, so they win where they override an object's token.
    const style = document.createElement('style');
    style.textContent = METRONOME_STYLE;
    root.append(style);
    this.own(observeModuleContext(this, (context) => this.#adopt(context)));
    this.#paint();
  }

  protected override onUnmount(): void {
    this.stop();
    this.#unmusical?.();
    this.#cancelTempo?.();
    this.#cancelTempo = undefined;
    this.#unmusical = this.#musical = this.#lines = this.#scope = undefined;
    for (const control of this.#controls.splice(0)) { try { control.destroy(); } catch (error) { this.#report(error); } }
    this.#steps?.destroy();
    this.#steps = undefined;
    this.#listeners.clear();
    this.#owned?.dispose();
    this.#owned = undefined;
  }

  attributeChangedCallback(): void {
    if (this.#musical) return;
    this.#paint();
  }

  /** Follow a new scope: its musical time, when it lends one, and its audio context. */
  #adopt(context: ModuleContext | undefined): void {
    if (context === this.#scope) return;
    const running = this.#running;
    if (running) this.stop();
    this.#unmusical?.();
    this.#unmusical = undefined;
    this.#scope = context;
    const musical = this.#musical = context?.capabilities.get(MUSICAL_TIME);
    this.#lines = musical && new GridReader(musical, () => this.#context().audio.peek()?.currentTime ?? 0, () => 'beat');
    if (musical) this.#unmusical = musical.subscribe((change, at) => { if (this.#running) this.#moved(change, at); this.#watchTempo(); this.#paint(); });
    this.#watchTempo();
    if (running) this.start();
    this.#paint();
  }

  /** The tempo and the meter are shown again where playback comes to others, whether it clicks or not: nobody else says so. */
  #watchTempo(): void {
    this.#cancelTempo?.();
    this.#cancelTempo = undefined;
    const audio = this.#musical && this.#context().audio.peek();
    if (!audio || audio.state === 'closed') return;
    const place = nextTempoPlace(this.#musical!, audio.currentTime);
    if (!place) return;
    const clock = messageClockFor(audio);
    // The clock calls ahead, and the place is to be reached.
    this.#cancelTempo = clock.schedule(place.time + (clock.lookahead ?? 0) + 0.001, () => { this.#watchTempo(); this.#paint(); });
  }

  #context(): ModuleContext {
    if (this.#scope) return this.#scope;
    this.#owned ??= createProviderScope({id: this.#id, parent: undefined});
    return this.#owned.context;
  }

  /** Silence what was scheduled ahead, and begin with the next beat from now. */
  #reset(): void {
    this.#silence(this.#context().audio.peek()?.currentTime ?? 0);
    this.#scheduled = [];
    this.#next = undefined;
    this.#lines?.start();
    this.#show(undefined);
  }

  /** Take back the clicks after a clock time. */
  #silence(from: number): void {
    for (const entry of this.#scheduled) if (entry.time > from + AHEAD) { try { entry.source.stop(); } catch { /* Already ended. */ } }
    this.#scheduled = this.#scheduled.filter((entry) => entry.time <= from + AHEAD);
  }

  /** A command, or a new tempo, moved the Session: what was scheduled ahead is taken back, but for a click that comes before that or is about to sound, and scheduled at once where it lies now. */
  #moved(change?: TransportChange, at?: number): void {
    const now = this.#context().audio.peek()?.currentTime ?? 0;
    this.#tell(now);
    this.#lines!.changed(change, at);
    this.#silence(this.#lines!.back());
    // Playback that goes on keeps showing the beat it is in.
    if (change !== 'tempo' && change !== 'rate' && change !== 'loop') this.#dark(now);
    this.#schedule(change === 'tempo');
  }

  /** Schedule every click that falls inside the lookahead, and show the beat that has sounded. `passed` says that the tempo has just moved the beats. */
  #schedule(passed = false): void {
    if (!this.#running) return;
    const audio = this.#context().audio.peek();
    if (!audio) return;
    const now = audio.currentTime;
    try {
      if (this.#lines) this.#scheduleSession(this.#lines, now, passed);
      else this.#scheduleOwn(now);
    } catch (error) { this.#report(error); }
    this.#tell(now);
  }

  /** Show no beat: those that have sounded are told. */
  #dark(now: number): void { this.#scheduled = this.#scheduled.filter((entry) => entry.time > now + 0.005); this.#show(undefined); }

  /** Show and tell the newest beat whose click has sounded; while the Session stands, only tell it. */
  #tell(now: number): void {
    const sounded = this.#scheduled.filter((entry) => entry.time <= now + 0.005);
    if (sounded.length) {
      const entry = sounded[sounded.length - 1]!;
      if (entry.key !== this.#shown) {
        this.#show(entry);
        this.dispatchEvent(new CustomEvent('webscore:beat', {bubbles: true, composed: true,
          detail: {beat: entry.beat + 1, bar: entry.bar, time: entry.time}}));
      }
      if (this.#musical?.playing() === false) this.#dark(now);
      else this.#scheduled = this.#scheduled.filter((item) => item.time > now - 0.2);
    }
  }

  #scheduleOwn(now: number): void {
    const length = 60 / this.bpm;
    const beats = this.beats;
    let next = this.#next ?? {index: 0, time: now + 0.05};
    while (next.time < now + LOOKAHEAD) {
      // A beat missed while the page slept is counted, and not clicked.
      if (next.time >= now - LATE) this.#click(Math.max(next.time, now), next.index % beats, Math.floor(next.index / beats) + 1);
      next = {index: next.index + 1, time: next.time + length};
    }
    this.#next = next;
  }

  /** The Session's beats, on its tempo map's lines (DEC-143): which beat of which bar each is, in every pass of a loop, at the time that pass reaches it. */
  #scheduleSession(lines: GridReader, now: number, passed: boolean): void {
    for (let line = lines.next(); line && line.time < now + LOOKAHEAD; line = lines.next()) {
      lines.take(line);
      if (passed || line.time >= now - LATE) this.#click(Math.max(line.time, now), line.beat - 1, line.bar);
    }
  }

  /** One click on beat `beat` of its bar, from 0, in bar `bar`, from 1: higher on the first beat of a bar. */
  #click(time: number, beat: number, bar: number): void {
    const audio = this.#context().audio.prepare();
    const accent = beat === 0;
    const source = audio.createOscillator();
    const envelope = audio.createGain();
    source.frequency.value = accent ? 1760 : 880;
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, time + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    source.connect(envelope);
    envelope.connect(this.#context().destination?.() ?? audio.destination);
    source.onended = () => { envelope.disconnect(); };
    source.start(time);
    source.stop(time + 0.06);
    this.#scheduled.push({key: this.#clicks += 1, time, source, beat, bar});
  }

  /** Show the beat of a click that has sounded, or none. */
  #show(entry: Scheduled | undefined): void {
    this.#shown = entry?.key ?? -1;
    this.#shownBeat = entry?.beat ?? -1;
    this.#steps?.redraw();
  }

  /** Tell the objects to read again: the run state, the tempo, the beats and whether the tempo can be set. */
  #paint(): void {
    this.#steps?.redraw();
    for (const listener of [...this.#listeners]) { try { listener(); } catch (error) { this.#report(error); } }
  }

  #report(error: unknown): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.dispatchEvent(new CustomEvent('webscore:error', {detail: failure, bubbles: true, composed: true}));
  }
}

/** Register <score-metronome> (or a custom tag). Idempotent and SSR-safe. */
export function defineScoreMetronomeElement(tag = 'score-metronome'): void {
  defineOnce(tag, ScoreMetronomeElement);
}
