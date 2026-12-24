import {afterEach, describe, expect, it, vi} from 'vitest';
import {onWorkerFailure, postAnswer, type DedicatedWorkerScope, type WorkerLike} from '../src/worker';

afterEach(() => { vi.restoreAllMocks(); });

/** A scope that refuses its first posts, as a browser refuses a message it cannot copy. */
function scopeThatRefuses(...refusals: unknown[]) {
  const posted: unknown[][] = [];
  const scope: DedicatedWorkerScope = {
    addEventListener() {},
    postMessage(...args) {
      if (refusals.length) throw refusals.shift();
      posted.push(args);
    },
  };
  return {scope, posted};
}

describe('postAnswer', () => {
  const refusal = ({message}: Error) => ({ok: false, message});

  it('posts an answer with what it transfers, and nothing else', async () => {
    const {scope, posted} = scopeThatRefuses(), data = new ArrayBuffer(8);
    postAnswer(scope, () => ({message: {ok: true, data}, transfer: [data]}), refusal);
    postAnswer(scope, () => ({message: {ok: true}}), refusal);
    await Promise.resolve();
    expect(posted).toEqual([[{ok: true, data}, [data]], [{ok: true}, []]]);
  });

  it.each([
    ['made', () => { throw new RangeError('Array buffer allocation failed'); }, [], 'Array buffer allocation failed'],
    ['posted', () => ({message: {ok: true}}), [new DOMException('Data cannot be cloned.', 'DataCloneError')], 'Data cannot be cloned.'],
    ['posted for a reason that is no Error', () => ({message: {ok: true}}), ['no room'], 'no room'],
  ] as const)('answers with the reason one that cannot be %s', async (_name, answer, refusals, message) => {
    const {scope, posted} = scopeThatRefuses(...refusals);
    postAnswer(scope, answer, refusal);
    await Promise.resolve();
    expect(posted).toEqual([[{ok: false, message}]]);
  });

  it('lets the worker fail when not even the reason can be posted, which its client hears', () => {
    const tasks: (() => void)[] = [];
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) => { tasks.push(task); });
    const {scope, posted} = scopeThatRefuses(new Error('no room'), new Error('no room for that either'));
    postAnswer(scope, () => ({message: {ok: true}}), refusal);
    // A task of its own: thrown there it is the worker's error, not a rejection it keeps to itself.
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toThrow('no room for that either');
    expect(posted).toEqual([]);
  });
});

describe('onWorkerFailure', () => {
  /** A browser's Worker as far as its events go. Not every browser gives it an `onmessageerror`. */
  function eventful() {
    const worker = new EventTarget(), heard = new Set<string>();
    const add = worker.addEventListener.bind(worker), remove = worker.removeEventListener.bind(worker);
    worker.addEventListener = (type: string, listener: EventListener) => { heard.add(type); add(type, listener); };
    worker.removeEventListener = (type: string, listener: EventListener) => { heard.delete(type); remove(type, listener); };
    return {worker: worker as Worker, heard, emit: (type: string, event: object = {}) => worker.dispatchEvent(Object.assign(new Event(type), event))};
  }

  it('hears an error the worker did not catch and an answer that cannot be read, until it is removed', () => {
    const {worker, heard, emit} = eventful(), reasons: string[] = [];
    const stop = onWorkerFailure(worker, (reason) => reasons.push(reason));
    emit('error', {message: 'boom'});
    // A script that does not load raises an event without a message.
    emit('error');
    emit('error', {message: ''});
    emit('messageerror', {data: null});
    expect(reasons).toEqual(['boom', 'unknown error', 'unknown error', 'the worker sent an answer that cannot be read']);
    stop();
    stop();
    emit('messageerror');
    expect([...heard]).toEqual([]);
    expect(reasons).toHaveLength(4);
  });

  it('asks a stand-in for nothing a stand-in need not know', () => {
    const heard: string[] = [];
    const standIn: WorkerLike = {
      postMessage() {},
      terminate() {},
      addEventListener(type: string, listener: (event: never) => void) {
        if (type !== 'message' && type !== 'error') throw new TypeError(`No event ${type}.`);
        heard.push(type);
        if (type === 'error') listener({message: 'boom'} as never);
      },
    };
    const reasons: string[] = [];
    onWorkerFailure(standIn, (reason) => reasons.push(reason))();
    expect([heard, reasons]).toEqual([['error'], ['boom']]);
  });

  it('leaves no listener behind when one cannot be added', () => {
    const {worker, heard} = eventful(), add = worker.addEventListener;
    worker.addEventListener = (type: string, listener: EventListener) => {
      add(type, listener);
      if (type === 'messageerror') throw new Error('attach');
    };
    expect(() => onWorkerFailure(worker, () => {})).toThrow('attach');
    expect([...heard]).toEqual([]);
  });
});
