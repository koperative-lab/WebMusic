// What the author's code may do to its drawing: never return, throw in one
// frame, have a function named like one of the thread's. The drawing goes on,
// says what is wrong and no more, and the next code starts it again.
import vm from 'node:vm';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, moduleControlOf, parseMessage, type IgnoredMessage, type Message} from '../src/module';
import {Drawing, type DrawingOptions, type ScriptWorkerLike} from '../src/message';
import {threadWorker} from './thread-worker';

/** The prelude in a VM, whose canvas is the one it is given. */
function drawWorker(source: string): ScriptWorkerLike & {terminated: boolean} {
  const worker = {terminated: false, onmessage: null as ScriptWorkerLike['onmessage'], onerror: null as ScriptWorkerLike['onerror'],
    postMessage: (data: unknown) => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data})); },
    terminate() { worker.terminated = true; }};
  const global: Record<string, unknown> = {console, queueMicrotask, Math, setTimeout, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  // What a browser's Worker has of its own, and a message must never reach.
  const calls: string[] = global.calls = [];
  for (const name of ['close', 'reportError', 'structuredClone', 'requestAnimationFrame']) global[name] = () => { calls.push(name); };
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
/** A canvas whose blanks are counted: giving one a size, also the one it has, clears it. */
function counted() {
  let blanks = 0;
  const pen = {globalAlpha: 1, setTransform() {}, clearRect() {}, fillRect() {}, fillText() {}};
  const offscreen = {get width() { return 100; }, set width(_: number) { blanks++; }, height: 50, getContext: () => pen};
  return {canvas: {transferControlToOffscreen: () => offscreen}, blanks: () => blanks};
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };
const shown = {width: 100, height: 50};
/** What a promise gives, or 'nothing' where that does not come while another thread could have answered many times. */
const soon = <T>(promise: Promise<T>) => Promise.race([promise, new Promise<'nothing'>(resolve => setTimeout(resolve, 2000, 'nothing'))]);

const made: Drawing[] = [];
afterEach(() => { for (const each of made.splice(0)) each.dispose(); });
function drawn(options: DrawingOptions, create: (source: string) => ScriptWorkerLike & {terminated: boolean} = drawWorker) {
  const failures: string[] = [], printed: string[] = [], workers: ReturnType<typeof create>[] = [], ignored: string[] = [];
  const drawing = new Drawing({clock: new ManualMessageClock(0), print: text => printed.push(text), onError: error => failures.push((error as Error).message),
    onIgnored: ({message}: IgnoredMessage) => ignored.push([message.selector, ...message.atoms.map(atom => atom.value)].join(' ')),
    createWorker: source => { const worker = create(source); workers.push(worker); return worker; }, ...options});
  made.push(drawing);
  const control = moduleControlOf(drawing)!;
  // A thread makes its canvas itself.
  const canvas = () => create === drawWorker ? counted().canvas : {transferControlToOffscreen: () => ({})};
  return {drawing, control, failures, printed, workers, ignored, surface: () => control.surface!, attach: () => control.surface!.attach(canvas(), shown)};
}

describe('a drawing whose code does not return', () => {
  vi.setConfig({testTimeout: 20_000});
  // The page's time is told here; the code runs on a thread of its own.
  beforeEach(() => { vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'performance']}); });
  afterEach(() => { vi.useRealTimers(); });
  const wait = (seconds: number) => { for (let step = 0; step < seconds * 10; step++) vi.advanceTimersByTime(100); };
  const LOOP = 'function draw() { for (;;) ; }';

  it('stops it after five seconds, answers who reads it, says why, and starts new code on a canvas of its own', async () => {
    const {drawing, control, failures, printed, workers, surface, attach} = drawn({code: LOOP}, source => threadWorker(source));
    const first = surface();
    attach();
    // It is there and has its code.
    expect(await soon(drawing.read())).toMatchObject({texts: []});
    surface().frame();
    const reading = drawing.read();
    wait(4);
    expect([workers[0]!.terminated, drawing.error]).toEqual([false, undefined]);
    wait(2);
    expect(await soon(reading)).toBeUndefined();
    expect(workers[0]!.terminated).toBe(true);
    const text = 'its code did not return for 5 seconds and was stopped. New code starts the drawing again.';
    expect([control.snapshot(), failures]).toEqual([{width: 192, height: 96, error: text}, [`canvas: ${text}`]]);
    // Stopped, it has nothing to read, and what it is told goes nowhere.
    expect(await soon(drawing.read())).toBeUndefined();
    drawing.inputs.control.receive(parseMessage('bang'));
    surface().frame();
    wait(60);
    expect(failures).toHaveLength(1);
    drawing.setCode('function draw() { post("drawn"); }');
    expect(control.surface).not.toBe(first);
    attach();
    surface().frame();
    expect(await soon(drawing.read())).toMatchObject({frames: 1});
    expect([printed, drawing.error, workers.length]).toEqual([['drawn'], undefined, 2]);
  });

  it('gives new code its place within a second or two', async () => {
    const {drawing, failures, workers, printed, surface, attach} = drawn({code: LOOP}, source => threadWorker(source));
    attach();
    await soon(drawing.read());
    surface().frame();
    drawing.setCode('function draw() { post("drawn"); }');
    wait(2);
    expect(workers.map(worker => worker.terminated)).toEqual([true, false]);
    expect(failures).toEqual(['canvas: its code did not return and was stopped. The new code runs instead.']);
    attach();
    surface().frame();
    expect(await soon(drawing.read())).toMatchObject({frames: 1});
    expect([printed, drawing.error]).toEqual([['drawn'], undefined]);
    // The new code is given its own time.
    drawing.setCode(LOOP);
    await soon(drawing.read());
    surface().frame();
    wait(4);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.terminated).toBe(false);
  });

  it('gives the next Worker all it was given: parameters, data, layers, timeline and resources', async () => {
    const {drawing, printed, surface, attach} = drawn({code: LOOP, data: {key: 'E'}, layers: [{id: 'staff', x: 7}], parameters: [{name: 'size', min: 0, max: 10, value: 4}] as never}, source => threadWorker(source));
    drawing.setTimeline({duration: 1, fps: 2, frames: 2, columns: {level: new Float32Array([0, 0.5])}});
    drawing.setResource('palette', new Uint8Array([42]), 'binary');
    drawing.params!.get('size')!.setBaseValue(7);
    attach();
    await soon(drawing.read());
    surface().frame();
    wait(6);
    // Turned while nothing runs.
    drawing.params!.get('size')!.setBaseValue(8);
    drawing.setCode('function draw(ctx, frame) { post(params.size, frame.data, frame.layers.staff.x, frame.timeline.get("level", 0.5), frame.bytes("palette")[0]); }');
    attach();
    surface().frame();
    await soon(drawing.read());
    expect(printed).toEqual(['8 {"key":"E"} 7 0.5 42']);
  });

  it('leaves code that answers alone, however long nothing is asked of it, and gives it new code in the same Worker', async () => {
    const {drawing, failures, workers, surface, attach} = drawn({code: 'function draw() {}'}, source => threadWorker(source));
    const first = surface();
    attach();
    for (let frame = 0; frame < 3; frame++) { surface().frame(); await soon(drawing.read()); wait(20); }
    drawing.setCode('function draw() { }');
    expect(await soon(drawing.read())).toMatchObject({frames: 3});
    wait(20);
    expect([failures, workers.length, surface() === first]).toEqual([[], 1, true]);
  });

  it('stops code that does not return when it is loaded', async () => {
    const {drawing, workers, attach} = drawn({code: 'for (;;) ;'}, source => threadWorker(source));
    attach();
    const reading = drawing.read();
    wait(6);
    expect(await soon(reading)).toBeUndefined();
    expect([workers[0]!.terminated, drawing.error]).toEqual([true, expect.stringMatching(/did not return for 5 seconds/)]);
  });

  it('says that its Worker did not start, and tries again with new code', async () => {
    let start = false;
    const {drawing, failures, workers, attach} = drawn({code: 'function draw() {}'}, source => {
      if (start) return threadWorker(source);
      const worker = {onmessage: null, onerror: null as ScriptWorkerLike['onerror'], terminated: false, postMessage() {}, terminate() { worker.terminated = true; }};
      // A page whose policy allows no such Worker says no more than this.
      queueMicrotask(() => worker.onerror?.({}));
      return worker;
    });
    attach();
    const reading = drawing.read();
    expect(await soon(reading)).toBeUndefined();
    expect(drawing.error).toMatch(/^The Worker of a drawing did not start\. .*worker-src blob:/);
    expect([failures.length, workers[0]!.terminated]).toEqual([1, true]);
    start = true;
    drawing.setCode('function draw() {}');
    attach();
    expect(await soon(drawing.read())).toMatchObject({texts: []});
    expect(drawing.error).toBeUndefined();
  });
});

