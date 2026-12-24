import {describe, expect, it} from 'vitest';
import {
  AudioMeterDisplay,
  LoudnessEstimator,
  LoudnessHistogram,
  createAudioMeterDisplay,
  type AudioMeterDisplaySource,
} from '../../src/analyze/headless/meter-display';
import {
  AUDIO_METER_DISPLAY_TYPES,
  alignTrigger,
  bandLevels,
  describeFrequency,
  fractionOf,
  frequencyAt,
  kWeightingRatio,
  peakFrequency,
  projectSpectrum,
  spectralCentroid,
  stereoCorrelation,
  stereoField,
  ppmDeflection,
  ppmMarkDeflection,
  vuDeflection,
  vuFromRms,
  windowLevel,
} from '../../src/analyze/core/meter-math';

const SAMPLE_RATE = 48_000;
const BINS = 16;

function sine(hz: number, length: number, amplitude: number, phase = 0): Float32Array {
  const out = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    out[index] = amplitude * Math.sin((2 * Math.PI * hz * index) / SAMPLE_RATE + phase);
  }
  return out;
}

interface FakeSource extends AudioMeterDisplaySource {
  time: Float32Array;
  spectrum: Float32Array;
  decibels: Float32Array;
  stereo?: {left: Float32Array; right: Float32Array};
  reads: string[];
}

function source(overrides: Partial<Pick<FakeSource, 'time' | 'spectrum' | 'decibels' | 'stereo'>> = {}): FakeSource {
  const spectrum = overrides.spectrum ?? Float32Array.from({length: BINS}, (_, bin) => (bin === 4 ? 1 : bin === 3 || bin === 5 ? 0.5 : 0));
  const fake: FakeSource = {
    time: overrides.time ?? sine(480, 2_048, 0.5),
    spectrum,
    decibels: overrides.decibels ?? Float32Array.from(spectrum, (value) => (value > 0 ? -100 + value * 70 : -Infinity)),
    stereo: overrides.stereo,
    reads: [],
    frequencyInfo: {sampleRate: SAMPLE_RATE, frequencyBinCount: BINS, minDecibels: -100, maxDecibels: -30},
    readTimeDomain() { fake.reads.push('time'); return fake.time; },
    readFrequency() { fake.reads.push('frequency'); return fake.spectrum; },
    readFrequencyDecibels() { fake.reads.push('decibels'); return fake.decibels; },
    readStereo() { fake.reads.push('stereo'); return fake.stereo; },
  };
  return fake;
}

