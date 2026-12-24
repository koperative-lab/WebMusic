import {StreamingTempoOnsets, type Pulse} from './tempo-onsets';
import {createTempoCalibration, type TempoCalibrationResult} from './tempo-calibration';

export const tempoDefinition = {
  id: 'webmusic.audio.tempo', version: '7',
  audioInputs: [{id: 'input', channels: 2}],
  audioOutputs: [{id: 'probe', channels: 1}],
};

/** A browser that connects another source leaves out some quanta, or gives them other channels. For so long it is the same input. */
const SEAM_SECONDS = .02;

/** Measure the way back to the input. One without channels counts as silent after `patienceSeconds`. */
export interface TempoCalibrationRequest {type: 'calibrate'; id: number; patienceSeconds: number}

export type TempoCalibrationReport = {type: 'calibration'; id: number} & (TempoCalibrationResult | {error: string; interrupted?: boolean});

export interface TempoWorkletReport {
  /** Absolute AudioContext frame of the first sample in this contiguous run. */
  originFrame: number;
  /** Frame count and pulse times in seconds are both relative to originFrame. */
  frames: number;
  pulses: Pulse[];
  reset?: boolean;
}

// What this scope has registered. Kernel's processor kit keeps the same list.
const REGISTRATIONS = Symbol.for('webmusic.processor.registrations');

interface TempoScope {
  AudioWorkletProcessor: new () => {port: MessagePort};
  registerProcessor(name: string, implementation: unknown): void;
  readonly sampleRate: number;
  readonly currentFrame: number;
  [REGISTRATIONS]?: Map<string, string>;
}

