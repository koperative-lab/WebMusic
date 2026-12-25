import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {BeatGrid, type BeatGridData} from '../../core/time/BeatGrid';
import {FormantFilter, onsetWeight, restoreOnset} from './formants';
import {PitchSampler} from './pitch-resample';
import {stretchPosition, stretchTime, wrapStretchPosition, type StretchAnchor} from './stretch-clock';
import {formantRatio, pitchRatio, stretchDefinition} from './stretch-config';
import {fold, GrainMatch, joins, reflect, type Grain} from './stretch-grains';

/** PCM whose attacks are kept apart, so that each sounds once and on time at any speed. */
export interface StretchSource {
  sampleRate: number;
  grid?: BeatGridData;
  /** The background. The sound before an attack goes on underneath it, or turns back at it. */
  samples: Float32Array[];
  /** The first source frame of each attack. */
  hits: Uint32Array;
  /** The recorded `width` frames from each attack on, packed per channel, with `margin` more on either side. */
  attacks: Float32Array[];
  /** Bits of the channels that have an attack. */
  masks: Uint32Array;
  /** How many frames of an attack sound alone, to just after its last onset. */
  cores: Uint32Array;
  /** The period of the sound that goes on underneath an attack, or 0 if the attack replaces it. */
  lags: Uint32Array;
  /** Preceding silence or low noise floor per hit and channel, in source frames. */
  quietFrames?: Uint32Array;
  width: number;
  margin: number;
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

/** The attack that a channel plays. */
interface Voice {
  hit: number;
  /** Its position, from the first frame of the attack. */
  at: number;
  /** The frames of the recording that it may use. */
  low: number;
  high: number;
}

/** A direct read, which follows the transport at its speed. */
interface Direct extends Grain {
  /** Source frames per output frame. */
  step: number;
}

const grain = (at = 0): Grain => ({at, low: 0, high: 0, loop: -1});

// The processor is a decoded source. All its reads can look ahead without
// delaying the output bus or waiting for an input quantum.
//
// Grains of the background overlap, and each finds the phase of the last one
// near the transport. An attack is a read of the recording that starts on its
// own output frame, in the channels that have it. Until that frame no grain
// may play what follows the attack, and after it none plays the onset again.
// Reads keep the range they began with, so a loop that moves meanwhile shapes
// only those that follow.
export class StretchRenderer {
  private readonly grid?: BeatGrid;
  private readonly length: number;
  private readonly half: number;
  /** How each attack is packed: its frames before the first one, and all of them. */
  private readonly margin: number;
  private readonly stride: number;
  /** The bits of all channels. */
  private readonly every: number;
  private readonly formants: FormantFilter;
  private readonly onset: Float32Array;

  /** Source frames per output frame at the original pitch, and those of the grains now and at the end of a glide. */
  private readonly step: number;
  private increment: number;
  private targetStep: number;
  private ramp = 0;
  /** How many output frames a new pitch takes. */
  private readonly glide: number;
  private readonly sampler: PitchSampler;
  private filterMix = 0;

  private control?: StretchControl;
  private pending?: StretchControl;
  private parked?: StretchControl;
  private patience = 0;
  private changed = false;
  private anchored = false;
  private relooped = false;
  /** How many source seconds the sound has gone since the time of that command. */
  private gone = 0;
  /** The output frame, and where the transport stands: in all, in this pass, and what earlier passes add. */
  private now = 0;
  private unwrapped = 0;
  private position = 0;
  private pass = -1;
  /** The first frame that this pass may use, and that a grain may use now. */
  private start = 0;
  private lower = 0;
  private end: number;
  private loopStart = -1;
  /** The first frame of the loop on which the background has all of the recorded sound. */
  private whole = -1;
  /** Whether grains may read across the end of the loop into its start. */
  private seamless = false;
  /** Whether the output is the recording at the transport's own position. */
  private straight = false;
  /** Frames for which a former sound is still heard: the direct read in `former`, or the grains if that stands before 0. */
  private parting = 0;
  private readonly former: Direct = {...grain(-1), step: 0};
  /** The direct read, before 0 if the grains came last, and how far it still is from the transport. */
  private readonly onward: Direct = {...grain(-1), step: 0};
  private lag = 0;
  /** Whether the grains start where a direct read has got to. */
  private resumes = false;

  private readonly hop: number;
  private readonly shortest: number;
  private readonly window: Float32Array;
  private readonly match: GrainMatch;
  private readonly outgoing = grain();
  private readonly incoming = grain();
  /** Source frames since the last grain began, and output frames to the end of the overlap. */
  private advance = 0;
  private left = 0;
  private pace = 0;
  private spliced = 0;

  /** The next attack of this pass, and the one that a loop opens with. */
  private nextHit = 0;
  private opening = -1;
  /** The attack to come, the read that it begins with, and whether a wrap precedes it. */
  private hit = -1;
  private readonly entry = grain();
  private ahead = false;
  /** Whether a command has led past it. The sound has begun to lead into it, so it still comes. */
  private bygone = false;
  /** Whether the loop starts with it, within a quarter of a millisecond. */
  private opens = false;
  /** Whether it silences the background, or adds to it. */
  private replaces = false;
  /** Its output frame, and the length of the fade towards it. */
  private due = Infinity;
  private lead = 0;
  /** When the last attack began, and which one it is. */
  private struck = 0;
  private last = -1;
  /** From here on the background has all of the last attack's sound, and from `floor` on none of its onset. */
  private clear = 0;
  private floor = 0;
  /** Bits of the channels with an attack, and of those where it adds to the background or fades into it. */
  private readonly voices: Voice[];
  private sounding = 0;
  private layered = 0;
  private fading = 0;

  constructor(private readonly source: StretchSource, private readonly rate: number) {
    const {samples, sampleRate, width, margin} = source, channels = samples.length;
    this.grid = source.grid && new BeatGrid(source.grid);
    this.length = this.end = samples[0].length;
    this.half = Math.floor(width / 2);
    this.margin = margin;
    this.stride = width + 2 * margin;
    this.every = channels < 32 ? (1 << channels) - 1 : -1;
    this.voices = samples.map(() => ({hit: 0, at: 0, low: 0, high: 0}));
    this.formants = new FormantFilter(samples, sampleRate, rate);
    this.onset = new Float32Array(channels);
    this.increment = this.targetStep = this.step = sampleRate / rate;
    this.glide = Math.max(1, Math.round(rate * .004));
    // Pitch and speed each top out at 4×. Only irregular grid intervals
    // can drive direct reads faster and need the full filter capacity.
    this.sampler = new PitchSampler(this.grid ? undefined : 4 * this.step);
    // Even the fastest (+24 semitone) two-hop grain should fit a short clip.
    this.hop = Math.max(16, Math.min(Math.round(rate * .016), Math.floor(this.length / (8 * this.step))));
    this.shortest = Math.min(this.hop, Math.round(rate * .002));
    this.window = hannWindow(2 * this.hop);
    this.match = new GrainMatch(samples, sampleRate, this.hop, this.step);
  }