describe('frequency axis helpers', () => {
  it('round-trips fractions and frequencies on every scale', () => {
    for (const scale of ['log', 'mel', 'linear'] as const) {
      for (const fraction of [0, 0.25, 0.5, 1]) {
        expect(fractionOf(frequencyAt(fraction, scale), scale)).toBeCloseTo(fraction, 6);
      }
      expect(frequencyAt(0, scale)).toBeCloseTo(20);
      expect(frequencyAt(1, scale)).toBeCloseTo(20_000);
    }
    expect(frequencyAt(0.5, 'log')).toBeCloseTo(Math.sqrt(20 * 20_000), 6);
    expect(frequencyAt(0.5, 'linear')).toBeCloseTo(10_010);
    expect(fractionOf(-5, 'log')).toBe(0);
    expect(fractionOf(Number.NaN, 'log')).toBe(0);
    expect(fractionOf(40_000, 'log')).toBe(1);
  });

  it('projects bins by maximum for wide cells and by interpolation for narrow ones', () => {
    const bins = Float32Array.from([0, 0.2, 0.4, 0.6, 0.8, 1, 0.5, 0.1]);
    // Linear axis over 0..sampleRate/2 with 8 bins: two bins per column.
    const wide = projectSpectrum(bins, 16, 4, 'linear', 0, 8);
    expect(wide).toHaveLength(4);
    for (const [index, expected] of [0.2, 0.6, 1, 0.5].entries()) expect(wide[index]).toBeCloseTo(expected, 6);
    const narrow = projectSpectrum(bins, 16, 16, 'linear', 0, 8);
    expect(narrow).toHaveLength(16);
    expect(narrow[1]).toBeGreaterThan(0);
    expect(narrow[1]).toBeLessThan(0.2);
    const scratch = new Float32Array(4);
    expect(projectSpectrum(bins, 16, 4, 'linear', 0, 8, scratch)).toBe(scratch);
    expect(Array.from(projectSpectrum(new Float32Array(0), 16, 3, 'log'))).toEqual([0, 0, 0]);
  });

  it('names frequencies and finds the interpolated peak', () => {
    expect(describeFrequency(440)).toEqual({note: 'A4', cents: 0, midi: 69});
    expect(describeFrequency(446).note).toBe('A4');
    expect(describeFrequency(446).cents).toBe(23);
    expect(describeFrequency(32.7).note).toBe('C1');
    expect(describeFrequency(0).note).toBe('');
    const bins = Float32Array.from([0, 0, 0.5, 1, 0.5, 0, 0, 0]);
    const symmetric = peakFrequency(bins, 1_600);
    expect(symmetric?.bin).toBe(3);
    expect(symmetric?.hz).toBeCloseTo(300);
    const skewed = peakFrequency(Float32Array.from([0, 0, 0.2, 1, 0.8, 0, 0, 0]), 1_600);
    expect(skewed?.hz).toBeGreaterThan(300);
    expect(skewed?.hz).toBeLessThan(400);
    expect(peakFrequency(new Float32Array(8), 1_600)).toBeUndefined();
    expect(spectralCentroid(Float32Array.from([0, 0, 0, 1]), 800)).toBeCloseTo(300);
    expect(spectralCentroid(new Float32Array(4), 800)).toBe(0);
  });
});

describe('time-domain helpers', () => {
  it('measures level, aligns a trigger and correlates channels', () => {
    const square = Float32Array.from([-1, -1, 1, 1, -1, -1, 1, 1]);
    expect(windowLevel(square)).toEqual({meanSquare: 1, peak: 1});
    expect(windowLevel(Float32Array.from([Number.NaN, 0.5])).peak).toBe(0.5);
    expect(alignTrigger(square, 4, 'rising')).toEqual({start: 2, triggered: true});
    expect(alignTrigger(square, 4, 'off')).toEqual({start: 4, triggered: false});
    expect(alignTrigger(new Float32Array(8).fill(0.3), 4, 'rising')).toEqual({start: 4, triggered: false});
    expect(alignTrigger(square, 100, 'rising')).toEqual({start: 0, triggered: false});
    const left = sine(100, 480, 0.5);
    expect(stereoCorrelation(left, left)).toBeCloseTo(1);
    expect(stereoCorrelation(left, Float32Array.from(left, (value) => -value))).toBeCloseTo(-1);
    expect(stereoCorrelation(left, new Float32Array(480))).toBe(0);
    expect(Math.abs(stereoCorrelation(left, sine(100, 480, 0.5, Math.PI / 2)))).toBeLessThan(0.05);
  });

  it('calibrates VU so a sine at the reference level reads 0 and deflects linearly in amplitude', () => {
    const referencePeak = Math.pow(10, -18 / 20);
    expect(vuFromRms(referencePeak / Math.SQRT2, -18)).toBeCloseTo(0, 9);
    expect(vuFromRms(0, -18)).toBe(-Infinity);
    expect(vuDeflection(3)).toBeCloseTo(1);
    expect(vuDeflection(0)).toBeCloseTo(0.708, 3);
    expect(vuDeflection(-20)).toBeCloseTo(0.0708, 3);
    expect(vuDeflection(-Infinity)).toBe(0);
    expect(vuDeflection(12)).toBe(1);
  });

  it('estimates loudness from timestamped windows', () => {
    const estimator = new LoudnessEstimator(3_000);
    expect(estimator.read(0, 400, 'k')).toBe(-Infinity);
    for (let time = 0; time <= 1_000; time += 50) estimator.push(time, 1, 0.25);
    expect(estimator.read(1_000, 400, 'k')).toBeCloseTo(-0.691, 6);
    expect(estimator.read(1_000, 400, 'none')).toBeCloseTo(10 * Math.log10(0.25), 6);
    estimator.push(5_000, 0, 0);
    expect(estimator.length).toBe(1);
    expect(estimator.read(5_000, 400, 'k')).toBe(-Infinity);
    estimator.clear();
    expect(estimator.length).toBe(0);
    expect(kWeightingRatio(Float32Array.from([-20, -20]), Float32Array.from([1, 1]))).toBeCloseTo(1);
    expect(kWeightingRatio(Float32Array.from([-20, -Infinity]), Float32Array.from([2, 0.5]))).toBeCloseTo(2);
    expect(kWeightingRatio(new Float32Array(0), new Float32Array(0))).toBe(1);
  });
});

