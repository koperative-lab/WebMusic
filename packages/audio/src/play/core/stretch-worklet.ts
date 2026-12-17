import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {BeatGrid, type BeatGridData} from '../../core/time/BeatGrid';
import {stretchPosition, wrapStretchPosition, type StretchAnchor} from './stretch-clock';

export const stretchDefinition = {id: 'webmusic.audio.stretch', version: '1'};

export interface StretchSource {
  sampleRate: number;
  grid?: BeatGridData;
  samples: Float32Array[];
  hits: Uint32Array;
  attacks: Float32Array[];
  width: number;
}

export interface StretchControl {
  anchor: StretchAnchor;
  revision: number;
  reset: boolean;
  preservesPitch: boolean;
}

type Command = StretchSource | StretchControl | 'dispose';

// The processor is a decoded source. Both halves of an overlap can read
// ahead without delaying the output bus or waiting for an input quantum.
export class StretchRenderer {
  private readonly grid?: BeatGrid;
  private readonly step: number;
  private readonly hop: number;
  private readonly window: Float32Array;
  private readonly length: number;
  private control?: StretchControl;
  private pending?: StretchControl;
  private index = 0;
  private outgoing = 0;
  private incoming = 0;
  private lastPassOffset = -1;
  private nextHit = 0;
  private attack = 0;
  private end: number;

  constructor(private readonly source: StretchSource, private readonly rate: number) {
    this.grid = source.grid && new BeatGrid(source.grid);
    this.length = this.end = source.samples[0].length;
    this.step = source.sampleRate / rate;
    this.hop = Math.max(16, Math.min(2048, Math.round(rate * .016)));
    this.window = hannWindow(2 * this.hop);
  }

  update(control: StretchControl) {
    // A command may precede the quantum it describes. Keep rendering
    // the existing overlap up to that frame, even across block boundaries.
    if (!control.reset && this.control?.anchor.playing && control.anchor.time > this.control.anchor.time) {
      this.pending = control;
      return;
    }
    this.apply(control);
  }

  private apply(control: StretchControl) {
    this.pending = undefined;
    if (control.reset || control.preservesPitch !== this.control?.preservesPitch) this.lastPassOffset = -1;
    this.control = control;
    this.end = control.anchor.loop ? Math.max(1, Math.min(this.length, Math.round(control.anchor.loop.end * this.source.sampleRate))) : this.length;
  }

  // Shared WSOLA lag. Bound the work at a grain boundary, even at high
  // sample rates. Compare the first stereo pair, applying its lag to all.
  private score(reference: number, candidate: number): number {
    let dot = 0, energy = 0;
    const channels = this.source.samples;
    const stride = Math.max(1, Math.floor(this.hop * this.step / 48));
    const count = Math.min(this.end - Math.max(reference, candidate), this.hop * this.step);
    for (let c = 0; c < Math.min(2, channels.length); c++) {
      const data = channels[c];
      for (let i = 0; i < count; i += stride) {
        const a = data[reference + i], b = data[candidate + i];
        dot += a * b;
        energy += a * a + b * b;
      }
    }
    return energy ? 2 * dot / energy : 0;
  }

  private match(reference: number, target: number, lower: number): number {
    const ref = Math.round(reference);
    if (Math.abs(reference - target) < .0001) return reference;
    const span = Math.max(1, Math.round(this.hop * this.step));
    if (ref < 0 || ref >= this.end || target + span > this.end) return target;
    const centre = Math.round(target);
    const lo = Math.max(lower, centre - span), hi = Math.min(this.end - span, centre + span);
    let best = centre, score = this.score(ref, centre);
    const step = Math.max(1, Math.floor(span / 96));
    for (let p = lo; p <= hi; p += step) {
      const candidate = this.score(ref, p) - .006 * Math.abs(p - centre) / span;
      if (candidate > score) { best = p; score = candidate; }
    }
    const left = Math.max(lo, best - step), right = Math.min(hi, best + step);
    for (let p = left; p <= right; p++) {
      const candidate = this.score(ref, p) - .006 * Math.abs(p - centre) / span;
      if (candidate > score) { best = p; score = candidate; }
    }
    // Interpolate the correlation peak. Rounding each successive match
    // to a whole source frame would accumulate as a small pitch shift.
    if (best > lo && best < hi) {
      const l = this.score(ref, best - 1), r = this.score(ref, best + 1);
      const curvature = 2 * this.score(ref, best) - l - r;
      if (curvature > 0) {
        const offset = Math.max(-.5, Math.min(.5, .5 * (r - l) / curvature));
        return best + offset + (reference - ref);
      }
    }
    return best;
  }

  private restart(position: number) {
    this.index = 0;
    this.incoming = this.outgoing = position;
    const {hits, width} = this.source;
    let lo = 0, hi = hits.length;
    while (lo < hi) {
      const mid = (hi + lo) >>> 1;
      if (hits[mid] <= position) lo = mid + 1;
      else hi = mid;
    }
    this.nextHit = lo;
    this.attack = lo ? position - hits[lo - 1] : width;
  }

