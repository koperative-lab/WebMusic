import {runInNewContext} from 'node:vm';
import {createOfflineModuleEnvironment} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {BeatGrid, createAudioClip} from '../../src/core';
import {AudioClipPlayer, AudioPlayer} from '../../src/play/headless';
import {createAudioClipEditor} from '../../src/view/headless';

const sr = 24000;

function source() {
  const grid = new BeatGrid({bpm: 120, beats: [.25, .55, 1.25, 1.75]});
  const data = new Float32Array(2 * sr);
  for (const beat of grid.beats) data[Math.round(beat * sr)] = .75;
  return createAudioClip({channelData: [data], sampleRate: sr, beatGrid: grid});
}

function tone(beatGrid?: BeatGrid) {
  const data = Float32Array.from({length: 2 * sr}, (_, i) => Math.sin(2 * Math.PI * 220 * i / sr));
  return createAudioClip({channelData: [data], sampleRate: sr, beatGrid});
}

// A 100 Hz harmonic series with one broad resonance at 1 kHz.
function vowel() {
  const cycle = Float32Array.from({length: sr / 100}, (_, i) => {
    let value = 0;
    for (let n = 1; n <= 50; n++) {
      const level = .015 + .065 * Math.exp(-.5 * ((n - 10) / 1.8) ** 2);
      value += level * Math.sin(2 * Math.PI * 100 * n * i / sr);
    }
    return value;
  });
  const data = Float32Array.from({length: 2 * sr}, (_, i) => cycle[i % cycle.length]);
  return createAudioClip({channelData: [data], sampleRate: sr});
}

// Compare harmonics after the parameter transition, independently of
// the processor's own analysis and without assuming a fixed phase.
function amplitude(samples: Float32Array, hz: number) {
  let real = 0, imag = 0;
  for (let i = samples.length - sr / 5; i < samples.length; i++) {
    const angle = 2 * Math.PI * hz * i / sr;
    real += samples[i] * Math.cos(angle);
    imag += samples[i] * Math.sin(angle);
  }
  return 10 * Math.hypot(real, imag) / sr;
}

// Count rising crossings over 200 ms. Both endpoints are well clear of
// any scheduled onset or transition. Allow one partial cycle at the edges.
function expectTone(samples: Float32Array, frequency: number) {
  const first = samples.length - .25 * sr;
  let cycles = 0;
  for (let i = first; i < first + .2 * sr; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) cycles++;
  }
  expect(Math.abs(cycles - frequency * .2)).toBeLessThanOrEqual(1);
}

// Load the same self-contained module the browser receives. Exercise both
// ends of the message port, transferred PCM, and absolute worklet frames.
function context() {
  const node = () => ({gain: {value: 1}, pan: {value: 0}, connect: vi.fn(), disconnect: vi.fn()});
  const nodes: Node[] = [];
  type Processor = {process(inputs: never[], outputs: Float32Array[][]): boolean};
  let registered: new () => Processor;
  let deferReady = false;
  const scope = {
    sampleRate: sr, currentFrame: 0,
    registerProcessor: (name: string, ctor: new () => Processor) => {
      expect(name).toBe('webmusic.audio.stretch@11');
      registered = ctor;
    },
    AudioWorkletProcessor: class {port = nodes[nodes.length - 1].remote;},
  };
  class Node {
    port = {postMessage: (data: unknown, transfer: Transferable[] = []) =>
      this.remote.onmessage?.({data: structuredClone(data, {transfer})}), close: vi.fn(),
    onmessage: null as null | ((event: {data: unknown}) => void)};
    remote = {postMessage: (data: unknown) => {
      if (!deferReady || data !== 'ready') this.port.onmessage?.({data});
    }, close: vi.fn(),
      onmessage: null as null | ((event: {data: unknown}) => void)};
    processor: Processor;
    onprocessorerror: (() => void) | null = null;
    connect = vi.fn();
    disconnect = vi.fn();
    constructor() {
      nodes.push(this);
      this.processor = new registered();
    }
    render(start: number, count: number) {
      const out = new Float32Array(count);
      for (let i = 0; i < count; i += 128) {
        scope.currentFrame = start + i;
        audio.currentTime = scope.currentFrame / sr;
        this.processor.process([], [[out.subarray(i, i + 128)]]);
      }
      audio.currentTime = (start + count) / sr;
      return out;
    }
  }
  const load = vi.fn(async (url: string) => {
    const response = await fetch(url);
    runInNewContext(await response.text(), scope);
  });
  const audio = {sampleRate: sr, currentTime: 0, state: 'running', baseLatency: .01, outputLatency: .02,
    destination: node(), createGain: node, createStereoPanner: node, createAnalyser: node,
    audioWorklet: {addModule: load}};
  vi.stubGlobal('AudioWorkletNode', Node);
  return {ctx: audio as unknown as AudioContext, audio, nodes, load, defer: () => { deferReady = true; }};
}

afterEach(() => vi.unstubAllGlobals());

