// ============================================================================
// detectDrumHits — kick, snare and hat hits of a mix, each with a strength.
//
// A full drum transcription separates sources; this is the lighter estimate a
// visualizer or a groove readout needs: which of three registers was struck,
// when, and how hard. It reads two short-time spectra of the mono mix.
//
//   kick   A rise in the 100–220 Hz band — where a kick's attack sits above a
//          sustained bass — that leaves the band again within 100 ms, with
//          energy below 100 Hz under it. The attack band is what tells a kick
//          from the swell a decaying kick and a bass note make where they
//          beat against each other; leaving it is what tells a kick from a
//          bass note that holds partials there. A snare's shell also sounds
//          near 200 Hz, so a rise that coincides with a snare is a kick only
//          when the band below 100 Hz gained energy with it and the rise is
//          as high as that of the kicks that stand alone: the low end swells
//          by itself where a kick's tail beats against the bass.
//   snare  A rise across 1.5–6 kHz that is noise (the bins of the band rise
//          together; the partials of a note are a few of them), short (the
//          band falls back within 100 ms; a held note does not), and not the
//          click of a kick.
//   hat    A rise of noise across 7–16 kHz with no snare under it.
//
// A hit that coincides with a kick is kept only when it is as strong as the
// hits of its kind that stand alone, or — where none stand alone — when it
// carries a real share of the energy that rose with it. Strength is the height
// of the hit's flux peak against the strong hits of its kind.
//
// The result is an estimate from a mix: toms and low struck notes read as
// kicks, claps and rim shots as snares, shakers and cymbals as hats, and a
// hat under a snare is not reported. Every floor is relative to the
// recording's own strongest events, so music without drums still reports the
// most percussive of its low notes as kicks, and steady noise the ripple of its
// low end. No tempo is assumed.
//
// The recording is read as beginning in silence, as it does when it is played:
// a hit on its first sample — a loop cut on its downbeat — is reported at 0.
// A recording cut inside a sound begins the same way, so its first samples are
// faded in before they are read (the step of the cut is not a hit), and what
// arrives on the first sample is a hit only if it falls back as a struck sound
// does: a cymbal that rings from the first sample on is not reported there,
// and the tail of a hit struck just before the cut is. `fromSilence: false`
// reads an excerpt instead: nothing is reported on its first frames.
// ============================================================================

import {numberOption} from '../../core/dsp/analysis-input';
import {type AnalysisInput, binRange, median, monoMix, nearestPowerOfTwo, quantile} from './signal';
import {scanSpectrum} from './spectrogram';

/** The three registers {@link detectDrumHits} reports. */
export type DrumKind = 'kick' | 'snare' | 'hat';

/** One detected hit. */
export interface DrumHit {
  /** Time of the hit in seconds. */
  seconds: number;
  kind: DrumKind;
  /** Height of its flux peak against the strong hits of its kind, in (0, 1]. */
  strength: number;
}

/** The drums `detectDrumHits` reports and how readily. */
export interface DrumHitOptions {
  /** Which kinds to return. Default all three; every kind is still detected, because each rules out the others. */
  kinds?: readonly DrumKind[];
  /** 0…1: higher reports weaker hits and more false ones. Default 0.5. */
  sensitivity?: number;
  /** Minimum gap between two hits of one kind, in seconds. Default 0.06. */
  minIntervalSeconds?: number;
  /**
   * Read the recording as preceded by silence, as it is when it is played, so
   * a hit on its first sample is reported. Default true. Pass false for an
   * excerpt cut out of a longer recording: nothing is then reported on its
   * first frames, which may be the tail of a hit struck before the cut.
   */
  fromSilence?: boolean;
}

const KICK_ATTACK: readonly [number, number] = [100, 220];
const KICK_BODY: readonly [number, number] = [30, 100];
const LOW_END: readonly [number, number] = [0, 220];
const SNARE: readonly [number, number] = [1500, 6000];
const HAT: readonly [number, number] = [7000, 16000];

/**
 * Detection floor of each kind, as a fraction of its strong peaks, at the
 * default sensitivity. The kick's is the highest: two sustained notes a few
 * hertz apart swell in the attack band as they beat, at about a fifth of a
 * kick's rise.
 */
