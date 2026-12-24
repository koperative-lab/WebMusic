// What every analysis makes of the PCM it is given: a sample no recording can
// hold counts as silence and costs its own moment, and a low sample rate
// leaves out what it cannot hold instead of failing the rest. A setting it
// cannot use is refused by name.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleContext, type Message} from '@webmusic/kernel/module';
import {BeatGrid, createAudioClip} from '../../src/core';
import * as analyze from '../../src/analyze/core';
import {
  acquireAudioTimeline, AnalysisJob, createAudioAnalysisSession, createAudioFrameReader, createAudioMeterController,
  createAudioMeterDisplay, createRealtimeAnalyzer, type AudioMeterDisplaySource, type RealtimeFrame,
} from '../../src/analyze/headless';
import {AUDIO_METER_DISPLAY_TYPES, calculateLevelMeter} from '../../src/analyze/core/meter-math';
import {sharedBuffersFor} from '../../src/play/headless/buffers';
import {trackPitchFrames} from '../../src/core/dsp/pitch';
import {pcmAnalyser} from '../../../../test/analyser';

const RATE = 16_000;
/** Numbers no recording holds. The last is finite, and its square leaves a Float32. */
const BROKEN = [NaN, Infinity, -Infinity, 3e38];

/** Two channels of struck notes, one every half second, over a held bass. */
function tune(sampleRate = RATE, seconds = 3): [Float32Array, Float32Array] {
  const length = Math.round(seconds * sampleRate);
  const left = new Float32Array(length), right = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const at = i / sampleRate, note = Math.floor(2 * at), since = at - note / 2;
    const struck = .4 * Math.exp(-6 * since) * Math.sin(2 * Math.PI * [220, 277.2, 329.6, 440][note % 4]! * since);
    const held = .1 * Math.sin(2 * Math.PI * 110 * at);
    left[i] = struck + held;
    right[i] = .6 * struck + held;
  }
  return [left, right];
}

/** The tune with one broken sample a channel, inside two different notes, and the same with silence there. */
function damaged(value: number) {
  const broken = tune(), silenced = tune();
  broken[0][20_123] = broken[1][31_007] = value;
  silenced[0][20_123] = silenced[1][31_007] = 0;
  return {broken, silenced};
}

const clipOf = (channelData: Float32Array[], sampleRate = RATE) => createAudioClip({sampleRate, channelData});

afterEach(() => { vi.useRealTimers(); });

