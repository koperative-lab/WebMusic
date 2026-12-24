import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {BeatGrid, type BeatGridData} from '../../core/time/BeatGrid';
import {FormantFilter, onsetWeight, restoreOnset} from './formants';
import {PitchSampler} from './pitch-resample';
import {stretchPosition, wrapStretchPosition, type StretchAnchor} from './stretch-clock';
import {formantRatio, pitchRatio, stretchDefinition} from './stretch-config';

export interface StretchSource {
  sampleRate: number;
  grid?: BeatGridData;
  samples: Float32Array[];
  hits: Uint32Array;
  attacks: Float32Array[];
  /** Preceding silence or low noise floor per hit and channel, in source frames. */
  quietFrames?: Uint32Array;
  width: number;
}

export interface StretchControl {
  anchor: StretchAnchor;
  revision: number;
  reset: boolean;
  preservesPitch: boolean;
  pitchSemitones?: number;
  preservesFormants?: boolean;
  formantSemitones?: number;
  /** Answer with `{received: revision}` once this is taken in: an offline render waits for it. */
  receipt?: boolean;
}

type Command = StretchSource | StretchControl | 'dispose';

/**
 * One of the two overlapping reads. It keeps the range it began with, so a
 * loop that moves meanwhile shapes only the grains that follow.
 */
interface Grain {
  at: number;
  /** The first frame that the read and its filter may use. */
  low: number;
  /** The frame before which it turns round, or goes on from `loop`. */
  high: number;
  /** Where a circular range starts, or −1. */
  loop: number;
}

// The processor is a decoded source. Both halves of an overlap can read
// ahead without delaying the output bus or waiting for an input quantum.
export class StretchRenderer {
  private readonly grid?: BeatGrid;
  private readonly step: number;
  private readonly sampler: PitchSampler;
  private readonly matchChannels: Float32Array[];
  private readonly matchOffsets: Uint32Array;
  private readonly reference: Float32Array;
  private readonly reach: number;
  private readonly formants: FormantFilter;
  private readonly onset: Float32Array;
  private increment: number;
  private targetStep: number;
  private filterMix = 0;
  private ramp = 0;
  private advance = 0;
  private readonly hop: number;
  private readonly window: Float32Array;
  private readonly length: number;
  private control?: StretchControl;
  private pending?: StretchControl;
  private parked?: StretchControl;
  private patience = 0;
  private index = 0;
  private readonly outgoing: Grain = {at: 0, low: 0, high: 0, loop: -1};
  private readonly incoming: Grain = {at: 0, low: 0, high: 0, loop: -1};
  private lastPassOffset = -1;
  private changed = false;
  private position = 0;
  private nextHit = 0;
  private attack = 0;
  private start = 0;
  private end: number;
  private loopStart = -1;
  private finalFrame = Infinity;

  constructor(private readonly source: StretchSource, private readonly rate: number) {
    this.grid = source.grid && new BeatGrid(source.grid);
    this.matchChannels = source.samples.slice(0, 2);
    this.formants = new FormantFilter(source.samples, source.sampleRate, rate);
    this.onset = new Float32Array(source.samples.length);
    this.length = this.end = source.samples[0].length;
    this.increment = this.targetStep = this.step = source.sampleRate / rate;
    // Pitch and speed each top out at 4×. Only irregular grid intervals
    // can drive direct reads faster and need the full filter capacity.
    this.sampler = new PitchSampler(this.grid ? undefined : 4 * this.step);
    // Even the fastest (+24 semitone) two-hop grain should fit a short clip.
    this.hop = Math.max(16, Math.min(Math.round(rate * .016), Math.floor(this.length / (8 * this.step))));
    this.window = hannWindow(2 * this.hop);
    // Stagger the comparison points within their strides. Uniform
    // decimation can miss an entire tone when its period divides the stride.
    const span = Math.ceil(this.hop * this.step);
    const stride = Math.max(1, Math.floor(span / 48));
    this.matchOffsets = Uint32Array.from({length: Math.ceil(span / stride)},
      (_, i) => Math.min(span - 1, i * stride + i % stride));
    this.reference = new Float32Array(2 * this.matchOffsets.length);
    // The lowest note of a piano repeats every 36.4 ms. Only a search over a
    // whole cycle finds its phase again, however long the overlap is.
    this.reach = Math.ceil(source.sampleRate * .0185);
  }