  update(control: StretchControl) {
    this.parked = undefined;
    // A Session parks its members when it changes its speed or loop, and
    // anchors them again a moment later. The sound goes on in between. It
    // falls silent if the new anchor stays away for a tenth of a second.
    if (!control.reset && !control.anchor.playing && this.control?.anchor.playing && this.pass >= 0) {
      this.pending = undefined;
      this.parked = control;
      this.patience = Math.round(this.rate * .1);
      return;
    }
    // A command may precede the quantum it describes. Keep rendering
    // the existing overlap up to that frame, even across block boundaries.
    // One that comes while a former sound fades out waits until it is gone.
    if (!control.reset && control.anchor.playing && this.control?.anchor.playing
      && (this.parting || control.anchor.time > this.control.anchor.time)) {
      this.pending = control;
      return;
    }
    this.pending = undefined;
    this.apply(control);
  }

  private apply(control: StretchControl) {
    const former = this.control, kept = former?.preservesPitch, {preservesPitch, anchor: {loop, time, position, rate}} = control;
    const starts = control.reset || this.pass < 0;
    if (former && !starts) {
      const {anchor} = former;
      this.gone = (this.changed ? this.gone + anchor.position : this.unwrapped) - stretchPosition(anchor, time, this.warp);
      this.anchored ||= time !== anchor.time || position !== anchor.position || rate !== anchor.rate;
    }
    this.changed = true;
    if (starts) {
      this.pass = this.onward.at = -1;
      this.parting = 0;
      this.resumes = false;
    } else if (kept !== preservesPitch) this.turn(preservesPitch);
    const pitch = preservesPitch ? pitchRatio(control.pitchSemitones ?? 0) : 1;
    const envelope = preservesPitch ? (control.preservesFormants ? 1 : pitch) * formantRatio(control.formantSemitones ?? 0) : 1;
    this.formants.configure(pitch, envelope, starts);
    const target = this.step * pitch;
    if (starts || this.resumes) {
      this.increment = target;
      this.filterMix = this.step === 1 && target === 1 ? 0 : 1;
      this.ramp = 0;
    } else if (preservesPitch && (!kept || target !== this.targetStep)) {
      this.ramp = this.glide;
    }
    this.targetStep = target;
    this.control = control;

    const {source: {sampleRate, hits, width}, end, loopStart} = this;
    this.end = loop ? Math.max(1, Math.min(this.length, Math.round(loop.end * sampleRate))) : this.length;
    // Fold on the complete mapped interval. Only a loop entirely inside
    // the clip may read across its seam. Other passes have silent margins.
    this.loopStart = loop && loop.start >= 0 && loop.end <= this.length / sampleRate
      ? Math.min(this.end - 1, Math.round(loop.start * sampleRate)) : -1;
    this.relooped ||= end !== this.end || loopStart !== this.loopStart;
    // A loop too short for grains of its own repeats as it does at native speed.
    this.seamless = this.loopStart >= 0
      && (this.end - this.loopStart < 3 * this.shortest * target || this.fits(this.loopStart, this.end));
    this.opening = -1;
    this.whole = this.loopStart;
    if (this.loopStart < 0) return;
    // A loop that starts within an attack opens with the rest of it. That would
    // click in every pass where its ends do not fit together. Then the grains
    // go round to where the background is whole again, if the loop goes on for
    // long enough there. Only an attack that it starts on comes all the same.
    const next = this.after(this.loopStart), first = next ? hits[next - 1] : 0, clear = next ? first + this.gap(next - 1) : 0;
    if (this.loopStart < clear) {
      if (this.seamless || this.loopStart < first + width / 20 || this.end - clear < 3 * this.shortest * target) {
        this.opening = next - 1;
        return;
      }
      this.whole = clear;
    }
    if (next < hits.length && hits[next] < this.end) this.opening = next;
  }

  // Change between the grains and a direct read. The grains go on for a moment
  // while a direct read begins, and start again where it has got to.
  private turn(preservesPitch: boolean) {
    const {resumes} = this;
    this.resumes = preservesPitch;
    if (preservesPitch || resumes) return;
    this.parting = 2 * this.glide;
    this.former.at = this.onward.at = -1;
    this.part(this.outgoing, this.advance);
    this.part(this.incoming, this.advance);
  }

  // The sound of a direct read goes on for a moment while another one begins.
  private cross() {
    this.parting = 2 * this.glide;
    this.part(Object.assign(this.former, this.onward));
  }

  // Let a read fade out. Where the ends of its loop do not join up, it turns
  // round at the last frame from now on: a sound that goes adds no seam. Only a
  // loop that is too short for grains goes on as it is.
  private part(read: Grain, advance = 0) {
    const {low, high, loop} = read;
    if (loop < 0 || this.seamless && loop === this.loopStart && high === this.end || this.fits(loop, high)) return;
    const at = fold(read, read.at + advance);
    this.range(read, at - advance, at < low ? loop : low, high, -1);
  }

  // Whether the ends of a loop fit together, both in the recording and in the
  // background, which goes on differently under an attack.
  private fits(start: number, end: number) {
    const {source: {samples, attacks, hits, width}, margin} = this;
    return joins(samples.length, (c, at) => samples[c][at], start, end) && joins(samples.length, (c, at) => {
      const next = this.after(at), hit = next < hits.length && at >= hits[next] - margin && this.mask(next) >>> c & 1 ? next : next - 1;
      return hit >= 0 && at < hits[hit] + width && this.mask(hit) >>> c & 1 ? attacks[c][this.base(hit) + at - hits[hit]] : samples[c][at];
    }, start, end);
  }

  // Session positions already map to source seconds.
  private get warp() { return this.control!.anchor.session ? undefined : this.grid; }