  // Return the ending revision exactly once. Blocks have no assumed size.
  render(output: Float32Array[], frame: number): number | undefined {
    let control = this.control;
    if (!control?.anchor.playing || !output.length) return;
    let {anchor} = control;
    const {preservesPitch} = control;
    const {samples, sampleRate, hits, width, attacks} = this.source;
    const loopStart = anchor.loop ? Math.min(this.end - 1, Math.round(anchor.loop.start * sampleRate)) : -1;
    for (let i = 0; i < output[0].length; i++) {
      const t = (frame + i) / this.rate;
      if (this.pending && t >= this.pending.anchor.time) {
        control = this.pending;
        this.apply(control);
        anchor = control.anchor;
      }
      if (t < anchor.time) continue;
      const unwrapped = stretchPosition(anchor, t, this.grid);
      const p = wrapStretchPosition(unwrapped, anchor.loop) * sampleRate;
      if (!anchor.loop && p >= this.length - 1e-7) {
        if (this.pending) continue;
        this.control = undefined;
        return control.revision;
      }
      // A late slowdown can put the target slightly behind the preceding
      // sample. Only a real loop crossing or explicit reset starts a grain.
      const passOffset = unwrapped * sampleRate - p;
      if (this.lastPassOffset < 0 || passOffset > this.lastPassOffset + 1e-6) this.restart(p);
      this.lastPassOffset = Math.max(0, passOffset);
      if (this.index === this.hop) {
        this.outgoing = this.incoming + this.hop * this.step;
        const lower = loopStart > 0 && p >= loopStart ? loopStart : 0;
        const future = stretchPosition(anchor, t + this.hop / this.rate, this.grid);
        const target = Math.max(lower, p + (future - unwrapped) * sampleRate - this.hop * this.step);
        this.incoming = preservesPitch ? this.match(this.outgoing, target, lower) : p;
        this.index = 0;
      }
      while (this.nextHit < hits.length && hits[this.nextHit] <= p + 1e-6) {
        this.nextHit++;
        this.attack = 0;
      }
      const gain = this.window[this.index];
      // A fractional loop boundary still selects whole PCM frames. Read
      // across the seam inside the loop, including interpolation's neighbour.
      const lower = anchor.loop && p >= anchor.loop.start * sampleRate - 1e-6 ? loopStart : 0;
      const a = Math.max(lower, preservesPitch ? this.outgoing + this.index * this.step : p);
      const b = Math.max(lower, preservesPitch ? this.incoming + this.index * this.step : p);
      const offset = preservesPitch ? this.attack : p - hits[this.nextHit - 1];
      for (let c = 0; c < output.length; c++) {
        const x = sample(samples[c], a, this.end, loopStart);
        const y = sample(samples[c], b, this.end, loopStart);
        let value = x + gain * (y - x);
        if (this.nextHit && offset >= 0 && offset < width) {
          const start = (this.nextHit - 1) * width;
          value += sample(attacks[c], start + offset, start + width);
        }
        output[c][i] = value;
      }
      this.attack += this.step;
      this.index++;
    }
  }
}

function sample(data: Float32Array, p: number, end: number, loopStart = -1): number {
  if (p >= end) {
    if (loopStart < 0) return 0;
    p = loopStart + (p - end) % (end - loopStart);
  }
  const i = Math.floor(p), x = data[i];
  const next = i + 1 < end ? data[i + 1] : loopStart < 0 ? 0 : data[loopStart];
  return x + (p - i) * (next - x);
}

interface StretchScope {
  AudioWorkletProcessor: new () => {port: MessagePort};
  registerProcessor(name: string, implementation: unknown): void;
  readonly sampleRate: number;
  readonly currentFrame: number;
}

// One transferable PCM snapshot per node. The raw port also allows the
// source to stop its own lifetime when its owner releases it.
export function registerStretchWorklet(scope = globalThis as unknown as StretchScope) {
  class Processor extends scope.AudioWorkletProcessor {
    private renderer?: StretchRenderer;
    private disposed = false;
    constructor() {
      super();
      this.port.onmessage = ({data}: MessageEvent<Command>) => {
        if (data === 'dispose') {
          this.renderer = undefined;
          this.disposed = true;
          this.port.close();
        } else if ('samples' in data) {
          this.renderer = new StretchRenderer(data, scope.sampleRate);
          this.port.postMessage('ready');
        } else this.renderer?.update(data);
      };
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const ended = this.renderer?.render(outputs[0], scope.currentFrame);
      if (ended !== undefined) this.port.postMessage(ended);
      return !this.disposed;
    }
  }
  scope.registerProcessor(stretchDefinition.id + '@' + stretchDefinition.version, Processor);
}