describe('decoded worklet playback', () => {
  it('holds a two-hour lock through timing noise, clock skew and dropped updates', async () => {
    // Drive the actual clocks and control port without rendering hours of PCM.
    // The input's uncorrected period and the playback clock differ by 180 ppm.
    const ratio = 1.00018;
    const period = .5 / ratio;
    const origin = 250000;
    const count = 14400;
    for (const Player of [AudioClipPlayer, AudioPlayer]) {
      const {ctx, audio, nodes} = context();
      audio.currentTime = origin;
      const player = new Player(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
      try {
        await player.play();
        player.seek(.25);
        let changes = 0, largestError = 0, largestRateError = 0;
        for (let i = 1; i <= count; i++) {
          if (i % 31 === 0) continue;
          const exact = origin + i * period;
          const when = exact + .008 * Math.sin(i * 2.7);
          audio.currentTime = exact - .24 + .07 * Math.sin(i * .73);
          const timing = {
            bpm: 120 * ratio + .24 * Math.sin(i * 1.9), contextTime: audio.currentTime,
            scheduleTime: when, nextBeatPosition: player.clock!.positionAt(when),
          };
          if (player.syncToBeat({bpm: 120, confidence: .8, timing})) changes++;
          if (i < 30) continue;
          largestError = Math.max(largestError, Math.abs(player.tempoClock!.beatAt(exact) - i) * period);
          largestRateError = Math.max(largestRateError, Math.abs(player.clock!.rate - ratio));
        }
        expect(largestError).toBeLessThan(.008);
        expect(largestRateError).toBeLessThan(.002);
        expect(changes).toBeLessThan(count / 8);
        expect(nodes).toHaveLength(1);
      } finally { player.dispose(); }
    }
  });

  it('keeps one phase direction near a half-beat tie and follows a sustained change of tempo', async () => {
    const {ctx, audio} = context();
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
    try {
      await player.play();
      let exact = 0;
      for (let i = 1; i <= 96; i++) {
        const bpm = 120 + Math.min(36, Math.max(0, i - 32));
        exact += 60 / bpm;
        const when = exact + (i <= 10 ? (i % 2 ? -.03 : .03) : 0);
        audio.currentTime = exact - .25;
        player.syncToBeat({bpm, confidence: .9, timing: {
          contextTime: audio.currentTime, scheduleTime: when, nextBeatPosition: player.clock!.positionAt(when),
        }});
        if (i <= 6) expect(player.playbackRate).toBeLessThan(1);
        if (i >= 28) expect(Math.abs(player.tempoClock!.beatAt(exact) - (i - 1))).toBeLessThan(.08);
      }
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(156, 0);
    } finally { player.dispose(); }
  });

  it('uses compensated tempo and discards the previous lock after a seek or missing pulses', async () => {
    const {ctx, audio} = context();
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
    const cue = (scheduleTime: number, bpm: number) => ({
      bpm: 100, confidence: .9,
      timing: {bpm, contextTime: audio.currentTime, scheduleTime, nextBeatPosition: player.clock!.positionAt(scheduleTime)},
    });
    try {
      await player.play();
      player.seek(.25);
      expect(player.syncToBeat(cue(.4, 150))).toBe(true);
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(150, 6);
      // The seek and new cue can occur during the same render quantum.
      player.seek(.55);
      expect(player.syncToBeat(cue(.4, 150))).toBe(false);
      player.seek(.25);
      expect(player.syncToBeat(cue(.5, 120))).toBe(true);
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(120, 6);
      audio.currentTime = 10;
      expect(player.syncToBeat(cue(10.625, 96))).toBe(true);
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(96, 6);
      expect(player.syncToBeat({bpm: 0, confidence: 0})).toBe(false);
      const corrected = 96 * 1.00018;
      expect(player.syncToBeat(cue(10 + 60 / corrected, corrected))).toBe(true);
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(corrected, 6);
      for (let i = 2; i <= 40; i++) {
        const when = 10 + i * 60 / corrected;
        audio.currentTime = when - .2;
        expect(player.syncToBeat(cue(when, corrected))).toBe(false);
      }
    } finally { player.dispose(); }
  });

  it('keeps its speed while the input counts halves, thirds, doubles or triples of the beat', async () => {
    for (const Player of [AudioClipPlayer, AudioPlayer]) {
      const {ctx, audio} = context();
      const player = new Player(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
      try {
        await player.play();
        player.seek(.25);
        // The beat goes on at 122 BPM. Only the tracker changes its mind about which pulses it reports.
        const period = 60 / 122;
        let beat = 0;
        for (const every of [1, 2, 1, .5, 1, 3, 1, 1 / 3, 1, 1 / 3, 3, .5, 2]) {
          for (let i = 0; i < 12; i++) {
            beat += every;
            const exact = beat * period, when = exact + .004 * Math.sin(i * 2.7);
            audio.currentTime = exact - .1;
            player.syncToBeat({bpm: 122 / every, confidence: .8, timing: {
              contextTime: audio.currentTime, scheduleTime: when, nextBeatPosition: player.clock!.positionAt(when),
            }});
            expect(Math.abs(player.tempoClock!.effectiveBpm / 122 - 1)).toBeLessThan(.02);
            const at = player.tempoClock!.beatAt(exact);
            expect(Math.abs(at - Math.round(at / Math.min(1, every)) * Math.min(1, every))).toBeLessThan(.05);
          }
        }
        expect(Math.abs(player.tempoClock!.beatAt(beat * period) - beat)).toBeLessThan(.05);
      } finally { player.dispose(); }
    }
  });

  it.each([[2, 1], [3, 1], [1 / 2, 1], [1 / 3, 1], [2, 2], [1, .5]])(
    'hears that the first cue counts %f beats at %f times the speed', async (every, rate) => {
      const {ctx, audio} = context();
      const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
      try {
        player.setRate(rate);
        await player.play();
        const period = 60 / (120 * rate * 1.03) * every;
        for (let i = 1; i <= 12; i++) {
          const when = i * period;
          audio.currentTime = when - .1;
          player.syncToBeat({bpm: 60 / period, confidence: .8, timing: {
            contextTime: audio.currentTime, scheduleTime: when, nextBeatPosition: player.clock!.positionAt(when),
          }});
          expect(Math.abs(player.playbackRate / rate / 1.03 - 1)).toBeLessThan(.051);
        }
      } finally { player.dispose(); }
    });

  it('passes over one deadline at another tempo and takes a new tempo in small steps', async () => {
    const {ctx, audio} = context();
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
    let when = 0;
    const cue = (bpm: number) => {
      when += 60 / bpm;
      audio.currentTime = when - .1;
      const before = player.playbackRate;
      player.syncToBeat({bpm, confidence: .8, timing: {
        contextTime: audio.currentTime, scheduleTime: when, nextBeatPosition: player.clock!.positionAt(when),
      }});
      return player.playbackRate / before - 1;
    };
    try {
      await player.play();
      for (let i = 0; i < 12; i++) cue(120);
      // A misread interval, a tempo that is no multiple of the beat, and the beat again.
      for (const bpm of [168, 120, 120, 120, 84, 120, 120, 120]) cue(bpm);
      expect(Math.abs(player.playbackRate - 1)).toBeLessThan(.06);
      for (let i = 0; i < 12; i++) cue(120);
      const steps = Array.from({length: 10}, () => cue(150));
      expect(Math.max(...steps.map(Math.abs))).toBeLessThan(.081);
      expect(player.tempoClock!.effectiveBpm).toBeGreaterThan(142);
      for (let i = 0; i < 30; i++) cue(150);
      expect(player.tempoClock!.effectiveBpm).toBeCloseTo(150, 0);
      // Five beats of the clip pass between two slow deadlines, but the speed does not leap.
      const slow = Array.from({length: 8}, () => cue(30));
      expect(Math.max(...slow.map(Math.abs))).toBeLessThan(.241);
      expect(player.playbackRate).toBeCloseTo(.75, 1);
    } finally { player.dispose(); }
  });

  it('converges on predicted beats without seeking, including irregular loop intervals', async () => {
    for (const Player of [AudioClipPlayer, AudioPlayer]) {
      const {ctx, audio, nodes} = context();
      const player = new Player(source(), {audioContext: ctx, engine: 'stretch', loop: {start: .25, end: 1.75}});
      const cue = (scheduleTime: number) => ({
        bpm: 125, confidence: .9,
        timing: {contextTime: audio.currentTime, scheduleTime, nextBeatPosition: player.clock!.positionAt(scheduleTime)},
      });
      try {
        await player.play(.1);
        expect(player.syncToBeat(cue(.48))).toBe(false);
        const errors: number[] = [];
        for (let i = 1; i <= 16; i++) {
          const when = i * .48;
          audio.currentTime = when - .25;
          const before = player.seconds;
          const event = cue(when);
          expect(player.syncToBeat({...event, confidence: .01})).toBe(false);
          const changed = player.syncToBeat(event);
          if (i === 1) expect(changed).toBe(true);
          expect(player.tempoClock!.effectiveBpm).toBeGreaterThanOrEqual(125 * .95);
          expect(player.tempoClock!.effectiveBpm).toBeLessThanOrEqual(125 * 1.05);
          expect(player.seconds).toBeCloseTo(before, 9);
          expect(player.syncToBeat(cue(when + .003))).toBe(false);
          const beat = player.tempoClock!.beatAt(when);
          errors.push(Math.abs(beat - Math.round(beat)));
        }
        expect(errors[0]).toBeGreaterThan(.1);
        expect(errors.at(-1)).toBeLessThan(.015);
        expect(nodes).toHaveLength(1);
        const stale = cue(9);
        player.seek(.6);
        expect(player.syncToBeat(stale)).toBe(false);
        expect(player.syncToBeat(cue(1))).toBe(false);
        player.pause();
        expect(player.syncToBeat(cue(9))).toBe(false);
      } finally { player.dispose(); }
    }
  });

  it('changes the resonance during a scheduled octave shift without changing its node, pitch or duration', async () => {
    const {ctx, nodes} = context();
    const player = new AudioPlayer(vowel(), {
      audioContext: ctx, engine: 'stretch', pitchSemitones: 12, preservesFormants: true,
    });
    try {
      await player.play(.1);
      const first = nodes[0].render(0, .5 * sr);
      expect(first.subarray(0, .1 * sr).every(x => x === 0)).toBe(true);
      expect(amplitude(first, 1000)).toBeGreaterThan(amplitude(first, 2000));
      const audible = player.audibleSeconds;
      player.setFormantSemitones(12);
      expect(player.audibleSeconds).toBe(audible);
      const raised = nodes[0].render(.5 * sr, .3 * sr);
      expect(amplitude(raised, 2000)).toBeGreaterThan(amplitude(raised, 1000));
      player.setFormantSemitones(0);
      player.setPreservesFormants(false);
      const shifted = nodes[0].render(.8 * sr, .3 * sr);
      expect(amplitude(shifted, 2000)).toBeGreaterThan(amplitude(shifted, 1000));
      player.setFormantSemitones(-12);
      const lowered = nodes[0].render(1.1 * sr, .3 * sr);
      expect(amplitude(lowered, 1000)).toBeGreaterThan(amplitude(lowered, 2000));
      for (const passage of [first, raised, shifted, lowered]) {
        expect(amplitude(passage, 200)).toBeGreaterThan(.001);
        expect(amplitude(passage, 100)).toBeLessThan(amplitude(passage, 200) * .2);
      }
      player.setPreservesPitch(false);
      const direct = nodes[0].render(1.4 * sr, .3 * sr);
      expect(amplitude(direct, 1000)).toBeCloseTo(.08, 3);
      expect(amplitude(direct, 100)).toBeCloseTo(.015, 3);
      player.setPreservesPitch(true);
      const restored = nodes[0].render(1.7 * sr, .4 * sr);
      expect(amplitude(restored, 1000)).toBeGreaterThan(amplitude(restored, 2000));
      expect(player.playing).toBe(true);
      nodes[0].render(2.1 * sr, 1);
      expect(player.playing).toBe(false);
      expect(player.seconds).toBe(2);
      expect(nodes).toHaveLength(1);
    } finally { player.dispose(); }
  });

  it('keeps formant settings across clip changes, and tells and imposes none on a borrowed source or document', async () => {
    const {ctx, nodes} = context();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const player = new AudioPlayer(undefined, options);
    const borrowed = new AudioClipPlayer(tone(), options);
    const editor = createAudioClipEditor(source());
    try {
      player.setPreservesFormants(true);
      player.setFormantSemitones(12);
      player.setTransport(borrowed);
      expect(() => player.setPreservesFormants(false)).toThrow(/owned/i);
      expect(() => player.setFormantSemitones(3)).toThrow(/owned/i);
      expect([borrowed.preservesFormants, borrowed.formantSemitones]).toEqual([false, 0]);
      expect([player.preservesFormants, player.formantSemitones]).toEqual([false, 0]);
      player.setTransport(undefined);
      expect([player.preservesFormants, player.formantSemitones]).toEqual([true, 12]);
      expect(() => player.setDocumentSource(editor)).toThrow(/preservesFormants, formantSemitones/);
      player.setPreservesFormants(false);
      player.setFormantSemitones(0);
      player.setDocumentSource(editor);
      expect(() => player.setPreservesFormants(true)).toThrow(/owned/i);
      expect(() => player.setFormantSemitones(3)).toThrow(/owned/i);
      player.setDocumentSource(undefined);
      player.setPreservesFormants(true);
      player.setFormantSemitones(12);
      player.setClip(vowel());
      expect(player.preservesFormants).toBe(true);
      expect(player.formantSemitones).toBe(12);
      await player.play();
      const raised = nodes[0].render(0, .4 * sr);
      expect(amplitude(raised, 2000)).toBeGreaterThan(amplitude(raised, 1000));
      expect(amplitude(raised, 100)).toBeGreaterThan(.001);
    } finally { player.dispose(); borrowed.dispose(); editor.dispose(); }
  });

  it('validates formant controls before allocation, retains valid changes and ignores calls after disposal', () => {
    const {ctx, nodes} = context();
    const clip = source();
    for (const Player of [AudioClipPlayer, AudioPlayer]) {
      const options = {audioContext: ctx, engine: 'stretch' as const};
      expect(() => new Player(clip, {...options, formantSemitones: 13})).toThrow(RangeError);
      expect(() => new Player(clip, {...options, preservesFormants: 1 as unknown as boolean})).toThrow(TypeError);
      expect(() => new Player(clip, {engine: 'buffer', preservesFormants: true})).toThrow(/stretch/i);
      expect(() => new Player(clip, {engine: 'media', formantSemitones: 1})).toThrow(/stretch/i);
      const plain = new Player(clip, {audioContext: ctx});
      const tuned = new Player(clip, options);
      try {
        expect(() => plain.setPreservesFormants(true)).toThrow(/stretch/i);
        expect(() => plain.setFormantSemitones(1)).toThrow(/stretch/i);
        expect(tuned.preservesFormants).toBe(false);
        expect(tuned.formantSemitones).toBe(0);
        tuned.setPreservesFormants(true);
        tuned.setFormantSemitones(-3.5);
        expect(() => tuned.setPreservesFormants('true' as unknown as boolean)).toThrow(TypeError);
        for (const value of [NaN, Infinity, -12.01, 12.01]) {
          expect(() => tuned.setFormantSemitones(value)).toThrow(RangeError);
        }
        expect(nodes).toHaveLength(0);
      } finally { plain.dispose(); tuned.dispose(); }
      tuned.setPreservesFormants(false);
      tuned.setFormantSemitones(1);
      expect(tuned.preservesFormants).toBe(true);
      expect(tuned.formantSemitones).toBe(-3.5);
    }
  });

  it('tunes a scheduled clip and retunes it on one node without moving the beat or end times', async () => {
    const {ctx, nodes} = context();
    const clip = tone(new BeatGrid({bpm: 120, beats: [0, .375, 1, 1.375, 2]}));
    const player = new AudioPlayer(clip, {audioContext: ctx, engine: 'stretch', pitchSemitones: 12});
    try {
      player.setTempo(150);
      await player.play(.1);
      expect(player.pitchSemitones).toBe(12);
      const first = nodes[0].render(0, .5 * sr);
      expect(first.subarray(0, .1 * sr).every(x => x === 0)).toBe(true);
      expectTone(first, 440);
      expect(player.seconds).toBeCloseTo(.375);
      const audible = player.audibleSeconds;
      player.setPitchSemitones(-12);
      expect(player.pitchSemitones).toBe(-12);
      expect(player.audibleSeconds).toBeCloseTo(audible);
      expect(player.tempoClock?.timeAtBeat(2)).toBeCloseTo(.9);
      expectTone(nodes[0].render(.5 * sr, .4 * sr), 110);
      expect(player.seconds).toBeCloseTo(1);
      nodes[0].render(.9 * sr, .8 * sr);
      expect(player.playing).toBe(true);
      nodes[0].render(1.7 * sr, 1);
      expect(player.playing).toBe(false);
      expect(player.seconds).toBe(2);
      expect(nodes).toHaveLength(1);
    } finally { player.dispose(); }
  });

  it('temporarily bypasses transposition for direct resampling and restores the stored shift', async () => {
    const {ctx, nodes} = context();
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch', rate: 1.5});
    try {
      expect(player.pitchSemitones).toBe(0);
      player.setPitchSemitones(12);
      await player.play();
      expectTone(nodes[0].render(0, .4 * sr), 440);
      player.setPreservesPitch(false);
      expect(player.pitchSemitones).toBe(12);
      expectTone(nodes[0].render(.4 * sr, .4 * sr), 330);
      player.setPreservesPitch(true);
      expectTone(nodes[0].render(.8 * sr, .4 * sr), 440);
      expect(player.seconds).toBeCloseTo(1.8);
      expect(nodes).toHaveLength(1);
    } finally { player.dispose(); }
  });

  it('takes its own pitch setting back, now or for the next engine', async () => {
    for (const plays of [true, false]) {
      const {ctx, nodes} = context();
      const player = new AudioPlayer(tone(), {audioContext: ctx, engine: 'stretch', rate: 1.5, preservesPitch: false});
      const editor = createAudioClipEditor(source());
      try {
        if (plays) await player.play();
        player.setPreservesPitch(undefined);
        await player.play();
        expectTone(nodes[0].render(0, .4 * sr), 220);
        // A document transposes: it refuses a pitch the caller asks for, not the default of an engine it does not use.
        player.setClip(undefined);
        player.setPreservesPitch(true);
        expect(() => player.setDocumentSource(editor)).toThrow(/pitch preservation/);
        player.setPreservesPitch(undefined);
        player.setDocumentSource(editor);
        expect(player.documentSource).toBe(editor);
      } finally { player.dispose(); editor.dispose(); }
    }
  });

  it('retains pitch for the next owned clip and leaves a borrowed transport alone', async () => {
    const {ctx, nodes} = context();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const player = new AudioPlayer(tone(), options);
    const borrowed = new AudioClipPlayer(tone(), {...options, pitchSemitones: -12});
    try {
      await player.preload();
      player.setPitchSemitones(12);
      player.setTransport(borrowed);
      expect(() => player.setPitchSemitones(7)).toThrow(/owned/i);
      expect(borrowed.pitchSemitones).toBe(-12);
      expect(player.pitchSemitones).toBe(0);
      player.setClip(tone());
      expect(player.pitchSemitones).toBe(12);
      await player.play();
      expect(nodes).toHaveLength(2);
      expectTone(nodes[1].render(0, .4 * sr), 440);
    } finally { player.dispose(); borrowed.dispose(); }
  });

  it('validates transposition before allocating resources and keeps the last valid setting', () => {
    const {ctx, nodes} = context();
    const clip = source();
    for (const Player of [AudioClipPlayer, AudioPlayer]) {
      const options = {audioContext: ctx, engine: 'stretch' as const};
      expect(() => new Player(clip, {...options, pitchSemitones: 25})).toThrow(RangeError);
      expect(() => new Player(clip, {engine: 'buffer', pitchSemitones: 1})).toThrow(/stretch/i);
      const plain = new Player(clip, {audioContext: ctx});
      const tuned = new Player(clip, options);
      try {
        expect(() => plain.setPitchSemitones(1)).toThrow(/stretch/i);
        expect(plain.pitchSemitones).toBe(0);
        tuned.setPitchSemitones(-3.5);
        for (const value of [NaN, Infinity, -24.01, 24.01]) {
          expect(() => tuned.setPitchSemitones(value)).toThrow(RangeError);
          expect(tuned.pitchSemitones).toBe(-3.5);
        }
        expect(nodes).toHaveLength(0);
      } finally { plain.dispose(); tuned.dispose(); }
    }
  });

  it('keeps triple meter on the clip and the stretch clock through a pickup and tempo change', async () => {
    const {ctx} = context();
    const beats = [.05, .24, .47, .79, 1.02, 1.26, 1.5, 1.77];
    const grid = new BeatGrid({bpm: 240, beats, downbeats: [.24, 1.02, 1.77]});
    const player = new AudioPlayer(tone(grid), {audioContext: ctx, engine: 'stretch'});
    try {
      expect(player.tempoGrid).toEqual({bpm: 240, anchor: .24, beatsPerBar: 3});
      player.seek(.24);
      player.setTempo(180);
      await player.play(.1);
      const clock = player.tempoClock!;
      expect(clock.positionAt(.1)).toMatchObject({bar: 0, beatInBar: 0});
      expect(clock.positionAt(1.1)).toMatchObject({bar: 1, beatInBar: 0});
      expect(player.clock!.positionAt(1.1)).toBeCloseTo(1.02);
      expect(clock.positionAt(2.1)).toMatchObject({bar: 2, beatInBar: 0});
    } finally { player.dispose(); }
  });

  it('holds the accumulated beat across pause and resume when a loop is shorter than a bar', async () => {
    const {ctx, nodes} = context();
    const grid = new BeatGrid({bpm: 120, beats: [0, .5, 1, 1.5, 2], downbeats: [0, 1.5]});
    const player = new AudioClipPlayer(tone(grid), {audioContext: ctx, engine: 'stretch', loop: {start: 0, end: 1}});
    try {
      await player.play();
      nodes[0].render(0, 2.5 * sr);
      const clock = player.tempoClock!;
      expect(clock.positionAt(ctx.currentTime)).toMatchObject({bar: 1, beatInBar: 2});
      player.pause();
      expect(player.seconds).toBeCloseTo(.5);
      expect(clock.beatAt(ctx.currentTime)).toBeCloseTo(5);
      player.setTempo(90);
      await player.play(3);
      expect(clock.positionAt(3 + 2 / 3)).toMatchObject({bar: 2, beatInBar: 0});
      expect(nodes[0].render(3 * sr, sr / 2).some(v => Math.abs(v) > .1)).toBe(true);
      player.seek(.5);
      expect(clock.beatAt(ctx.currentTime)).toBeCloseTo(1);
    } finally { player.dispose(); }
  });

  it('aligns an irregular BeatGrid, keeps a scheduled start and changes tempo on one live node', async () => {
    const {ctx, nodes, load} = context();
    const clip = source();
    const player = new AudioPlayer(clip, {audioContext: ctx, engine: 'stretch'});
    try {
      expect(player.timingCapabilities.engine).toBe('stretch');
      await Promise.all([player.preload(), player.preload()]);
      expect(load).toHaveBeenCalledTimes(1);
      expect(nodes).toHaveLength(1);
      player.seek(.25);
      await player.play(.1);
      player.setTempo(90);
      const start = nodes[0].render(0, .5 * sr);
      expect(start.indexOf(.75)).toBe(.1 * sr);
      expect(player.seconds).toBeCloseTo(.43);
      expect(player.latencySeconds).toBeCloseTo(.03);
      expect(player.audibleSeconds).toBeCloseTo(.4165);
      player.setTempo(150);
      expect(player.tempoClock?.timeAtBeat(1)).toBeCloseTo(.66);
      const next = nodes[0].render(.5 * sr, sr);
      expect(next.indexOf(.75)).toBe(.16 * sr);
      expect(next.lastIndexOf(.75)).toBe(.96 * sr);
      expect(next.filter(x => x > .5)).toHaveLength(3);
      expect(nodes).toHaveLength(1);
      player.pause();
      expect(nodes[0].render(1.5 * sr, 1024).every(x => x === 0)).toBe(true);
      expect(clip.channelData(0)![sr / 4]).toBe(.75);
    } finally { player.dispose(); }
    expect(nodes[0].disconnect).toHaveBeenCalled();
    expect(nodes[0].port.close).toHaveBeenCalled();
  });

  it('reuses registration, loops at the source markers, seeks, and ends exactly once', async () => {
    const {ctx, nodes, load} = context();
    const clip = source();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const a = new AudioClipPlayer(clip, options), b = new AudioClipPlayer(clip, options);
    const end = vi.fn();
    try {
      await Promise.all([a.preload(), b.preload()]);
      expect(load).toHaveBeenCalledTimes(1);
      a.on('end', end);
      a.setLoop({start: .25, end: 1.25});
      a.seek(.25);
      await a.play();
      const data = nodes[0].render(0, sr * 2);
      expect(data.filter(x => x > .5)).toHaveLength(4);
      expect(data[sr]).toBe(.75);
      expect(a.seconds).toBeCloseTo(.25);
      a.setLoop(false);
      a.seek(1.75);
      nodes[0].render(sr * 2, sr);
      expect(end).toHaveBeenCalledOnce();
      expect(a.playing).toBe(false);
      expect(a.seconds).toBe(clip.duration);
    } finally { a.dispose(); b.dispose(); }
  });

  it('cancels a pending play without starting it, and releases a late registration', async () => {
    const {ctx, nodes, load} = context();
    let finish!: () => void;
    load.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    const playing = player.play();
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    player.dispose();
    finish();
    await playing;
    expect(nodes).toHaveLength(0);
  });

  it('waits for the running processor before anchoring, honours pause and releases an unfinished preload', async () => {
    const {ctx, nodes, defer} = context();
    defer();
    const options = {audioContext: ctx, engine: 'stretch' as const};
    const a = new AudioClipPlayer(source(), options), b = new AudioClipPlayer(source(), options);
    try {
      const playing = a.play();
      await vi.waitFor(() => expect(nodes).toHaveLength(1));
      expect(a.playing).toBe(false);
      a.pause();
      nodes[0].port.onmessage?.({data: 'ready'});
      await playing;
      expect(a.playing).toBe(false);
      await a.play();
      expect(a.playing).toBe(true);
      const warming = b.preload();
      await vi.waitFor(() => expect(nodes).toHaveLength(2));
      b.dispose();
      await warming;
      expect(nodes[1].port.close).toHaveBeenCalledOnce();
    } finally { a.dispose(); b.dispose(); }
  });

  it('can retry failed registration and rejects unrepresentable target tempos', async () => {
    const {ctx, nodes, load} = context();
    const a = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    try {
      load.mockRejectedValueOnce(new Error('registration failed'));
      await expect(a.preload()).rejects.toThrow(/registration failed/);
      await a.play();
      expect(load).toHaveBeenCalledTimes(2);
      expect(() => a.setTempo(481)).toThrow(RangeError);
      expect(() => a.setTempo(NaN)).toThrow(RangeError);
      a.setTempo(150);
      nodes[0].remote.postMessage(1);
      expect(a.playing).toBe(true);
    } finally { a.dispose(); }
  });

  it('rejects missing worklet support and unavailable grids without silently resampling', async () => {
    const {ctx, audio} = context();
    const plain = createAudioClip({channelData: [new Float32Array(sr)], sampleRate: sr});
    const player = new AudioClipPlayer(plain, {audioContext: ctx, engine: 'stretch'});
    try {
      expect(() => player.setTempo(120)).toThrow(/BeatGrid/);
      Object.assign(audio, {audioWorklet: undefined});
      await expect(player.play()).rejects.toThrow(/AudioWorklet/);
      expect(player.playing).toBe(false);
    } finally { player.dispose(); }
  });
});

function join(session: SessionTransport, player: AudioClipPlayer | AudioPlayer, offsetSeconds = 0, positionScale = 1) {
  return session.register({
    play: () => player.play(), pause: () => player.pause(), stop: () => player.stop(),
    seek: seconds => player.seek(seconds), setRate: rate => player.setRate(rate),
    get position() { return player.seconds; }, get running() { return player.playing; },
  }, {
    axis: 'clip-seconds', identity: player, durationSeconds: player.duration, endPolicy: 'position',
    prepare: () => player.preload(), activate: () => player.activateScheduling(),
    attachScheduling: binding => player.attachScheduling(binding), offsetSeconds, positionScale,
  });
}

describe('stretch on a shared Kernel Session', () => {
  it('renders the shared clip-second axis without a second BeatGrid warp and returns to independent playback', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    const member = join(session, player, .125, 2);
    try {
      expect(player.timingCapabilities).toMatchObject({sharedSessionClock: true, nativeLoop: false});
      await session.preload();
      expect(player.followsSession).toBe(true);
      expect(player.schedulingMode).toBe('session-native');
      expect(player.playing).toBe(false);
      await session.play(.25);
      expect(player.clock!.state).toEqual({...session.clock.state, originPosition: .125, rate: 2});
      expect(player.tempoClock!.timeAtBeat(0)).toBeCloseTo(.3125, 8);
      expect(() => player.seek(1)).toThrow(/Session owns/);
      expect(() => player.setTempo(90)).toThrow(/Session owns/);
      expect(() => player.setLoop(true)).toThrow(/Session owns/);
      expect(player.beginScratch()).toBeUndefined();
      const first = nodes[0].render(0, sr / 2);
      expect(first.indexOf(.75)).toBe(.3125 * sr);
      expect(first.lastIndexOf(.75)).toBe(.4625 * sr);
      expect(player.seconds).toBeCloseTo(.625, 9);
      await session.setRate(.75);
      expect(player.rate).toBe(1.5);
      expect(player.audibleSeconds).toBeCloseTo(.565, 9);
      player.setPitchSemitones(3);
      player.setPreservesFormants(true);
      player.setPreservesPitch(false);
      audio.currentTime = .75;
      expect(player.seconds).toBeCloseTo(1, 9);
      expect(player.audibleSeconds).toBeCloseTo(.955, 9);
      await session.pause();
      member.release();
      await member.settled;
      expect(player.followsSession).toBe(false);
      expect(player.rate).toBe(1.5);
      expect(player.seconds).toBeCloseTo(1, 9);
      expect(player.schedulingMode).toBe('independent');
      player.seek(.25);
      player.setTempo(120);
      await player.play();
      audio.currentTime += .5;
      expect(player.seconds).toBeCloseTo(.55, 9);
      expect(nodes).toHaveLength(1);
    } finally { session.dispose(); player.dispose(); }
  });

  it('emits silence outside the clip on every mapped pass, including negative offsets', async () => {
    const {ctx, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    const end = vi.fn();
    player.on('end', end);
    join(session, player, -.25, 1.5);
    try {
      await session.setLoop({startSeconds: 0, endSeconds: 2});
      await session.setRate(1.25);
      await session.play();
      const output = nodes[0].render(0, 3.5 * sr);
      for (const pass of [0, 1]) {
        const start = (.125 + 1.6 * pass) * sr;
        const from = start + 3200, until = start + 28800;
        expect(output.subarray(start, from).every(v => !v)).toBe(true);
        expect(output.subarray(from, until).every(Number.isFinite)).toBe(true);
        expectTone(output.subarray(from, until), 220);
        expect(output.subarray(until, start + 38400).every(v => v === 0)).toBe(true);
      }
      expect(player.playing).toBe(true);
      expect(end).not.toHaveBeenCalled();
      expect(player.clock!.positionAt(3.5)).toBeCloseTo(6.078125, 8);
      expect(player.seconds).toBeCloseTo(.078125, 8);
    } finally { session.dispose(); player.dispose(); }
  });

  it('cancels an armed start synchronously and ignores an obsolete end after a seek', async () => {
    const {ctx, nodes, audio} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    try {
      expect(() => player.attachScheduling(session.scheduling)).toThrow(/preload/i);
      join(session, player);
      await session.play(.5);
      const sent = vi.spyOn(nodes[0].port, 'postMessage');
      await session.setRate(2);
      const obsolete = (sent.mock.calls.at(-1)![0] as {revision: number}).revision;
      expect(player.clock!.state.originTime).toBe(.5);
      sent.mockClear();
      const seek = session.seek(1.25);
      // The Session can deliver the replacement before seek() returns.
      expect(sent.mock.calls[0][0]).toMatchObject({anchor: {playing: false}});
      expect(nodes[0].render(0, sr / 8).every(v => v === 0)).toBe(true);
      await seek;
      nodes[0].port.onmessage!({data: obsolete});
      expect(player.playing).toBe(true);
      const when = session.clock.state.originTime;
      expect(nodes[0].render(sr / 8, sr / 2).indexOf(.75)).toBe(Math.round((when - .125) * sr));
      expect(player.playing).toBe(false);
      await session.stop();
      expect(player.seconds).toBe(0);
      expect(audio.currentTime).toBe(.625);
    } finally { session.dispose(); player.dispose(); }
  });

  it('catches up on a late join and follows a live speed change on the original time axis', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime);
    const player = new AudioClipPlayer(source(), {audioContext: ctx, engine: 'stretch'});
    try {
      await session.play(.25);
      audio.currentTime = .625;
      const member = join(session, player);
      await member.ready;
      expect(player.seconds).toBe(.375);
      expect(nodes[0].render(sr * .625, sr / 4).indexOf(.75)).toBe(.175 * sr);
      await session.setRate(2);
      expect(player.seconds).toBe(.625);
      expect(nodes[0].render(sr * .875, sr / 2).indexOf(.75)).toBe(.3125 * sr);
    } finally { session.dispose(); player.dispose(); }
  });

  it.each([
    {when: .1, offset: -.1, frame: 3600},
    {when: .1 + .2, offset: 0, frame: 7200},
  ])('keeps frame zero at a decimal entry boundary ($when, $offset)', async ({when, offset, frame}) => {
    const {ctx, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .1});
    const data = new Float32Array(sr);
    data[0] = .75;
    const player = new AudioClipPlayer(createAudioClip({sampleRate: sr, channelData: [data]}), {audioContext: ctx, engine: 'stretch'});
    join(session, player, offset, 2);
    try {
      await session.play(when);
      const block = nodes[0].render(0, .5 * sr);
      expect(block.indexOf(.75)).toBe(frame);
      expect(block.lastIndexOf(.75)).toBe(frame);
    } finally { session.dispose(); player.dispose(); }
  });

  it('rejects unsupported joins without interrupting existing audio or adopting a bad rate', async () => {
    const {ctx, audio} = context();
    const session = new SessionTransport(() => ctx.currentTime);
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch', rate: .75});
    try {
      await player.play();
      await session.setRate(5);
      await session.play();
      audio.currentTime = .25;
      expect(() => player.attachScheduling(session.scheduling)).toThrow(/mapped Session rate/);
      expect(player.followsSession).toBe(false);
      expect(player.playing).toBe(true);
      expect(player.clock!.rate).toBe(.75);
      expect(player.seconds).toBeCloseTo(.1875, 9);
    } finally { session.dispose(); player.dispose(); }
  });

  it('rejects an out-of-range mapped speed and re-arms the same processor at a valid rate', async () => {
    const {ctx, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime);
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    join(session, player, 0, 2);
    try {
      await session.play();
      await expect(session.setRate(2.5)).rejects.toThrow(/mapped Session rate/);
      expect(player.playing).toBe(false);
      expect(nodes[0].render(0, 256).every(v => v === 0)).toBe(true);
      await session.setRate(.5);
      await session.play();
      expect(player.playbackRate).toBe(1);
      expect(nodes).toHaveLength(1);
      expectTone(nodes[0].render(sr / 4, sr / 2), 220);
    } finally { session.dispose(); player.dispose(); }
  });

  it('recovers a failed processor under the same lease and releases a running track without stopping its Session', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    const error = vi.fn();
    player.on('error', error);
    const member = join(session, player);
    try {
      await session.play();
      audio.currentTime = .625;
      const stale = nodes[0].onprocessorerror!;
      stale();
      // Off the schedule it is in nobody's way until it is prepared again.
      expect([player.playing, player.followsSession]).toEqual([false, false]);
      expect(error).toHaveBeenCalledOnce();
      expect(nodes[0].disconnect).toHaveBeenCalledOnce();
      await session.pause();
      await session.play();
      expect(nodes).toHaveLength(2);
      expect([player.playing, player.followsSession]).toEqual([true, true]);
      stale();
      expect(error).toHaveBeenCalledOnce();
      expectTone(nodes[1].render(.75 * sr, .5 * sr), 220);
      const before = session.clock.state;
      member.release();
      await member.settled;
      expect(player.playing).toBe(false);
      expect(player.followsSession).toBe(false);
      expect(session.clock.state).toEqual(before);
      expect(nodes[1].render(1.25 * sr, 256).every(v => v === 0)).toBe(true);
    } finally { session.dispose(); player.dispose(); }
  });

  /** Something longer that sounds as well. */
  const beside = (session: SessionTransport) => session.register({
    running: false, position: 0, clock: session.clock,
    play() { this.running = true; }, pause() { this.running = false; }, stop() { this.running = false; }, seek() {},
  } as Parameters<SessionTransport['register']>[0] & {running: boolean}, {axis: 'other-seconds', durationSeconds: 60, endPolicy: 'position'});

  it('is in the way of no command after its processor failed, and comes back with the next one', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    const error = vi.fn();
    player.on('error', error);
    beside(session);
    join(session, player);
    try {
      await session.play();
      audio.currentTime = .625;
      nodes[0].onprocessorerror!();
      await expect(session.seek(.25)).resolves.toMatchObject({snapshot: {paused: false}});
      expect(error).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(player.playing).toBe(true));
      expect(nodes).toHaveLength(2);
      expectTone(nodes[1].render(.625 * sr, .5 * sr), 220);
      nodes[1].onprocessorerror!();
      await session.setRate(1.25);
      await session.setLoop({startSeconds: 0, endSeconds: 1});
      expect(session.snapshot.paused).toBe(false);
      await vi.waitFor(() => expect(player.playing).toBe(true));
      expect(error).toHaveBeenCalledTimes(2);
    } finally { session.dispose(); player.dispose(); }
  });

  it('pauses a Session in which nothing else sounds when its processor fails', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    const member = join(session, player);
    // As a host does that learns of it first.
    player.on('error', () => member.refresh());
    try {
      await session.play();
      audio.currentTime = .625;
      nodes[0].onprocessorerror!();
      expect([session.snapshot.paused, session.snapshot.ended, session.snapshot.position]).toEqual([true, false, .5]);
      await session.play();
      expect([player.playing, session.snapshot.paused, nodes.length]).toEqual([true, false, 2]);
      expect(player.seconds).toBeCloseTo(.5, 9);
    } finally { session.dispose(); player.dispose(); }
  });

  it('tells the end of each start once, whoever finds it first, and starts nothing behind it', async () => {
    const {ctx, audio, nodes} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125});
    const player = new AudioClipPlayer(tone(), {audioContext: ctx, engine: 'stretch'});
    const end = vi.fn();
    player.on('end', end);
    beside(session);
    join(session, player);
    try {
      await session.play();
      // The processor renders the end and says so.
      nodes[0].render(0, 2.25 * sr);
      expect([end.mock.calls.length, player.playing]).toEqual([1, false]);
      const sent = vi.spyOn(nodes[0].port, 'postMessage');
      await session.seek(10);
      await session.setRate(1.5);
      await session.pause();
      await session.play();
      expect([end.mock.calls.length, player.playing]).toEqual([1, false]);
      expect(sent.mock.calls.some(([control]) => (control as {anchor?: {playing: boolean}}).anchor?.playing)).toBe(false);
      await session.setRate(1);
      await session.seek(1);
      expect(player.playing).toBe(true);
      // Its time is over, but the processor has not said so yet.
      audio.currentTime += 1.2;
      await session.pause();
      expect([end.mock.calls.length, player.playing]).toEqual([2, false]);
      nodes[0].render(audio.currentTime * sr, .25 * sr);
      expect(end).toHaveBeenCalledTimes(2);
      // In a loop behind it the clip plays out, and is not said to play on.
      await session.seek(1);
      await session.setLoop({startSeconds: 4, endSeconds: 6});
      await session.play();
      nodes[0].render(Math.round(audio.currentTime * sr), 1.25 * sr);
      expect([end.mock.calls.length, player.playing]).toEqual([3, false]);
    } finally { session.dispose(); player.dispose(); }
  });

  it('observes a single-beat loop once per pass and suppresses ticks during pre-roll', async () => {
    vi.useFakeTimers();
    const {ctx, audio} = context();
    const session = new SessionTransport(() => ctx.currentTime, {leadInSeconds: .125, driftCheckIntervalMs: 0});
    const player = new AudioClipPlayer(tone(BeatGrid.fromTempo(120, 2)), {audioContext: ctx, engine: 'stretch'});
    const beats: number[] = [];
    player.on('beat', event => beats.push(event.index));
    join(session, player);
    try {
      await session.setLoop({startSeconds: 0, endSeconds: .5});
      await session.play();
      await vi.advanceTimersByTimeAsync(100);
      expect(beats).toEqual([]);
      for (const time of [.125, .625, 1.125, 7200.125]) {
        audio.currentTime = time;
        await vi.advanceTimersByTimeAsync(100);
        expect(player.seconds).toBeCloseTo(0, 9);
        expect(player.clock!.positionAt(time)).toBe(time - .125);
      }
      expect(beats).toEqual([0, 0, 0, 0]);
    } finally { session.dispose(); player.dispose(); vi.useRealTimers(); }
  });
});

