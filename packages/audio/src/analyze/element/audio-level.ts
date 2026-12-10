import {DISPLAY_FRAME_LEAST} from '@webmusic/ui/stage';
import type {ModuleHandle} from '@webmusic/kernel/module';
import type {StatusState} from '@webmusic/ui/status';
import {createRealtimeAnalyzer, type RealtimeAnalyzer, type RealtimeFrame} from '../headless/realtime';
import {boolAttr, defineOnce, upgradeProperties} from './internal/base';
import {bindAnalysisPlayer, type AnalysisPlayerSnapshot, type AnalysisPlayerTarget, type AnalysisPlayerUpdate} from './internal/player-binding';
import {AudioAnalyzeDisplayElement, analyzeStatus, type AnalyzeDisplaySpec} from './internal/display/display-element';
import {LEVEL_SPEC, levelOver, type LevelAnalyzerSample, type LevelDisplayState} from './internal/display/level';
import {AUDIO_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

export type {LevelAnalyzerSample} from './internal/display/level';

export interface AudioLevelChangeDetail {
  rmsDbfs: number;
  peakDbfs: number;
  crestDb: number;
  heldPeakDbfs: number;
  thresholdDbfs: number;
}

const HISTORY_LENGTH = 64;
const STALL_MS = 500;

function toDbfs(linear: number): number {
  return 20 * Math.log10(Math.max(1e-6, linear));
}

/**
 * Sampled dynamics over a borrowed audio graph, drawn as a timeline or a
 * readout (DEC-166). It has no control of its own: a page sets `frozen`,
 * `threshold-dbfs` and `resetHold()` from its own controls.
 */
export class AudioLevelAnalyzerElement extends AudioAnalyzeDisplayElement<LevelDisplayState> {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_ANALYZE_STYLE_CONTRACTS['audio-level'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the frame's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: DISPLAY_FRAME_LEAST} as const);
  static get observedAttributes(): string[] {
    return ['input', 'port', 'type', 'theme', 'size', 'width', 'height', 'aria-label', 'threshold-dbfs', 'frozen'];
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
  #analyser?: AnalyserNode;
  #runner?: RealtimeAnalyzer;
  #unbind?: () => void;
  #bindingRevision = 0;
  #stallTimer?: ReturnType<typeof setTimeout>;
  #revision = 0;
  #stalled = false;
  #reportedStall = false;
  #readFailed = false;
  #sample?: LevelAnalyzerSample;
  #heldPeakDbfs?: number;
  #history: LevelAnalyzerSample[] = [];
  #status = 'Waiting for playback';
  #waiting = true;
  #loading = false;
  #emptySource = false;
  #loadError?: Error;
  #lastTime?: {seconds: number; at: number};

  protected get displaySpec(): AnalyzeDisplaySpec<LevelDisplayState> { return LEVEL_SPEC; }

  protected override onMount(): void {
    this.own(() => this.#teardown());
    const onVisibility = () => {
      if (this.ownerDocument.hidden) {
        this.#stop();
        this.#sample = undefined;
        this.#heldPeakDbfs = undefined;
        this.#history = [];
        this.#status = 'Paused';
        this.#render();
      } else {
        this.#stalled = false;
        this.#reportedStall = false;
        this.#reconcile(true);
      }
    };
    this.ownerDocument.addEventListener('visibilitychange', onVisibility);
    this.own(() => this.ownerDocument.removeEventListener('visibilitychange', onVisibility));
    upgradeProperties(this, ['inputModule', 'analyser', 'type', 'theme', 'size', 'width', 'height', 'frozen', 'thresholdDbfs']);
    this.mountDisplay();
    this.#render();
    this.#bind();
  }

  attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || previous === next) return;
    if (this.displayAttributeChanged(name)) return;
    if (name === 'input' || name === 'port') this.#bind();
    else this.#render();
  }

  /** A caller-owned input graph; it takes precedence over the player analyser. */
  set analyser(value: AnalyserNode | undefined) {
    if (this.#explicitAnalyser === value && !this.#stalled) return;
    this.#explicitAnalyser = value;
    this.#reportedStall = false;
    this.#readFailed = false;
    if (this.isConnected) this.#bind();
  }

  get analyser(): AnalyserNode | undefined { return this.#explicitAnalyser; }
  get sample(): Readonly<LevelAnalyzerSample> | undefined { return this.#sample; }
  get heldPeakDbfs(): number | undefined { return this.#heldPeakDbfs; }

  /** Hold the drawing and the readings while sampling continues; reflects `frozen`. A new source thaws it. */
  get frozen(): boolean { return boolAttr(this, 'frozen'); }
  set frozen(value: boolean) {
    if (value) this.setAttribute('frozen', '');
    else this.removeAttribute('frozen');
  }

  /** Sample-peak comparison threshold, from -60 to 0 dBFS. Default -12. */
  get thresholdDbfs(): number {
    const raw = this.getAttribute('threshold-dbfs');
    const value = raw === null ? -12 : Number(raw);
    return Number.isFinite(value) ? Math.max(-60, Math.min(0, value)) : -12;
  }

  set thresholdDbfs(value: number) {
    this.setAttribute('threshold-dbfs', String(Number.isFinite(value) ? Math.max(-60, Math.min(0, value)) : -12));
  }

  /** Start the peak hold again from the latest sample peak. */
  resetHold(): void {
    this.#heldPeakDbfs = this.#sample?.peakDbfs;
    this.#render();
  }

  protected displayState(): LevelDisplayState {
    return {sample: this.#sample, heldPeakDbfs: this.#heldPeakDbfs, history: this.#history, thresholdDbfs: this.thresholdDbfs};
  }

  protected displayStatus(): StatusState {
    const frozen = this.frozen;
    const pending = this.#loading && !this.#explicitAnalyser && !frozen && !this.ownerDocument.hidden ? 'loading'
      : this.#waiting && !frozen ? 'waiting' : undefined;
    return analyzeStatus(frozen ? 'Frozen' : this.#status, pending);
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
    this.#reportedStall = false;
    this.#readFailed = false;
    this.#lastTime = undefined;
    this.#reconcile(true);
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
    if (kind === 'target' || kind === 'source') {
      this.#player = reading.target;
      this.#playerState = reading.state;
      this.#playing = reading.playing;
      this.#reportedStall = false;
      this.#readFailed = false;
      this.#lastTime = undefined;
      this.#reconcile(true);
      return;
    }
    if (kind === 'seek' || kind === 'end') {
      this.#playing = kind !== 'end' && reading.playing;
      this.#reportedStall = false;
      this.#lastTime = undefined;
      this.#reconcile(true);
      return;
    }
    if (kind === 'time') {
      const at = performance.now();
      const previous = this.#lastTime;
      this.#lastTime = {seconds: reading.seconds, at};
      if (previous && Math.abs(reading.seconds - previous.seconds) > (at - previous.at) / 250 + 0.25) {
        this.#playing = reading.playing;
        this.#reconcile(true);
        return;
      }
    }
    const changed = this.#playing !== reading.playing;
    this.#playing = reading.playing;
    if (changed) {
      this.#reportedStall = false;
      this.#readFailed = false;
      this.#lastTime = undefined;
      this.#reconcile(true);
    }
  }

  #reconcile(reset: boolean): void {
    if (reset) {
      this.#stalled = false;
      this.#stop();
      if (this.frozen) this.removeAttribute('frozen');
      this.#sample = undefined;
      this.#heldPeakDbfs = undefined;
      this.#history = [];
    }
    if (this.#stalled) return;
    this.#waiting = false;
    if (this.ownerDocument.hidden) {
      this.#status = 'Paused';
      this.#render();
      return;
    }
    if (!this.#explicitAnalyser && (this.#loading || this.#loadError)) {
      this.#stop();
      this.#status = this.#loading ? 'Loading audio' : this.#loadError!.message;
      this.#render();
      return;
    }
    let analyser: AnalyserNode | undefined;
    try {
      analyser = this.#explicitAnalyser ?? (this.#playing ? this.#player?.analyser : undefined);
      this.#readFailed = false;
    } catch (error) {
      this.#stop();
      this.#status = 'Live analyser unavailable';
      this.#render();
      if (!this.#readFailed) this.#report(error);
      this.#readFailed = true;
      return;
    }
    if (!analyser) {
      this.#stop();
      this.#waiting = this.#playerState !== 'invalid' && this.#playerState !== 'ambiguous' && !this.#playing && (!this.#player || this.#emptySource);
      this.#status = this.#playerState === 'invalid' ? 'Invalid player selector'
        : this.#playerState === 'ambiguous' ? 'Player selector matches multiple elements'
        : this.#playing ? 'Live analyser unavailable'
        : this.#player && !this.#emptySource ? 'Paused' : 'Waiting for playback';
      this.#render();
      return;
    }
    if (this.#analyser === analyser && this.#runner?.running) return;
    this.#stop();
    const revision = ++this.#revision;
    try {
      const runner = createRealtimeAnalyzer(analyser, {intervalMs: 50});
      this.#runner = runner;
      this.#analyser = analyser;
      runner.start((frame) => {
        if (revision !== this.#revision || !this.isConnected) return;
        this.#armStall(revision);
        if (!this.frozen) this.#accept(frame);
      });
      this.#armStall(revision);
      this.#status = 'Live';
      this.#render();
    } catch (error) {
      this.#stop();
      this.#status = 'Live analyser unavailable';
      this.#render();
      this.#report(error);
    }
  }

  #accept(frame: RealtimeFrame): void {
    this.#reportedStall = false;
    const sample = {rmsDbfs: toDbfs(frame.rms), peakDbfs: toDbfs(frame.peak)};
    this.#status = frame.peak <= 1e-6 ? 'No signal' : 'Live';
    this.#sample = sample;
    this.#heldPeakDbfs = Math.max(this.#heldPeakDbfs ?? -Infinity, sample.peakDbfs);
    this.#history.push(sample);
    if (this.#history.length > HISTORY_LENGTH) this.#history.shift();
    this.#render();
    this.dispatchEvent(new CustomEvent<AudioLevelChangeDetail>('webaudio:levelchange', {
      detail: {
        ...sample,
        crestDb: sample.peakDbfs - sample.rmsDbfs,
        heldPeakDbfs: this.#heldPeakDbfs,
        thresholdDbfs: this.thresholdDbfs,
      },
      bubbles: true,
      composed: true,
    }));
  }

  /** The frame says whether the latest sample peak is over the threshold, then the display repaints. */
  #render(): void {
    const frame = this.displayFrame;
    if (frame) {
      const over = String(levelOver(this.displayState()));
      if (frame.dataset.over !== over) frame.dataset.over = over;
    }
    this.repaint();
  }

  #armStall(revision: number): void {
    if (this.#stallTimer) clearTimeout(this.#stallTimer);
    this.#stallTimer = setTimeout(() => {
      if (revision !== this.#revision || !this.isConnected) return;
      this.#stalled = true;
      this.#stop();
      this.#sample = undefined;
      this.#status = 'Live audio unavailable';
      this.#render();
      if (!this.#reportedStall) {
        this.#reportedStall = true;
        this.#report(new Error('Live level frames stopped arriving.'));
      }
      if (!this.ownerDocument.hidden) {
        this.#stallTimer = setTimeout(() => {
          this.#stallTimer = undefined;
          if (this.#stalled && this.isConnected && !this.ownerDocument.hidden) this.#reconcile(true);
        }, STALL_MS);
      }
    }, STALL_MS);
  }

  #stop(): void {
    this.#revision += 1;
    if (this.#stallTimer) clearTimeout(this.#stallTimer);
    this.#stallTimer = undefined;
    this.#runner?.stop();
    this.#runner = undefined;
    this.#analyser = undefined;
  }

  #report(error: unknown): void {
    this.dispatchEvent(new CustomEvent('webaudio:error', {
      detail: {error: error instanceof Error ? error : new Error(String(error))},
      bubbles: true,
      composed: true,
    }));
  }

  #teardown(): void {
    const revision = ++this.#bindingRevision;
    const unbind = this.#unbind;
    this.#unbind = undefined;
    this.#stop();
    unbind?.();
    if (this.#bindingRevision !== revision) return;
    this.#player = undefined;
    this.#sample = undefined;
    this.#heldPeakDbfs = undefined;
    this.#history = [];
  }
}

export function defineAudioLevelAnalyzerElement(tag = 'audio-level'): void {
  defineOnce(tag, AudioLevelAnalyzerElement);
}
