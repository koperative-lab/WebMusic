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
import {
  OSCILLOSCOPE_SPEC,
  type OscilloscopeDisplayState,
  type OscilloscopeTrace,
  type OscilloscopeTriggerEdge,
} from './internal/display/oscilloscope';
import {AUDIO_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

export type {OscilloscopeTrace, OscilloscopeTriggerEdge} from './internal/display/oscilloscope';

type OscilloscopeStatus = 'loading' | 'waiting' | 'live' | 'paused' | 'unavailable' | 'frozen';

const STALL_MS = 500;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Align a bounded sampled window to the most recent eligible threshold crossing. */
export function selectOscilloscopeTrace(
  samples: Float32Array,
  sampleRate: number,
  timebaseMs: number,
  triggerLevel: number,
  triggerEdge: OscilloscopeTriggerEdge,
): OscilloscopeTrace {
  if (samples.length < 2 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('Oscilloscope requires at least two samples and a positive sample rate');
  }
  if (!Number.isFinite(timebaseMs) || timebaseMs <= 0) {
    throw new RangeError('timebaseMs must be positive and finite');
  }
  if (!Number.isFinite(triggerLevel) || triggerLevel < -1 || triggerLevel > 1) {
    throw new RangeError('triggerLevel must be a finite amplitude from -1 to 1');
  }
  if (triggerEdge !== 'off' && triggerEdge !== 'rising' && triggerEdge !== 'falling') {
    throw new RangeError('triggerEdge must be off, rising or falling');
  }
  const count = clamp(Math.round(timebaseMs * sampleRate / 1_000) + 1, 2, samples.length);
  const lastStart = samples.length - count;
  let start = lastStart;
  let triggered = false;
  if (triggerEdge !== 'off') {
    for (let index = lastStart; index >= 1; index -= 1) {
      const previous = samples[index - 1]!;
      const current = samples[index]!;
      const crossing = triggerEdge === 'rising'
        ? previous < triggerLevel && current >= triggerLevel
        : previous > triggerLevel && current <= triggerLevel;
      if (!crossing) continue;
      start = index;
      triggered = true;
      break;
    }
  }
  const visible = samples.slice(start, start + count);
  return {
    samples: visible,
    timebaseMs: (count - 1) / sampleRate * 1_000,
    triggered,
    silent: visible.every((sample) => Math.abs(sample) < 1e-5),
  };
}

/**
 * Triggered inspection of one borrowed, mono AnalyserNode time-domain window,
 * drawn as a trace or a readout (DEC-166). It has no control of its own: a
 * page sets `frozen`, the timebase and the trigger from its own controls.
 */
export class AudioOscilloscopeElement extends AudioAnalyzeDisplayElement<OscilloscopeDisplayState> {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_ANALYZE_STYLE_CONTRACTS['audio-oscilloscope'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the frame's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: DISPLAY_FRAME_LEAST} as const);
  static get observedAttributes(): string[] {
    return ['input', 'port', 'type', 'theme', 'size', 'width', 'height', 'aria-label', 'frozen', 'timebase-ms', 'trigger-level', 'trigger-edge'];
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
  #lastTime?: {seconds: number; at: number};
  #raw?: Float32Array;
  #sampleRate = 0;
  #trace?: OscilloscopeTrace;
  #status: OscilloscopeStatus = 'waiting';

  protected get displaySpec(): AnalyzeDisplaySpec<OscilloscopeDisplayState> { return OSCILLOSCOPE_SPEC; }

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
    upgradeProperties(this, ['inputModule', 'analyser', 'type', 'theme', 'size', 'width', 'height', 'frozen', 'timebaseMs', 'triggerLevel', 'triggerEdge']);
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
    } else if (name === 'timebase-ms' || name === 'trigger-level' || name === 'trigger-edge') {
      this.#project();
    }
  }

  /** Direct caller-owned graph input; takes precedence over `inputModule` and `input`. */
  set analyser(value: AnalyserNode | undefined) {
    if (value === this.#explicitAnalyser) return;
    this.#explicitAnalyser = value;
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

  /** Visible time span, capped by the borrowed analyser's current sample window. */
  get timebaseMs(): number {
    const raw = this.getAttribute('timebase-ms');
    const parsed = raw === null ? 10 : Number(raw);
    const requested = Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
    const available = this.#availableTimeMs();
    return clamp(requested, Math.min(1, available), available);
  }
  set timebaseMs(value: number) { this.setAttribute('timebase-ms', String(value)); }

  /** Trigger threshold in linear sample amplitude, from -1 to 1. */
  get triggerLevel(): number {
    const raw = this.getAttribute('trigger-level');
    const parsed = raw === null ? 0 : Number(raw);
    return Number.isFinite(parsed) ? clamp(parsed, -1, 1) : 0;
  }
  set triggerLevel(value: number) { this.setAttribute('trigger-level', String(value)); }

  get triggerEdge(): OscilloscopeTriggerEdge {
    const raw = this.getAttribute('trigger-edge');
    return raw === 'off' || raw === 'falling' ? raw : 'rising';
  }
  set triggerEdge(value: OscilloscopeTriggerEdge) { this.setAttribute('trigger-edge', value); }

  get trace(): OscilloscopeTrace | undefined { return this.#trace; }

  #availableTimeMs(): number {
    return this.#raw && this.#sampleRate > 0
      ? Math.max(.001, (this.#raw.length - 1) / this.#sampleRate * 1_000)
      : 100;
  }

  protected displayState(): OscilloscopeDisplayState {
    return {
      ...(this.#trace ? {trace: this.#trace} : {}),
      ...(this.#raw ? {window: this.#raw} : {}),
      sampleRate: this.#sampleRate,
      timebaseMs: this.timebaseMs,
      triggerLevel: this.triggerLevel,
      triggerEdge: this.triggerEdge,
    };
  }

  protected displayStatus(): StatusState {
    return this.#status === 'loading' ? analyzeStatus('', 'loading')
      : this.#status === 'waiting' ? analyzeStatus('', 'waiting')
      : this.#status === 'unavailable' ? analyzeStatus(this.#loadError?.message ?? 'Analyser unavailable')
      : analyzeStatus('');
  }

  protected reportDisplayError(error: unknown): void { this.#report(error); }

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
    if (kind === 'target' || kind === 'source' || kind === 'seek' || kind === 'end' || kind === 'state') {
      this.#lastTime = undefined;
      this.#stalled = false;
      this.#stallReported = false;
      this.#resetForTransportChange();
    } else if (kind === 'time') {
      const at = performance.now();
      const previous = this.#lastTime;
      this.#lastTime = {seconds: reading.seconds, at};
      if (previous && Math.abs(reading.seconds - previous.seconds) > (at - previous.at) / 250 + .25) {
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
      const runner = createRealtimeAnalyzer(analyser, {intervalMs: 50, includeTimeDomain: true});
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
    const samples = frame.timeDomainData;
    const sampleRate = analyser.context.sampleRate;
    if (!samples || samples.length < 2 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new Error('Oscilloscope time-domain frame is unavailable');
    }
    this.#raw = samples;
    this.#sampleRate = sampleRate;
    this.#status = 'live';
    this.#stallReported = false;
    this.#project();
  }

  #project(): void {
    this.#trace = this.#raw
      ? selectOscilloscopeTrace(this.#raw, this.#sampleRate, this.timebaseMs, this.triggerLevel, this.triggerEdge)
      : undefined;
    this.repaint();
  }

  #armStall(revision: number): void {
    if (this.#stallTimer) clearTimeout(this.#stallTimer);
    this.#stallTimer = setTimeout(() => {
      if (revision !== this.#revision || !this.isConnected || this.frozen || !this.#runner?.running) return;
      this.#stalled = true;
      this.#stop();
      this.#clear('unavailable');
      if (!this.#stallReported) this.#report(new Error('Oscilloscope stopped producing frames'));
      this.#stallReported = true;
      const retryRevision = this.#revision;
      this.#retryTimer = setTimeout(() => {
        this.#retryTimer = undefined;
        if (retryRevision !== this.#revision || !this.isConnected || this.frozen || this.ownerDocument.hidden) return;
        this.#stalled = false;
        this.#reconcile(true);
      }, STALL_MS);
    }, STALL_MS);
  }

  #clear(status: OscilloscopeStatus): void {
    this.#raw = undefined;
    this.#sampleRate = 0;
    this.#trace = undefined;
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
    this.#clear('waiting');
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

export function defineAudioOscilloscopeElement(tag = 'audio-oscilloscope'): void {
  defineOnce(tag, AudioOscilloscopeElement);
}
