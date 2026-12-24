import {describe, expect, it} from 'vitest';
import {BeatGrid, createAudioClip, createClipEditSession} from '../../src/core';
import {analyzeAudioClip} from '../../src/analyze/core/analyze-clip';
import {createAudioAnalysisSession} from '../../src/analyze/headless/session';
import {createAnalysisWorker} from '../../src/analyze/worker-client';
import {
  createAnalysisWorkerState,
  handleAnalyzeRequest,
  prepareResponseForPost,
  type AnalyzeWorkerRequest,
} from '../../src/analyze/headless/worker-protocol';
import {beatFixture, matchTimes} from './beat-fixture';
import {midiToHz, whiteNoise} from './signals';

/**
 * A Worker in miniature: every message is structured-cloned on the way in and
 * on the way out, as `postMessage` does, and handled by the worker's own
 * protocol handler.
 */
class LoopbackWorker {
  readonly #state = createAnalysisWorkerState();
  readonly #listeners = new Set<(event: MessageEvent) => void>();
  postMessage(message: unknown): void {
    const request = structuredClone(message) as AnalyzeWorkerRequest;
    void handleAnalyzeRequest(this.#state, request).then((response) => {
      if (!response) return;
      const {message: prepared, transfer} = prepareResponseForPost(response);
      const data = structuredClone(prepared, {transfer});
      for (const listener of this.#listeners) listener({data} as MessageEvent);
    });
  }
  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void {
    if (type === 'message') this.#listeners.add(listener as (event: MessageEvent) => void);
  }
  removeEventListener(type: 'message' | 'error', listener: (event: never) => void): void {
    if (type === 'message') this.#listeners.delete(listener as (event: MessageEvent) => void);
  }
  terminate(): void {}
}

describe('a recording without a pulse', () => {
  const sampleRate = 22050;
  const chord = (midis: readonly number[]) => (_: unknown, i: number) => midis.reduce((sum, midi) => sum + 0.1 * Math.sin(2 * Math.PI * midiToHz(midi) * i / sampleRate), 0);
  // One chord held, then another: harmony to read, and no beat to cut it at.
  const held = Float32Array.from({length: 7 * sampleRate}, (_, i) => chord(i < 3.2 * sampleRate ? [57, 61, 64] : [50, 57, 62, 66])(_, i));
  const click = new Float32Array(7 * sampleRate);
  click.fill(0.9, sampleRate, sampleRate + 4);

  it('has no bars, and is cut into chords and sections as if no beats had been asked for', async () => {
    for (const [name, pcm] of [['silence', new Float32Array(5 * sampleRate)], ['noise', whiteNoise(5, sampleRate, 0.4)], ['a held chord', held], ['one click', click]] as const) {
      const clip = createAudioClip({sampleRate, channelData: [pcm]});
      const free = await analyzeAudioClip(clip, {tasks: ['chords', 'sections']});
      const result = await analyzeAudioClip(clip, {tasks: ['tempo', 'downbeats', 'chords', 'sections']});
      expect(result.tempo!.confidence, name).toBe(0);
      expect(result.downbeats!.confidence, name).toBe(0);
      expect(result.chords, name).toEqual(free.chords);
      expect(result.sections, name).toEqual(free.sections);
      if (name === 'a held chord') expect(result.chords!.map(found => found.name)).toEqual(['A', 'D']);
    }
  });
});

