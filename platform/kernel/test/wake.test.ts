import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AudioMessageClock, MessageOutputPort, ParamHandle, connectMessageToParameter, intMessage} from '../src/module';

/** Workers that tick only when the test says so, as a hidden page's own timers would not. */
class FakeWorker {
  static made: FakeWorker[] = [];
  running = false;
  #listeners: ((event: {data: unknown}) => void)[] = [];
  constructor() { FakeWorker.made.push(this); }
  postMessage(value: {type: string}) { this.running = value.type === 'start'; }
  addEventListener(type: string, listener: (event: {data: unknown}) => void) { if (type === 'message') this.#listeners.push(listener); }
  terminate() { this.running = false; }
  static tick() { for (const worker of FakeWorker.made) if (worker.running) for (const listener of worker.#listeners) listener({data: 0}); }
}

beforeEach(() => {
  // The page's own timers never come due here.
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('URL', {createObjectURL: () => 'blob:tick', revokeObjectURL: () => {}});
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('clocks of a hidden page (DEC-187)', () => {
  it('wakes every message clock from one worker, which rests while nothing waits', () => {
    const contexts = [{currentTime: 0}, {currentTime: 0}];
    const clocks = contexts.map(context => new AudioMessageClock(context as BaseAudioContext, {interval: 15}));
    const heard: string[] = [];
    clocks[0]!.schedule(1, () => heard.push('first'));
    clocks[1]!.schedule(2, () => heard.push('second'));
    const workers = FakeWorker.made.length;
    expect(FakeWorker.made.filter(worker => worker.running)).toHaveLength(1);
    FakeWorker.tick();
    expect(heard).toEqual([]);
    contexts[0]!.currentTime = 1;
    FakeWorker.tick();
    expect(heard).toEqual(['first']);
    contexts[1]!.currentTime = 2;
    FakeWorker.tick();
    expect(heard).toEqual(['first', 'second']);
    expect(FakeWorker.made.some(worker => worker.running)).toBe(false);
    clocks[0]!.schedule(3, () => heard.push('third'));
    contexts[0]!.currentTime = 3;
    FakeWorker.tick();
    expect([heard.at(-1), FakeWorker.made.length]).toEqual(['third', workers]);
    clocks[0]!.schedule(9, () => heard.push('never'));
    for (const clock of clocks) clock.dispose();
    contexts[0]!.currentTime = 9;
    FakeWorker.tick();
    expect(heard).not.toContain('never');
  });

  it('gives a parameter its timed value once, though the page\'s timer is held back', () => {
    const context = {currentTime: 0} as {currentTime: number};
    const handle = new ParamHandle({id: 'level', unit: 'Hz', range: {min: 0, max: 100}, defaultValue: 0});
    const output = new MessageOutputPort(), writes: number[] = [];
    handle.subscribe(snapshot => writes.push(snapshot.baseValue));
    const lease = connectMessageToParameter(output, handle, context as BaseAudioContext);
    writes.length = 0;
    output.send(intMessage(40, 0.5));
    FakeWorker.tick();
    expect(handle.snapshot.baseValue).toBe(0);
    context.currentTime = 0.5;
    FakeWorker.tick();
    expect(handle.snapshot.baseValue).toBe(40);
    handle.setBaseValue(7);
    vi.advanceTimersByTime(2000);
    expect(handle.snapshot.baseValue).toBe(7);
    output.send(intMessage(60, 1));
    lease.release();
    context.currentTime = 2;
    FakeWorker.tick();
    expect(handle.snapshot.baseValue).toBe(7);
  });
});
