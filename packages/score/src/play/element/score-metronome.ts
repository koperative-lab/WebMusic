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

import {MUSICAL_TIME, createProviderScope, type ModuleContext, type MusicalTimeSource, type ProviderScope} from '@webmusic/kernel/module';
import {observeModuleContext} from '@webmusic/kernel/element';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import {mountNumber, type ControlHandle} from '@webmusic/ui/controls';
import {appendTap, tapBpm} from '../headless/tempo';
import {WebMusicElement, numAttr} from './internal/base';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';
import {BEAT_STYLE, STRIP_ICONS, createStrip, setStripButton, stripButton} from '../render/strip';

/** How far ahead clicks are scheduled, in seconds, and how often the schedule is looked at, in ms. */
const LOOKAHEAD = 0.12;
const TICK_MS = 25;
const MIN_BPM = 20;
const MAX_BPM = 300;

let metronomeSequence = 0;

export interface ScoreMetronomeBeatDetail {
  /** The beat in its bar, from 1. */
  readonly beat: number;
  /** The bar, from 1 on the Session's axis or from the start of this run. */
  readonly bar: number;
  /** The AudioContext time the click sounded. */
  readonly time: number;
}

export interface ScoreMetronomeEventMap {
  'webscore:beat': CustomEvent<ScoreMetronomeBeatDetail>;
  'webscore:tempochange': CustomEvent<{bpm: number}>;
  'webscore:error': CustomEvent<Error>;
}

interface Scheduled { readonly index: number; readonly time: number; readonly source: OscillatorNode }