describe('a sample no recording can hold', () => {
  const grid = BeatGrid.fromTempo(120, 3);
  const direct: Record<string, (channels: Float32Array[]) => unknown> = {
    computePeaks: channels => analyze.computePeaks(channels, RATE),
    measureLoudness: channels => analyze.measureLoudness(channels, RATE),
    computeSpectrogram: channels => analyze.computeSpectrogram(channels[0]!, RATE),
    detectOnsetEvents: channels => analyze.detectOnsetEvents(channels, RATE),
    detectNoteOnsets: channels => analyze.detectNoteOnsets(channels[0]!, RATE),
    detectDrumHits: channels => analyze.detectDrumHits(channels, RATE),
    detectTempo: channels => analyze.detectTempo(channels, RATE),
    detectDownbeats: channels => analyze.detectDownbeats(channels, RATE, grid),
    detectAudioKey: channels => analyze.detectAudioKey(channels, RATE),
    'detectAudioKey of the mix': channels => analyze.detectAudioKey(channels, RATE, {channelMode: 'mix'}),
    detectPitch: channels => analyze.detectPitch(channels[0]!.subarray(19_500, 21_548), RATE),
    trackPitch: channels => analyze.trackPitch(channels[0]!, RATE),
    'trackPitch in a register': channels => analyze.trackPitch(channels[0]!, RATE, {minFreq: 80, maxFreq: 160}),
    'the pitch frames View draws': channels => trackPitchFrames(channels, RATE),
    computeChromaFrames: channels => analyze.computeChromaFrames(channels, RATE),
    detectAudioChords: channels => analyze.detectAudioChords(channels, RATE),
    measureStereo: channels => analyze.measureStereo(channels[0]!, channels[1]!),
    trackStereo: channels => analyze.trackStereo(channels, RATE),
    measureStereoBands: channels => analyze.measureStereoBands(channels, RATE),
    detectSections: channels => analyze.detectSections(channels, RATE),
    computeBandEnvelopes: channels => analyze.computeBandEnvelopes(channels, RATE),
    trackParts: channels => analyze.trackParts(channels, RATE),
    extractFeatures: channels => analyze.extractFeatures(channels[0]!, RATE, analyze.AUDIO_FEATURE_NAMES),
    summarizeClip: channels => analyze.summarizeClip(clipOf(channels)),
  };
  for (const [name, run] of Object.entries(direct)) {
    it(`counts as silence for ${name}`, async () => {
      for (const value of BROKEN) {
        const {broken, silenced} = damaged(value);
        const given = broken.map(channel => channel.slice());
        expect(await run(broken), String(value)).toEqual(await run(silenced));
        expect(broken, 'the caller\'s samples stay as they are').toEqual(given);
      }
    });
  }

  it('leaves every task of a session the result of the clip with silence in its place', async () => {
    for (const value of [NaN, Infinity]) {
      const {broken, silenced} = damaged(value);
      const read = (channels: Float32Array[]) => createAudioAnalysisSession(clipOf(channels), {tasks: analyze.ANALYSIS_KINDS}).analyze();
      const result = await read(broken);
      expect(result).toEqual(await read(silenced));
      expect(Number.isFinite(result.loudness.integratedLufs)).toBe(true);
    }
  });

  it('does not make an unchanged clip look edited', async () => {
    const {broken} = damaged(NaN);
    const session = createAudioAnalysisSession(clipOf(broken), {tasks: ['peaks', 'onsets']});
    const first = await session.analyze();
    expect(await session.update(clipOf(broken.map(channel => channel.slice())))).toBe(first);
  });

  it('costs a frame reader and a timeline its own window and no other', async () => {
    const size = 1024;
    for (const smoothing of [0, .5]) {
      for (const value of BROKEN) {
        const {broken, silenced} = damaged(value);
        const damagedReader = createAudioFrameReader(RATE, {fftSize: size, smoothing}), control = createAudioFrameReader(RATE, {fftSize: size, smoothing});
        for (let start = 18_000; start + size <= 34_000; start += size) {
          const windowOf = (channels: Float32Array[]) => channels.map(channel => channel.slice(start, start + size));
          const frame = damagedReader.read(windowOf(broken));
          expect(frame).toEqual(control.read(windowOf(silenced)));
          expect(Object.values(frame).every(Number.isFinite)).toBe(true);
        }
      }
    }
    const {broken, silenced} = damaged(NaN);
    const held = acquireAudioTimeline(clipOf(broken)), control = acquireAudioTimeline(clipOf(silenced));
    expect((await held.ready).data).toEqual((await control.ready).data);
    held.release();
    control.release();
  });

  it('counts as silence in the arithmetic of a stereo meter', () => {
    const {broken, silenced} = damaged(NaN);
    expect(analyze.measureStereo(broken[0], broken[1])).toEqual(analyze.measureStereo(silenced[0], silenced[1]));
  });
});

/** An analyser whose window is what `fill` writes. */
function analyser(fill: (data: Float32Array) => void, fftSize = 256) {
  const node = {
    fftSize, frequencyBinCount: fftSize / 2, smoothingTimeConstant: 0, minDecibels: -100, maxDecibels: -30, context: {sampleRate: RATE},
    getFloatTimeDomainData: fill,
  };
  return node as unknown as AnalyserNode;
}

