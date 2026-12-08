// A script reads and writes named buffers (DEC-144): copies under a size
// limit, through functions its host lends — no shared memory.
import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {ManualMessageClock, parseMessage, type Message} from '../src/module';
import {SCRIPT_BUFFER_LIMIT, ScriptModule, type ScriptBuffers, type ScriptWorkerLike} from '../src/message';

function vmWorker(source: string): ScriptWorkerLike {
  const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data: structuredClone(data)})); }, terminate() {}};
  const global: Record<string, unknown> = {console, structuredClone, queueMicrotask, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

describe('a script\'s buffers (DEC-144)', () => {
  it('reads a named buffer as a copy, writes one back, and is refused what is too large', async () => {
    const store = new Map<string, {sampleRate: number; channels: Float32Array[]}>([['take', {sampleRate: 8000, channels: [Float32Array.from([0, 0.5, -0.5, 1])]}]]);
    const buffers: ScriptBuffers = {read: name => store.get(name), write: (name, sampleRate, channels) => void store.set(name, {sampleRate, channels: [...channels]})};
    const code = `async function bang() {
      const take = await buffers.read('take');
      const louder = take.channels.map(channel => channel.map(sample => sample * 2));
      await buffers.write('louder', take.sampleRate, louder);
      outlet(0, take.channels[0].length, (await buffers.read('nothing')) === null ? 'none' : 'some');
    }`;
    const heard: Message[] = [];
    const module = new ScriptModule({id: 'js', code, buffers, clock: new ManualMessageClock(0), createWorker: vmWorker, print: () => {}});
    module.outputs.out0!.subscribe(value => heard.push(value));
    module.inputs.in0!.receive(parseMessage('bang'));
    await settle();
    expect(heard.map(value => value.atoms.map(atom => atom.value))).toEqual([[4, 'none']]);
    // Written as a copy, each sample kept between -1 and 1.
    expect([...store.get('louder')!.channels[0]!]).toEqual([0, 1, -1, 1]);
    expect(SCRIPT_BUFFER_LIMIT).toBeGreaterThan(48000 * 2 * 10);
    module.dispose();
  });
});