export class ScoreMetronomeElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-metronome'];
  static get observedAttributes(): string[] { return ['bpm', 'beats']; }

  readonly #id = `score-metronome-${++metronomeSequence}`;
  #scope?: ModuleContext;
  #owned?: ProviderScope;
  #musical?: MusicalTimeSource;
  #unmusical?: () => void;
  #ticks?: TickSource;
  #running = false;
  /** Standalone: the index and time of the next beat to schedule. */
  #next?: {index: number; time: number};
  /** Session: the last beat index scheduled on the Session's axis. */
  #last?: number;
  /** The last beat clicked on a tempo map, as a Session position. */
  #lastLine?: number;
  #scheduled: Scheduled[] = [];
  #shown = -1;
  #taps: number[] = [];
  #toggle?: HTMLButtonElement;
  #tap?: HTMLButtonElement;
  #beats?: HTMLElement;
  #number?: ControlHandle;
  #numberListeners = new Set<() => void>();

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

  /** A tap: two or more within two seconds of each other set the tempo to their average. */
  tap(atSeconds = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000): void {
    this.#taps = appendTap(this.#taps, atSeconds);
    const bpm = tapBpm(this.#taps);
    if (bpm !== null) this.bpm = bpm;
  }

  protected override onMount(): void {
    const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
    const strip = createStrip(root, 'score-metronome-strip', this.getAttribute('aria-label') ?? 'Metronome', BEAT_STYLE);
    const document = root.ownerDocument;
    const toggle = this.#toggle = stripButton(document, 'score-metronome-toggle', 'Start the metronome', STRIP_ICONS.play);
    toggle.addEventListener('click', () => { if (this.#running) this.stop(); else this.start(); });
    const beats = this.#beats = document.createElement('div');
    beats.className = 'wm-strip__beats';
    beats.setAttribute('part', 'score-metronome-beats');
    beats.setAttribute('aria-hidden', 'true');
    const field = document.createElement('div');
    field.className = 'wm-strip__field';
    field.setAttribute('part', 'score-metronome-tempo');
    this.#number = mountNumber(field, {
      snapshot: () => ({value: this.bpm, min: MIN_BPM, max: MAX_BPM, step: 1, disabled: !!this.#musical && !this.#musical.setTempo}),
      setValue: (value) => { this.bpm = value; },
      subscribe: (notify) => { this.#numberListeners.add(notify); return () => { this.#numberListeners.delete(notify); }; },
    }, {label: 'Tempo, beats per minute', onError: (error) => this.#report(error)});
    const tap = this.#tap = stripButton(document, 'score-metronome-tap', 'Tap the tempo', STRIP_ICONS.tap);
    tap.addEventListener('click', () => this.tap());
    strip.append(toggle, beats, field, tap);
    this.own(observeModuleContext(this, (context) => this.#adopt(context)));
    this.#paint();
  }

  protected override onUnmount(): void {
    this.stop();
    this.#unmusical?.();
    this.#unmusical = this.#musical = this.#scope = undefined;
    this.#number?.destroy();
    this.#number = undefined;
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
    this.#musical = context?.capabilities.get(MUSICAL_TIME);
    // A seek, a pause or a new tempo moves the beats: what was scheduled ahead is dropped and scheduled again.
    if (this.#musical) this.#unmusical = this.#musical.subscribe(() => { if (this.#running) this.#reset(); this.#paint(); });
    if (running) this.start();
    this.#paint();
  }

  #context(): ModuleContext {
    if (this.#scope) return this.#scope;
    this.#owned ??= createProviderScope({id: this.#id, parent: undefined});
    return this.#owned.context;
  }

  /** Silence what was scheduled ahead and forget where the next beat was. */
  #reset(): void {
    const now = this.#context().audio.peek()?.currentTime ?? 0;
    for (const entry of this.#scheduled) if (entry.time > now) { try { entry.source.stop(); } catch { /* Already ended. */ } }
    this.#scheduled = [];
    this.#next = undefined;
    this.#last = undefined;
    this.#lastLine = undefined;
    this.#show(-1);
  }

  /** Schedule every click that falls inside the lookahead, and show the beat that has sounded. */
  #schedule(): void {
    if (!this.#running) return;
    const audio = this.#context().audio.peek();
    if (!audio) return;
    const now = audio.currentTime;
    try {
      const musical = this.#musical;
      if (musical) this.#scheduleSession(musical, now);
      else this.#scheduleOwn(now);
    } catch (error) { this.#report(error); }
    // The beat shown is the newest one whose click has sounded.
    const sounded = this.#scheduled.filter((entry) => entry.time <= now + 0.005);
    if (sounded.length) {
      const entry = sounded[sounded.length - 1]!;
      if (entry.index !== this.#shown) {
        this.#show(entry.index);
        const beats = this.beats;
        this.dispatchEvent(new CustomEvent('webscore:beat', {bubbles: true, composed: true,
          detail: {beat: (entry.index % beats) + 1, bar: Math.floor(entry.index / beats) + 1, time: entry.time}}));
      }
      this.#scheduled = this.#scheduled.filter((item) => item.time > now - 0.2);
    }
  }

  #scheduleOwn(now: number): void {
    const length = 60 / this.bpm;
    let next = this.#next ?? {index: 0, time: now + 0.05};
    while (next.time < now + LOOKAHEAD) {
      this.#click(next.time, next.index);
      next = {index: next.index + 1, time: next.time + length};
    }
    this.#next = next;
  }

  #scheduleSession(musical: MusicalTimeSource, now: number): void {
    if (!musical.playing()) { this.#last = undefined; this.#lastLine = undefined; return; }
    // A tempo with changes (DEC-143): the beats are the map's, the accent its bar lines.
    const map = musical.map?.();
    if (map && !map.simple) {
      const position = musical.position();
      let line = this.#lastLine !== undefined && this.#lastLine >= position - LOOKAHEAD ? map.nextLine(this.#lastLine, 'beat', false) : map.nextLine(position, 'beat');
      while (line <= position + LOOKAHEAD) {
        const time = musical.timeAt(line);
        const {beat} = map.barsBeatsTicksAt(line);
        if (time !== undefined && time >= now - 0.01) this.#click(Math.max(time, now), beat === 1 ? 0 : 1);
        this.#lastLine = line;
        line = map.nextLine(line, 'beat', false);
      }
      return;
    }
    const tempo = musical.tempo();
    const length = (60 / tempo.bpm) * (4 / tempo.beatUnit);
    const position = musical.position();
    let index = this.#last !== undefined ? this.#last + 1 : Math.ceil(position / length - 1e-6);
    while (index * length <= position + LOOKAHEAD) {
      const time = musical.timeAt(index * length);
      if (time !== undefined && time >= now - 0.01) this.#click(Math.max(time, now), index);
      this.#last = index;
      index += 1;
    }
  }

  /** One click: higher on the first beat of a bar. */
  #click(time: number, index: number): void {
    const audio = this.#context().audio.prepare();
    const accent = index % this.beats === 0;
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
    this.#scheduled.push({index, time, source});
  }

  #show(index: number): void {
    this.#shown = index;
    const cells = this.#beats?.children;
    if (!cells) return;
    const current = index < 0 ? -1 : index % cells.length;
    for (let cell = 0; cell < cells.length; cell += 1) {
      if (cell === current) cells[cell]!.setAttribute('data-current', ''); else cells[cell]!.removeAttribute('data-current');
    }
  }

  #paint(): void {
    const toggle = this.#toggle;
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(this.#running));
      setStripButton(toggle, this.#running ? 'Stop the metronome' : 'Start the metronome', this.#running ? STRIP_ICONS.stop : STRIP_ICONS.play);
    }
    if (this.#tap) this.#tap.disabled = !!this.#musical && !this.#musical.setTempo;
    const beats = this.#beats;
    if (beats && beats.children.length !== this.beats) {
      const document = beats.ownerDocument;
      beats.replaceChildren(...Array.from({length: this.beats}, (_, index) => {
        const cell = document.createElement('span');
        cell.className = 'wm-strip__beat';
        cell.setAttribute('part', 'score-metronome-beat');
        if (index === 0) cell.setAttribute('data-accent', '');
        return cell;
      }));
      this.#show(this.#shown);
    }
    for (const listener of [...this.#numberListeners]) { try { listener(); } catch (error) { this.#report(error); } }
  }

  #report(error: unknown): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.dispatchEvent(new CustomEvent('webscore:error', {detail: failure, bubbles: true, composed: true}));
  }
}

/** Register <score-metronome> (or a custom tag). Idempotent and SSR-safe. */
export function defineScoreMetronomeElement(tag = 'score-metronome'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) customElements.define(tag, ScoreMetronomeElement);
}