describe('a broken sample in a live signal', () => {
  it('leaves every reading after it the one it would have been, whatever the browser keeps', () => {
    vi.useFakeTimers();
    const hear = (channel: Float32Array) => {
      const {node, advance} = pcmAnalyser(channel.subarray(18_000, 26_000), {fftSize: 256, sampleRate: RATE, smoothingTimeConstant: .8});
      const controller = createAudioMeterController({analyser: node}), rta = createAudioMeterDisplay({type: 'rta', bands: 'octave'});
      const live = createRealtimeAnalyzer(node, {intervalMs: 10, includeSpectrum: true}), readings: unknown[] = [];
      live.start(({rms, peak, centroid, frequencyData}) => readings.push({rms, peak, centroid, frequencyData}));
      for (let read = 0; read < 40; read++) {
        advance(200);
        vi.advanceTimersByTime(10);
        readings.push(controller.readLevel(), controller.readSpectrum(8), controller.readFrequency().slice(), controller.readFrequencyDecibels().slice(),
          structuredClone(rta.capture(controller, 10 * read)));
      }
      live.stop();
      controller.dispose();
      return readings;
    };
    for (const value of BROKEN) {
      const {broken, silenced} = damaged(value);
      const readings = hear(broken[0]);
      expect(readings, String(value)).toEqual(hear(silenced[0]));
      expect(readings.at(-6)).toMatchObject({centroid: expect.toSatisfy((hz: number) => hz > 50 && hz < 2000)});
    }
  });

  it('leaves the realtime analyzer finite numbers and a pitch', () => {
    vi.useFakeTimers();
    const wave = (data: Float32Array) => { for (let i = 0; i < data.length; i++) data[i] = .5 * Math.sin(2 * Math.PI * 440 * i / RATE); };
    const frames: RealtimeFrame[] = [];
    const live = createRealtimeAnalyzer(analyser(data => { wave(data); data[600] = NaN; data[900] = Infinity; }, 2048), {intervalMs: 10, pitch: true, includeTimeDomain: true});
    live.start(frame => frames.push(frame));
    vi.advanceTimersByTime(10);
    live.stop();
    expect(frames[0]!.rms).toBeCloseTo(.5 / Math.SQRT2, 2);
    expect(frames[0]!.peak).toBeCloseTo(.5, 2);
    expect(frames[0]!.pitch).toBeCloseTo(440, 0);
    expect(frames[0]!.timeDomainData!.every(Number.isFinite)).toBe(true);
  });

  it('is silence in the windows a meter controller hands out', () => {
    const controller = createAudioMeterController({analyser: analyser(data => { data.fill(.25); data[3] = NaN; data[9] = -Infinity; })});
    const read = controller.readTimeDomain();
    expect([read[2], read[3], read[9]]).toEqual([.25, 0, 0]);
    controller.dispose();
  });

  it('lets the peak hold of a level meter recover, whatever the host handed back', () => {
    const held = calculateLevelMeter([.25, NaN, -Infinity], {previousPeak: .5, peakDecay: .5});
    expect(held).toMatchObject({peak: .25, peakHold: .25});
    expect(calculateLevelMeter([.25], {previousPeak: NaN}).peakHold).toBe(.25);
  });

  it('costs each meter display one capture, whatever source it reads', () => {
    const size = 256, bins = 128;
    const pair = () => { const [left, right] = tune(RATE, size / RATE); return {left, right}; };
    const numbers = (value: unknown): number[] => typeof value === 'number' ? [value]
      : ArrayBuffer.isView(value) ? Array.from(value as Float32Array)
      : value && typeof value === 'object' && !('windowSeconds' in value) ? Object.values(value).flatMap(numbers) : [];
    for (const type of AUDIO_METER_DISPLAY_TYPES) {
      for (const value of [NaN, Infinity]) {
        const states = [value, 0].map(replacement => {
          const display = createAudioMeterDisplay({type});
          let broken = false;
          const window = (samples: Float32Array) => { if (broken) samples[40] = replacement; return samples; };
          const source: AudioMeterDisplaySource = {
            frequencyInfo: {sampleRate: RATE, frequencyBinCount: bins, minDecibels: -100, maxDecibels: -30},
            readTimeDomain: () => window(pair().left),
            readFrequency: () => new Float32Array(bins).fill(.5),
            readFrequencyDecibels: () => new Float32Array(bins).fill(-40),
            readStereo: () => ({left: window(pair().left), right: pair().right}),
          };
          const shots = [];
          for (let shot = 0; shot < 6; shot++) {
            broken = shot === 2;
            shots.push(numbers(display.capture(source, 16 * shot)).slice());
          }
          // The window itself is the source's; what is read from it is the display's.
          return shots.filter((_, shot) => shot !== 2);
        });
        expect(states[0], `${type} after ${value}`).toEqual(states[1]);
      }
    }
  });
});

describe('a low sample rate', () => {
  const FIELD = {pitch: 'pitchTrack'} as Record<string, string>;

  it('gives every task of a session its result, alone and together', async () => {
    for (const sampleRate of [8000, 4000, 3000, 500, 100]) {
      const clip = clipOf(tune(sampleRate), sampleRate);
      for (const tasks of [...analyze.ANALYSIS_KINDS.map(kind => [kind]), analyze.ANALYSIS_KINDS]) {
        const result = await createAudioAnalysisSession(clip, {tasks}).analyze();
        for (const task of tasks) expect(result, `${task} at ${sampleRate} Hz`).toHaveProperty(FIELD[task] ?? task);
        expect(result.peaks.levels.length).toBeGreaterThan(1);
        expect(result.loudness.rms).toBeGreaterThan(.05);
      }
    }
  });

  it('leaves loudness unmeasured where its filter cannot be built, and measures the levels', async () => {
    const channels = tune(3000);
    const {loudness} = await createAudioAnalysisSession(clipOf(channels, 3000)).analyze();
    expect(loudness.integratedLufs).toBeNaN();
    expect(loudness.momentary).toHaveLength(0);
    expect(loudness.shortTerm).toHaveLength(0);
    expect(loudness.samplePeakDb).toBeCloseTo(-6.6, 0);
    expect(loudness.truePeakDb).toBeGreaterThanOrEqual(loudness.samplePeakDb);
    expect(analyze.summarizeClip(clipOf(channels, 3000))).not.toHaveProperty('integratedLufs');
    expect(() => analyze.measureLoudness(channels, 3000)).toThrow('Loudness needs a sample rate of 3364 Hz or more, not 3000.');
    expect(Number.isFinite(analyze.measureLoudness(tune(3400), 3400).integratedLufs)).toBe(true);
  });

  it('refuses a loudness job by name and still answers for the peaks', async () => {
    const context = {currentTime: 0, sampleRate: 3000, state: 'running'} as unknown as BaseAudioContext;
    const channels = tune(3000);
    sharedBuffersFor(context).set('take', {numberOfChannels: 2, length: channels[0].length, sampleRate: 3000, duration: 3, getChannelData: (i: number) => channels[i]!} as unknown as AudioBuffer);
    const module = new AnalysisJob({context: new ModuleContext({id: 'job', audio: new ModuleAudioEnvironment({context})}), clock: new ManualMessageClock(0), kind: 'loudness', buffer: 'take'});
    const heard: Message[] = [];
    module.outputs.result.subscribe(value => heard.push(value));
    await module.run();
    expect(heard[0]!.selector).toBe('failed');
    expect(heard[0]!.atoms.map(atom => atom.value).join(' ')).toBe('Loudness needs a sample rate of 3364 Hz or more, not 3000.');
    module.dispose();
  });
});