describe('what a drawing says is wrong', () => {
  it('is over with the next frame that is drawn well', async () => {
    const {drawing, control, failures, surface, attach} = drawn({code: 'let n = 0; function draw() { n += 1; if (n === 2) throw new Error("no notes yet"); } function bang() { throw new Error("not a chord"); }'});
    attach();
    const states: unknown[] = [];
    control.subscribe(() => { states.push((control.snapshot() as {error?: string}).error); });
    await settle();
    states.length = 0;
    for (let frame = 0; frame < 4; frame++) { surface().frame(); await settle(); }
    // Shown when it happens and taken back when it is over; whoever shows the drawing hears of both.
    expect(states).toEqual(['no notes yet', undefined]);
    expect([drawing.error, failures]).toEqual([undefined, ['canvas: no notes yet']]);
    // So is what a message brought about.
    drawing.inputs.control.receive(parseMessage('bang'));
    await settle();
    expect(drawing.error).toBe('not a chord');
    surface().frame();
    await settle();
    expect([drawing.error, control.snapshot()]).toEqual([undefined, {width: 192, height: 96}]);
  });

  it('is told once while every frame fails alike, and stays', async () => {
    const {drawing, failures, surface, attach} = drawn({code: 'let n = 0; function draw() { n += 1; throw new Error(n < 4 ? "no ink" : "no paper"); }'});
    attach();
    for (let frame = 0; frame < 6; frame++) { surface().frame(); await settle(); expect(drawing.error).toBe(frame < 3 ? 'no ink' : 'no paper'); }
    expect(failures).toEqual(['canvas: no ink', 'canvas: no paper']);
    expect(surface().statistics!()).toMatchObject({frames: 6, dropped: 0});
  });

  it('stays while the newest code cannot run, though the code before it still draws', async () => {
    const {drawing, failures, printed, surface, attach} = drawn({code: 'function draw() { post("first"); }'});
    attach();
    drawing.setCode('function draw( { ');
    await settle();
    const {error} = drawing;
    expect(error).toMatch(/Unexpected|SyntaxError/);
    for (let frame = 0; frame < 2; frame++) { surface().frame(); await settle(); }
    expect([printed, drawing.error, failures.length]).toEqual([['first', 'first'], error, 1]);
    drawing.setCode('function draw() { post("second"); }');
    surface().frame();
    await settle();
    expect([printed.at(-1), drawing.error]).toEqual(['second', undefined]);
  });

  it('counts for a draw that waits for something as for any other, and no two frames overlap', async () => {
    const {drawing, failures, printed, surface, attach} = drawn({code: `let n = 0;
      async function draw() { n += 1; post("begin " + n); await new Promise(next => setTimeout(next, 5)); if (n === 2) throw new Error("no image"); post("end " + n); }`});
    attach();
    const frame = async (last: string) => {
      surface().frame();
      for (let turn = 0; turn < 200 && printed.at(-1) !== last; turn++) { surface().frame(); await settle(); }
      await settle();
    };
    await frame('end 1');
    surface().frame();
    await vi.waitFor(() => { expect(drawing.error).toBe('no image'); });
    await frame('end 3');
    expect(printed).toEqual(['begin 1', 'end 1', 'begin 2', 'begin 3', 'end 3']);
    expect([drawing.error, failures]).toEqual([undefined, ['canvas: no image']]);
  });
});