  // Allow for rounding a future start (e.g. 0.1 + 0.2) and subtracting
  // large context timestamps. The same pass can also differ by a few ulps
  // after converting unwrapped seconds to source frames. All of this stays
  // far below a sample.
  private tolerance(frame: number, pass: number) {
    const time = Math.max(1e-7, 4 * Number.EPSILON * frame) / this.rate;
    return Math.max(1e-6, time * this.source.sampleRate * this.control!.anchor.rate, 8 * Number.EPSILON * pass);
  }

  // Whether the transport has got to a position of a pass by an output frame.
  // An attack in the final partial step of a pass has no following frame, so
  // it is taken into the last one.
  private reached(frame: number, at: number, pass: number) {
    const {anchor} = this.control!, {sampleRate} = this.source;
    const now = stretchPosition(anchor, frame / this.rate, this.warp);
    const p = wrapStretchPosition(now, anchor.loop) * sampleRate, offset = now * sampleRate - p;
    const tolerance = this.tolerance(frame, offset);
    if (Math.abs(offset - pass) > tolerance) return offset > pass;
    if (p + tolerance >= at) return true;
    const next = stretchPosition(anchor, (frame + 1) / this.rate, this.warp);
    const q = wrapStretchPosition(next, anchor.loop) * sampleRate;
    return q >= this.length - tolerance || next * sampleRate - q > offset + tolerance;
  }

  // The first output frame, from `frame` on, on which that is so. The rounding
  // of the clock itself decides between neighbours.
  private arrival(at: number, pass: number, frame: number) {
    const time = stretchTime(this.control!.anchor, (pass + at) / this.source.sampleRate, this.warp);
    const due = Math.max(frame, Math.ceil(time * this.rate - 1e-6));
    if (due > frame && this.reached(due - 1, at, pass)) return due - 1;
    return this.reached(due, at, pass) ? due : due + 1;
  }

  // The source frames that the transport covers in the next output frames.
  private travel(frames: number) {
    const {anchor} = this.control!;
    if (!this.warp) return frames * this.step * anchor.rate;
    return (stretchPosition(anchor, (this.now + frames) / this.rate, this.warp) - this.unwrapped) * this.source.sampleRate;
  }

  // Whether a read that starts at the transport stays with it. A loop whose
  // seam clicks is repeated like that at its own speed and pitch alone.
  private keeps(frames: number) {
    return (this.loopStart < 0 || this.seamless || this.targetStep === this.step)
      && Math.abs(this.travel(frames) - frames * this.targetStep) < 1e-4;
  }

