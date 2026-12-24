// @vitest-environment node

import {afterEach, describe, expect, it, vi} from 'vitest';
import {createWebAudioContext, getAudioContextConstructor, resumeAudioContext} from '../src/audio-context';

afterEach(() => vi.unstubAllGlobals());

describe('AudioContext construction', () => {
  it('imports without Web Audio and reports the caller-owned unavailable message', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    expect(getAudioContextConstructor()).toBeUndefined();
    expect(() => createWebAudioContext('Audio unavailable here')).toThrow('Audio unavailable here');
  });

  it('prefers the standard constructor and does not create a context while feature-testing', () => {
    const standard = vi.fn(function () {});
    const legacy = vi.fn(function () {});
    vi.stubGlobal('AudioContext', standard);
    vi.stubGlobal('webkitAudioContext', legacy);
    expect(getAudioContextConstructor()).toBe(standard);
    expect(standard).not.toHaveBeenCalled();
    createWebAudioContext('unavailable');
    expect(standard).toHaveBeenCalledWith();
    expect(legacy).not.toHaveBeenCalled();
  });

  it('falls back to the legacy constructor and forwards the exact options', () => {
    const legacy = vi.fn(function () {});
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', legacy);
    const options: AudioContextOptions = {sampleRate: 48_000, latencyHint: 'interactive'};
    const context = createWebAudioContext('unavailable', options);
    expect(context).toBeInstanceOf(legacy);
    expect(legacy).toHaveBeenCalledExactlyOnceWith(options);
  });

  it('preserves constructor failures instead of retrying or hiding them', () => {
    const failure = new Error('context limit exceeded');
    const standard = vi.fn(function () { throw failure; });
    const legacy = vi.fn(function () {});
    vi.stubGlobal('AudioContext', standard);
    vi.stubGlobal('webkitAudioContext', legacy);
    expect(() => createWebAudioContext('unavailable')).toThrow(failure);
    expect(standard).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
  });
});

/** A context whose `resume` a test answers, and whose state it moves. */
function fakeContext(state: string, answer: () => Promise<void> = () => new Promise(() => {})) {
  const context = Object.assign(new EventTarget(), {state, resume: vi.fn(answer), move(next: string) { context.state = next; context.dispatchEvent(new Event('statechange')); }});
  return context;
}
const resume = (context: ReturnType<typeof fakeContext>) => resumeAudioContext(context as unknown as AudioContext);

describe('asking a context to run', () => {
  it('asks inside the call, and not a context that runs already', async () => {
    const running = fakeContext('running');
    await resume(running);
    expect(running.resume).not.toHaveBeenCalled();
    for (const state of ['suspended', 'interrupted']) {
      const context = fakeContext(state, () => Promise.resolve());
      const asked = resume(context);
      expect(context.resume).toHaveBeenCalledOnce();
      await asked;
    }
  });

  it('settles with whatever starts the context later when its own request was refused', async () => {
    const context = fakeContext('suspended');
    let settled = false;
    const asked = resume(context).then(() => { settled = true; });
    context.move('interrupted');
    await new Promise(done => setTimeout(done));
    expect(settled).toBe(false);
    context.move('running');
    await asked;
    expect(settled).toBe(true);
  });

  it('rejects for a context that is closed, is closed meanwhile, or says why it cannot', async () => {
    await expect(resume(fakeContext('closed'))).rejects.toThrow('closed');
    const context = fakeContext('suspended'), asked = resume(context);
    context.move('closed');
    await expect(asked).rejects.toThrow('closed');
    await expect(resume(fakeContext('suspended', () => Promise.reject(new Error('no device'))))).rejects.toThrow('no device');
  });

  it('leaves an offline context to its own rendering', async () => {
    const offline = Object.assign(fakeContext('suspended'), {startRendering: vi.fn()});
    await resume(offline);
    expect(offline.resume).not.toHaveBeenCalled();
  });
});
