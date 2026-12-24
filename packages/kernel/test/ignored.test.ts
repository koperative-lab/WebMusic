// A message an input has no use for is told of (DEC-190): it still does
// nothing, and the host hears which input it was, the message and what that
// input takes.
import vm from 'node:vm';
import {describe, expect, it} from 'vitest';
import {ManualMessageClock, NoteMaker, formatMessage, moduleControlOf, parseMessage, type GraphModule, type IgnoredMessage} from '../src/module';
import {Counter, Delay, Drawing, Line, Matrix, Metro, NumberValue, ScriptModule, Toggle, type ScriptWorkerLike} from '../src/message';

function vmWorker(source: string): ScriptWorkerLike {
  const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data: structuredClone(data)})); }, terminate() {}};
  const global: Record<string, unknown> = {console, queueMicrotask, Math, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };
const clock = new ManualMessageClock(0);
const said: string[] = [];
const onIgnored = ({port, message}: IgnoredMessage) => { said.push(`${port} ${formatMessage(message)}`); };
const tell = (module: GraphModule, port: string, ...texts: string[]) => {
  said.length = 0;
  const inlet = module.ports().find(item => item.id === port && item.direction === 'input') as {receive(value: unknown): void};
  for (const text of texts) inlet.receive(parseMessage(text));
  return [...said];
};

describe('a message an input has no use for (DEC-190)', () => {
  it('is told of by the objects that take some messages and not others', () => {
    expect(tell(new Toggle({onIgnored}), 'value', '1', 'bang', 'set 0', 'ticks')).toEqual(['value ticks']);
    expect(tell(new NumberValue({onIgnored}), 'value', '5', 'set 6', 'bang', 'louder')).toEqual(['value louder']);
    expect(tell(new Matrix({columns: 4, rows: 2, onIgnored}), 'cell', '3 1 1', '4 0 1', '1 1', 'clear')).toEqual(['cell 4 0 1', 'cell 1 1']);
    expect(tell(new Metro({clock, onIgnored}), 'control', '1', 'stop', 'start', 'go')).toEqual(['control go']);
    expect(tell(new Delay({clock, onIgnored}), 'trigger', 'bang', '20', 'stop', 'later')).toEqual(['trigger later']);
    expect(tell(new Line({clock, onIgnored}), 'target', '1 20', 'stop', 'set 0', 'up')).toEqual(['target up']);
    expect(tell(new Counter({onIgnored}), 'trigger', 'bang', 'reset', 'set 2', 'next')).toEqual(['trigger next']);
    expect(tell(new NoteMaker({clock, onIgnored}), 'pitch', '60', '200', 'C4')).toEqual(['pitch 200', 'pitch C4']);
  });

  it('is told of a message a control was given by hand', () => {
    said.length = 0;
    const control = moduleControlOf(new Matrix({columns: 4, rows: 1, onIgnored}))!;
    control.interact(parseMessage('1 0 1')); control.interact(parseMessage('hello'));
    expect(said).toEqual(['cell hello']);
  });

  it('names the function a script would need, and is silent where one took it', async () => {
    const heard: IgnoredMessage[] = [];
    const script = new ScriptModule({inputs: 2, code: 'function bang() {} function msg_int(n) {}', clock, createWorker: vmWorker, print: () => {}, onIgnored: item => heard.push(item)});
    await settle();
    script.deliver(0, parseMessage('bang')); script.deliver(0, parseMessage('3')); script.deliver(1, parseMessage('ticks 4')); script.deliver(1, parseMessage('0.5'));
    await settle();
    expect(heard.map(item => `${item.port} ${formatMessage(item.message)}`)).toEqual(['in1 ticks 4', 'in1 0.5']);
    expect(heard[0]!.takes).toContain('function ticks(…)');
    expect(heard[1]!.takes).toContain('function msg_float(x)');
    const any: IgnoredMessage[] = [];
    const open = new ScriptModule({code: 'function anything() {}', clock, createWorker: vmWorker, print: () => {}, onIgnored: item => any.push(item)});
    await settle();
    open.deliver(0, parseMessage('ticks 4')); open.deliver(0, parseMessage('word'));
    await settle();
    expect(any).toEqual([]);
  });

  it('is told of by a drawing whose code has no function for it', async () => {
    const heard: IgnoredMessage[] = [];
    const drawing = new Drawing({createWorker: vmWorker, clock, code: 'function draw() {} function list() {}', print: () => {}, onIgnored: item => heard.push(item)});
    await settle();
    for (const text of ['1 2 3', 'level -20', 'hello', 'draw 1']) drawing.inputs.control.receive(parseMessage(text));
    await settle();
    expect(heard.map(item => formatMessage(item.message))).toEqual(['level -20', 'hello', 'draw 1']);
    expect(heard[0]!.takes).toMatch(/needs function level\(…\) or function anything\(/);
    // The drawing calls draw() itself, for each frame: a message of that name needs the other.
    expect(heard[2]!.takes).toMatch(/needs function anything\(/);
  });

  it('asks a script for no function that cannot be written', async () => {
    const heard: IgnoredMessage[] = [];
    const script = new ScriptModule({code: 'function bang() {}', clock, createWorker: vmWorker, print: () => {}, onIgnored: item => heard.push(item)});
    await settle();
    for (const text of ['delete 3', 'eval 1', '+ 2', 'größer 1', 'symbol hello', 'symbol new']) script.deliver(0, parseMessage(text));
    await settle();
    expect(heard.map(item => item.takes.replace(/^.*needs /, ''))).toEqual(['function anything(word, …)', 'function anything(word, …)', 'function anything(word, …)',
      'function größer(…) or function anything(word, …)', 'function hello() or function anything(word, …)', 'function anything(word, …)']);
  });

  it('changes nothing for a host that does not ask', () => {
    expect(() => new Toggle().inputs.value.receive(parseMessage('ticks'))).not.toThrow();
  });
});