  update(control: StretchControl) {
    this.parked = undefined;
    // A Session parks its members when it changes its speed or loop, and
    // anchors them again a moment later. A block that is rendered in between
    // plays on. It falls silent if the new anchor stays away.
    if (!control.reset && !control.anchor.playing && this.control?.anchor.playing) {
      this.parked = control;
      this.patience = Math.round(this.rate * .02);
      return;
    }
    // A command may precede the quantum it describes. Keep rendering
    // the existing overlap up to that frame, even across block boundaries.
    if (!control.reset && control.anchor.playing && this.control?.anchor.playing && control.anchor.time > this.control.anchor.time) {
      this.pending = control;
      return;
    }
    this.apply(control);
  }

  private apply(control: StretchControl) {
    this.pending = undefined;
    if (control.reset || control.preservesPitch !== this.control?.preservesPitch) this.lastPassOffset = -1;
    this.changed = true;
    const pitch = control.preservesPitch ? pitchRatio(control.pitchSemitones ?? 0) : 1;
    const envelope = control.preservesPitch
      ? (control.preservesFormants ? 1 : pitch) * formantRatio(control.formantSemitones ?? 0)
      : 1;
    this.formants.configure(pitch, envelope, this.lastPassOffset < 0);
    const target = this.step * pitch;
    if (this.lastPassOffset < 0) {
      this.increment = target;
      this.filterMix = this.step === 1 && target === 1 ? 0 : 1;
      this.ramp = 0;
    } else if (target !== this.targetStep) {
      this.ramp = Math.max(1, Math.round(this.rate * .004));
    }
    this.targetStep = target;
    this.control = control;
    const {anchor} = control;
    const {sampleRate} = this.source;
    this.end = anchor.loop ? Math.max(1, Math.min(this.length, Math.round(anchor.loop.end * sampleRate))) : this.length;
    // Fold on the complete mapped interval. Only a loop entirely inside
    // the clip may read across its seam. Other passes have silent margins.
    this.loopStart = anchor.loop && anchor.loop.start >= 0 && anchor.loop.end <= this.length / sampleRate
      ? Math.min(this.end - 1, Math.round(anchor.loop.start * sampleRate)) : -1;
    // An attack in the final partial step has no following output frame.
    // Compute its last playable position once on the transport's own axis.
    const until = Math.min(this.length / sampleRate, anchor.loop?.end ?? Infinity);
    const delta = anchor.rate / this.rate;
    this.finalFrame = (this.grid && !anchor.session
      ? this.grid.beatToSeconds(this.grid.secondsToBeat(until) - delta / this.grid.secondsPerBeat())
      : until - delta) * sampleRate;
  }