describe('a setting that is no number', () => {
  const [left, right] = tune(8000, 1);
  const pitches = {times: [0, .01, .02], frequencies: [220, 220, 220], confidences: [1, 1, 1]};
  const settings: Record<string, [(options: object) => unknown, string[]]> = {
    computeChromaFrames: [options => analyze.computeChromaFrames(left, 8000, options), ['fftSize', 'hopSize', 'minFreq', 'maxFreq']],
    detectAudioChords: [options => analyze.detectAudioChords(left, 8000, options), ['fftSize', 'hopSize', 'minScore', 'changePenalty', 'segmentSeconds']],
    measureStereoBands: [options => analyze.measureStereoBands([left, right], 8000, options), ['fftSize', 'startSeconds', 'endSeconds']],
    detectDrumHits: [options => analyze.detectDrumHits(left, 8000, options), ['sensitivity', 'minIntervalSeconds']],
    detectSections: [options => analyze.detectSections(left, 8000, options), ['sensitivity', 'segmentSeconds', 'minSectionSeconds']],
    segmentPitchNotes: [options => analyze.segmentPitchNotes(pitches as never, options), ['minNoteSeconds', 'maxGapSeconds', 'toleranceCents']],
    detectNoteOnsets: [options => analyze.detectNoteOnsets(left, 8000, options), ['fftSize', 'hopSeconds', 'delta', 'minIntervalSeconds', 'minMidi', 'maxMidi']],
    detectOnsets: [options => analyze.detectOnsets(left, 8000, options), ['fftSize', 'hopSize', 'windowFrames', 'thresholdFactor', 'delta', 'minIntervalSeconds', 'minFreq', 'maxFreq', 'minStrength']],
    detectPitch: [options => analyze.detectPitch(left.subarray(0, 2048), 8000, options), ['minFrequency', 'maxFrequency', 'clarityThreshold']],
    trackPitch: [options => analyze.trackPitch(left, 8000, options), ['frameSize', 'hopSize', 'minFreq', 'maxFreq', 'minFrequency', 'maxFrequency', 'clarityThreshold']],
  };
  /** The settings held to a range: an infinite number is the end of it. */
  const held = ['sensitivity', 'startSeconds', 'endSeconds', 'minNoteSeconds', 'maxGapSeconds', 'toleranceCents', 'detectDrumHits minIntervalSeconds'];
  const answer = async (run: (options: object) => unknown, options: object) => {
    try { await run(options); return 'answered'; } catch (error) { return String(error); }
  };

  it.each(Object.entries(settings))('is refused by %s, by its name', async (name, [run, options]) => {
    for (const option of options) {
      const refused = expect.stringMatching(new RegExp(`^RangeError: .*\\b${option}\\b`));
      expect(await answer(run, {[option]: NaN}), option).toEqual(refused);
      expect(await answer(run, {[option]: Infinity}), `infinite ${option}`)
        .toEqual(held.includes(option) || held.includes(`${name} ${option}`) ? 'answered' : refused);
    }
  });

  it('is not a window or a hop of no samples, which would read the recording once a sample', async () => {
    for (const run of [settings.computeChromaFrames![0], settings.detectAudioChords![0], settings.measureStereoBands![0]]) {
      for (const fftSize of [0, -1, 0.5, 4, 1000]) expect(await answer(run, {fftSize}), `fftSize ${fftSize}`).toMatch(/^RangeError: .*fftSize must be a power of two/);
    }
    for (const run of [settings.computeChromaFrames![0], settings.detectAudioChords![0]]) {
      for (const hopSize of [0, -1, 0.5]) expect(await answer(run, {hopSize}), `hopSize ${hopSize}`).toMatch(/^RangeError: .*hopSize must be an integer/);
    }
  });
});
