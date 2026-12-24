import {Worker} from 'node:worker_threads';
import type {ScriptWorkerLike} from '../src/message';

/** What a browser's Worker has and a thread lacks: its messages, and a `close` that ends it. A canvas cannot cross to a thread, so `canvas()` makes one there. */
const SCOPE = (canvas: string) => `
const {parentPort} = require('node:worker_threads');
globalThis.self = globalThis;
globalThis.postMessage = data => parentPort.postMessage(data);
globalThis.close = () => process.exit(0);
const canvas = ${canvas};
parentPort.on('message', data => { if (data.type === 'canvas') data.canvas = canvas(); globalThis.onmessage({data}); });
`;

/** A canvas that draws nothing. */
const BLANK = `() => {
  const pen = {globalAlpha: 1, setTransform() {}, clearRect() {}, fillRect() {}, fillText() {}};
  return {width: 0, height: 0, getContext: () => pen};
}`;

/** A Worker on a thread of its own, as in a browser: code that never returns holds up only itself. `posted` is what it was sent and `said` what it sent. */
export function threadWorker(source: string, canvas = BLANK): ScriptWorkerLike & {readonly posted: Record<string, unknown>[]; readonly said: Record<string, unknown>[]; terminated: boolean} {
  const thread = new Worker(SCOPE(canvas) + source, {eval: true}), posted: Record<string, unknown>[] = [], said: Record<string, unknown>[] = [];
  const worker = {
    onmessage: null as ScriptWorkerLike['onmessage'], onerror: null as ScriptWorkerLike['onerror'], posted, said, terminated: false,
    postMessage(data: unknown) { posted.push(data as Record<string, unknown>); thread.postMessage(data); },
    terminate() { worker.terminated = true; void thread.terminate(); },
  };
  thread.on('message', data => { said.push(data); worker.onmessage?.({data}); });
  thread.on('error', error => worker.onerror?.({message: error.message}));
  return worker;
}
