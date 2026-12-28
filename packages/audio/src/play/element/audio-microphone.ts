// <audio-microphone> — the microphone as an audio source (DEC-108).
//
// One button opens and closes the microphone, a bar shows its level. While
// it is open, `.module` is a `MicrophoneInput` whose audio port `output`
// carries the microphone, so an analyzer, a view or a meter that taps a
// module (`input="#mic"`, or `.inputModule`) hears it. The output follows no
// default route: nothing plays the microphone through the speakers unless it
// is wired there.
//
// Ownership: the Element owns its MicrophoneInput, the analyser it reads the
// level from and the animation frame that reads it. Inside a module scope
// (a player, a graph) the microphone borrows that scope's audio context;
// alone it makes a context of its own, which it closes on disconnect. The
// stream is shared per context by MicrophoneInput, and stopped with its last
// user.
//
// Its interface is composed from UI Kit objects (DEC-110, DEC-131): a toggle
// with the microphone's glyph, the level object and the status. The strip
// is its own.

import type {ModuleContext, ModuleHandle} from '@webmusic/kernel/module';
import {createProviderScope, type ProviderScope} from '@webmusic/kernel/module';
import {notifyModuleChange, observeModuleContext} from '@webmusic/kernel/element';
import {AnalyserMeter} from '@webmusic/kernel/meter';
import {mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountLevel, type SignalHandle} from '@webmusic/ui/signal';
import {mountStatus, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {MicrophoneInput} from '../headless/buffers';
import {WebMusicElement, defineOnce} from './internal/base';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

/**
 * The strip's look: the frame, and the places the objects sit in. The toggle
 * is a toolbar's: no face and no frame until hovered or on. Every rule is
 * inside `:where()`.
 */
const MICROPHONE_STYLE = [
  ':host{display:block;min-width:0;max-width:100%}',
  ':host([hidden]){display:none}',
  ':where(.wam-strip){display:flex;align-items:stretch;box-sizing:border-box;min-width:0;min-height:var(--wm-control-size,2rem);' +
    'border:var(--wm-component-border,var(--wm-line-width,1px) solid var(--wm-border,light-dark(#d8d8d8,#333)));' +
    'border-radius:var(--wm-component-radius,0);background:var(--wm-component-background,var(--wm-surface,light-dark(#fff,#111)));' +
    // Read here, before a place hands the shared roles over to the object in it.
    '--wam-strip-ink:var(--wm-foreground,light-dark(#111,#eee));' +
    'color:var(--wm-foreground,light-dark(#111,#eee));font-family:var(--wm-font-mono,ui-monospace,monospace);font-size:.75rem}',
  // Each place is one control tall, so the frame grows round the controls rather than squeezing them.
  ':where(.wam-strip > *){display:flex;box-sizing:border-box;min-width:0;min-height:var(--wm-control-size,2rem)}',
  ':where(.wam-strip__toggle){flex:none;width:var(--wm-control-size,2rem);' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--wm-foreground-muted,light-dark(#777,#aaa))}',
  ':where(.wam-strip__toggle > [data-on="true"]){--wm-control-background:var(--wam-strip-ink);' +
    '--wm-surface-muted:var(--wam-strip-ink);--wm-foreground:var(--wm-accent-foreground,light-dark(#fff,#111))}',
  ':where(.wam-strip__meter){flex:1 1 auto;align-items:center;gap:.5rem;padding:0 .5rem;' +
    'border-inline-start:var(--wm-line-width,1px) solid var(--wm-border,light-dark(#d8d8d8,#333))}',
  ':where(.wam-strip__level){flex:1 1 auto;display:flex;align-items:center;min-width:2rem;--wm-level-thickness:.375rem;' +
    '--wm-level-fill:var(--wm-accent,light-dark(#111,#eee))}',
].join('\n');

let microphoneSequence = 0;

/** The events of `<audio-microphone>`, by name. */
export interface AudioMicrophoneEventMap {
  'webaudio:microphonechange': CustomEvent<{open: boolean}>;
  'webaudio:error': CustomEvent<Error>;
}

/** The `<audio-microphone>` Element: opens a microphone on request, shows its level and lends its signal. */
export class AudioMicrophoneElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_PLAY_STYLE_CONTRACTS['audio-microphone'];
  static get observedAttributes(): string[] { return []; }

  readonly #id = `audio-microphone-${++microphoneSequence}`;
  #scope?: ModuleContext;
  #owned?: ProviderScope;
  #microphone?: MicrophoneInput;
  #analyser?: AnalyserNode;
  #tap?: {release(): void};
  #reader?: AnalyserMeter;
  #frame = 0;
  #level = 0;
  #opening?: Promise<void>;
  #generation = 0;
  #error?: Error;
  #toggle?: ControlHandle;
  #meter?: SignalHandle;
  #status?: StatusHandle;
  /** The toggle's subscribers: told whenever the microphone opens, closes or fails. */
  #listeners = new Set<() => void>();

  /** The open microphone, with its audio port `output`; undefined while closed. */
  get module(): ModuleHandle | undefined { return this.#microphone?.open ? this.#microphone : undefined; }
  /** True while the microphone feeds `module`'s output. */
  get open(): boolean { return this.#microphone?.open === true; }
  /** The microphone's RMS level now, 0–1; zero while closed. */
  get level(): number { return this.#level; }

  /**
   * Ask for the microphone and open it. Resolves once it feeds the output;
   * rejects, and reports `webaudio:error`, when the browser gives none or the
   * user refuses. A second call while one is under way returns the same promise.
   */
  start(): Promise<void> {
    if (this.open) return Promise.resolve();
    if (this.#opening) return this.#opening;
    if (!this.isConnected) return Promise.reject(new Error('audio-microphone must be connected to open the microphone.'));
    const generation = this.#generation;
    this.#error = undefined;
    this.#paint();
    const opening = this.#connect(generation).finally(() => { if (this.#opening === opening) this.#opening = undefined; this.#paint(); });
    this.#opening = opening;
    this.#paint();
    return opening;
  }

  /** Close the microphone; its stream stops when nothing else in the context uses it. */
  stop(): void {
    this.#generation += 1;
    this.#opening = undefined;
    this.#release();
    this.#paint();
  }

  protected override onMount(): void {
    const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
    const document = root.ownerDocument;
    const strip = document.createElement('div');
    strip.className = 'wam-strip';
    strip.setAttribute('part', 'audio-microphone-strip');
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', this.getAttribute('aria-label') ?? 'Microphone');
    const place = (parent: HTMLElement, className: string, part: string): HTMLElement => {
      const node = document.createElement('div');
      node.className = className;
      node.setAttribute('part', part);
      parent.append(node);
      return node;
    };
    const toggleHost = place(strip, 'wam-strip__toggle', 'audio-microphone-toggle');
    const meter = place(strip, 'wam-strip__meter', 'audio-microphone-meter');
    const levelHost = place(meter, 'wam-strip__level', 'audio-microphone-level');
    const statusHost = place(meter, 'wam-strip__status', 'audio-microphone-status');
    root.replaceChildren(strip);
    const report = (error: unknown): void => this.#dispatch('webaudio:error', error instanceof Error ? error : new Error(String(error)));
    this.#toggle = mountToggle(toggleHost, {
      snapshot: () => ({on: this.open || !!this.#opening}),
      setOn: (on) => {
        if (!on) this.stop();
        else this.start().catch(() => { /* Reported as webaudio:error and in the status. */ });
      },
      subscribe: (notify) => { this.#listeners.add(notify); return () => { this.#listeners.delete(notify); }; },
    }, {stylesheet: 'shared', fill: true, glyph: {off: 'microphone', on: 'microphone'},
      labels: {off: 'Open the microphone', on: 'Close the microphone'}, onError: report});
    // The level is a picture for the eye; whether the microphone is open is the toggle's name.
    // Speech sits near 0.05–0.2 RMS: the level is scaled so ordinary input reaches its middle.
    this.#meter = mountLevel(levelHost, {read: () => ({channels: [{level: Math.min(1, this.#level * 4)}]})},
      {orientation: 'horizontal', animate: false, surface: 'none', label: 'Microphone level', onError: report});
    levelHost.setAttribute('aria-hidden', 'true');
    this.#status = mountStatus(statusHost, {snapshot: () => this.#statusState()}, {classNames: {root: 'wui-status--embedded'}});
    // The strip's own rules come after the objects' sheets, so they win where they set an object's token.
    const style = document.createElement('style');
    style.textContent = MICROPHONE_STYLE;
    root.append(style);
    this.own(observeModuleContext(this, (context) => {
      if (context === this.#scope) return;
      // Another scope is another audio context: a microphone open in the old one closes.
      const wasOpen = this.open || !!this.#opening;
      this.#scope = context;
      if (wasOpen) this.stop();
    }));
    this.#paint();
  }

  protected override onUnmount(): void {
    this.stop();
    this.#toggle?.destroy();
    this.#toggle = undefined;
    this.#meter?.destroy();
    this.#meter = undefined;
    this.#listeners.clear();
    this.#status?.destroy();
    this.#status = undefined;
    this.#owned?.dispose();
    this.#owned = undefined;
    this.#scope = undefined;
  }

  async #connect(generation: number): Promise<void> {
    const context = this.#context();
    let microphone: MicrophoneInput | undefined;
    try {
      microphone = new MicrophoneInput({id: this.#id, context, onError: (error) => { if (generation === this.#generation) this.#fail(error); }});
      this.#microphone = microphone;
      await microphone.connect();
      if (generation !== this.#generation || this.#microphone !== microphone) { microphone.dispose(); return; }
      const audio = context.audio.prepare();
      const analyser = this.#analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      this.#reader = new AnalyserMeter({analyser, levelScale: 1});
      this.#tap = microphone.getPort('output')!.tap(analyser);
      // The context may have been made in this click, suspended until a gesture resumes it.
      if ((audio as AudioContext).state === 'suspended') void (audio as AudioContext).resume?.().catch(() => {});
      this.#read();
      notifyModuleChange(this);
      this.#dispatch('webaudio:microphonechange', {open: true});
    } catch (error) {
      if (this.#microphone === microphone) this.#microphone = undefined;
      microphone?.dispose();
      if (generation !== this.#generation) return;
      const failure = this.#error = error instanceof Error ? error : new Error(String(error));
      this.#dispatch('webaudio:error', failure);
      throw failure;
    }
  }

  /** The scope's context, or one of the Element's own while it stands alone. */
  #context(): ModuleContext {
    if (this.#scope) return this.#scope;
    this.#owned ??= createProviderScope({id: this.#id, parent: undefined});
    return this.#owned.context;
  }

  /** The open microphone ended, as one that is unplugged does: close, and say why. */
  #fail(error: unknown): void {
    const failure = this.#error = error instanceof Error ? error : new Error(String(error));
    this.stop();
    this.#dispatch('webaudio:error', failure);
  }

  #release(): void {
    const microphone = this.#microphone;
    // One that ended has closed by itself.
    const wasOpen = this.#tap !== undefined;
    this.#microphone = undefined;
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#tap?.release();
    this.#tap = undefined;
    this.#analyser?.disconnect();
    this.#analyser = this.#reader = undefined;
    this.#level = 0;
    microphone?.dispose();
    if (wasOpen) {
      notifyModuleChange(this);
      this.#dispatch('webaudio:microphonechange', {open: false});
    }
  }

  /** Read the level once a frame while the microphone is open. */
  #read = (): void => {
    if (!this.#reader) return;
    this.#level = this.#reader.readLevel().level;
    this.#paintLevel();
    this.#frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(this.#read) : 0;
  };

  #statusState(): StatusState {
    if (this.#error) return {kind: 'error', message: this.#error.message};
    if (this.#opening) return {kind: 'loading', message: 'Opening the microphone…'};
    return {kind: 'ready'};
  }

  #paint(): void {
    for (const listener of [...this.#listeners]) listener();
    this.#paintLevel();
    this.#status?.update?.();
  }

  #paintLevel(): void {
    this.#meter?.redraw();
  }

  #dispatch<K extends keyof AudioMicrophoneEventMap>(type: K, detail: AudioMicrophoneEventMap[K]['detail']): void {
    this.dispatchEvent(new CustomEvent(type, {detail, bubbles: true, composed: true}));
  }
}

/** Register <audio-microphone> (or a custom tag). Idempotent and SSR-safe. */
export function defineAudioMicrophoneElement(tag = 'audio-microphone'): void {
  defineOnce(tag, AudioMicrophoneElement);
}