describe('a message and the functions of a drawing', () => {
  // The thread's own, those the drawing works with, and those the drawing calls itself.
  const words = ['close', 'eval', 'fetch', 'postMessage', 'reportError', 'structuredClone', 'requestAnimationFrame', 'importScripts', 'Function', 'Object',
    'now', 'call', 'watch', 'reading', 'compile', 'send', 'count', 'post', 'outlet', 'figures', 'setTimeout', 'toString', 'draw', 'setup', 'param', 'noteEvent', 'pointer', 'resourceReady'];

  it('finds only those the code has: any other word goes to anything(), or is told to be unused', async () => {
    const heard: string[] = [];
    const first = drawn({code: 'function draw() { post("drawn"); } function setup() { post("set up"); } function anything(...said) { outlet(0, ...said); }'});
    first.drawing.outputs.out.subscribe((value: Message) => heard.push(value.atoms.length ? `${value.selector} ${value.atoms.map(atom => atom.value).join(' ')}` : value.selector));
    for (const word of words) first.drawing.inputs.control.receive(parseMessage(`${word} 1`));
    // A word sent alone, as a script or a menu sends it.
    for (const word of words) first.drawing.inputs.control.receive(parseMessage(`symbol ${word}`));
    await settle();
    expect(heard).toEqual([...words.map(word => `${word} 1`), ...words]);
    expect([first.failures, first.printed, first.ignored]).toEqual([[], [], []]);
    const second = drawn({code: 'function draw() {} class Voice {}'});
    for (const word of [...words, 'Voice']) second.drawing.inputs.control.receive(parseMessage(`${word} 1`));
    await settle();
    expect(second.ignored).toEqual([...words, 'Voice'].map(word => `${word} 1`));
    expect(second.failures).toEqual([]);
  });

  it('are called by any name the author gives them', async () => {
    const {drawing, printed, failures} = drawn({code: ['close', 'fetch', 'now', 'call', 'watch', 'reading', 'open'].map(name => `function ${name}(value) { post("${name}", value); }`).join('\n') + '\nconst swell = value => post("swell", value);\nfunction draw() {}'});
    const own = ['close', 'fetch', 'now', 'call', 'watch', 'reading', 'open', 'swell'];
    for (const word of own) drawing.inputs.control.receive(parseMessage(`${word} 1`));
    await settle();
    expect([printed, failures]).toEqual([own.map(word => `${word} 1`), []]);
  });
});

describe('the canvas of a drawing', () => {
  it('keeps what setup() drew when it is shown at the size it has, and is blank at another', async () => {
    const {surface} = drawn({code: 'function draw() {}'}), {canvas, blanks} = counted();
    surface().attach(canvas, {...shown, ratio: 2});
    await settle();
    const before = blanks();
    // Whoever shows a canvas tells its size once it is on the page, also when it is the one it was lent at.
    surface().resize!({...shown, ratio: 2});
    await settle();
    expect(blanks()).toBe(before);
    surface().resize!({width: 120, height: 50, ratio: 2});
    await settle();
    expect(blanks()).toBe(before + 1);
  });
});