describe('AudioMeterDisplay', () => {
  it('defaults, validates and reconfigures its options', () => {
    const display = createAudioMeterDisplay({type: 'bogus' as never, bands: 'nope' as never, windowSeconds: 0.1});
    expect(display.type).toBe('vu');
    expect(display.bands).toBe('third');
    expect(display.windowSeconds).toBe(0.5);
    expect(display.wantsStereo).toBe(false);
    display.configure({type: 'stereometer', bands: 'octave', loudnessMode: 'rms-slow', gain: 2});
    expect(display.type).toBe('stereometer');
    expect(display.wantsStereo).toBe(true);
    expect(display.bands).toBe('octave');
    expect(display.loudnessMode).toBe('rms-slow');
    expect(display.gain).toBe(2);
    // Every type is a meter read by a standard: no spectrum to probe or triggered
    // trace (DEC-165), and no scrolling waveform or spectrogram (DEC-167).
    expect(AUDIO_METER_DISPLAY_TYPES).toEqual(['vu', 'ppm', 'peak', 'loudness', 'history', 'rta', 'stereometer', 'tuner']);
    for (const retired of ['spectrum', 'oscilloscope', 'waveform', 'spectrogram']) {
      display.configure({type: retired as never});
      expect(display.type).toBe('vu');
      display.configure({type: 'stereometer'});
    }
  });

  it('reads a VU window with ballistics, hold and indicator lamps', () => {
    const display = new AudioMeterDisplay({type: 'vu', peakDecay: 0.1});
    const quiet = source({time: sine(480, 2_048, 0.05)});
    const first = display.capture(quiet, 0);
    expect(first.type).toBe('vu');
    if (first.type !== 'vu') return;
    const rms = Math.sqrt(windowLevel(quiet.time).meanSquare);
    expect(first.vu).toBeCloseTo(vuFromRms(rms, -18), 6);
    expect(first.deflection).toBeCloseTo(vuDeflection(first.vu), 6);
    expect(first.hold).toBeCloseTo(first.deflection, 6);
    expect(first.peakLit).toBe(false);
    expect(first.clipLit).toBe(false);
    expect(first.silent).toBe(false);

    const loud = source({time: sine(480, 2_048, 0.999_95)});
    const second = display.capture(loud, 16);
    if (second.type !== 'vu') return;
    // 16 ms into a 65 ms time constant the needle has not reached the new level.
    expect(second.vu).toBeGreaterThan(first.vu);
    expect(second.vu).toBeLessThan(vuFromRms(Math.sqrt(windowLevel(loud.time).meanSquare), -18));
    expect(second.peakLit).toBe(true);
    expect(second.clipLit).toBe(true);
    expect(second.hold).toBeGreaterThanOrEqual(second.deflection);
    const silent = display.capture(source({time: new Float32Array(2_048)}), 2_000);
    if (silent.type !== 'vu') return;
    expect(silent.silent).toBe(true);
    expect(silent.peakLit).toBe(false);
    expect(silent.clipLit).toBe(false);
    expect(silent.peakDbfs).toBe(-Infinity);
  });

  it('reads loudness from the stereo branch when present and from a doubled mono window otherwise', () => {
    const display = new AudioMeterDisplay({type: 'loudness', loudnessMode: 'rms-slow'});
    const mono = source({time: sine(1_000, 2_048, 0.5)});
    const fallback = display.capture(mono, 0);
    if (fallback.type !== 'loudness') return;
    expect(fallback.stereo).toBe(false);
    expect(fallback.unit).toBe('dB');
    expect(fallback.value).toBeCloseTo(10 * Math.log10(windowLevel(mono.time).meanSquare), 3);
    expect(mono.reads).not.toContain('decibels');

    display.clear();
    const left = sine(1_000, 2_048, 0.5);
    const right = sine(1_000, 2_048, 0.25);
    const stereo = source({stereo: {left, right}});
    const summed = display.capture(stereo, 0);
    if (summed.type !== 'loudness') return;
    expect(summed.stereo).toBe(true);
    expect(summed.value).toBeCloseTo(10 * Math.log10((windowLevel(left).meanSquare + windowLevel(right).meanSquare) / 2), 3);
    expect(summed.peakDbfs).toBeCloseTo(20 * Math.log10(0.5), 1);

    display.configure({loudnessMode: 'momentary'});
    const weighted = display.capture(stereo, 50);
    if (weighted.type !== 'loudness') return;
    expect(weighted.unit).toBe('LUFS');
    expect(weighted.mode).toBe('momentary');
    expect(Number.isFinite(weighted.value)).toBe(true);
    expect(stereo.reads).toContain('decibels');
    expect(weighted.peakHoldDbfs).toBeGreaterThanOrEqual(weighted.peakDbfs);
  });

  it('reads a quasi-peak programme level per channel with the PPM\'s attack and return', () => {
    const display = new AudioMeterDisplay({type: 'ppm'});
    expect(display.wantsStereo).toBe(true);
    const aligned = sine(480, 2_048, Math.pow(10, -18 / 20));
    let snapshot = display.capture(source({stereo: {left: aligned, right: sine(480, 2_048, Math.pow(10, -26 / 20))}}), 0);
    if (snapshot.type !== 'ppm') throw new Error('ppm');
    expect(snapshot.channels.map((channel) => channel.label)).toEqual(['L', 'R']);
    // A steady tone at the reference reads mark 4; one 8 dB under reads mark 2.
    expect(snapshot.channels[0]!.dbfs).toBeCloseTo(-18, 0);
    // Within half a decibel: the attack approaches a steady tone's peak.
    expect(Math.abs(snapshot.channels[0]!.deflection - ppmMarkDeflection(4))).toBeLessThan(0.5 / 26);
    expect(Math.abs(snapshot.channels[1]!.deflection - ppmMarkDeflection(2))).toBeLessThan(0.5 / 26);
    // A second of silence returns 24/2.8 dB.
    const silent = new Float32Array(2_048);
    snapshot = display.capture(source({stereo: {left: silent, right: silent}}), 1_000);
    if (snapshot.type !== 'ppm') throw new Error('ppm');
    expect(snapshot.channels[0]!.dbfs).toBeCloseTo(-18 - 24 / 2.8, 0);
    // A 10 ms burst reads within 2 dB of its level: the attack, not the window's sample peak.
    const burst = new Float32Array(2_048);
    burst.set(sine(1_000, 480, 0.5), 1_000);
    const fresh = new AudioMeterDisplay({type: 'ppm'}).capture(source({time: burst}), 0);
    if (fresh.type !== 'ppm') throw new Error('ppm');
    expect(fresh.channels.map((channel) => channel.label)).toEqual(['M']);
    expect(fresh.channels[0]!.dbfs).toBeGreaterThan(20 * Math.log10(0.5) - 2);
    expect(ppmDeflection(-Infinity)).toBe(0);
    expect(ppmMarkDeflection(7)).toBe(1);
  });

  it('reads band levels in octaves or thirds, averaged and held', () => {
    const display = new AudioMeterDisplay({type: 'rta', bands: 'octave'});
    // The fake spectrum is loud at 6 kHz (bin 4 of 1.5 kHz bins) and quiet at 4.5 and 7.5 kHz.
    let snapshot = display.capture(source(), 0);
    if (snapshot.type !== 'rta') throw new Error('rta');
    expect(snapshot.centers).toEqual([31.5, 63, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000]);
    expect(snapshot.ceilingDb).toBe(-20);
    expect(snapshot.floorDb).toBe(-80);
    const band = (center: number) => snapshot.type === 'rta' ? snapshot.levels[snapshot.centers.indexOf(center)]! : Number.NaN;
    expect(band(8_000)).toBeCloseTo(10 * Math.log10(Math.pow(10, -3) + Math.pow(10, -6.5)), 3);
    expect(band(4_000)).toBeCloseTo(-65, 3);
    expect(band(31.5)).toBe(-Infinity);
    expect(snapshot.silent).toBe(false);
    // Silence: the bands fall through the 125 ms average while the holds stay.
    snapshot = display.capture(source({spectrum: new Float32Array(BINS), decibels: new Float32Array(BINS).fill(-Infinity)}), 16);
    if (snapshot.type !== 'rta') throw new Error('rta');
    const index = snapshot.centers.indexOf(8_000);
    expect(snapshot.levels[index]!).toBeLessThan(-30);
    expect(snapshot.holds[index]!).toBeGreaterThan(snapshot.levels[index]!);
    display.configure({bands: 'third'});
    const thirds = display.capture(source(), 32);
    if (thirds.type !== 'rta') throw new Error('rta');
    expect(thirds.centers[0]).toBe(25);
    expect(thirds.centers.at(-1)).toBe(20_000);
    expect(bandLevels(new Float32Array(0), 48_000, [1_000], 'octave')[0]).toBe(-Infinity);
  });

  it('mirrors a mono window for the stereometer and smooths correlation', () => {
    const display = new AudioMeterDisplay({type: 'stereometer', gain: 1});
    const mono = source();
    const mirrored = display.capture(mono, 0);
    if (mirrored.type !== 'stereometer') return;
    expect(mirrored.stereo).toBe(false);
    expect(Array.from(mirrored.right)).toEqual(Array.from(mirrored.left));
    expect(mirrored.correlation).toBeCloseTo(1);
    expect(mirrored.gain).toBe(1);
    expect(mirrored.hue).toBeGreaterThan(0);

    const left = sine(1_000, 2_048, 0.5);
    const inverted = Float32Array.from(left, (value) => -value);
    const wide = display.capture(source({stereo: {left, right: inverted}}), 100);
    if (wide.type !== 'stereometer') return;
    expect(wide.stereo).toBe(true);
    // 100 ms into a 250 ms time constant: on the way to -1 but not there yet.
    expect(wide.correlation).toBeLessThan(0.5);
    expect(wide.correlation).toBeGreaterThan(-1);
    const silent = display.capture(source({stereo: {left: new Float32Array(8), right: new Float32Array(8)}}), 200);
    if (silent.type !== 'stereometer') return;
    expect(silent.silent).toBe(true);
    expect(silent.correlation).toBe(0);
  });
});