describe('stretch in an offline render', () => {
  const seconds = .5;
  /** A render that stands still at each step until it is resumed, in a browser that delivers messages to a worklet when it gets to it. */
  function offline(onStep?: (at: number) => void) {
    const made = context(), {audio, nodes} = made;
    const steps: {at: number; reached: () => void}[] = [];
    let goOn: (() => void) | undefined, dropped = false;
    Object.assign(audio, {length: seconds * sr,
      suspend: (at: number) => new Promise<void>(reached => { steps.push({at, reached}); }),
      resume: () => { goOn?.(); return Promise.resolve(); },
      startRendering: async () => {
        const out = new Float32Array(seconds * sr);
        let from = 0;
        for (const {at, reached} of [...steps, {at: seconds, reached: () => {}}]) {
          const to = Math.round(at * sr);
          out.set(nodes[0].render(from, to - from), from);
          if (at === seconds) break;
          const resumed = new Promise<void>(resolve => { goOn = resolve; });
          reached();
          await resumed;
          from = to;
        }
        return {getChannelData: () => out};
      }});
    const environment = createOfflineModuleEnvironment({sampleRate: sr, durationSeconds: seconds, tickSeconds: .256, onStep, create: () => made.ctx as never});
    /** From here on a message takes until the page's next turn; the ones of a node that is dropped never arrive. */
    const slow = () => {
      const {port} = nodes[0], deliver = port.postMessage;
      port.postMessage = (...message) => { setTimeout(() => { if (!dropped) deliver(...message); }, 1); };
    };
    return {...made, ...environment, slow, drop: () => { dropped = true; }};
  }

  it('is heard from the first block, however long its messages take to the worklet', async () => {
    const made = offline(), player = new AudioClipPlayer(tone(), {audioContext: made.context as never, engine: 'stretch'});
    await player.preload();
    made.slow();
    void player.play();
    expect(Math.max(...(await made.render()).getChannelData(0).subarray(0, 128))).toBeGreaterThan(.9);
    player.dispose();
  });

  it('takes a command of a step in before the render goes on', async () => {
    const made = offline(at => { if (at > 0) player.setPitchSemitones(12); });
    const player = new AudioClipPlayer(tone(), {audioContext: made.context as never, engine: 'stretch'});
    await player.preload();
    made.slow();
    void player.play();
    expectTone((await made.render()).getChannelData(0), 440);
    player.dispose();
  });

  it('is not waited for once it is gone', async () => {
    const made = offline(), player = new AudioClipPlayer(tone(), {audioContext: made.context as never, engine: 'stretch'});
    await player.preload();
    made.slow();
    made.drop();
    void player.play();
    const rendered = made.render();
    player.dispose();
    expect((await rendered).getChannelData(0).every(sample => sample === 0)).toBe(true);
  });
});
