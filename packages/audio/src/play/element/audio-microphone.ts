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

import type {ModuleContext, ModuleHandle} from '@webmusic/kernel/module';
import {createProviderScope, type ProviderScope} from '@webmusic/kernel/module';
import {notifyModuleChange, observeModuleContext} from '@webmusic/kernel/element';
import {mountStatus, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {MicrophoneInput} from '../headless/buffers';
import {WebMusicElement} from './internal/base';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';
import {STRIP_ICONS, createStrip, stripButton} from '../render/strip';

let microphoneSequence = 0;

export interface AudioMicrophoneEventMap {
  'webaudio:microphonechange': CustomEvent<{open: boolean}>;
  'webaudio:error': CustomEvent<Error>;
}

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
  #samples?: Float32Array<ArrayBuffer>;
  #frame = 0;
  #level = 0;
  #opening?: Promise<void>;
  #generation = 0;
  #error?: Error;
  #toggle?: HTMLButtonElement;
  #fill?: HTMLElement;
  #status?: StatusHandle;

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
    const strip = createStrip(root, 'audio-microphone-strip', this.getAttribute('aria-label') ?? 'Microphone');
    const document = root.ownerDocument;
    const toggle = this.#toggle = stripButton(document, 'audio-microphone-toggle', 'Open the microphone', STRIP_ICONS.microphone);
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', () => {
      if (this.open || this.#opening) this.stop();
      else this.start().catch(() => { /* Reported as webaudio:error and in the status. */ });
    });
    const cell = document.createElement('div');
    cell.className = 'wm-strip__cell';
    cell.setAttribute('part', 'audio-microphone-meter');
    const track = document.createElement('div');
    track.className = 'wm-strip__track';
    track.setAttribute('part', 'audio-microphone-track');
    // The bar is a picture of the level; whether the microphone is open is the button's pressed state.
    track.setAttribute('aria-hidden', 'true');
    const fill = this.#fill = document.createElement('div');
    fill.className = 'wm-strip__fill';
    fill.setAttribute('part', 'audio-microphone-level');
    track.append(fill);
    const statusHost = document.createElement('div');
    statusHost.setAttribute('part', 'audio-microphone-status');
    cell.append(track, statusHost);
    strip.append(toggle, cell);
    this.#status = mountStatus(statusHost, {snapshot: () => this.#statusState()});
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
      microphone = new MicrophoneInput({id: this.#id, context});
      this.#microphone = microphone;
      await microphone.connect();
      if (generation !== this.#generation || this.#microphone !== microphone) { microphone.dispose(); return; }
      const audio = context.audio.prepare();
      const analyser = this.#analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      this.#samples = new Float32Array(analyser.fftSize);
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

  #release(): void {
    const microphone = this.#microphone;
    const wasOpen = microphone?.open === true;
    this.#microphone = undefined;
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#tap?.release();
    this.#tap = undefined;
    this.#analyser?.disconnect();
    this.#analyser = undefined;
    this.#level = 0;
    microphone?.dispose();
    if (wasOpen) {
      notifyModuleChange(this);
      this.#dispatch('webaudio:microphonechange', {open: false});
    }
  }

  /** Read the level once a frame while the microphone is open. */
  #read = (): void => {
    const analyser = this.#analyser, samples = this.#samples;
    if (!analyser || !samples) return;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    this.#level = Math.min(1, Math.sqrt(sum / samples.length));
    this.#paintLevel();
    this.#frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(this.#read) : 0;
  };

  #statusState(): StatusState {
    if (this.#error) return {kind: 'error', message: this.#error.message};
    if (this.#opening) return {kind: 'loading', message: 'Opening the microphone…'};
    return {kind: 'ready'};
  }

  #paint(): void {
    const toggle = this.#toggle;
    if (toggle) {
      const on = this.open || !!this.#opening;
      toggle.setAttribute('aria-pressed', String(on));
      const label = on ? 'Close the microphone' : 'Open the microphone';
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
    this.#paintLevel();
    this.#status?.update?.();
  }

  #paintLevel(): void {
    const fill = this.#fill;
    if (!fill) return;
    // Speech sits near 0.05–0.2 RMS: the bar is scaled so ordinary input reaches its middle.
    const shown = Math.min(1, this.#level * 4);
    fill.style.width = `${Math.round(shown * 100)}%`;
  }

  #dispatch<K extends keyof AudioMicrophoneEventMap>(type: K, detail: AudioMicrophoneEventMap[K]['detail']): void {
    this.dispatchEvent(new CustomEvent(type, {detail, bubbles: true, composed: true}));
  }
}

/** Register <audio-microphone> (or a custom tag). Idempotent and SSR-safe. */
export function defineAudioMicrophoneElement(tag = 'audio-microphone'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) customElements.define(tag, AudioMicrophoneElement);
}
