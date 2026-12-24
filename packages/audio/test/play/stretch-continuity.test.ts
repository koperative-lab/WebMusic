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

interface Setting {
  rate: number;
  /** How far the end of a loop is ahead. */
  ahead?: number;
  /** Whether the pitch follows the speed. */
  follows?: boolean;
}

interface Passage {
  start: number;
  end: number;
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
    ['the pitch setting goes there and back', player => { player.setPreservesPitch(false); player.setPreservesPitch(true); }],
    ['the pitch setting goes back and forth', player => { player.setPreservesPitch(true); player.setPreservesPitch(false); }, player => player.setPreservesPitch(false)],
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

  // The audio thread hears of a command some blocks after its time. Until then
  // it plays on as before, perhaps round a loop that is no more. The tone turns
  // an octave higher at 1.5 s, so that its pitch tells where the sound is from.
  it.each<[string, Setting, Setting]>([
    ['the speed rises to 4×', {rate: .8}, {rate: 4}],
    ['the speed falls to 0.25×', {rate: 4}, {rate: .25}],
    ['a loop is switched off 5 ms before its end', {rate: .8, ahead: .005}, {rate: .8}],
    ['the end of a loop moves away 5 ms ahead of it', {rate: .8, ahead: .005}, {rate: .8, ahead: 1}],
    ['the end of a loop is put 5 ms ahead', {rate: .8, ahead: 1}, {rate: .8, ahead: .005}],
    ['speed and pitch rise together', {rate: .8, follows: true}, {rate: 1.25, follows: true}],
    ['speed and pitch fall together', {rate: 1.25, follows: true}, {rate: .8, follows: true}],
    ['speed and pitch rise far', {rate: 1, follows: true}, {rate: 3.5, follows: true}],
    ['speed and pitch fall far', {rate: 4, follows: true}, {rate: .25, follows: true}],
    ['the pitch follows the speed and the end of a loop is put 5 ms ahead', {rate: .8, ahead: 1, follows: true}, {rate: .8, ahead: .005, follows: true}],
    ['the pitch follows the speed again and the end of a loop is put 5 ms ahead', {rate: .8, ahead: 1}, {rate: .8, ahead: .005, follows: true}],
    ['the pitch is kept again and the speed rises to 4×', {rate: .5, follows: true}, {rate: 4}],
    ['the pitch is kept again, the speed falls and the end of a loop is put 5 ms ahead', {rate: 2, ahead: 1, follows: true}, {rate: .25, ahead: .005}],
  ])('goes on when %s and the message takes 16 ms', async (_name, before, after) => {
    const turn = 1.5 * sr, wave = (frame: number) => amplitude * Math.sin(2 * Math.PI * hz / sr * (frame < turn ? frame : 2 * frame - turn));
    const data = Float32Array.from({length: 5 * sr}, (_, i) => wave(i));
    for (let k = 0; k < 3; k++) {
      const {context, nodes} = stretchContext(sr), at = 1.2 + k * .0007;
      const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch'});
      const set = ({rate, ahead, follows}: Setting) => {
        player.setPreservesPitch(!follows);
        player.setRate(rate);
        player.setLoop(ahead ? {start: .2, end: at + ahead} : false);
      };
      try {
        set(before);
        player.seek(at - .1);
        await player.play();
        const first = nodes[0].render(Math.round(.1 / before.rate * sr));
        nodes[0].delay = 3;
        set(after);
        const next = nodes[0].render(.6 * sr), position = player.seconds * sr, last = next.length - 1;
        const fastest = after.follows ? 1.4 * Math.max(before.rate, after.rate) : 1.1;
        expect(largestStep(Float32Array.of(...first, ...next))).toBeLessThan(fastest * 2 * own);
        if (after.follows) {
          for (let i = last - 100; i <= last; i++) expect(next[i]).toBeCloseTo(wave(position + (i - last - 1) * after.rate), 2);
          continue;
        }
        let cycles = 0;
        for (let i = last - .1 * sr; i < last; i++) if (next[i] < 0 && next[i + 1] >= 0) cycles++;
        expect(cycles / .1 / hz).toBeCloseTo(position < turn ? 1 : 2, 0);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  // When it hears of the higher speed, that has led round the loop already, but
  // the sound has not got to the end.
  it.each([[1, 1.25], [1, 4], [.8, 4]])('goes on round a loop when the speed rises from %f× to %f× and the message takes 21 ms', async (before, after) => {
    for (const end of [.35, .3507]) for (const part of [.2, .5, .8]) {
      const {context, nodes} = stretchContext(sr), late = 512 / sr, left = (before + part * (after - before)) * late;
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate: before});
      try {
        player.setLoop({start: .1, end});
        player.seek(end - left - 3840 / sr * before);
        await player.play();
        const first = nodes[0].render(3840);
        nodes[0].delay = 4;
        player.setRate(after);
        const all = Float32Array.of(...first, ...nodes[0].render(1280));
        expect(largestStep(all), `${left} s before the end at ${end} s`).toBeLessThan(1.2 * own);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  // The ends of that loop do not fit together. One hears so while the tone goes
  // round it at its own speed, but not from a sound that gives way to another.
  it.each<[string, number, boolean, (player: AudioClipPlayer) => void]>([
    ['the speed changes', 0, true, player => player.setRate(.8)],
    ['the pitch follows a new speed', 0, true, player => { player.setPreservesPitch(false); player.setRate(.5); }],
    ['the pitch follows a new speed', 1, true, player => { player.setPreservesPitch(false); player.setRate(.5); }],
    ['direct sound goes on elsewhere', 0, false, player => player.setLoop({start: .2, end: .6})],
  ])('leaves out the seam of a former loop when %s (blocks since that loop: %i)', async (_name, between, keeps, act) => {
    for (let k = 0; k < 4; k++) {
      const {context, nodes} = stretchContext(sr), end = .8 + (k + .5) / 4 / hz;
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', preservesPitch: keeps});
      try {
        player.setLoop({start: .2, end});
        player.seek(end - .1);
        await player.play();
        const parts = [nodes[0].render(128 * 18)];
        player.setLoop(false);
        parts.push(nodes[0].render(128 * between));
        act(player);
        parts.push(nodes[0].render(1280));
        expect(largestStep(Float32Array.of(...parts.flatMap(part => [...part])))).toBeLessThan(1.3 * own);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  // Direct sound has begun the next pass already when it hears that the
  // transport is still in the one before, far from there.
  it.each([
    [1, .35, true], [.25, .35, true], [1, .3507, true], [.25, .3507, true], [1, .35, false], [.25, .3507, false],
  ])('goes on round a loop when the speed falls from 4× to %f× and the message takes 21 ms (loop end %f s, pitch kept again: %s)', async (rate, end, keeps) => {
    for (const left of [.03, .045, .06, .075]) {
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate: 4});
      try {
        player.setLoop({start: .1, end});
        player.seek(.2);
        await player.play();
        nodes[0].render(256);
        player.setPreservesPitch(false);
        nodes[0].render(Math.round((end - left - player.seconds) / 4 * sr));
        nodes[0].delay = 4;
        player.setRate(rate);
        player.setPreservesPitch(keeps);
        const all = nodes[0].render(.4 * sr), period = Math.ceil(sr / hz / (keeps ? 1 : rate));
        // The other loop has a seam of its own, which direct sound keeps.
        if (end === .35) expect(largestStep(all)).toBeLessThan(4.2 * own);
        // The two sounds change over in the first 8 ms after the message.
        for (let i = 512 + .008 * sr; i + period < all.length; i += period) {
          expect(Math.max(...all.subarray(i, i + period)), `${left} s before the end, at ${i}`).toBeGreaterThan(.4);
        }
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  // Chromium does that now and then while the page changes its audio graph.
  it.each<[string, Setting]>([
    ['at the recording’s own speed', {rate: 1}],
    ['slower', {rate: .8}],
    ['slower and lower', {rate: .8, follows: true}],
  ])('plays the same %s when some blocks come with the frame of the one before', async (_name, {rate, follows}) => {
    const play = async (repeats?: (block: number) => boolean) => {
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate, preservesPitch: !follows});
      try {
        player.setLoop({start: .05, end: .121});
        await player.play();
        nodes[0].repeats = repeats;
        return nodes[0].render(12800);
      } finally {
        player.dispose();
        vi.unstubAllGlobals();
      }
    };
    const expected = await play(), actual = await play(block => block % 7 === 3 || block % 11 > 8);
    expect(actual.findIndex((x, i) => x !== expected[i])).toBe(-1);
  });

  // The second loop comes 5 ms after the first one, before that fade is over.
  it('goes on when a loop leaves out direct sound that still fades over from one before', async () => {
    for (let k = 0; k < 6; k++) {
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate: .8, preservesPitch: false});
      try {
        player.seek(1);
        await player.play();
        const parts = [nodes[0].render(128 * (40 + 3 * k))];
        player.setLoop({start: .2, end: player.seconds - .01});
        parts.push(nodes[0].render(128));
        player.setLoop({start: .05, end: player.seconds - .0133});
        parts.push(nodes[0].render(1280));
        expect(largestStep(Float32Array.of(...parts.flatMap(part => [...part])))).toBeLessThan(1.3 * own);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  it('goes on when the pitch setting changes in every block', async () => {
    const {context, nodes} = stretchContext(sr);
    const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch', rate: .8});
    try {
      await player.play();
      const parts = [nodes[0].render(1280)];
      for (let k = 0; k < 40; k++) {
        player.setPreservesPitch(k % 2 === 1);
        parts.push(nodes[0].render(128 * (k < 20 ? 1 : 2)));
      }
      expect(largestStep(Float32Array.of(...parts.flatMap(part => [...part])))).toBeLessThan(1.2 * own);
    } finally { player.dispose(); }
  });

  // Until the message comes, the old speed may play a stroke that the new one
  // has not got to, or leave out one that the new one is past.
  describe.each([[2, .5], [2, .25], [.5, 2], [.5, 4], [1, 4]])('when the speed changes from %f× to %f× and the message takes 16 ms', (before, after) => {
    const strokes = async (first: number, act: (player: AudioClipPlayer) => void) => {
      const data = new Float32Array(2 * sr), at = .5 * sr;
      for (let i = 0; i < .03 * sr; i++) data[at + i] = i ? .3 * Math.sin(i * i) * Math.exp(-i / (.01 * sr)) : .95;
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate: before});
      try {
        player.setLoop({start: .49, end: .99});
        player.seek(first - .1);
        await player.play();
        nodes[0].render(Math.round(.1 / before * sr));
        nodes[0].delay = 3;
        act(player);
        return nodes[0].render(Math.round(.4 / after * sr)).filter(x => x > .9).length;
      } finally {
        player.dispose();
        vi.unstubAllGlobals();
      }
    };

    it('plays the first stroke of a loop once', async () => {
      for (const ahead of [.004, .008, .012, .016]) expect(await strokes(.99 - ahead, player => player.setRate(after)), `${ahead} s`).toBe(1);
    });

    it('plays a stroke once if the loop changes, too', async () => {
      const act = (player: AudioClipPlayer) => { player.setLoop({start: .3, end: 1.2}); player.setRate(after); };
      for (const ahead of [.008, .012, .016, .02]) expect(await strokes(.5 - ahead, act), `${ahead} s`).toBe(1);
    });
  });

  // A command counts from the time at which it was given. Here the message comes
  // while the playhead or the sound has gone round a short loop since.
  it.each<[string, number, Passage, number, (player: AudioClipPlayer) => void, number[]]>([
    ['the loop is changed at 4×', 4, {start: .4, end: .9}, .49, player => player.setLoop({start: .43, end: .55}), [3, 33, 63, 93, 123, 153, 183, 213]],
    ['a loop at native speed is changed at its end', 1, {start: .3, end: .6}, .598, player => player.setLoop({start: .43, end: .58}), [52, 202]],
    ['the speed falls from 4× to 1×', 4, {start: .485, end: .65}, .486, player => player.setRate(1), [4, 179]],
    ['the speed rises from .8× to 4×', .8, {start: .439, end: .626}, .506, player => player.setRate(4), [45, 92, 139, 186]],
  ])('plays a stroke once in every pass of a loop when %s and the message takes 32 ms', async (_name, rate, loop, from, act, times) => {
    const data = new Float32Array(2 * sr), at = .5 * sr, lead = .15 * sr;
    for (let i = 0; i < .03 * sr; i++) data[at + i] = i ? .3 * Math.sin(i * i) * Math.exp(-i / (.01 * sr)) : .95;
    const {context, nodes} = stretchContext(sr), span = loop.end - loop.start;
    const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate});
    try {
      player.setLoop(loop);
      const before = from - lead / sr * rate;
      player.seek(before + span * Math.ceil(Math.max(0, loop.start - before) / span));
      await player.play();
      nodes[0].render(lead);
      nodes[0].delay = 6;
      act(player);
      const heard: number[] = [];
      nodes[0].render(.22 * sr).forEach((x, i) => {
        const time = 1000 * i / sr;
        if (x > .8 && !(time - heard[heard.length - 1] < 2)) heard.push(time);
      });
      expect(heard.map(Math.round)).toEqual(times);
    } finally { player.dispose(); }
  });

  // The sound has gone round the loop already, into the rest before the stroke
  // that opens it. The playhead is 40 ms before the end of the loop.
  it.each([
    ['of a loop', .3, .25], ['of a loop that begins shortly after it', .3, .28], ['of a loop from the start of the clip', 0, 0],
  ])('waits in the rest at the start %s when the pitch is kept again and the speed falls from 2× to .25×', async (_name, start, rest) => {
    const data = tone().channels()![0].slice(), stroke = Math.round((start + .02) * sr);
    data.fill(0, rest * sr, stroke);
    data[stroke] += .45;
    const {context, nodes} = stretchContext(sr);
    const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate: 2});
    try {
      player.setPreservesPitch(false);
      player.setLoop({start, end: start + .2});
      player.seek(start);
      await player.play();
      nodes[0].render(1920);
      nodes[0].delay = 4;
      player.setRate(.25);
      player.setPreservesPitch(true);
      const next = nodes[0].render(7680), due = (.06 / .25) * sr;
      expect(next.every(Number.isFinite)).toBe(true);
      expect(Math.abs(next.findIndex((x, i) => i > 512 && Math.abs(x) > .2) - due)).toBeLessThan(3);
    } finally { player.dispose(); }
  });

  it('plays the first stroke of a loop again when the pitch changes just as a pass begins', async () => {
    const data = new Float32Array(2 * sr);
    data[.31 * sr] = .95;
    const {context, nodes} = stretchContext(sr);
    const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate: .5});
    try {
      // The first pass takes 165 blocks from there, and every other one 240.
      player.setLoop({start: .3, end: .94});
      player.seek(.5);
      await player.play();
      expect(nodes[0].render(405 * 128).filter(x => x > .6)).toHaveLength(1);
      player.setPitchSemitones(.01);
      expect(nodes[0].render(1280).findIndex(x => x > .6)).toBe(.02 * sr);
    } finally { player.dispose(); }
  });

  // From five milliseconds before a stroke on, the sound leads into it.
  it.each<[string, (player: AudioClipPlayer, at: number) => void, Passage?]>([
    ['a new loop ends before it', (player, at) => player.setLoop({start: .2, end: at + .0002})],
    ['a new loop is far away from it', player => player.setLoop({start: .2, end: .7})],
    ['the loop that it opens is switched off', player => player.setLoop(false), {start: 1, end: 1.6}],
    ['the loop that it opens ends later', player => player.setLoop({start: 1, end: 1.7}), {start: 1, end: 1.6}],
  ])('goes on into a stroke that is about to come when %s', async (_name, act, loop) => {
    for (const hz of [130, 220, 440]) for (const ahead of [8, 32, 100]) {
      const {context, nodes} = stretchContext(sr), level = .3;
      const data = Float32Array.from({length: 2 * sr}, (_, i) => level * Math.sin(2 * Math.PI * hz * i / sr));
      for (let i = 0; i < .01 * sr; i++) data[sr + i] += .65 * Math.exp(-i / (.001 * sr));
      const player = new AudioClipPlayer(createAudioClip({channelData: [data], sampleRate: sr}), {audioContext: context, engine: 'stretch', rate: .8});
      try {
        if (loop) player.setLoop(loop);
        player.seek((loop?.end ?? 1) - .8 * (3840 + ahead) / sr);
        await player.play();
        const before = nodes[0].render(3840);
        act(player, player.seconds);
        const next = nodes[0].render(1280), stroke = next.findIndex(x => x > .6);
        expect(stroke, `${hz} Hz, ${ahead} frames ahead`).toBe(ahead);
        // What leads into the stroke, and what follows when its own sound has died away.
        for (const part of [Float32Array.of(...before.subarray(-9), ...next.subarray(0, stroke)), next.subarray(stroke + .011 * sr)]) {
          expect(largestStep(part), `${hz} Hz, ${ahead} frames ahead`).toBeLessThan(1.5 * 2 * Math.PI * hz / sr * level);
        }
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  // The new loop holds half a cycle too much. In a note as bright as this no
  // click gives that away, but two grains can meet in opposite phase there.
  it.each([[.5, -5], [.8, 0], [.8, -5]])('keeps the level of a bright note in a new loop at %f× and %i semitones', async (rate, pitchSemitones) => {
    const note = 1000, x = Float32Array.from({length: 2 * sr}, (_, i) => {
      let sum = 0;
      for (let k = 1; k < 7; k++) sum += Math.sin(2 * Math.PI * note * k * i / sr) / k;
      return .2 * sum;
    });
    for (const ahead of [.001, .002, .004, .006]) {
      const {context, nodes} = stretchContext(sr);
      const player = new AudioClipPlayer(createAudioClip({channelData: [x], sampleRate: sr}), {
        audioContext: context, engine: 'stretch', rate, pitchSemitones,
      });
      try {
        player.seek(.5);
        await player.play();
        nodes[0].render(3840);
        const end = Math.round((player.seconds + ahead) * sr) / sr;
        player.setLoop({start: end - 200.5 / note, end});
        const next = nodes[0].render(1920), cycles = Math.round(4 * sr / note * 2 ** (-pitchSemitones / 12)), levels: number[] = [];
        for (let i = 0; i + cycles < next.length; i += 4) {
          levels.push(Math.sqrt(next.subarray(i, i + cycles).reduce((sum, value) => sum + value * value, 0) / cycles));
        }
        // The grains reach the end of the loop some milliseconds after the command.
        expect(20 * Math.log10(Math.min(...levels) / levels[0]), `${ahead} s before the end`).toBeGreaterThan(-1);
      } finally { player.dispose(); }
      vi.unstubAllGlobals();
    }
  });

  it('fades over to the new place when the loop leaves out the playhead', async () => {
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
      const next = nodes[0].render(512);
      expect(largestStep(next)).toBeLessThan(1.2 * own);
      expect(Math.max(...next.subarray(-60))).toBeGreaterThan(.45);
    } finally { player.dispose(); }
  });

  // A Session parks its members and gives them a new anchor a moment later.
  // The audio thread may render between the two messages.
  it.each<[string, number, (session: SessionTransport) => Promise<unknown>]>([
    ['a loop is set', 0, session => session.setLoop({startSeconds: .1, endSeconds: 3})],
    ['a loop is set', 1, session => session.setLoop({startSeconds: .1, endSeconds: 3})],
    ['a loop is set', 9, session => session.setLoop({startSeconds: .1, endSeconds: 3})],
    ['the speed changes', 0, session => session.setRate(.9)],
    ['the speed changes', 1, session => session.setRate(.9)],
    ['the speed changes', 9, session => session.setRate(.9)],
  ])('goes on when %s through a Session (blocks between its messages: %i)', async (_name, between, act) => {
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
        nodes[0].delivered = () => { if (++messages === 1) parts.push(nodes[0].render(128 * between)); };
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

  it('waits a tenth of a second for the new anchor of a Session and then falls silent until it comes', async () => {
    const {context, nodes} = stretchContext(sr);
    const session = new SessionTransport(() => context.currentTime, {leadInSeconds: 0});
    const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch'});
    joinSession(session, player);
    try {
      await session.setRate(.8);
      await session.play();
      nodes[0].render(1280);
      let between = new Float32Array(), messages = 0;
      nodes[0].delivered = () => { if (++messages === 1) between = nodes[0].render(.3 * sr); };
      await session.setLoop({startSeconds: .1, endSeconds: 3});
      const loud = (from: number, to: number) => Math.max(...between.subarray(from * sr, to * sr).map(Math.abs));
      for (const from of [0, .04, .09]) expect(loud(from, from + .01)).toBeGreaterThan(.45);
      expect(loud(.11, .3)).toBe(0);
      expect(Math.max(...nodes[0].render(1280))).toBeGreaterThan(.45);
    } finally { session.dispose(); player.dispose(); }
  });

  // Its transport stands still for the lead-in, and so do all its members.
  it.each([['before it has started', .02], ['while it sounds', .5]])('starts on the new time when a Session plays again %s', async (_name, after) => {
    const {context, nodes} = stretchContext(sr);
    const session = new SessionTransport(() => context.currentTime, {leadInSeconds: .06});
    const player = new AudioClipPlayer(tone(), {audioContext: context, engine: 'stretch'});
    joinSession(session, player);
    try {
      await session.setRate(.8);
      await session.play();
      nodes[0].render(after * sr);
      await session.play();
      expect(Math.abs(nodes[0].render(.2 * sr).findIndex(x => x !== 0) - .06 * sr)).toBeLessThan(3);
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