describe('letting go of what the meter holds (DEC-168)', () => {
  it('resets each channel\'s peak hold and clip lamp, and the band maxima, without clearing what it integrates', () => {
    const display = new AudioMeterDisplay({type: 'peak'});
    const loud = sine(480, 2_048, 1);
    const silent = new Float32Array(2_048);
    display.capture(source({stereo: {left: loud, right: loud}}), 0);
    const held = display.capture(source({stereo: {left: silent, right: silent}}), 500);
    if (held.type !== 'peak') throw new Error('peak');
    expect(held.channels[0]!.holdDbfs).toBeCloseTo(0, 1);
    expect(held.channels[0]!.clip).toBe(true);
    display.resetHolds();
    const reset = display.capture(source({stereo: {left: silent, right: silent}}), 600);
    if (reset.type !== 'peak') throw new Error('peak');
    expect(reset.channels[0]!.holdDbfs).toBe(reset.channels[0]!.peakDbfs);
    expect(reset.channels[0]!.clip).toBe(false);

    const bands = new AudioMeterDisplay({type: 'rta'});
    const first = bands.capture(source(), 0);
    if (first.type !== 'rta') throw new Error('rta');
    const quietDecibels = Float32Array.from({length: BINS}, () => -Infinity);
    const quieter = bands.capture(source({decibels: quietDecibels}), 100);
    if (quieter.type !== 'rta') throw new Error('rta');
    const loudest = Math.max(...quieter.holds);
    expect(loudest).toBeGreaterThan(Math.max(...quieter.levels));
    bands.resetHolds();
    const after = bands.capture(source({decibels: quietDecibels}), 200);
    if (after.type !== 'rta') throw new Error('rta');
    expect(Math.max(...after.holds)).toBeLessThan(loudest);
    expect([...after.holds]).toEqual([...after.levels]);
  });
});