// Run the shared FFT front end on consecutive render quanta. Only sparse
// measurements cross the port. Tempo hypotheses stay off the audio thread.
export function registerTempoWorklet(scope = globalThis as unknown as TempoScope) {
  // Two copies of this package in a page, such as its ESM and CJS builds,
  // each load their text into a shared context. One processor serves both.
  const name = tempoDefinition.id + '@' + tempoDefinition.version;
  const registered = scope[REGISTRATIONS] ??= new Map<string, string>();
  if (registered.has(name)) return;
  class Processor extends scope.AudioWorkletProcessor {
    private readonly report: TempoWorkletReport = {originFrame: 0, frames: 0, pulses: []};
    /** How many frames the analysis had got at each gap, and how many of the run had been left out by then. */
    private gaps = [{after: 0, left: 0}];
    private readonly emit = (pulse: Pulse) => {
      // An attack is told of late. A gap since then does not move it.
      const {gaps} = this, at = pulse.time * scope.sampleRate;
      while (gaps.length > 1 && gaps[1].after <= at) gaps.shift();
      this.report.pulses.push({...pulse, time: pulse.time + gaps[0].left / scope.sampleRate});
    };
    private readonly channels: Float32Array[] = [];
    private onsets?: StreamingTempoOnsets;
    private layout = 0;
    /** For how many frames the input has had other channels. */
    private other = 0;
    private elapsed = 0;
    private shown = -1;
    private due = 0;
    private closed = false;
    private calibration?: {
      id: number; render: ReturnType<typeof createTempoCalibration>; layout: number;
      next: number; stable: number; patience: number; started: boolean;
    };

    constructor() {
      super();
      this.port.onmessage = ({data}) => {
        if (this.closed) return;
        if (data?.type === 'close') {
          this.closed = true;
          this.onsets = undefined;
          this.calibration = undefined;
          this.port.close();
        } else if (data?.type === 'calibrate' && Number.isSafeInteger(data.id)) {
          if (this.calibration || scope.sampleRate < 8000) {
            this.reply(data.id, {error: this.calibration ? 'Calibration already running.' : 'Calibration requires at least 8 kHz.'});
            return;
          }
          // Discard the pending onset window. Probe audio must never be
          // classified as a beat or enter the next run's input timeline.
          this.onsets = undefined;
          this.layout = 0;
          this.report.reset = true;
          this.calibration = {
            id: data.id, render: createTempoCalibration(scope.sampleRate), layout: 0,
            next: 0, stable: 0, patience: (data.patienceSeconds || 0) * scope.sampleRate, started: false,
          };
        } else if (data?.type === 'cancelCalibration' && this.calibration?.id === data.id) {
          this.calibration = undefined;
        }
      };
    }

    private reply(id: number, result: TempoCalibrationResult | {error: string; interrupted?: boolean}) {
      this.port.postMessage({type: 'calibration', id, ...result} satisfies TempoCalibrationReport);
    }

    // Chromium does not renew the number of a quantum while the page changes
    // its audio graph, as every note it plays does, and catches up later.
    private frame(length: number) {
      const {currentFrame} = scope, frame = currentFrame === this.shown ? this.due : currentFrame;
      this.shown = currentFrame;
      this.due = frame + length;
      return frame;
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][]) {
      const output = outputs[0][0];
      output.fill(0);
      if (this.closed) return false;
      const input = inputs[0];
      const start = this.frame(output.length);
      const probe = this.calibration;
      if (probe) {
        // Firefox gives a stream no channels while it is silent, which a
        // digital loop is until the first sweep, nor a device that has yet
        // to deliver. Give that some time, then take it for silence.
        const layout = Math.min(2, input.length) || (probe.patience > 0 ? 0 : probe.layout);
        // A newly connected MediaStream can negotiate its channel count
        // over several quanta. Require 120 ms of continuous input first.
        const changed = probe.next !== start || (probe.layout > 0 && layout !== probe.layout);
        if (probe.started && changed) {
          this.calibration = undefined;
          this.reply(probe.id, {interrupted: true, error: 'Input changed during calibration.'});
        } else {
          if (changed) probe.stable = 0;
          probe.layout = layout;
          probe.next = start + output.length;
          if (!layout && probe.patience > 0) {
            probe.patience -= output.length;
            return true;
          }
          if (probe.stable < scope.sampleRate * .12) {
            probe.stable += output.length;
            return true;
          }
          probe.patience = 0;
          probe.started = true;
          const result = probe.render(input, output);
          if (result) {
            this.calibration = undefined;
            this.reply(probe.id, result);
          }
        }
        return true;
      }
      // Ignore any quanta before the microphone is granted and connected.
      // A later temporary disconnection is silence on the same clock.
      let layout = Math.min(2, input.length) || this.layout;
      if (!layout) return true;
      const {report, channels} = this, seam = SEAM_SECONDS * scope.sampleRate;
      const gap = start - report.originFrame - report.frames;
      this.other = layout === this.layout ? 0 : this.other + output.length;
      if (this.onsets && this.other <= seam) layout = this.layout;
      // Anchor the first rendered sample, independent of permission wait,
      // FFT lookahead or message delivery. A longer gap invalidates pending attacks.
      if (!this.onsets || this.layout !== layout || gap < 0 || gap > seam) {
        report.reset = report.reset || this.layout !== 0;
        this.layout = layout;
        this.onsets = new StreamingTempoOnsets(scope.sampleRate, layout, this.emit);
        this.gaps = [{after: 0, left: 0}];
        report.originFrame = start;
        report.frames = this.elapsed = this.other = 0;
      } else if (gap) {
        const {left} = this.gaps[this.gaps.length - 1];
        this.gaps.push({after: report.frames - left, left: left + gap});
        report.frames += gap;
      }
      if (layout === input.length) this.onsets.push(input);
      else {
        for (let c = 0; c < layout; c++) channels[c] = input[c] ?? input[0] ?? output;
        this.onsets.push(channels);
        channels.length = 0;
      }
      report.frames += output.length;
      this.elapsed += output.length;
      if (report.reset || report.pulses.length || this.elapsed >= scope.sampleRate / 30) {
        // postMessage clones synchronously. Reuse the container between reports.
        this.port.postMessage(report);
        report.pulses.length = 0;
        report.reset = false;
        this.elapsed = 0;
      }
      return true;
    }
  }
  scope.registerProcessor(name, Processor);
  registered.set(name, name);
}