  // Rank channels once per overlap by local AC energy. A silent front
  // pair or a DC offset must not steer the shared WSOLA lag. Keep the
  // expensive candidate search bounded to two channels for any layout.
  private selectMatchChannels(reference: number) {
    const channels = this.source.samples;
    if (channels.length <= 2) return;
    let first = 0, second = 0;
    let high = 0, low = 0;
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c];
      let sum = 0, squares = 0, count = 0;
      for (let i = 0; i < this.matchOffsets.length; i++) {
        const at = reference + this.matchOffsets[i];
        if (at >= this.end) break;
        const x = data[at];
        sum += x;
        squares += x * x;
        count++;
      }
      const energy = count * squares - sum * sum;
      if (energy > high) {
        second = first;
        low = high;
        first = c;
        high = energy;
      } else if (energy > low) {
        second = c;
        low = energy;
      }
    }
    this.matchChannels[0] = channels[first];
    this.matchChannels[1] = channels[low ? second : first];
  }

  // Keep the points of the running read together. Hundreds of candidates are
  // compared with them for each grain.
  private listen(from: number) {
    const {matchChannels, matchOffsets, reference} = this, points = matchOffsets.length;
    let energy = 0;
    for (let c = 0; c < matchChannels.length; c++) {
      for (let i = 0; i < points; i++) {
        const at = from + matchOffsets[i];
        const x = at < this.end ? matchChannels[c][at] : 0;
        reference[c * points + i] = x;
        energy += x * x;
      }
    }
    return energy;
  }

  private score(candidate: number, count: number, energy: number): number {
    let dot = 0, own = 0;
    const {matchChannels, matchOffsets, reference} = this, points = matchOffsets.length;
    for (let c = 0; c < matchChannels.length; c++) {
      const data = matchChannels[c], first = c * points;
      for (let i = 0; i < count; i++) {
        const x = data[candidate + matchOffsets[i]];
        dot += reference[first + i] * x;
        own += x * x;
      }
    }
    return energy ? 2 * dot / (energy + own) : 0;
  }

  private match(reference: number, target: number, lower: number, upper: number): number {
    const ref = Math.round(reference);
    // A straight read can use a partial last grain unchanged. Otherwise
    // both halves of the matched grain must fit before the end of the clip.
    if (Math.abs(reference - target) < .0001) return reference;
    target = Math.min(upper, target);
    const {reach, matchOffsets} = this, span = Math.max(1, Math.round(this.hop * this.step));
    if (ref < 0 || ref >= this.end || target + span > this.end) return target;
    this.selectMatchChannels(ref);
    // A running read near the end has fewer points to compare.
    let count = matchOffsets.length;
    while (count > 1 && ref + matchOffsets[count - 1] >= this.end) count--;
    const energy = this.listen(ref);
    const centre = Math.round(target), last = Math.min(upper, this.end - span);
    // Where a boundary cuts the search short, look further on its other side.
    let hi = Math.min(last, Math.max(centre, lower + reach) + reach);
    const lo = Math.max(lower, Math.min(centre, hi - reach) - reach);
    hi = Math.max(lo, hi);
    // Among equally good cycles take the one nearest the transport.
    const near = .006 / span;
    let best = centre, score = this.score(centre, count, energy);
    const step = Math.max(1, Math.floor(span / 96));
    for (let p = lo; p <= hi; p += step) {
      const candidate = this.score(p, count, energy) - near * Math.abs(p - centre);
      if (candidate > score) { best = p; score = candidate; }
    }
    // Within that cycle only the waveform counts.
    const left = Math.max(lo, best - step), right = Math.min(hi, best + step);
    score = this.score(best, count, energy);
    for (let p = left; p <= right; p++) {
      const candidate = this.score(p, count, energy);
      if (candidate > score) { best = p; score = candidate; }
    }
    // Interpolate the correlation peak. Rounding each successive match
    // to a whole source frame would accumulate as a small pitch shift.
    if (best > lo && best < hi) {
      const l = this.score(best - 1, count, energy), r = this.score(best + 1, count, energy);
      const curvature = 2 * score - l - r;
      if (curvature > 0) {
        const offset = Math.max(-.5, Math.min(.5, .5 * (r - l) / curvature));
        return best + offset + (reference - ref);
      }
    }
    return best;
  }

  private range(grain: Grain, at: number, low: number) {
    grain.at = at;
    grain.low = low;
    grain.high = this.end;
    grain.loop = this.loopStart;
  }

  private restart(position: number, low: number) {
    this.advance = 0;
    this.index = 0;
    this.range(this.outgoing, position, low);
    this.range(this.incoming, position, low);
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

  // Crossfade the anti-alias filter as well as ramping the read speed.
  // Crossing unison mid-slide must not switch filters for one frame.
  private read(data: Float32Array, p: number, start: number, end: number, loopStart = -1) {
    if (!this.filterMix) {
      // Preserve exact integer reads. Near a cut there is no complete
      // sinc window, so retain the boundary-safe interpolation.
      if (p >= start + 10 && p < end - 10 && Math.abs(p - Math.round(p)) > 1e-6) {
        return this.sampler.fractional(data, p, start, end);
      }
      return sample(data, p, end, loopStart);
    }
    const filtered = this.sampler.read(data, p, this.increment, start, end, loopStart);
    if (this.filterMix === 1) return filtered;
    const raw = sample(data, p, end, loopStart);
    return raw + this.filterMix * (filtered - raw);
  }

  // Where a read stands. A seek has no earlier match for its first grain, and
  // a short tail can end before the overlap does. Reflect it at the boundary
  // rather than cutting it to silence.
  private stand(grain: Grain) {
    const position = Math.max(grain.low, grain.at + this.advance);
    return grain.loop < 0 ? reflectTail(position, grain.low, grain.high - 1) : position;
  }

  // Return the ending revision exactly once. Blocks have no assumed size.
  render(output: Float32Array[], frame: number): number | undefined {
    if (this.parked && output.length && (this.patience -= output[0].length) < 0) this.apply(this.parked);
    let control = this.control;
    if (!control?.anchor.playing || !output.length) {
      // Adjacent rate invalidation and re-arm messages can keep their
      // overlap. A real gap between them must start a new grain.
      this.lastPassOffset = -1;
      return;
    }
    let {anchor} = control;
    const {samples, sampleRate, hits, width, attacks, quietFrames} = this.source;
    const grid = anchor.session ? undefined : this.grid;
    // Allow for rounding a future start (e.g. 0.1 + 0.2) and subtracting
    // large context timestamps. Keep the tolerance far below a sample.
    const timeEpsilon = Math.max(1e-7, 4 * Number.EPSILON * frame) / this.rate;
    const frameEpsilon = Math.max(1e-7, timeEpsilon * sampleRate * anchor.rate);
    for (let i = 0; i < output[0].length; i++) {
      const t = (frame + i) / this.rate;
      if (this.pending && t + timeEpsilon >= this.pending.anchor.time) {
        control = this.pending;
        this.apply(control);
        anchor = control.anchor;
      }
      if (t + timeEpsilon < anchor.time) continue;
      const {preservesPitch} = control, {loopStart} = this;
      const unwrapped = stretchPosition(anchor, t, grid);
      const position = wrapStretchPosition(unwrapped, anchor.loop) * sampleRate;
      const p = Math.abs(position) < frameEpsilon ? 0 : position;
      if (p < 0 || (anchor.loop && (anchor.loop.end <= 0 || p >= this.length - frameEpsilon))) {
        if (this.lastPassOffset >= 0) {
          this.lastPassOffset = -1;
          this.apply(control);
        }
        continue;
      }
      if (p >= this.length - frameEpsilon) {
        if (this.pending) continue;
        this.control = undefined;
        return control.revision;
      }
      // A late slowdown can put the target slightly behind the preceding
      // sample. Only a real loop crossing or explicit reset starts a grain.
      const passOffset = unwrapped * sampleRate - p;
      // The same pass can differ by a few ulps after converting unwrapped
      // seconds to source frames. Allow for both clocks' precision, including
      // when a new anchor retains a large number of completed passes.
      const tolerance = Math.max(1e-6, frameEpsilon, 8 * Number.EPSILON * passOffset);
      const inLoop = anchor.loop && p >= anchor.loop.start * sampleRate - tolerance;
      // A new loop counts its passes anew. The sound goes on as long as the
      // playhead does, give or take the time that the message took.
      if (this.changed && this.lastPassOffset >= 0) {
        this.lastPassOffset = Math.abs(p - this.position) < .05 * sampleRate ? passOffset : -1;
      }
      this.changed = false;
      this.position = p;
      if (this.lastPassOffset < 0 || passOffset > this.lastPassOffset + tolerance) {
        // A seek may land partway into an attack. Do not borrow samples
        // before it for the first pass. Subsequent passes use the whole loop.
        this.start = this.lastPassOffset < 0 ? Math.min(this.end - 1, Math.floor(p + tolerance)) : Math.max(0, loopStart);
        this.restart(p, inLoop ? Math.max(this.start, loopStart) : this.start);
      }
      this.lastPassOffset = Math.max(0, passOffset);
      const lower = inLoop ? Math.max(this.start, loopStart) : this.start;
      if (this.index === this.hop) {
        // Integrate both reads through a retune. Only the grain centre
        // follows the transport, independent of the local waveform speed.
        Object.assign(this.outgoing, this.incoming);
        this.outgoing.at += this.advance;
        this.advance = 0;
        const future = stretchPosition(anchor, t + this.hop / this.rate, grid);
        const centre = p + (future - unwrapped) * sampleRate;
        const upper = anchor.loop ? this.end : Math.max(lower, Math.floor(this.end - 2 * this.hop * this.targetStep));
        const target = Math.max(lower, centre - this.hop * this.targetStep);
        this.range(this.incoming, preservesPitch ? this.match(this.outgoing.at, target, lower, upper) : p, lower);
        this.index = 0;
      }
      let through = p + tolerance;
      if (preservesPitch && p + 1 >= this.finalFrame && this.nextHit < hits.length && hits[this.nextHit] < this.end) {
        // Let the clock's own loop rounding decide if this is the final
        // playable sample. Only project ahead for a pending terminal hit.
        const next = stretchPosition(anchor, (frame + i + 1) / this.rate, grid);
        const local = wrapStretchPosition(next, anchor.loop) * sampleRate;
        if (local >= this.length - frameEpsilon || next * sampleRate - local > passOffset + tolerance) {
          through = this.end - 1;
        }
      }
      while (this.nextHit < hits.length && hits[this.nextHit] <= through) {
        this.nextHit++;
        this.attack = 0;
      }
      const gain = this.window[this.index];
      // A fractional loop boundary still selects whole PCM frames. Read
      // across the seam inside the loop, including interpolation's neighbour.
      const {outgoing, incoming} = this;
      if (!preservesPitch) {
        this.range(outgoing, p, lower);
        this.range(incoming, p, lower);
        this.advance = 0;
      }
      const a = preservesPitch ? this.stand(outgoing) : Math.max(lower, p);
      const b = preservesPitch ? this.stand(incoming) : a;
      // Residuals advance at pitch speed and may cross the end of a loop
      // well before the transport. Bound both the read and its filter taps
      // to the intersection of the packed grain and the playable range.
      const hit = this.nextHit ? hits[this.nextHit - 1] : 0;
      const offset = preservesPitch ? this.attack : Math.max(0, p - hit);
      const active = this.nextHit && offset < width && Math.round(hit + offset) >= lower && hit + offset < this.end;
      // Keep the isolated onset out of the resonant filter's history.
      const protect = active && this.formants.active ? onsetWeight(offset / sampleRate) : 0;
      // Direct reads follow the transport itself, including its local
      // BeatGrid slope. Use unwrapped seconds so a loop seam cannot look
      // like a huge backwards read. The pitch control is dormant here.
      if (!preservesPitch) {
        this.increment = grid
          ? (stretchPosition(anchor, t + 1 / this.rate, grid) - unwrapped) * sampleRate
          : this.step * anchor.rate;
        this.filterMix = Math.abs(this.increment - 1) < 1e-6 ? 0 : 1;
      }
      // A stretched loop can contain a fractional number of periods,
      // including a tempo-only change at the original sample rate.
      // Blend into a read aligned with the seam, leaving the restart and
      // attack times on the original beat grid.
      let seamMix = 0, seam = 0;
      if (preservesPitch && anchor.loop && loopStart >= 0 && inLoop) {
        const remaining = grid
          ? (grid.secondsToBeat(anchor.loop.end) - grid.secondsToBeat(p / sampleRate)) * grid.secondsPerBeat()
          : anchor.loop.end - p / sampleRate;
        const frames = Math.max(0, remaining * this.rate / anchor.rate);
        const span = this.end - loopStart;
        const fade = Math.min(this.rate * .004, span / (2 * this.increment));
        if (frames < fade) {
          seam = this.end - frames * this.increment;
          seamMix = 1 - frames / fade;
        }
      }
      for (let c = 0; c < output.length; c++) {
        const x = this.read(samples[c], a, outgoing.low, outgoing.high, outgoing.loop);
        const y = a === b ? x : this.read(samples[c], b, incoming.low, incoming.high, incoming.loop);
        let value = x + gain * (y - x);
        if (seamMix) value += seamMix * (this.read(samples[c], seam, lower, this.end, loopStart) - value);
        // An upward shift can read past a future attack into the sustained
        // note. Keep the preceding rest on the transport clock. A short
        // fade at either edge avoids switching an active grain abruptly.
        if (preservesPitch && quietFrames) {
          const slot = this.nextHit * samples.length + c;
          const fade = width / 20;
          if (this.nextHit < hits.length && hits[this.nextHit] < this.end && quietFrames[slot]) {
            const next = hits[this.nextHit], rest = next - quietFrames[slot];
            if (p >= rest) {
              // Preserve low background noise on the transport clock. Bound
              // even the anti-alias taps to the quiet part before the hit.
              let bed = 0;
              if (lower < next) {
                const step = grid
                  ? (stretchPosition(anchor, t + 1 / this.rate, grid) - unwrapped) * sampleRate
                  : this.step * anchor.rate;
                bed = step <= 1 + 1e-6
                  ? sample(samples[c], Math.max(lower, p), next)
                  : this.sampler.read(samples[c], p, step, Math.max(lower, rest), next);
                if (Math.abs(bed) < 1e-12) bed = 0;
              }
              value = rest && p < rest + fade ? value + (bed - value) * ((p - rest) / fade) : bed;
            }
          }
          // The first half of an isolated residual already contains the
          // entire onset. Reintroduce the bed just before its release.
          if (active && offset < width / 2 && quietFrames[slot - samples.length]) {
            value *= Math.max(0, 1 - (width / 2 - offset) / fade);
          }
        }
        if (active) {
          const packed = (this.nextHit - 1) * width;
          const from = packed + Math.max(0, lower - hit);
          const until = packed + Math.min(width, this.end - hit);
          const residual = this.read(attacks[c], Math.max(from, packed + offset), from, until);
          if (protect) this.onset[c] = residual * protect;
          value += residual * (1 - protect);
        }
        output[c][i] = value;
      }
      const lookahead = this.formants.lookaheadFrames;
      let centre = p;
      if (lookahead) {
        const future = stretchPosition(anchor, (frame + i + lookahead) / this.rate, grid);
        centre = loopStart < 0
          ? p + (future - unwrapped) * sampleRate
          : wrapStretchPosition(future, anchor.loop) * sampleRate;
      }
      this.formants.process(output, i, centre, lower, this.end, loopStart);
      if (protect) restoreOnset(output, i, this.onset);
      this.attack += this.increment;
      this.advance += this.increment;
      if (this.ramp) {
        const mix = this.step === 1 && this.targetStep === 1 ? 0 : 1;
        this.filterMix += (mix - this.filterMix) / this.ramp;
        this.increment += (this.targetStep - this.increment) / this.ramp;
        if (--this.ramp === 0) this.increment = this.targetStep;
      }
      this.index++;
    }
  }
}

function reflectTail(position: number, start: number, last: number) {
  if (position <= last) return position;
  const span = last - start;
  return span ? last - Math.abs(span - (position - start) % (2 * span)) : last;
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
  // A page and a component it hosts can each carry a copy of this package. A
  // name registers once per audio context, for good, and its version covers
  // the messages, so the class already there serves both copies. The list is
  // the one that Kernel's processor kit keeps on the scope.
  const name = stretchDefinition.id + '@' + stretchDefinition.version;
  const lists = scope as unknown as Record<symbol, Map<string, string> | undefined>;
  const registered = lists[Symbol.for('webmusic.processor.registrations')] ??= new Map();
  if (registered.has(name)) return;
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
        } else {
          try { this.renderer?.update(data); } finally { if (data.receipt) this.port.postMessage({received: data.revision}); }
        }
      };
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const ended = this.renderer?.render(outputs[0], scope.currentFrame);
      if (ended !== undefined) this.port.postMessage(ended);
      return !this.disposed;
    }
  }
  scope.registerProcessor(name, Processor);
  registered.set(name, name);
}