const FLOOR: Record<DrumKind, number> = {kick: 0.3, snare: 0.22, hat: 0.12};
/** Local-mean multiple a peak must exceed at the default sensitivity. */
const FACTOR = 2;
/** Two hits of different kinds this close are one event (seconds). */
const COINCIDENT = 0.025;
/** Least share of bins that must rise together for a burst to count as noise, on the short window. */
const MIN_SPREAD = 0.3;
/**
 * The same measure on the long window, at the default sensitivity. A noise
 * burst reads about 0.7 there; the attack of a piano note, whose partials are
 * a few bins among hundreds, under 0.45.
 */
const NOISINESS = 0.45;
/** A burst must fall back below this share of its rise within the look-ahead. */
const BURST_RESIDUE = 0.6;
/**
 * A rise under a snare is a kick only at this share of the rise of the kicks
 * that stand alone. A kick under a snare adds the shell's rise to its own and
 * reads above 1; the shell alone reads about half.
 */
const UNDER_SNARE = 0.6;
/** Fade applied to the first samples of the recording before it is read (seconds). */
const FADE_IN_SECONDS = 0.003;
/**
 * A hit must add at least this share of the mix's mean frame energy (−40 dB).
 * Every other bar is relative to the band's own peaks, so without it the
 * ripple of a band that holds nothing would be read as its hits.
 */
const MIN_ENERGY_SHARE = 1e-4;

interface Candidate {
  frame: number;
  seconds: number;
  value: number;
}

/** Band flux, band energy and how evenly the rise is spread over the band's bins. */
interface BandTrack {
  flux: Float32Array;
  energy: Float32Array;
  spread: Float32Array;
}

function emptyTrack(frames: number): BandTrack {
  return {flux: new Float32Array(frames), energy: new Float32Array(frames), spread: new Float32Array(frames)};
}

/**
 * Fold one frame into a band track: the half-wave rectified rise of its
 * magnitudes, its energy, and the participation ratio of the rise —
 * (Σd)² / (N·Σd²), 1 when every bin rises alike and 1/N when one does.
 */
function foldBand(track: BandTrack, frame: number, magnitudes: Float32Array, previous: Float32Array, low: number, high: number): void {
  let rise = 0;
  let riseSquares = 0;
  let energy = 0;
  for (let bin = low; bin <= high; bin++) {
    const magnitude = magnitudes[bin]!;
    energy += magnitude * magnitude;
    const difference = magnitude - previous[bin]!;
    if (difference > 0) {
      rise += difference;
      riseSquares += difference * difference;
    }
  }
  track.flux[frame] = frame === 0 ? 0 : rise;
  track.energy[frame] = energy;
  track.spread[frame] = frame === 0 || riseSquares <= 0 ? 0 : (rise * rise) / ((high - low + 1) * riseSquares);
}

/** Peaks of a detection function above a local mean and a floor relative to its strong peaks. */
function pickPeaks(
  flux: Float32Array,
  hopSeconds: number,
  centerOffsetSeconds: number,
  factor: number,
  floor: number,
  minInterval: number,
): Candidate[] {
  const frames = flux.length;
  const maxima: number[] = [];
  for (let frame = 1; frame < frames - 1; frame++) {
    if (flux[frame]! > 0 && flux[frame]! >= flux[frame - 1]! && flux[frame]! >= flux[frame + 1]!) maxima.push(flux[frame]!);
  }
  if (maxima.length === 0) return [];
  // The third-largest peak: two freak events cannot set the scale, and — unlike
  // a quantile of all local maxima — a kind struck twenty times among
  // thousands of ripples still sets it.
  maxima.sort((a, b) => b - a);
  const reference = maxima[Math.min(2, maxima.length - 1)]!;
  if (!(reference > 0)) return [];

  const radius = Math.max(1, Math.round(0.12 / hopSeconds));
  // Running sum for the local mean.
  const prefix = new Float64Array(frames + 1);
  for (let frame = 0; frame < frames; frame++) prefix[frame + 1] = prefix[frame]! + flux[frame]!;

  const picked: Candidate[] = [];
  for (let frame = 1; frame < frames - 1; frame++) {
    const value = flux[frame]!;
    if (value < flux[frame - 1]! || value < flux[frame + 1]!) continue;
    const from = Math.max(0, frame - radius);
    const to = Math.min(frames - 1, frame + radius);
    const mean = (prefix[to + 1]! - prefix[from]!) / (to - from + 1);
    if (value <= Math.max(mean * factor, reference * floor)) continue;
    const seconds = frame * hopSeconds + centerOffsetSeconds;
    const last = picked[picked.length - 1];
    if (last && seconds - last.seconds < minInterval) {
      // Two peaks inside the refractory gap are one hit: keep the stronger.
      if (value > last.value) picked[picked.length - 1] = {frame, seconds, value};
      continue;
    }
    picked.push({frame, seconds, value});
  }
  return picked;
}

