import {SessionTransport} from '@webmusic/kernel/session';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import {AudioClipPlayer} from '../../src/play/headless';
import {joinSession, largestStep, stretchContext} from './stretch-context';
import {joined} from './stretch-music';

const sr = 24000, hz = 440, amplitude = .5, seconds = 4;
// The steepest slope of the tone. A restarted waveform jumps by up to twice its amplitude.
const own = 2 * Math.PI * hz / sr * amplitude;

function tone() {
  const data = Float32Array.from({length: seconds * sr}, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / sr));
  return createAudioClip({channelData: [data], sampleRate: sr});
}

afterEach(() => vi.unstubAllGlobals());

describe('controls during stretched playback', () => {
  // Change something at several phases of the tone. Nothing may step in the time that follows.
  async function change(act: (player: AudioClipPlayer, at: number) => void, before?: (player: AudioClipPlayer) => void) {
    let worst = 0;
    for (let k = 0; k < 6; k++) {
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate: .8});
      try {
        before?.(player);
        await player.play();
        nodes[0].render(128 * (80 + 7 * k));
        const last = nodes[0].render(128), at = player.seconds;
        act(player, at);
        expect(player.seconds).toBeCloseTo(at, 9);
        const next = nodes[0].render(2560);
        worst = Math.max(worst, largestStep(Float32Array.of(...last, ...next)));
        expect(Math.max(...next.subarray(-300))).toBeGreaterThan(.45);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
    return worst;
  }

  it.each<[string, (player: AudioClipPlayer, at: number) => void, ((player: AudioClipPlayer) => void)?]>([
    ['a loop is switched on', player => player.setLoop(true)],
    ['a loop is switched off', player => player.setLoop(false), player => player.setLoop({start: .1, end: 3})],
    ['there was no loop to switch off', player => player.setLoop(false)],
    ['the same loop is set again', player => player.setLoop({start: .1, end: 3}), player => player.setLoop({start: .1, end: 3})],
    ['the loop start is put 5 ms back', (player, at) => player.setLoop({start: at - .005, end: 3}), player => player.setLoop({start: .1, end: 3})],
    ['the loop end is put 25 ms ahead', (player, at) => player.setLoop({start: .1, end: at + .025}), player => player.setLoop({start: .1, end: 3})],
    ['the loop and the speed change together', player => { player.setLoop({start: .1, end: 3}); player.setRate(.9); }],
    ['the same pitch setting is made again', player => player.setPreservesPitch(true)],
    ['the pitch follows the speed again', player => player.setPreservesPitch(false)],
    ['the pitch follows the speed no longer', player => player.setPreservesPitch(true), player => player.setPreservesPitch(false)],
  ])('goes on through a held tone when %s', async (_name, act, before) => {
    expect(await change(act, before)).toBeLessThan(1.2 * own);
  });

  // The formant filter has heard nothing yet, and an onset goes past it.
  it('goes on with moved formants when the pitch is kept again 6 ms after an attack', async () => {
    const sampleRate = 48000, first = 19300, {context, nodes} = stretchContext(sampleRate), data = joined(sampleRate, .5, first);
    const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate}), {audioContext: context, engine: 'stretch', formantSemitones: 4});
    try {
      player.setPreservesPitch(false);
      await player.play();
      const before = nodes[0].render(first + 284).subarray(-256);
      player.setPreservesPitch(true);
      const around = Float32Array.of(...before, ...nodes[0].render(1536));
      expect(largestStep(around)).toBeLessThan(1.6 * largestStep(data, first - 960, first + 960));
    } finally { player.dispose(); }
  });

  it('starts from the new place when the loop leaves out the playhead', async () => {
    const {context, nodes} = stretchContext(sr);
    const data = tone().channels()![0].map((x, i) => i < 2 * sr ? x : 0);
    const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate: .8});
    try {
      player.seek(2.5);
      await player.play();
      expect(nodes[0].render(1280).every(x => x === 0)).toBe(true);
      player.setLoop({start: .5, end: 1.25});
      expect(player.seconds).toBeGreaterThanOrEqual(.5);
      expect(player.seconds).toBeLessThan(1.25);
      expect(Math.max(...nodes[0].render(128))).toBeGreaterThan(.45);
    } finally { player.dispose(); }
  });

  // A Session parks its members and gives them a new anchor a moment later.
  // The audio thread may render between the two messages.
  it.each<[string, boolean, (session: SessionTransport) => Promise<unknown>]>([
    ['a loop is set', false, session => session.setLoop({startSeconds: .1, endSeconds: 3})],
    ['a loop is set', true, session => session.setLoop({startSeconds: .1, endSeconds: 3})],
    ['the speed changes', false, session => session.setRate(.9)],
    ['the speed changes', true, session => session.setRate(.9)],
  ])('goes on when %s through a Session (a block between its messages: %s)', async (_name, between, act) => {
    for (let k = 0; k < 6; k++) {
      const {context, nodes} = stretchContext(sr);
      const session = new SessionTransport(() => context.currentTime, {leadInSeconds: 0});
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch'});
      joinSession(session, player);
      try {
        await session.setRate(.8);
        await session.play();
        const parts = [nodes[0].render(128 * (80 + 7 * k))];
        let messages = 0;
        nodes[0].delivered = () => { if (++messages === 1 && between) parts.push(nodes[0].render(128)); };
        await act(session);
        expect(messages).toBe(2);
        parts.push(nodes[0].render(2560));
        const all = Float32Array.of(...parts.flatMap(part => [...part]));
        expect(largestStep(all, sr / 4)).toBeLessThan(1.2 * own);
        expect(all.subarray(sr / 4).filter(x => x === 0).length).toBeLessThan(3);
      } finally { session.dispose(); player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  it('follows a Session loop that is dragged across the music without a step', async () => {
    const {context, nodes} = stretchContext(sr);
    const session = new SessionTransport(() => context.currentTime, {leadInSeconds: 0});
    const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch'});
    joinSession(session, player);
    try {
      await session.setRate(.8);
      await session.setLoop({startSeconds: .1, endSeconds: 2});
      await session.play();
      const parts = [nodes[0].render(1280)];
      for (let k = 1; k <= 20; k++) {
        await session.setLoop({startSeconds: .1, endSeconds: 2 + .05 * k});
        parts.push(nodes[0].render(640));
      }
      expect(largestStep(Float32Array.of(...parts.flatMap(part => [...part])))).toBeLessThan(1.2 * own);
    } finally { session.dispose(); player.dispose(); }
  });

  it('falls silent at once when a Session pauses', async () => {
    const {context, nodes} = stretchContext(sr);
    const session = new SessionTransport(() => context.currentTime, {leadInSeconds: 0});
    const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch'});
    joinSession(session, player);
    try {
      await session.setRate(.8);
      await session.play();
      nodes[0].render(1280);
      await session.pause();
      expect(nodes[0].render(256).every(x => x === 0)).toBe(true);
    } finally { session.dispose(); player.dispose(); }
  });
});