describe('the tasks that read a mix', () => {
  const fixture = beatFixture();
  const clip = createAudioClip({sampleRate: fixture.sampleRate, channelData: [fixture.left, fixture.right]});
  const register = {minFreq: 30, maxFreq: 130};

  it('run through analyzeAudioClip, each computing the input it needs', async () => {
    const result = await analyzeAudioClip(clip, {
      tasks: ['drums', 'downbeats', 'notes', 'chords', 'sections', 'stereo', 'bands', 'parts'],
      bands: {count: 4},
      pitch: register,
      sections: {minSectionSeconds: 3},
    });
    // Asked for by none of the tasks, needed by two of them.
    expect(result.tempo!.grid).toBeInstanceOf(BeatGrid);
    expect(result.tempo!.bpm).toBeCloseTo(fixture.bpm, 0);
    expect(result.pitchTrack!.times.length).toBeGreaterThan(0);

    const kicks = result.drums!.filter((hit) => hit.kind === 'kick').map((hit) => hit.seconds);
    expect(matchTimes(kicks, fixture.kicks.map((hit) => hit.seconds))).toMatchObject({misses: 0, extras: 0});

    const bars = result.downbeats!;
    expect(bars.grid.downbeats!.length).toBeGreaterThan(10);
    for (const downbeat of bars.grid.downbeats!) {
      const position = (downbeat - fixture.firstDownbeat) / fixture.barSeconds;
      expect(Math.abs(position - Math.round(position)) * fixture.barSeconds).toBeLessThan(0.05);
    }

    expect(new Set(result.notes!.map((note) => note.midi))).toEqual(new Set([26, 31, 33]));

    // Chords follow the beats of the grid that was computed: a chord change sits on a beat.
    expect(result.chords!.length).toBeGreaterThan(4);
    const beats = bars.grid.beats;
    for (const chord of result.chords!.slice(1)) {
      expect(beats.some((beat) => Math.abs(beat - chord.startSeconds) < 1e-6)).toBe(true);
    }
    // Sections are cut at bars: the main part starts on the fifth downbeat of the piece.
    const main = result.sections!.sections.find((section) => section.role === 'main')!;
    expect(Math.abs(main.startSeconds - (fixture.firstDownbeat + 4 * fixture.barSeconds))).toBeLessThan(0.05);

    expect(result.stereo!.times.length).toBeGreaterThan(100);
    expect(result.stereo!.width.length).toBe(result.stereo!.times.length);

    // The kicks sound in the lowest of four bands: its level jumps at the first one.
    const bands = result.bands!;
    expect(bands.bands).toHaveLength(4);
    expect(bands.levels.length).toBe(bands.frames * 4);
    const firstKick = fixture.kicks[0]!.seconds;
    const before = bands.times.findIndex((time) => time > firstKick - 0.15);
    const after = bands.times.findIndex((time) => time > firstKick + 0.03);
    expect(bands.levels[after * 4]! - bands.levels[before * 4]!).toBeGreaterThan(10);

    // The parts read the drum hits this analysis detected: no kick in the intro, kicks in the main part.
    const parts = result.parts!;
    const kick = parts.parts.indexOf('kick');
    const kickAt = (seconds: number) => parts.activity[Math.round(seconds / parts.hopSeconds) * parts.parts.length + kick]!;
    expect(kickAt(fixture.firstDownbeat + 2 * fixture.barSeconds)).toBe(0);
    expect(kickAt(fixture.firstDownbeat + 6 * fixture.barSeconds)).toBeGreaterThan(0.5);
  }, 30000);

  it('leave the result as it was when none is asked for', async () => {
    const result = await analyzeAudioClip(clip, {tasks: ['peaks', 'loudness']});
    for (const field of ['drums', 'downbeats', 'notes', 'chords', 'sections', 'stereo', 'bands', 'parts', 'tempo', 'pitchTrack'] as const) {
      expect(result[field]).toBeUndefined();
    }
    expect(result.loudness.shortTerm!.length).toBeGreaterThan(0);
  });

  it('are recomputed by a session after an edit', async () => {
    const session = createAudioAnalysisSession(clip, {tasks: ['drums', 'stereo']});
    const before = await session.analyze();
    expect(before.drums!.length).toBe(fixture.kicks.length + fixture.snares.length + fixture.hats.length);
    // Silence the main part: its hits are gone, the intro's hats remain.
    const from = fixture.firstDownbeat + 4 * fixture.barSeconds - 0.05;
    const edited = createClipEditSession(clip).gain(0, from, clip.duration).apply();
    const after = await session.update(edited);
    expect(after.drums!.every((hit) => hit.seconds < from)).toBe(true);
    expect(after.drums!.length).toBeGreaterThan(0);
    expect(after.drums!.length).toBeLessThan(before.drums!.length);
    expect(after.stereo!.times.length).toBe(before.stereo!.times.length);
  }, 30000);

  it('come back from a Worker with beat grids that still answer', async () => {
    const client = createAnalysisWorker(new LoopbackWorker());
    const result = await client.analyze(clip, {tasks: ['tempo', 'downbeats', 'drums', 'sections', 'bands', 'parts'], sections: {minSectionSeconds: 3}});
    // Structured cloning drops a class; the client restores it.
    expect(result.tempo!.grid).toBeInstanceOf(BeatGrid);
    expect(result.downbeats!.grid).toBeInstanceOf(BeatGrid);
    expect(result.tempo!.grid.secondsToBeat(result.tempo!.grid.beats[3]!)).toBeCloseTo(3, 6);
    const position = result.downbeats!.grid.positionAt(fixture.firstDownbeat + 9 * fixture.barSeconds + 0.02);
    expect(position.beatInBar).toBe(0);
    expect(result.drums!.filter((hit) => hit.kind === 'snare').length).toBe(fixture.snares.length);
    expect(result.sections!.novelty).toBeInstanceOf(Float32Array);
    expect(result.sections!.sections.map((section) => section.role)).toContain('main');
    expect(result.bands!.levels).toBeInstanceOf(Float32Array);
    expect(result.bands!.levels.length).toBe(result.bands!.frames * 8);
    expect(result.parts!.activity).toBeInstanceOf(Float32Array);
    expect(result.parts!.activity.length).toBe(result.parts!.frames * 6);
    client.dispose();
  }, 30000);
});