/** Mean of `values[from..to]`, clamped to the array; 0 for an empty range. */
function meanOf(values: Float32Array, from: number, to: number): number {
  const start = Math.max(0, from);
  const end = Math.min(values.length - 1, to);
  if (end < start) return 0;
  let sum = 0;
  for (let index = start; index <= end; index++) sum += values[index]!;
  return sum / (end - start + 1);
}

/** Largest of `values[from..to]`, clamped to the array; 0 for an empty range. */
function maxOf(values: Float32Array, from: number, to: number): number {
  let best = 0;
  for (let index = Math.max(0, from); index <= Math.min(values.length - 1, to); index++) {
    if (values[index]! > best) best = values[index]!;
  }
  return best;
}

/** Mean energy of the 40 ms that end 20 ms before a frame. */
function levelBefore(energy: Float32Array, frame: number, hopSeconds: number): number {
  return meanOf(energy, frame - Math.round(0.06 / hopSeconds), frame - Math.max(1, Math.round(0.02 / hopSeconds)));
}

/** Energy that arrived with a hit: the peak just after it over the level just before it. */
function riseAt(energy: Float32Array, frame: number, hopSeconds: number, afterSeconds: number): number {
  const after = maxOf(energy, frame, frame + Math.max(1, Math.round(afterSeconds / hopSeconds)));
  return Math.max(0, after - levelBefore(energy, frame, hopSeconds));
}

/**
 * A band's level before a hit and over the 60 ms after it. Means, not peaks:
 * a band that already holds a sustained note always has some frame above its
 * own average.
 */
function levelsAround(energy: Float32Array, frame: number, hopSeconds: number): {before: number; after: number} {
  return {
    before: levelBefore(energy, frame, hopSeconds),
    after: meanOf(energy, frame + Math.round(0.01 / hopSeconds), frame + Math.round(0.07 / hopSeconds)),
  };
}

/** Whether the band falls back after the hit, as a noise burst does and a held note does not. */
function isBurst(energy: Float32Array, frame: number, hopSeconds: number): boolean {
  const before = levelBefore(energy, frame, hopSeconds);
  const peak = maxOf(energy, frame, frame + Math.max(1, Math.round(0.03 / hopSeconds)));
  const later = meanOf(energy, frame + Math.round(0.07 / hopSeconds), frame + Math.round(0.1 / hopSeconds));
  const rise = peak - before;
  return rise > 0 && later - before < BURST_RESIDUE * rise;
}

function near(candidates: readonly Candidate[], seconds: number): Candidate | undefined {
  // Candidates are few and ascending; a linear scan is cheaper than it looks.
  for (const candidate of candidates) {
    if (candidate.seconds > seconds + COINCIDENT) break;
    if (Math.abs(candidate.seconds - seconds) <= COINCIDENT) return candidate;
  }
  return undefined;
}

/** Normalize accepted candidates of one kind into hits. */
function toHits(kind: DrumKind, candidates: readonly Candidate[]): DrumHit[] {
  if (candidates.length === 0) return [];
  const reference = quantile(candidates.map((candidate) => candidate.value), 0.95);
  return candidates.map((candidate) => ({
    seconds: Math.max(0, candidate.seconds),
    kind,
    strength: reference > 0 ? Math.min(1, candidate.value / reference) : 1,
  }));
}

