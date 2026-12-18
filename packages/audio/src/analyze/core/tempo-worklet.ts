import {StreamingTempoOnsets, type Pulse} from './tempo-onsets';

export const tempoDefinition = {
  id: 'webmusic.audio.tempo', version: '2',
  audioInputs: [{id: 'input', channels: 2}],
  audioOutputs: [{id: 'silence', channels: 1}],
};

export interface TempoWorkletReport {
  /** Absolute AudioContext frame of the first sample in this contiguous run. */
  originFrame: number;
  /** Frame count and pulse times in seconds are both relative to originFrame. */
  frames: number;
  pulses: Pulse[];
  reset?: boolean;
}

interface TempoScope {
  AudioWorkletProcessor: new () => {port: MessagePort};
  registerProcessor(name: string, implementation: unknown): void;
  readonly sampleRate: number;
  readonly currentFrame: number;
}

// Run the shared FFT front end on consecutive render quanta. Only sparse
// measurements cross the port. Tempo hypotheses stay off the audio thread.
export function registerTempoWorklet(scope = globalThis as unknown as TempoScope) {
  class Processor extends scope.AudioWorkletProcessor {
    private readonly report: TempoWorkletReport = {originFrame: 0, frames: 0, pulses: []};
    private readonly emit = (pulse: Pulse) => { this.report.pulses.push(pulse); };
    private readonly channels: Float32Array[] = [];
    private onsets?: StreamingTempoOnsets;
    private layout = 0;
    private elapsed = 0;
    private closed = false;

    constructor() {
      super();
      this.port.onmessage = ({data}) => {
        if (data?.type === 'close') {
          this.closed = true;
          this.onsets = undefined;
          this.port.close();
        }
      };
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][]) {
      const output = outputs[0][0];
      output.fill(0);
      if (this.closed) return false;
      const input = inputs[0];
      // Ignore any quanta before the microphone is granted and connected.
      // A later temporary disconnection is silence on the same clock.
      const layout = Math.min(2, input.length) || this.layout;
      if (!layout) return true;
      const {report, channels} = this;
      // Anchor the first rendered sample, independent of permission wait,
      // FFT lookahead or message delivery. A gap invalidates pending attacks.
      const start = scope.currentFrame;
      if (!this.onsets || this.layout !== layout || start !== report.originFrame + report.frames) {
        report.reset = this.layout !== 0;
        this.layout = layout;
        this.onsets = new StreamingTempoOnsets(scope.sampleRate, layout, this.emit);
        report.originFrame = start;
        report.frames = this.elapsed = 0;
      }
      if (layout === input.length) this.onsets.push(input);
      else {
        for (let c = 0; c < layout; c++) channels[c] = input[c] ?? output;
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
  scope.registerProcessor(tempoDefinition.id + '@' + tempoDefinition.version, Processor);
}