  // The first attack beyond a source position.
  private after(position: number) {
    const {hits} = this.source;
    let lo = 0, hi = hits.length;
    while (lo < hi) {
      const mid = (hi + lo) >>> 1;
      if (hits[mid] <= position) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private mask(hit: number) { return this.every & this.source.masks[hit]; }
  // How far the background lacks the sound of an attack.
  private gap(hit: number) { return this.source.lags[hit] ? this.source.width : this.half; }
  // Where an attack is packed.
  private base(hit: number) { return hit * this.stride + this.margin; }

  // Whether a loop or a seek leaves too little of an attack for a fade.
  private brief({hit, low, high}: Voice) {
    const {hits, width} = this.source;
    return high - Math.max(low, hits[hit]) < width / 40;
  }

  // How long an attack stays alone. When a loop ends sooner, half of the rest
  // is for the fade.
  private solo(voice: Voice) {
    const {hit, low, high} = voice, {hits, cores} = this.source, first = hits[hit], rest = high - first;
    return this.brief(voice) ? rest : Math.min(cores[hit], Math.max(low - first, rest / 2));
  }

  // Find the attack to come, in this pass or at the start of the next one.
  private aim() {
    const {source: {hits, lags, sampleRate}, now, end, loopStart, nextHit, margin, entry} = this;
    this.due = Infinity;
    this.lead = 0;
    this.opens = this.bygone = false;
    this.ahead = nextHit >= hits.length || hits[nextHit] >= end;
    this.hit = this.ahead ? this.opening : nextHit;
    if (this.hit < 0) return;
    let pass = this.pass, at = hits[this.hit];
    const low = this.ahead ? loopStart : this.lower;
    this.range(entry, Math.max(low, at), low, end, loopStart);
    if (this.ahead) {
      const loop = this.control!.anchor.loop!;
      pass += (loop.end - loop.start) * sampleRate;
      // A loop can open partway into an attack. The pass starts with the rest.
      if (at <= loop.start * sampleRate) {
        at = loop.start * sampleRate;
        entry.at = loopStart;
      }
      this.opens = entry.at - loopStart < sampleRate / 4000;
    }
    this.due = this.arrival(at, pass, this.ahead ? now + 1 : now);
    // Fade to the sound just before the attack, so that its edge comes out as
    // recorded. A loop that opens with the attack leads into it from its end.
    const before = this.opens ? end - Math.max(loopStart, this.clear) : entry.at - low;
    const step = Math.max(this.increment, this.targetStep);
    const lead = Math.min(Math.floor(Math.min(margin, before) / step), Math.floor((this.due - this.struck) / 2));
    this.lead = Math.max(0, Math.min(lead, this.due - now));
    // What an attack adds to a held sound grows over the whole margin.
    this.replaces = !lags[this.hit] || this.opens || before < margin;
  }

  // The next attack after a command that changes the loop or leads round it. The
  // playhead may have passed some since the command was given. They sound now if
  // it is no more than a tenth of a second past them. One as near that the
  // former speed got to does not sound again. Return whether the one planned so
  // far belongs to the pass before.
  private resume(hit: number, ahead: boolean) {
    const {source: {hits, sampleRate}, position, last, opening} = this, {time, position: at, loop} = this.control!.anchor;
    const given = wrapStretchPosition(at, loop) * sampleRate, round = this.pass > at * sampleRate - given + 1;
    const first = round ? loop!.start * sampleRate : given, from = Math.max(first, position - sampleRate / 10);
    const near = position + sampleRate / 10;
    let next = round && from === first && opening >= 0 ? opening : this.after(from - 1e-3);
    // Behind the position of the command, the former speed was in the pass before.
    if (last >= next && hits[last] < (round ? Math.min(near, given) : near) && this.struck >= time * this.rate - 1) next = last + 1;
    this.nextHit = next;
    return round && !ahead && hits[hit] >= given;
  }

  // A straight read has no overlap to finish. After a command it is one no more
  // if the transport leaves it, or has done so before the command got here,
  // perhaps round the loop. It then goes on as a grain.
  private leash() {
    const {incoming, advance} = this;
    this.left = 0;
    this.straight = this.keeps(1) && Math.abs(fold(incoming, incoming.at + advance) - this.position) < 1e-3;
    if (!this.straight) this.part(incoming, advance);
  }

  // Whether the sound leads into the attack to come already.
  private leads() { return this.due >= this.now && this.due - this.now <= this.lead; }

  // Take up a new speed or loop. An attack that the sound leads into keeps its
  // frame, and comes even if the playhead is past it or goes elsewhere. The
  // playhead can be far away if the loop has changed or the speed has changed
  // much. The sound fades over to there, too.
  private follow(far: boolean, wraps: boolean) {
    const {now, lower, hit, ahead, due, lead, replaces, opens, opening, shortest, entry} = this, {at, low, high, loop} = entry;
    const leads = this.leads(), moves = this.relooped || wraps && this.anchored;
    let behind = false;
    if (wraps) this.wrap();
    if (moves) {
      behind = this.resume(hit, ahead);
      if (this.relooped) this.clear = this.floor = lower;
      if (wraps ? opening >= 0 && this.nextHit > opening : this.nextHit) this.leave(this.nextHit - 1);
    }
    if (far && this.left > shortest) {
      this.pace *= this.left / shortest;
      this.left = shortest;
    }
    this.aim();
    if (!leads) return;
    const same = hit === this.hit && !behind && (!moves || this.travel(this.due - now) < this.source.sampleRate / 10);
    if (!same && this.straight) return;
    this.hit = hit;
    this.due = due;
    this.lead = lead;
    this.opens = opens;
    this.replaces = replaces;
    this.range(entry, at, low, high, loop);
    this.bygone = !same;
    if (this.bygone) this.ahead = false;
  }

  // Where a rest of all channels begins that lasts until the attack to come.
  private pause() {
    const {hit, source: {hits, quietFrames, samples: {length}}} = this;
    let frames = quietFrames ? hits[hit] : 0;
    for (let c = 0; c < length; c++) frames = Math.min(frames, quietFrames?.[hit * length + c] ?? 0);
    return hits[hit] - frames;
  }

  // Up to where grains may read before the attack to come is due: to a rest
  // that begins behind `from`, or else a little underneath the attack, if that
  // is made of frames from `lower` on.
  private wall(lower: number, from = this.position) {
    const {source: {hits, lags}, half} = this, first = hits[this.hit], lag = lags[this.hit];
    const pause = this.ahead ? first : this.pause();
    if (pause < this.entry.at && pause > from) return pause;
    let under = half;
    if (!lag) under = Math.min(half, first - lower);
    else if (first - lag < lower) under = 0;
    return Math.max(this.entry.at, first + under);
  }

  // Decide on the attack to come, some frames before it. It replaces the
  // background if another one still sounds there, or if the sum of both would
  // come out more than 1 dB louder than each of them. As its own share dies
  // away, the next grain brings the same sound along. So all that the attack
  // adds to the held sound counts, up to its last frame.
  private settle(frames: number) {
    const {hit, entry, source: {hits, lags, samples, attacks, width}, incoming} = this, mask = this.mask(hit);
    this.replaces ||= (this.sounding & mask) !== 0;
    const skip = Math.round(entry.at - hits[hit]), packed = this.base(hit) + skip, earlier = hits[hit] + skip - lags[hit];
    const from = Math.round(incoming.at + this.advance + frames * this.increment);
    const count = Math.min(width, entry.high - hits[hit]) - skip;
    for (let c = 0; c < samples.length && !this.replaces; c++) {
      if (!(mask >>> c & 1)) continue;
      let loud = 0, sum = 0;
      for (let i = 0; i < count; i++) {
        const x = attacks[c][packed + i], held = samples[c][fold(incoming, from + i)];
        loud = Math.max(loud, Math.abs(x), Math.abs(held));
        sum = Math.max(sum, Math.abs(x + held - samples[c][earlier + i]));
      }
      this.replaces = sum > 1.12 * loud;
    }
  }

  // Start an attack in its channels. The running overlap ends when the attack
  // no longer has to sound alone.
  private strike() {
    const {hit, entry, bygone, source: {hits}, voices} = this, first = hits[hit], mask = this.mask(hit);
    const low = bygone ? entry.low : this.lower, high = bygone ? entry.high : this.end;
    if (!this.lead) this.settle(0);
    let left = 1;
    for (let c = 0; c < voices.length; c++) {
      if (!(mask >>> c & 1)) continue;
      const voice = voices[c];
      voice.hit = hit;
      voice.at = Math.max(0, (this.straight ? this.position : entry.at) - first);
      voice.low = low;
      voice.high = high;
      left = Math.max(left, Math.ceil((this.solo(voice) - voice.at) / this.increment));
    }
    this.sounding |= mask;
    this.fading &= ~mask;
    this.layered = this.replaces ? this.layered & ~mask : this.layered | mask;
    this.pace *= this.left / left;
    this.left = left;
    this.struck = this.now;
    this.last = hit;
    if (!bygone) {
      this.leave(hit);
      this.nextHit = hit + 1;
    }
    if (!this.replaces) return;
    // Grains that would have turned round before the attack may go on.
    for (const read of [this.outgoing, this.incoming]) {
      if (read.loop < 0 && read.at + this.advance < read.high - 1) read.high = Math.max(read.high, high);
    }
  }

  private leave(hit: number) {
    const {lower, end} = this, first = this.source.hits[hit];
    this.clear = Math.max(lower, Math.min(end, first + this.gap(hit)));
    this.floor = Math.max(this.clear, Math.min(end, first + this.source.cores[hit]));
  }

  private range(read: Grain, at: number, low: number, high: number, loop: number) {
    read.at = at;
    read.low = low;
    read.high = high;
    read.loop = loop;
  }

  // Go on for some frames, with a new overlap or without one.
  private overlap(frames: number, fades = true) {
    this.left = frames;
    this.pace = fades ? 1 / frames : 0;
    if (!fades) this.fading = 0;
  }

  // Start on the transport's own position, possibly partway into an attack, or
  // where a direct read has got to.
  private restart(from = this.position) {
    const {hop, now, position, lower, end, loopStart, incoming} = this, {hits, lags} = this.source;
    this.advance = this.sounding = this.layered = this.fading = 0;
    this.bygone = false;
    this.spliced = now;
    this.clear = this.floor = lower;
    this.straight = from === position && this.keeps(hop);
    this.range(incoming, from, lower, end, this.straight || this.seamless ? loopStart : -1);
    // Near the end of a loop the next grain is needed at once.
    this.overlap(incoming.loop < 0 ? Math.max(1, Math.min(hop, Math.floor((end - from) / this.increment) - hop)) : hop);
    this.nextHit = this.after(from);
    const last = this.nextHit - 1;
    if (last >= 0 && from < hits[last] + this.gap(last)) {
      this.hit = last;
      this.range(this.entry, from, lower, end, loopStart);
      this.lead = 0;
      this.replaces = !lags[last];
      this.strike();
    }
    this.aim();
    // A slow start must not run on into the attack before it is due.
    if (!this.straight && this.due > now && this.due < Infinity && !this.ahead) {
      this.range(incoming, from, lower, Math.min(end, this.wall(lower, Math.max(from, position))), -1);
    }
    Object.assign(this.outgoing, incoming);
  }

  // Start the grains where a direct read has got to. If that is far from the
  // transport, or if a new loop leaves it out, start on the transport instead
  // and fade over from there.
  private recover(wraps: boolean) {
    const {onward, source: {sampleRate}} = this, at = fold(onward, onward.at), apart = Math.abs(at - this.position);
    if (apart < 1e-3) return this.restart();
    if (!wraps && apart < .05 * sampleRate && at >= this.lower && at < this.end) return this.restart(at);
    this.cross();
    // The transport can still be in a pass before the one that was heard.
    if (this.position < this.lower - 1) this.skip(-Math.ceil((this.lower - 1 - this.position) / this.span));
    this.restart();
  }

  // The length of the loop as the transport counts it.
  private get span() {
    const {start, end} = this.control!.anchor.loop!;
    return (end - start) * this.source.sampleRate;
  }

  // Count the position from a later pass, or from an earlier one.
  private skip(passes: number) {
    const frames = passes * this.span;
    this.pass += frames;
    this.position -= frames;
  }

  // The transport goes back to the start of the loop. The sound does not: the
  // grains cross the seam where they fit together.
  private wrap() {
    const {source: {hits}, loopStart, end, seamless, opening} = this, span = end - loopStart;
    this.clear = seamless ? this.clear - span : this.whole;
    this.floor = seamless ? this.floor - span : this.whole;
    this.nextHit = opening < 0 ? hits.length : opening;
    // One that the sound leads into still comes.
    this.bygone ||= !this.ahead && this.leads();
    if (this.bygone) return;
    if (!this.ahead || opening < 0) return this.aim();
    this.ahead = false;
    if (this.entry.at === loopStart) this.due = Math.min(this.due, this.now);
  }

  // Begin the next pass with an attack that keeps its frame, although a slower
  // speed has put off the wrap.
  private enter() {
    this.skip(1);
    this.start = this.lower = this.loopStart;
    this.wrap();
  }

  // Collect what every channel would go on to play, for the search. Return how
  // far that is beyond whole frames in the channel that counts most.
  private listen() {
    const {source: {samples, attacks, hits, width}, voices, outgoing, match: {points, reference}} = this;
    const from = Math.round(outgoing.at);
    for (let c = 0; c < voices.length; c++) {
      const data = samples[c], voice = voices[c], {hit} = voice, first = hits[hit], base = this.base(hit);
      const bit = 1 << c, sounds = this.sounding & bit, adds = this.layered & bit, own = Math.round(voice.at);
      for (let i = 0; i < points.length; i++) {
        let x = 0;
        if (!sounds || adds) x = data[fold(outgoing, from + points[i])];
        if (sounds) {
          const at = turned(voice, first, own + points[i]);
          if (!adds) x = at < width ? attacks[c][base + at] : data[first + at];
          else if (own + points[i] < Math.min(width, voice.high - first)) x += attacks[c][base + at] - data[first + at];
        }
        reference[c * points.length + i] = x;
      }
    }
    const c = this.match.rank(), {at} = this.sounding & ~this.layered & 1 << c ? voices[c] : outgoing;
    return at - Math.round(at);
  }

  // Whether a read began in a former loop and may leave the present one.
  private strays({low, high}: {low: number; high: number}) {
    return this.loopStart >= 0 && (low < this.loopStart || high > this.end);
  }

  // Start the next grain. It takes over from what every channel plays now.
  private splice() {
    const {source: {hits, lags, width}, hop, shortest, half, lower, end, loopStart, seamless, outgoing, incoming, voices} = this;
    const step = this.targetStep, span = end - loopStart, {bygone} = this, until = bygone ? Infinity : this.due - this.now;
    this.sounding &= ~this.fading;
    this.fading = 0;
    incoming.at += this.advance;
    this.advance = 0;
    Object.assign(outgoing, incoming);
    let leaving = 0;
    for (let c = 0; c < voices.length; c++) if (this.strays(voices[c])) leaving |= this.sounding & 1 << c;
    const strays = leaving !== 0 || this.strays(outgoing);
    // No new grain is worth its overlap right before an attack.
    if (!this.left && until <= shortest && !strays) return this.overlap(until, false);

    const background = outgoing.loop < 0 && outgoing.at >= outgoing.high - 1 ? NaN : fold(outgoing, outgoing.at);
    let length = this.left || hop, tied = this.left > 0, onward = NaN, even = true;
    for (let c = 0; c < voices.length; c++) {
      const voice = voices[c], first = hits[voice.hit], bit = 1 << c;
      let at = background;
      if (this.sounding & this.layered & bit) {
        // What an attack adds dies away by itself. The new grain rises with it.
        const rest = Math.ceil((Math.min(width, voice.high - first) - voice.at) / this.increment);
        if (!this.left) length = tied ? Math.max(length, rest) : rest;
        tied = true;
      } else if (this.sounding & bit) {
        at = first + voice.at;
        if (at >= voice.high && this.brief(voice)) this.sounding &= ~bit;
        else if (voice.at + this.increment >= this.solo(voice)) this.fading |= bit;
        if (at >= voice.high) at = NaN;
      }
      onward = c && at !== onward ? NaN : at;
      even &&= Math.abs(at - this.position) < 1e-3;
    }
    this.spliced = this.now;
    this.straight = even && this.keeps(length);
    if (this.straight) {
      this.range(incoming, this.position, lower, end, loopStart);
      Object.assign(outgoing, incoming);
      return this.overlap(length);
    }
    this.part(outgoing);

    // The sound that the grain may use, and for how long. It ends at the
    // attack to come or at the end of the loop, whichever is nearer.
    let wall = Infinity, held = until;
    if (until < Infinity) {
      wall = this.wall(this.ahead ? loopStart : lower);
      if (wall < this.entry.at) held = this.arrival(wall, this.pass, this.now) - this.now;
      else if (lags[this.hit]) held += half / step;
      wall -= taps(step);
    }
    // Below the start of a seamless loop is the end of the pass before.
    let low = seamless ? this.floor : Math.max(lower, this.floor), high = end, time = Infinity, shift = 0;
    if (until < Infinity && !this.ahead) {
      high = Math.min(end, wall);
      time = held;
    } else if (seamless) {
      high = until < Infinity ? Math.min(end, wall) + span : Infinity;
      time = held;
    } else if (this.opens && !bygone) time = until;
    else if (loopStart < 0) time = this.arrival(end, this.pass, this.now) - this.now;
    else if (this.position + this.travel(length) > end || end - low < 5 * shortest * step) {
      // Past the seam the grain belongs to the start of the loop.
      shift = span;
      low = this.whole;
      high = Math.min(end, wall);
      if (wall < end) time = held;
    }
    // Between two close attacks only short grains have room to find a match.
    const fit = Math.max(shortest, Math.min(hop, Math.floor((high - low) / (4 * step))));
    const rest = outgoing.loop < 0 ? Math.floor((outgoing.high - outgoing.at) / this.increment) : hop;
    if (!tied) length = Math.max(shortest, Math.min(fit, rest));
    const target = this.position + this.travel(length) - length * step - shift;
    let last = Math.floor(high - Math.min(length + fit + shortest, time) * step);
    if (last < low) {
      // Too little is left even for those. Turn round within it, on one side
      // of the seam, or go on as before.
      if (seamless && low < loopStart) {
        low += span;
        high += span;
      }
      if (seamless && high > end) {
        if (low >= end || high - end > end - low) {
          low = Math.max(low - span, loopStart);
          high -= span;
        } else high = end;
      }
      if (high - low < 2 * shortest * step) {
        if (!strays) return this.overlap(Math.min(until, shortest), false);
        // A new loop has no room for a grain that fits. Move into it all the same.
        this.fading = leaving;
        this.range(incoming, this.position, lower, end, -1);
        return this.overlap(shortest);
      }
      last = high - 1;
      this.range(incoming, 0, low, high, -1);
    } else if (seamless) {
      this.range(incoming, 0, loopStart, end, loopStart);
      low = Math.max(low, Math.ceil(target - span / 2));
      last = Math.min(last, low + span);
      onward += span * Math.round((target - onward) / span);
    } else this.range(incoming, 0, low, end, -1);
    this.match.spread(length * step);
    const fraction = this.listen();
    const more = (this.sounding & this.layered) !== 0;
    incoming.at = fold(incoming, this.match.find(incoming, target, low, last, onward, step, fraction, more));
    this.overlap(length);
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

  // A read that has gone round its loop may use what a seek has skipped.
  private background(c: number, {low, high, loop}: Grain, at: number) {
    return this.read(this.source.samples[c], at, at < low ? loop : low, high, loop);
  }

  // Read an attack from its own frames. They can cross the end of a loop well
  // before the transport does. Bound both the read and its filter taps to the
  // intersection of the packed frames and the playable range.
  private packed(c: number, hit: number, at: number, low: number, high: number) {
    const {attacks, hits, width} = this.source, {margin} = this, base = this.base(hit), first = hits[hit];
    const from = base + Math.max(-margin, low - first), until = base + Math.min(width + margin, high - first);
    return this.read(attacks[c], Math.max(from, base + at), from, until);
  }

  // The background at an attack, read with the taps of its packed frames.
  private under(c: number, hit: number, at: number, low: number, high: number) {
    const {hits, samples, width} = this.source, {margin} = this, first = hits[hit];
    const from = Math.max(low, first - margin), until = Math.min(high, first + width + margin);
    return this.read(samples[c], Math.max(from, first + at), from, until);
  }

  // The recording at a position before the attack `next`. A loop can end a
  // little beyond its last whole frame, where the next pass begins. A read that
  // has gone round may use what a seek has skipped.
  private recorded(c: number, at: number, next: number, low: number, high: number, loop: number) {
    const {hits, samples, width} = this.source;
    if (loop >= 0 && (at < low || at >= high)) {
      if (at >= high) at = loop + (at - high) % (high - loop);
      low = loop;
      next = this.after(at);
    }
    const bit = 1 << c, hit = next < hits.length && at >= hits[next] - this.margin && this.mask(next) & bit ? next : next - 1;
    return hit >= 0 && at < hits[hit] + width && this.mask(hit) & bit
      ? this.packed(c, hit, at - hits[hit], low, high)
      : this.read(samples[c], Math.max(low, at), low, high, loop);
  }

  // What the attack in a channel plays now: its recorded sound, or what that
  // adds to the background.
  private attack(c: number) {
    const {source: {hits, samples, width}, half} = this, voice = this.voices[c], {hit, low, high} = voice;
    const first = hits[hit], at = turned(voice, first, voice.at);
    if (this.layered >>> c & 1) return this.packed(c, hit, at, low, high) - this.under(c, hit, at, low, high);
    // Behind the packed frames the background has the same sound.
    if (at < width || high < first + width) return this.packed(c, hit, at, low, high);
    return this.read(samples[c], first + at, Math.max(low, first + half), high);
  }

  // The recorded sound just before the attack to come, or what it adds already.
  private approach(c: number, frames: number) {
    const {hit, entry: {at: entry, low, high, loop}, source: {hits, samples}} = this, position = entry - frames * this.increment;
    if (this.opens && position < loop) {
      const last = Math.max(loop, position + high - loop);
      return this.read(samples[c], last, Math.max(loop, Math.min(Math.floor(last), this.clear)), high);
    }
    const at = position - hits[hit], sound = this.packed(c, hit, at, low, high);
    return this.replaces ? sound : sound - this.under(c, hit, at, low, high);
  }

  // Preserve low background noise before an attack on the transport clock.
  // Bound even the anti-alias taps to the quiet part before the hit.
  private bed(c: number, rest: number, next: number) {
    const {source: {samples}, position, lower} = this;
    if (lower >= next) return 0;
    const step = this.travel(1);
    const value = step <= 1 + 1e-6 ? sample(samples[c], Math.max(lower, position), next)
      : this.sampler.read(samples[c], position, step, Math.max(lower, rest), next);
    return Math.abs(value) < 1e-12 ? 0 : value;
  }

  // Read at the read's own speed. What fades out meanwhile keeps that of its own.
  private direct(c: number, {low, high, loop, step}: Direct, at: number, next: number) {
    const {increment, filterMix} = this;
    this.increment = step;
    this.filterMix = Math.abs(step - 1) < 1e-6 ? 0 : 1;
    const value = this.recorded(c, at, next, low, high, loop);
    this.increment = increment;
    this.filterMix = filterMix;
    return value;
  }

  private rise(phase: number) {
    const at = Math.max(0, Math.min(1, phase)) * this.hop, i = Math.floor(at);
    return this.window[i] + (at - i) * (this.window[i + 1] - this.window[i]);
  }

  // Mix one output frame. The formant filter does not hear an onset. The whole
  // sound fades past it there, or only what the onset adds to a sound that
  // goes on. Return whether there is anything to restore behind the filter.
  private mix(output: Float32Array[], i: number) {
    const {source: {samples, sampleRate, hits, width, quietFrames}, outgoing, incoming, position, advance, former, onward} = this;
    const {preservesPitch} = this.control!, channels = samples.length;
    const shaped = this.formants.active, plain = this.straight || !preservesPitch;
    const parting = this.parting ? this.rise(this.parting / (2 * this.glide)) : 0, parted = former.at >= 0 ? parting : 0;
    const share = preservesPitch ? 1 - parted : parting - parted, grains = !plain || share > 0 && !preservesPitch;
    const gain = this.rise(1 - this.left * this.pace);
    const a = fold(outgoing, outgoing.at + advance), b = fold(incoming, incoming.at + advance), left = fold(former, former.at);
    const near = this.due - this.now, coming = this.lead && near <= this.lead ? this.mask(this.hit) : 0;
    if (coming && near === this.lead) this.settle(near);
    const lift = coming && this.replaces ? this.rise(1 - near / this.lead) : 1;
    let dry = false;
    for (let c = 0; c < output.length; c++) {
      const bit = 1 << c, sounds = this.sounding & bit, adds = this.layered & bit, fades = this.fading & bit;
      const bypass = sounds && shaped ? onsetWeight(this.voices[c].at / sampleRate) : 0;
      // The attack, and the recorded sound just before the one to come. A rest is there already.
      const attack = sounds && (grains || bypass) ? this.attack(c) : 0;
      const lifts = coming & bit && (this.opens || !quietFrames?.[this.hit * channels + c]) ? lift : 0;
      const before = lifts && (grains || shaped) ? this.approach(c, near) : 0;
      let value = 0;
      if (grains) {
        if (!sounds || adds || fades) {
          value = this.background(c, incoming, b);
          if (a !== b && gain < 1 && !fades) {
            const x = this.background(c, outgoing, a);
            value = x + gain * (value - x);
          }
          // Keep the rest before an attack on the transport clock. A short
          // fade avoids switching an active grain abruptly.
          const next = hits[this.nextHit], rest = next - (quietFrames?.[this.nextHit * channels + c] || 0);
          if (rest < next && next < this.end && position >= rest) {
            const fade = width / 20, from = this.pass ? Math.max(rest, this.loopStart) : rest;
            const share = from && position < from + fade ? Math.max(0, (position - from) / fade) : 1;
            value += share * (this.bed(c, rest, next) - value);
          }
        }
        if (adds) value += attack;
        else if (sounds) value = fades ? attack + gain * (value - attack) : attack;
        value += lifts * (this.replaces ? before - value : before);
      }
      if (plain) {
        const x = preservesPitch ? this.recorded(c, position, this.nextHit, this.start, this.end, this.loopStart)
          : this.direct(c, onward, onward.at, this.nextHit);
        value = grains ? x + parting * (value - x) : x;
      }
      if (parted) value += parted * (this.direct(c, former, left, this.after(left)) - value);
      let bare = bypass * (adds ? attack : value);
      if (shaped) bare += lifts * (this.replaces ? value - bare : before);
      if (share < 1) bare *= share;
      if (bare) dry = true;
      this.onset[c] = bare;
      output[c][i] = value - bare;
    }
    return dry;
  }

  // Go on by one output frame.
  private tick() {
    const {voices, former, onward, source: {hits, width}} = this;
    if (this.control!.preservesPitch) onward.at = -1;
    else onward.at += onward.step;
    if (this.parting) {
      this.parting--;
      if (former.at >= 0) former.at += former.step;
    }
    this.advance += this.increment;
    this.left--;
    for (let c = 0; c < voices.length; c++) {
      const voice = voices[c], bit = 1 << c;
      voice.at += this.increment;
      // What an attack adds is over with its packed frames. One that replaces
      // the background sounds until a grain has taken over from it.
      if (this.layered & bit && voice.at >= Math.min(width, voice.high - hits[voice.hit])) {
        this.sounding &= ~bit;
        this.layered &= ~bit;
      }
    }
    if (!this.ramp) return;
    const mix = this.step === 1 && this.targetStep === 1 ? 0 : 1;
    this.filterMix += (mix - this.filterMix) / this.ramp;
    this.increment += (this.targetStep - this.increment) / this.ramp;
    if (--this.ramp === 0) this.increment = this.targetStep;
  }

  // Bring the grains and attacks up to the transport.
  private schedule(starts: boolean, wraps: boolean, changed: boolean, far: boolean) {
    if (changed && this.straight) this.leash();
    if (starts || wraps && (this.loopStart < 0 || this.straight)) this.restart();
    else if (this.resumes) this.recover(wraps);
    else if (changed) this.follow(far, wraps);
    else if (wraps) this.wrap();
    let late = false;
    while (this.now >= this.due) {
      if (this.ahead && !this.bygone) this.enter();
      // Attacks in some channels must not hold back the grains of others.
      late = this.now - this.spliced > 2 * this.hop && this.mask(this.hit) !== this.every;
      this.strike();
      this.aim();
    }
    // Only the grain centre follows the transport, independent of the
    // local waveform speed.
    if (!this.left || late) this.splice();
  }

  // Direct reads follow the transport itself, including its local BeatGrid
  // slope. The pitch control is dormant here. A command arrives a little after
  // its time, so the read slides to where the new speed has led. Where that
  // would bend the pitch by more than half, or where a new loop leaves out the
  // read, the sound crosses over instead.
  private release(changed: boolean) {
    const {onward, end, loopStart, rate} = this, {at, high, loop} = onward, span = loopStart < 0 ? 0 : end - loopStart;
    const transport = this.position, step = this.travel(1);
    let lag = at < 0 ? 0 : changed ? at - transport : this.lag;
    // The read can be a little ahead of the transport or behind it, and then
    // goes round the loop before it or after it.
    if (span) lag -= span * Math.round(lag / span);
    let position = transport + lag, low = this.start;
    if (span && position >= end) {
      position -= span;
      low = loopStart;
    } else if (lag && position < loopStart && at - position > span / 2) position += span;
    const jumps = changed && at >= 0 && (high !== end || loop !== loopStart) && Math.abs(position - at) > 1e-3;
    let slide = 20 * lag / rate;
    if (jumps || Math.abs(slide) > step / 2) {
      this.cross();
      position = transport;
      lag = slide = 0;
      low = this.start = this.lower;
    }
    this.position = position;
    this.lag = Math.abs(lag) < 1e-4 ? 0 : lag - slide;
    this.range(onward, position, low, end, loopStart);
    onward.step = step;
    this.nextHit = this.after(position + this.tolerance(this.now, this.pass));
    // The grains are still heard.
    if (this.parting && this.former.at < 0) return;
    this.straight = false;
    this.sounding = 0;
    this.due = Infinity;
  }

  // Return the ending revision exactly once. Blocks have no assumed size.
  render(output: Float32Array[], frame: number): number | undefined {
    if (!this.control?.anchor.playing || !output.length) {
      // Adjacent rate invalidation and re-arm messages can keep their
      // overlap. A real gap between them must start a new grain.
      this.pass = -1;
      return;
    }
    const {sampleRate} = this.source;
    const timeEpsilon = Math.max(1e-7, 4 * Number.EPSILON * frame) / this.rate;
    for (let i = 0; i < output[0].length; i++) {
      const now = this.now = frame + i, t = now / this.rate;
      if (this.parked && !this.patience--) {
        this.apply(this.parked);
        this.parked = undefined;
        this.pass = -1;
        return;
      }
      if (this.pending && !this.parting && t + timeEpsilon >= this.pending.anchor.time) {
        this.apply(this.pending);
        this.pending = undefined;
      }
      const {control} = this, {anchor, preservesPitch} = control;
      if (t + timeEpsilon < anchor.time) continue;
      const frameEpsilon = Math.max(1e-7, timeEpsilon * sampleRate * anchor.rate);
      const unwrapped = this.unwrapped = stretchPosition(anchor, t, this.warp);
      const position = wrapStretchPosition(unwrapped, anchor.loop) * sampleRate;
      const p = Math.abs(position) < frameEpsilon ? 0 : position;
      if (p < 0 || (anchor.loop && (anchor.loop.end <= 0 || p >= this.length - frameEpsilon))) {
        if (this.pass >= 0) {
          this.pass = -1;
          this.apply(control);
        }
        continue;
      }
      if (p >= this.length - frameEpsilon) {
        this.parting = 0;
        if (this.pending) continue;
        this.control = undefined;
        this.pass = -1;
        return control.revision;
      }
      const pass = unwrapped * sampleRate - p, tolerance = this.tolerance(now, pass);
      const {changed} = this, starts = this.pass < 0, moved = p - this.position;
      // A new loop counts its passes anew. A command arrives a little after its
      // time. Meanwhile the playhead may have gone round, or the sound at its
      // former speed. It stays in the pass that it has begun.
      const span = anchor.loop && !this.relooped ? this.span : Infinity;
      const ahead = (unwrapped - anchor.position - this.gone) * sampleRate;
      const turns = changed && !starts ? Math.round((moved - ahead) / span) : 0, round = turns && turns * span;
      if (changed && !starts) this.pass = pass + Math.max(0, round);
      const wraps = !starts && (turns < 0 || pass > this.pass + tolerance), far = changed && Math.abs(moved - round) > .05 * sampleRate;
      this.changed = false;
      this.pass = Math.max(0, this.pass, pass);
      this.position = preservesPitch && this.pass > pass + tolerance ? p + pass - this.pass : p;
      const inLoop = anchor.loop && p >= anchor.loop.start * sampleRate - tolerance, first = inLoop ? Math.max(0, this.loopStart) : 0;
      // A seek may land partway into an attack. Do not borrow samples
      // before it for the first pass. Subsequent passes use the whole loop.
      if (starts || wraps || changed && p < this.start) {
        this.start = inLoop && !starts ? first : Math.max(first, Math.min(this.end - 1, Math.floor(p + tolerance)));
      }
      this.lower = Math.max(this.start, first);
      if (preservesPitch) this.schedule(starts, wraps, changed, far);
      else this.release(changed);
      this.relooped = this.anchored = this.resumes = false;

      const dry = this.mix(output, i), {lookaheadFrames} = this.formants;
      let centre = p;
      if (lookaheadFrames) {
        const future = stretchPosition(anchor, (now + lookaheadFrames) / this.rate, this.warp);
        centre = this.loopStart < 0 ? p + (future - unwrapped) * sampleRate : wrapStretchPosition(future, anchor.loop) * sampleRate;
      }
      this.formants.process(output, i, centre, this.lower, this.end, this.loopStart);
      if (dry) restoreOnset(output, i, this.onset);
      this.tick();
    }
  }
}

// How far the anti-alias filter looks to either side.
function taps(step: number) { return Math.ceil(12 * Math.max(1, step)); }

// An attack that outlasts its loop turns round in the second half of what
// there is of it, so that its onset cannot sound twice.
function turned({low, high}: Voice, first: number, at: number) {
  const rest = high - first;
  return reflect(at, Math.max(low - first, rest >> 1), rest - 1);
}

function sample(data: Float32Array, p: number, end: number, loopStart = -1): number {
  // The clock rounds. A position beside a frame is that frame.
  const whole = Math.round(p);
  if (Math.abs(p - whole) <= 1e-6) p = whole;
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
    private next = 0;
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
    process(_inputs: Float32Array[][], [output]: Float32Array[][]) {
      // While a page changes its audio graph, Chromium can give a block the
      // frame of the one before it. Count on from there.
      const frame = Math.max(this.next, scope.currentFrame);
      this.next = frame + (output[0]?.length ?? 0);
      const ended = this.renderer?.render(output, frame);
      if (ended !== undefined) this.port.postMessage(ended);
      return !this.disposed;
    }
  }
  scope.registerProcessor(name, Processor);
  registered.set(name, name);
}