describe('the meter types DEC-164 adds', () => {
  it('reads each channel\'s sample peak with an instant attack, a 20 dB in 1.7 s release, a 1.5 s hold and a clip lamp', () => {
    const display = new AudioMeterDisplay({type: 'peak'});
    const loud = sine(480, 2_048, 1);
    const quiet = sine(480, 2_048, 0.1);
    const first = display.capture(source({stereo: {left: loud, right: quiet}}), 0);
    if (first.type !== 'peak') throw new Error('peak');
    expect(first.stereo).toBe(true);
    expect(first.channels.map((channel) => channel.label)).toEqual(['L', 'R']);
    expect(first.channels[0]!.peakDbfs).toBeCloseTo(0, 1);
    expect(first.channels[1]!.peakDbfs).toBeCloseTo(-20, 1);
    expect(first.channels[0]!.clip).toBe(true);
    // One second of silence: the level falls by 20/1.7 dB, the hold stays.
    const silent = new Float32Array(2_048);
    const later = display.capture(source({stereo: {left: silent, right: silent}}), 1_000);
    if (later.type !== 'peak') throw new Error('peak');
    expect(later.channels[0]!.peakDbfs).toBeCloseTo(-20 / 1.7, 1);
    expect(later.channels[0]!.holdDbfs).toBeCloseTo(0, 1);
    expect(later.channels[0]!.clip).toBe(true);
    // Past the hold, it follows the release; past 2 s the clip lamp goes out.
    const after = display.capture(source({stereo: {left: silent, right: silent}}), 2_500);
    if (after.type !== 'peak') throw new Error('peak');
    expect(after.channels[0]!.holdDbfs).toBeCloseTo(after.channels[0]!.peakDbfs, 6);
    expect(after.channels[0]!.clip).toBe(false);
    // Without the stereo branch there is one summed channel.
    const mono = new AudioMeterDisplay({type: 'peak'}).capture(source({time: quiet}), 0);
    if (mono.type !== 'peak') throw new Error('peak');
    expect(mono.channels.map((channel) => channel.label)).toEqual(['M']);
    expect(new AudioMeterDisplay({type: 'peak'}).wantsStereo).toBe(true);
  });

  it('gates integrated loudness and reads the loudness range as BS.1770 and EBU Tech 3342 do', () => {
    const steady = new LoudnessHistogram();
    for (let index = 0; index < 100; index += 1) steady.add(-23);
    expect(steady.integrated()).toBeCloseTo(-23, 1);
    expect(steady.range()).toBeCloseTo(0, 6);
    // Silence under -70 LUFS and quiet passages more than 10 LU under the programme are gated out.
    const gated = new LoudnessHistogram();
    for (let index = 0; index < 100; index += 1) gated.add(-20);
    for (let index = 0; index < 100; index += 1) gated.add(-45);
    for (let index = 0; index < 100; index += 1) gated.add(-Infinity);
    expect(gated.count).toBe(200);
    expect(gated.integrated()).toBeCloseTo(-20, 1);
    // A range of short-term readings from -30 to -10: LRA is the 10th to 95th percentile.
    const spread = new LoudnessHistogram();
    for (let value = -30; value <= -10; value += 0.5) spread.add(value);
    expect(spread.range()).toBeGreaterThan(15);
    expect(spread.range()).toBeLessThan(20);
  });

  it('keeps a loudness history and reads its integrated loudness after a whole block', () => {
    const display = new AudioMeterDisplay({type: 'history'});
    const tone = sine(480, 2_048, 0.25);
    let snapshot = display.capture(source({time: tone}), 0);
    if (snapshot.type !== 'history') throw new Error('history');
    expect(snapshot.integrated).toBe(-Infinity);
    for (let time = 16; time <= 4_000; time += 16) snapshot = display.capture(source({time: tone}), time);
    if (snapshot.type !== 'history') throw new Error('history');
    expect(Number.isFinite(snapshot.integrated)).toBe(true);
    expect(snapshot.integrated).toBeCloseTo(snapshot.momentary, 0);
    expect(snapshot.history.rows).toBe(2);
    expect(snapshot.history.length).toBeGreaterThan(10);
    expect(snapshot.range).toBeCloseTo(0, 0);
  });

  it('names the note of a voice with its cents, holds it briefly and lets it go', () => {
    const display = new AudioMeterDisplay({type: 'tuner'});
    const sharpA = sine(440 * Math.pow(2, 10 / 1_200), 2_048, 0.5);
    let snapshot = display.capture(source({time: sharpA}), 0);
    if (snapshot.type !== 'tuner') throw new Error('tuner');
    expect(snapshot.note).toBe('A4');
    expect(snapshot.cents).toBeCloseTo(10, 0);
    expect(snapshot.live).toBe(true);
    const silent = new Float32Array(2_048);
    snapshot = display.capture(source({time: silent}), 200);
    if (snapshot.type !== 'tuner') throw new Error('tuner');
    expect([snapshot.note, snapshot.live]).toEqual(['A4', false]);
    snapshot = display.capture(source({time: silent}), 700);
    if (snapshot.type !== 'tuner') throw new Error('tuner');
    expect([snapshot.note, snapshot.hz]).toEqual(['', undefined]);
  });

  /** A plucked string whose second partial is its strongest: a short window mistakes it for the octave above. */
  function string(hz: number, seconds: number, sampleRate: number): Float32Array {
    const out = new Float32Array(Math.round(seconds * sampleRate));
    for (let partial = 1; partial <= 6 && partial * hz < sampleRate / 2; partial++) {
      const turn = 2 * Math.PI * partial * hz / sampleRate, level = 0.15 * (partial === 2 ? 1.4 : 1 / partial);
      for (let i = 0; i < out.length; i++) out[i]! += level * Math.sin(turn * i + partial) * Math.min(1, i / sampleRate * 500);
    }
    return out;
  }

  /** Read a stream 60 times a second: the note of each frame, or a dash. The analyser holds 1024 samples, as a meter's own tap does. */
  function tune(stream: Float32Array, sampleRate: number, long: number | undefined): string[] {
    const display = new AudioMeterDisplay({type: 'tuner'});
    const heard = new Float32Array(8_192 + stream.length); // After a silence as long as any window.
    heard.set(stream, 8_192);
    const at = (end: number, length: number) => heard.subarray(8_192 + end - length, 8_192 + end);
    const notes: string[] = [];
    for (let frame = 1; frame * sampleRate / 60 <= stream.length; frame++) {
      const end = Math.round(frame * sampleRate / 60);
      const read = {...source({time: at(end, 1_024)}), frequencyInfo: {sampleRate, frequencyBinCount: 512, minDecibels: -100, maxDecibels: -30}};
      const snapshot = display.capture(long ? {...read, readLongWindow: () => at(end, long)} : read, frame * 1_000 / 60);
      if (snapshot.type !== 'tuner') throw new Error('tuner');
      notes.push(snapshot.live ? snapshot.note : '—');
    }
    return notes;
  }

  it.each([[44_100, 4_096, 3], [48_000, 4_096, 1], [96_000, 8_192, 3]])(
    'names the notes from A0 to C8 at %i Hz from the long window, whatever the analyser holds', (sampleRate, long, step) => {
      expect(new AudioMeterDisplay({type: 'tuner'}).wantsLongWindow).toBe(true);
      expect(new AudioMeterDisplay({type: 'vu'}).wantsLongWindow).toBe(false);
      const missed: string[] = [];
      for (let midi = 21; midi <= 108; midi += step) {
        const hz = 440 * 2 ** ((midi - 69) / 12), {note} = describeFrequency(hz);
        const notes = tune(string(hz, 0.2, sampleRate), sampleRate, long);
        // A tenth of a second after the attack it is there, and it stays.
        for (const [frame, read] of notes.entries()) if (frame > 6 && read !== note) missed.push(`${note} frame ${frame}: ${read}`);
      }
      expect(missed).toEqual([]);
    });

  it('shows a change to an ordinary note at once and to a low one within a tenth of a second, and nothing in between', () => {
    const sampleRate = 48_000, step = Math.round(0.4 * sampleRate);
    for (const [notes, least] of [[[45, 52, 57, 64, 71], 4], [[28, 23, 33, 26, 45], 7]] as const) {
      const stream = new Float32Array(notes.length * step);
      notes.forEach((midi, index) => stream.set(string(440 * 2 ** ((midi - 69) / 12), 0.4, sampleRate), index * step));
      const read = tune(stream, sampleRate, 4_096);
      notes.forEach((midi, index) => {
        const {note} = describeFrequency(440 * 2 ** ((midi - 69) / 12)), frames = read.slice(index * 24, (index + 1) * 24);
        expect(frames.indexOf(note), `${note}: ${frames.join(' ')}`).toBeLessThanOrEqual(least);
        expect(new Set(frames.slice(least)), note).toEqual(new Set([note]));
      });
    }
  });

  it('reads what it can from a source without a long window', () => {
    // 0.4.0's source shape. Half of a longer analyser window serves the ordinary notes.
    expect(new Set(tune(string(110, 0.3, 48_000), 48_000, undefined).slice(5))).toEqual(new Set(['A2']));
    const low = new AudioMeterDisplay({type: 'tuner'}), stream = string(41.2, 0.4, 48_000);
    expect(low.capture(source({time: stream.subarray(stream.length - 8_192)}), 0)).toMatchObject({note: 'E1', live: true});
  });

  it('forgets the previous octave on source replacement and after silence', () => {
    const high = sine(440, 2_048, 0.5);
    const ambiguous = sine(220, 2_048, 0.025).map((sample, i) => sample + high[i]!);
    const display = new AudioMeterDisplay({type: 'tuner'});
    display.capture(source({time: high}), 0);
    expect(display.capture(source({time: ambiguous}), 50)).toMatchObject({note: 'A4', live: true});
    display.clear();
    expect(display.capture(source({time: ambiguous}), 100)).toMatchObject({note: 'A3', live: true});
    display.capture(source({time: high}), 150);
    display.capture(source({time: new Float32Array(2_048)}), 900);
    expect(display.capture(source({time: ambiguous}), 950)).toMatchObject({note: 'A3', live: true});
  });

  it('reads the stereo field: balance, width and a history of the correlation', () => {
    const tone = sine(480, 2_048, 0.5);
    expect(stereoField(tone, tone)).toEqual({balance: 0, width: 0});
    expect(stereoField(tone, Float32Array.from(tone, (value) => -value)).width).toBeCloseTo(1, 6);
    expect(stereoField(tone, new Float32Array(2_048)).balance).toBeCloseTo(-1, 6);
    expect(stereoField(new Float32Array(2_048), tone).balance).toBeCloseTo(1, 6);
    const display = new AudioMeterDisplay({type: 'stereometer'});
    const snapshot = display.capture(source({stereo: {left: tone, right: Float32Array.from(tone, (value) => value * 0.5)}}), 0);
    if (snapshot.type !== 'stereometer') throw new Error('stereometer');
    expect(snapshot.balance).toBeCloseTo(-1 / 3, 3);
    expect(snapshot.width).toBeCloseTo(0.1, 2);
    expect(snapshot.history?.rows).toBe(2);
    expect(snapshot.history?.length).toBe(1);
  });
});