/**
 * Detect the kick, snare and hat hits of a mix, in ascending time order.
 *
 * ```ts
 * const hits = detectDrumHits(clip.channels()!, clip.sampleRate);
 * const kicks = hits.filter((hit) => hit.kind === 'kick');
 * ```
 *
 * Channels are mixed to mono. A register the sample rate cannot hold (hats
 * below a 16 kHz rate) is not reported.
 */
export function detectDrumHits(input: AnalysisInput, sampleRate: number, options: DrumHitOptions = {}): DrumHit[] {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('detectDrumHits sampleRate must be a positive finite number');
  }
  const sensitivity = Math.min(1, Math.max(0, numberOption(options.sensitivity ?? 0.5, 'detectDrumHits sensitivity')));
  const minInterval = Math.max(0.005, numberOption(options.minIntervalSeconds ?? 0.06, 'detectDrumHits minIntervalSeconds'));
  const kinds = new Set<DrumKind>(options.kinds ?? ['kick', 'snare', 'hat']);
  // 1 at the default sensitivity; a lower sensitivity raises every bar.
  const strictness = 1.5 - sensitivity;
  const minNoisiness = NOISINESS + 0.3 * (0.5 - sensitivity);

  const source = monoMix(input);
  const longSize = nearestPowerOfTwo(0.046 * sampleRate, 256);
  const shortSize = nearestPowerOfTwo(0.0116 * sampleRate, 64);
  if (source.length < longSize) return [];
  const nyquist = sampleRate / 2;
  const fromSilence = options.fromSilence ?? true;
  // A loop is often cut on its first hit. A rise needs something to rise from,
  // so the recording is read as it is heard: out of silence. One long window of
  // it, so the first frame of either scan holds nothing and the hit rises in
  // the frames after it as every other hit does.
  const lead = fromSilence ? longSize : 0;
  const leadSeconds = lead / sampleRate;
  let mono = source;
  if (fromSilence) {
    mono = new Float32Array(lead + source.length);
    mono.set(source, lead);
    // A recording cut inside a sound starts on a step, which is a click across
    // every band and would read as a hit of its own. A player fades a region
    // in for the same reason; three milliseconds take the step away and leave
    // a drum struck on the first sample all but whole.
    const fade = Math.min(source.length, Math.max(1, Math.round(FADE_IN_SECONDS * sampleRate)));
    for (let index = 0; index < fade; index++) {
      mono[lead + index]! *= 0.5 - 0.5 * Math.cos((Math.PI * (index + 0.5)) / fade);
    }
  }

  // --- Long window: the low end, where frequency resolution matters. ---
  const longHop = longSize / 8;
  const longBinHz = sampleRate / longSize;
  const longBins = longSize / 2 + 1;
  const attackBins = binRange(KICK_ATTACK[0], KICK_ATTACK[1], longBinHz, longBins);
  const bodyBins = binRange(KICK_BODY[0], KICK_BODY[1], longBinHz, longBins);
  const longFrames = 1 + Math.floor((mono.length - longSize) / longHop);
  const attack = emptyTrack(longFrames);
  const body = emptyTrack(longFrames);
  // The noise registers again, at the long window's resolution: there a note's
  // partials are a few bins among hundreds, and a burst of noise is all of them.
  const snareFine = emptyTrack(longFrames);
  const hatFine = emptyTrack(longFrames);
  const snareFineBins = nyquist * 0.95 > SNARE[0] * 2 ? binRange(SNARE[0], Math.min(SNARE[1], nyquist * 0.95), longBinHz, longBins) : undefined;
  const hatFineBins = nyquist * 0.95 > HAT[0] * 1.1 ? binRange(HAT[0], Math.min(HAT[1], nyquist * 0.95), longBinHz, longBins) : undefined;
  let longTotal = 0;
  if (attackBins && bodyBins) {
    const previous = new Float32Array(longBins);
    scanSpectrum(mono, sampleRate, {fftSize: longSize, hopSize: longHop}, (frame, magnitudes) => {
      foldBand(attack, frame, magnitudes, previous, attackBins.low, attackBins.high);
      foldBand(body, frame, magnitudes, previous, bodyBins.low, bodyBins.high);
      if (snareFineBins) foldBand(snareFine, frame, magnitudes, previous, snareFineBins.low, snareFineBins.high);
      if (hatFineBins) foldBand(hatFine, frame, magnitudes, previous, hatFineBins.low, hatFineBins.high);
      for (let bin = 0; bin < longBins; bin++) longTotal += magnitudes[bin]! * magnitudes[bin]!;
      previous.set(magnitudes.subarray(0, longBins));
    });
  }
  const longFloor = (MIN_ENERGY_SHARE * longTotal) / longFrames;

  // --- Short window: the noise registers, where timing matters. ---
  const shortHop = shortSize / 4;
  const shortBinHz = sampleRate / shortSize;
  const shortBins = shortSize / 2 + 1;
  const lowBins = binRange(LOW_END[0], LOW_END[1], shortBinHz, shortBins);
  const snareBins = nyquist * 0.95 > SNARE[0] * 2 ? binRange(SNARE[0], Math.min(SNARE[1], nyquist * 0.95), shortBinHz, shortBins) : undefined;
  const hatBins = nyquist * 0.95 > HAT[0] * 1.1 ? binRange(HAT[0], Math.min(HAT[1], nyquist * 0.95), shortBinHz, shortBins) : undefined;
  const shortFrames = 1 + Math.floor((mono.length - shortSize) / shortHop);
  const low = emptyTrack(shortFrames);
  const snare = emptyTrack(shortFrames);
  const hat = emptyTrack(shortFrames);
  let shortTotal = 0;
  {
    const previous = new Float32Array(shortBins);
    scanSpectrum(mono, sampleRate, {fftSize: shortSize, hopSize: shortHop}, (frame, magnitudes) => {
      if (lowBins) foldBand(low, frame, magnitudes, previous, lowBins.low, lowBins.high);
      if (snareBins) foldBand(snare, frame, magnitudes, previous, snareBins.low, snareBins.high);
      if (hatBins) foldBand(hat, frame, magnitudes, previous, hatBins.low, hatBins.high);
      for (let bin = 0; bin < shortBins; bin++) shortTotal += magnitudes[bin]! * magnitudes[bin]!;
      previous.set(magnitudes.subarray(0, shortBins));
    });
  }
  const shortFloor = (MIN_ENERGY_SHARE * shortTotal) / shortFrames;
  if (!(longTotal > 0) || !(shortTotal > 0)) return [];
  const longHopSeconds = longHop / sampleRate;
  const shortHopSeconds = shortHop / sampleRate;
  // Frame centers, in seconds of the recording itself (the silent lead taken off).
  const longCenter = longSize / 2 / sampleRate - leadSeconds;
  const shortCenter = shortSize / 2 / sampleRate - leadSeconds;
  const factor = FACTOR * strictness;

  // --- Snare: a broad, short burst across the mids. Bursts first: the kick
  // rule below needs to know where they are. ---
  const audible = (track: BandTrack, candidate: Candidate): boolean =>
    riseAt(track.energy, candidate.frame, shortHopSeconds, 0.03) >= shortFloor;
  /** How evenly the band rose at a hit, read on the long window where its rise was largest. */
  const noisinessAt = (fine: BandTrack, seconds: number): number => {
    const center = Math.round((seconds - longCenter) / longHopSeconds);
    let best = -1;
    let bestFlux = 0;
    for (let frame = Math.max(1, center - 4); frame <= Math.min(longFrames - 1, center + 4); frame++) {
      if (fine.flux[frame]! > bestFlux) {
        bestFlux = fine.flux[frame]!;
        best = frame;
      }
    }
    return best < 0 ? 0 : fine.spread[best]!;
  };
  const snareBursts = pickPeaks(snare.flux, shortHopSeconds, shortCenter, factor, FLOOR.snare * strictness, minInterval)
    .filter((candidate) => audible(snare, candidate) && snare.spread[candidate.frame]! >= MIN_SPREAD
      && noisinessAt(snareFine, candidate.seconds) >= minNoisiness
      && isBurst(snare.energy, candidate.frame, shortHopSeconds));

  // --- Kick: an attack-band rise over energy below 100 Hz. ---
  const struckLow = pickPeaks(attack.flux, longHopSeconds, longCenter, factor, FLOOR.kick * strictness, minInterval)
    .filter((candidate) => {
      const attackRise = riseAt(attack.energy, candidate.frame, longHopSeconds, 0.03);
      if (attackRise < longFloor) return false;
      // Nothing below 100 Hz: a tom, a voice, a snare over no bass.
      if (levelsAround(body.energy, candidate.frame, longHopSeconds).after < 0.3 * attackRise) return false;
      // A kick passes through the attack band; a bass note with partials in it stays.
      return isBurst(attack.energy, candidate.frame, longHopSeconds);
    });
  // Under a snare the shell alone raises the attack band, and a sustained bass
  // alone fills the body: only a gain below 100 Hz makes it a kick. The low end
  // also swells on its own where the tail of the kick before beats against the
  // bass, so the rise must be that of a kick too: as high as the kicks that
  // stand alone, which a shell's is not.
  const kicksAlone = struckLow.filter((candidate) => !near(snareBursts, candidate.seconds));
  const typicalKick = kicksAlone.length >= 3 ? median(kicksAlone.map((candidate) => candidate.value)) : undefined;
  const kicks = struckLow.filter((candidate) => {
    if (!near(snareBursts, candidate.seconds)) return true;
    if (typicalKick !== undefined && candidate.value < UNDER_SNARE * typicalKick) return false;
    const attackRise = riseAt(attack.energy, candidate.frame, longHopSeconds, 0.03);
    const {before, after} = levelsAround(body.energy, candidate.frame, longHopSeconds);
    const gain = after - before;
    return gain >= 0.3 * attackRise && gain >= 0.3 * before;
  });

  // Energy that rose in the low end with an event, on the short grid, for the share tests below.
  const lowRiseAt = (seconds: number): number =>
    riseAt(low.energy, Math.round((seconds - shortCenter) / shortHopSeconds), shortHopSeconds, 0.03);

  /**
   * Keep a noise burst that coincides with a kick only when it is a hit in
   * its own right: as strong as the standalone hits of its kind, or, where
   * none stand alone, a real share of what rose with it.
   */
  const withoutKickClicks = (candidates: Candidate[], track: BandTrack, minShare: number): Candidate[] => {
    const alone = candidates.filter((candidate) => !near(kicks, candidate.seconds));
    const typical = alone.length >= 3 ? median(alone.map((candidate) => candidate.value)) : undefined;
    return candidates.filter((candidate) => {
      if (!near(kicks, candidate.seconds)) return true;
      if (typical !== undefined) return candidate.value >= 0.5 * typical;
      const own = riseAt(track.energy, candidate.frame, shortHopSeconds, 0.03);
      return own >= minShare * lowRiseAt(candidate.seconds);
    });
  };

  const snares = withoutKickClicks(snareBursts, snare, 0.05);

  // --- Hat: a broad burst across the highs with no snare under it. ---
  // The highs of a recording cut inside a sound all arrive on its first sample
  // and stay: only there must a hat fall back as a struck one does. Anywhere
  // else a cymbal that rings on is still a hit.
  const opening = fromSilence ? longSize / 2 / sampleRate : -Infinity;
  const hatBursts = pickPeaks(hat.flux, shortHopSeconds, shortCenter, factor, FLOOR.hat * strictness, Math.min(minInterval, 0.05))
    .filter((candidate) => audible(hat, candidate) && hat.spread[candidate.frame]! >= MIN_SPREAD
      && noisinessAt(hatFine, candidate.seconds) >= minNoisiness
      && !near(snareBursts, candidate.seconds)
      && (candidate.seconds >= opening || isBurst(hat.energy, candidate.frame, shortHopSeconds)));
  const hats = withoutKickClicks(hatBursts, hat, 0.02);

  const hits = [
    ...(kinds.has('kick') ? toHits('kick', kicks) : []),
    ...(kinds.has('snare') ? toHits('snare', snares) : []),
    ...(kinds.has('hat') ? toHits('hat', hats) : []),
  ];
  return hits.sort((a, b) => a.seconds - b.seconds || a.kind.localeCompare(b.kind));
}
