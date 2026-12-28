import {DISPLAY_FRAME_LEAST} from '@webmusic/ui/stage';
import type {ModuleHandle} from '@webmusic/kernel/module';
import type {StatusState} from '@webmusic/ui/status';
import {createRealtimeAnalyzer, type RealtimeAnalyzer, type RealtimeFrame} from '../headless/realtime';
import {boolAttr, defineOnce, upgradeProperties} from './internal/base';
import {
  bindAnalysisPlayer,
  type AnalysisPlayerSnapshot,
  type AnalysisPlayerTarget,
  type AnalysisPlayerUpdate,
} from './internal/player-binding';
import {AudioAnalyzeDisplayElement, analyzeStatus, type AnalyzeDisplaySpec} from './internal/display/display-element';
import {SPECTRUM_SPEC, type SpectrumAnalyzerFrame, type SpectrumDisplayState} from './internal/display/spectrum';
import {AUDIO_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

export type {SpectrumAnalyzerFrame} from './internal/display/spectrum';

type SpectrumStatus = 'loading' | 'waiting' | 'live' | 'paused' | 'unavailable' | 'frozen';

/**
 * Live FFT spectrum from a borrowed audio graph, drawn as a curve or a
 * readout (DEC-166). It has no control of its own: a page sets `frozen`,
 * `peak-hold`, the frequency range and `resetPeaks()` from its own controls.
 */
export class AudioSpectrumAnalyzerElement extends AudioAnalyzeDisplayElement<SpectrumDisplayState> {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_ANALYZE_STYLE_CONTRACTS['audio-spectrum'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the frame's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: DISPLAY_FRAME_LEAST} as const);
  static get observedAttributes(): string[] {
    return ['input', 'port', 'type', 'theme', 'size', 'width', 'height', 'aria-label', 'frozen', 'peak-hold', 'min-frequency', 'max-frequency'];
  }

  #inputModule?: ModuleHandle | null;
  get inputModule(): ModuleHandle | null | undefined { return this.#inputModule; }
  set inputModule(value: ModuleHandle | null | undefined) {
    this.#inputModule = value;
    if (this.isConnected) this.#bind();
  }

  #explicitAnalyser?: AnalyserNode;
  #player?: AnalysisPlayerTarget;
  #playerState: AnalysisPlayerSnapshot['state'] = 'unbound';
  #playing = false;
  #loading = false;
  #emptySource = false;
  #loadError?: Error;
  #analyser?: AnalyserNode;
  #runner?: RealtimeAnalyzer;
  #stallTimer?: ReturnType<typeof setTimeout>;
  #retryTimer?: ReturnType<typeof setTimeout>;
  #stalled = false;
  #stallReported = false;
  #unbind?: () => void;
  #bindingRevision = 0;
  #revision = 0;
  #sourceRevision = 0;
  #lastTime?: {seconds: number; at: number};
  #frame?: SpectrumAnalyzerFrame;
  #status: SpectrumStatus = 'waiting';
  /** The held maximum of each bin, in dB, and the frame it was held over. */
  #held?: Float32Array;
  #heldFrame?: SpectrumAnalyzerFrame;
  #heldRevision = Number.NaN;

  protected get displaySpec(): AnalyzeDisplaySpec<SpectrumDisplayState> { return SPECTRUM_SPEC; }

  protected override onMount(): void {
    this.own(() => this.#teardown());
    this.mountDisplay();
    const onVisibility = () => {
      if (this.ownerDocument.hidden) {
        if (!this.frozen) {
          this.#stop();
          this.#clear('paused');
        }
      } else {
        this.#stalled = false;
        this.#stallReported = false;
        if (!this.frozen) this.#reconcile(true);
      }
    };
    this.ownerDocument.addEventListener('visibilitychange', onVisibility);
    this.own(() => this.ownerDocument.removeEventListener('visibilitychange', onVisibility));
    upgradeProperties(this, ['inputModule', 'analyser', 'type', 'theme', 'size', 'width', 'height', 'frozen', 'peakHold', 'minFrequency', 'maxFrequency']);
    this.#bind();
  }

  attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || previous === next) return;
    if (this.displayAttributeChanged(name)) return;
    if (name === 'input' || name === 'port') this.#bind();
    else if (name === 'frozen') {
      if (this.frozen) {
        this.#stop();
        this.#status = 'frozen';
        this.repaint();
      } else this.#reconcile(true);
    } else if (name === 'peak-hold') {
      if (!this.peakHold) this.#dropHeld();
      this.repaint();
    } else if (name === 'min-frequency' || name === 'max-frequency') {
      this.repaint();
    }
  }

  /** Direct borrowed graph input; takes precedence over `inputModule` and `input`. */
  set analyser(value: AnalyserNode | undefined) {
    if (value === this.#explicitAnalyser) return;
    this.#explicitAnalyser = value;
    this.#sourceRevision += 1;
    this.#stalled = false;
    this.#stallReported = false;
    if (this.isConnected) this.#bind();
  }
  get analyser(): AnalyserNode | undefined { return this.#explicitAnalyser ?? this.#analyser; }

  get frozen(): boolean { return boolAttr(this, 'frozen'); }
  set frozen(value: boolean) {
    if (value) this.setAttribute('frozen', '');
    else this.removeAttribute('frozen');
  }

  get peakHold(): boolean { return boolAttr(this, 'peak-hold'); }
  set peakHold(value: boolean) {
    if (value) this.setAttribute('peak-hold', '');
    else this.removeAttribute('peak-hold');
  }

  get frame(): SpectrumAnalyzerFrame | undefined { return this.#frame; }

  get minFrequency(): number {
    const raw = this.getAttribute('min-frequency');
    const parsed = raw === null ? 20 : Number(raw);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 20;
  }
  set minFrequency(value: number) { this.setAttribute('min-frequency', String(value)); }

  get maxFrequency(): number {
    const raw = this.getAttribute('max-frequency');
    const parsed = raw === null ? 20_000 : Number(raw);
    return Number.isFinite(parsed) && parsed > 1 ? parsed : 20_000;
  }
  set maxFrequency(value: number) { this.setAttribute('max-frequency', String(value)); }

  /** Clear the held spectrum without affecting the audio source. */
  resetPeaks(): void {
    this.#dropHeld();
    this.repaint();
  }

  protected displayState(): SpectrumDisplayState {
    if (this.#sourceRevision !== this.#heldRevision) this.#dropHeld();
    return {
      frame: this.#frame,
      ...(this.peakHold && this.#held && this.#heldFrame === this.#frame ? {held: this.#held} : {}),
      minFrequency: this.minFrequency,
      maxFrequency: this.maxFrequency,
    };
  }

  protected displayStatus(): StatusState {
    return this.#status === 'loading' ? analyzeStatus('', 'loading')
      : this.#status === 'waiting' ? analyzeStatus('', 'waiting')
      : this.#status === 'unavailable' ? analyzeStatus(this.#loadError?.message ?? 'Analyser unavailable')
      : analyzeStatus('');
  }

  protected reportDisplayError(error: unknown): void { this.#report(error); }

  #dropHeld(): void {
    this.#held = undefined;
    this.#heldFrame = undefined;
    this.#heldRevision = this.#sourceRevision;
  }

  /** Raise the held spectrum to the new frame's bins; a new source, size or rate starts it again. */
  #hold(frame: SpectrumAnalyzerFrame): void {
    if (!this.peakHold) return;
    const held = this.#held;
    const previous = this.#heldFrame;
    if (!held || this.#heldRevision !== this.#sourceRevision || held.length !== frame.bins.length ||
      previous?.fftSize !== frame.fftSize || previous.sampleRate !== frame.sampleRate) {
      this.#held = Float32Array.from(frame.bins);
    } else {
      for (let index = 0; index < held.length; index += 1) {
        const db = frame.bins[index]!;
        if (Number.isFinite(db)) held[index] = Math.max(held[index]!, db);
      }
    }
    this.#heldFrame = frame;
    this.#heldRevision = this.#sourceRevision;
  }

  #bind(): void {
    const revision = ++this.#bindingRevision;
    const current = () => this.isConnected && this.#bindingRevision === revision;
    const previous = this.#unbind;
    this.#unbind = undefined;
    previous?.();
    if (!current()) return;
    this.#player = undefined;
    this.#playerState = 'unbound';
    this.#loading = false;
    this.#emptySource = false;
    this.#loadError = undefined;
    this.#playing = false;
    this.#sourceRevision += 1;
    this.#lastTime = undefined;
    this.#stalled = false;
    this.#stallReported = false;
    this.#resetForTransportChange();
    if (!current()) return;
    const unbind = bindAnalysisPlayer(this, (kind, reading) => {
      if (current()) this.#onPlayer(kind, reading);
    }, this.#explicitAnalyser ? null : this.#inputModule, current);
    if (current()) this.#unbind = unbind;
    else unbind();
  }

  #onPlayer(kind: AnalysisPlayerUpdate, reading: AnalysisPlayerSnapshot): void {
    this.#loading = reading.loading;
    this.#emptySource = reading.empty;
    this.#loadError = reading.loadError;
    this.#player = reading.target;
    this.#playerState = reading.state;
    this.#playing = kind === 'end' ? false : reading.playing;
    if (this.#explicitAnalyser) return;
    if (kind === 'target' || kind === 'source' || kind === 'seek' || kind === 'end') {
      if (kind === 'target' || kind === 'source') this.#sourceRevision += 1;
      this.#lastTime = undefined;
      this.#stalled = false;
      this.#stallReported = false;
      this.#resetForTransportChange();
    } else if (kind === 'state') {
      this.#lastTime = undefined;
      this.#stalled = false;
      this.#stallReported = false;
      this.#resetForTransportChange();
    } else if (kind === 'time') {
      const at = performance.now();
      const previous = this.#lastTime;
      this.#lastTime = {seconds: reading.seconds, at};
      if (previous && Math.abs(reading.seconds - previous.seconds) > (at - previous.at) / 250 + 0.25) {
        this.#stalled = false;
        this.#stallReported = false;
        this.#resetForTransportChange();
      }
    }
  }

  #resetForTransportChange(): void {
    if (this.frozen) this.frozen = false;
    else this.#reconcile(true);
  }

  #reconcile(clear: boolean): void {
    if (clear) {
      this.#stop();
      this.#clear('waiting');
    }
    if (!this.isConnected || this.#stalled) return;
    if (this.frozen) {
      this.#status = 'frozen';
      this.repaint();
      return;
    }
    if (this.ownerDocument.hidden) {
      this.#stop();
      this.#clear('paused');
      return;
    }
    if (!this.#explicitAnalyser && (this.#loading || this.#loadError)) {
      this.#stop();
      this.#clear(this.#loading ? 'loading' : 'unavailable');
      return;
    }
    let analyser: AnalyserNode | undefined;
    try {
      analyser = this.#explicitAnalyser ?? (this.#playing ? this.#player?.analyser : undefined);
    } catch (error) {
      this.#stop();
      this.#clear('unavailable');
      this.#report(error);
      return;
    }
    if (!analyser) {
      this.#stop();
      this.#clear(this.#playing || this.#playerState === 'invalid' || this.#playerState === 'ambiguous'
        ? 'unavailable' : this.#player && !this.#emptySource ? 'paused' : 'waiting');
      return;
    }
    if (this.#analyser === analyser && this.#runner?.running) return;
    this.#stop();
    const revision = ++this.#revision;
    try {
      const runner = createRealtimeAnalyzer(analyser, {intervalMs: 50, includeSpectrum: true});
      this.#runner = runner;
      this.#analyser = analyser;
      runner.start((frame) => {
        if (this.#revision !== revision || !this.isConnected) return;
        try {
          this.#accept(frame, analyser);
          this.#armStall(revision);
        } catch (error) {
          this.#stop();
          this.#clear('unavailable');
          this.#report(error);
        }
      });
      this.#status = 'waiting';
      this.repaint();
      this.#armStall(revision);
    } catch (error) {
      this.#stop();
      this.#clear('unavailable');
      this.#report(error);
    }
  }

  #accept(frame: RealtimeFrame, analyser: AnalyserNode): void {
    const bytes = frame.frequencyData;
    const minDb = analyser.minDecibels;
    const maxDb = analyser.maxDecibels;
    const sampleRate = analyser.context.sampleRate;
    const fftSize = analyser.fftSize;
    if (!bytes || !Number.isFinite(minDb) || !Number.isFinite(maxDb) || minDb >= maxDb ||
      !Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(fftSize) || fftSize <= 0) {
      throw new Error('Spectrum analyser frame is unavailable');
    }
    const bins = new Float32Array(bytes.length);
    const scale = (maxDb - minDb) / 255;
    for (let index = 0; index < bytes.length; index += 1) bins[index] = minDb + bytes[index]! * scale;
    const next = {bins, sampleRate, fftSize, minDb, maxDb};
    this.#frame = next;
    this.#hold(next);
    this.#status = 'live';
    this.#stallReported = false;
    this.repaint();
  }

  #armStall(revision: number): void {
    if (this.#stallTimer) clearTimeout(this.#stallTimer);
    this.#stallTimer = setTimeout(() => {
      if (revision !== this.#revision || !this.isConnected || this.frozen || !this.#runner?.running) return;
      this.#stalled = true;
      this.#stop();
      this.#clear('unavailable');
      if (!this.#stallReported) this.#report(new Error('Spectrum analyser stopped producing frames'));
      this.#stallReported = true;
      const retryRevision = this.#revision;
      this.#retryTimer = setTimeout(() => {
        this.#retryTimer = undefined;
        if (retryRevision !== this.#revision || !this.isConnected || this.frozen || this.ownerDocument.hidden) return;
        this.#stalled = false;
        this.#reconcile(true);
      }, 500);
    }, 500);
  }

  #clear(status: SpectrumStatus): void {
    this.#frame = undefined;
    this.#status = status;
    this.repaint();
  }

  #stop(): void {
    this.#revision += 1;
    if (this.#stallTimer) clearTimeout(this.#stallTimer);
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#stallTimer = undefined;
    this.#retryTimer = undefined;
    this.#runner?.stop();
    this.#runner = undefined;
    this.#analyser = undefined;
  }

  #teardown(): void {
    const revision = ++this.#bindingRevision;
    const unbind = this.#unbind;
    this.#unbind = undefined;
    this.#stop();
    unbind?.();
    if (this.#bindingRevision !== revision) return;
    this.#player = undefined;
    this.#lastTime = undefined;
    this.#frame = undefined;
    this.#dropHeld();
    this.#status = 'waiting';
  }

  #report(error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.dispatchEvent(new CustomEvent('webaudio:error', {
      detail: {error: normalized},
      bubbles: true,
      composed: true,
    }));
  }
}

export function defineAudioSpectrumAnalyzerElement(tag = 'audio-spectrum'): void {
  defineOnce(tag, AudioSpectrumAnalyzerElement);
}
