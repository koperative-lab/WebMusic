// @vitest-environment jsdom
// Score's React entry loads and records as Audio's does (DEC-165):
// useScoreFromUrl pairs with useClipFromUrl, useScoreRecorder with
// useAudioRecorder.
import {act, cleanup, renderHook} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Score} from '../../src/core';

const loads = vi.hoisted(() => [] as Array<{src: string; signal?: AbortSignal; resolve(score: unknown): void; reject(error: unknown): void}>);

vi.mock('../../src/io', () => ({
  loadScoreFromUrl: vi.fn((src: string, options?: {signal?: AbortSignal}) => new Promise((resolve, reject) => {
    loads.push({src, signal: options?.signal, resolve, reject});
  })),
}));

import {useScoreFromUrl, useScoreRecorder} from '../../src/react';

afterEach(() => {
  cleanup();
  loads.length = 0;
});

describe('useScoreFromUrl', () => {
  it('publishes only the latest URL result and clears state for a null source', async () => {
    const first = {id: 'first'} as unknown as Score;
    const second = {id: 'second'} as unknown as Score;
    const {result, rerender} = renderHook(({src}) => useScoreFromUrl(src), {initialProps: {src: '/midi/Arabesque%20No.1.mid' as string | null}});
    expect(result.current).toEqual({score: null, loading: true, error: null});

    rerender({src: '/mxl/Arabesque%20No.1.mxl'});
    expect(loads[0].signal?.aborted).toBe(true);
    await act(async () => loads[0].resolve(first));
    expect(result.current.score).toBeNull();
    await act(async () => loads[1].resolve(second));
    expect(result.current).toEqual({score: second, loading: false, error: null});

    rerender({src: '/broken.mid'});
    const failure = new Error('parse failed');
    await act(async () => loads[2].reject(failure));
    expect(result.current).toEqual({score: null, loading: false, error: failure});

    rerender({src: null});
    expect(result.current).toEqual({score: null, loading: false, error: null});
  });
});

describe('useScoreRecorder', () => {
  it('captures presses and releases into a notated take', () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const {result} = renderHook(() => useScoreRecorder({bpm: 60, quantize: 0}));
    expect(result.current.recording).toBe(false);
    act(() => result.current.start());
    expect(result.current.recording).toBe(true);
    act(() => result.current.input(60, 100, true));
    vi.spyOn(performance, 'now').mockReturnValue(500);
    act(() => result.current.input(60, 0, false));
    expect(result.current.noteCount).toBe(1);
    let taken: Score | null = null;
    act(() => { taken = result.current.stop(); });
    expect(result.current.recording).toBe(false);
    expect(taken).not.toBeNull();
    expect(result.current.score).toBe(taken);
    expect(taken!.notes.length).toBe(1);
    expect(taken!.notes[0]!.pitch.midi).toBe(60);
  });

  it('notates nothing when the take holds no note', () => {
    const {result} = renderHook(() => useScoreRecorder());
    act(() => result.current.start());
    let taken: Score | null = {} as Score;
    act(() => { taken = result.current.stop(); });
    expect(taken).toBeNull();
    expect(result.current.score).toBeNull();
  });
});
