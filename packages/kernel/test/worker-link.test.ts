// A script runs on its own thread, and neither side waits for the other: code
// that sends without end, or that never returns, must not fill a queue for
// good. The scripts here run on real threads, as in a browser.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, MessageStackOverflowError, formatMessage, message, parseMessage, symbolAtom, type Message, type NoteEvent} from '../src/module';
import {Pipe, ScriptModule, ScriptSandbox, type ScriptModuleOptions} from '../src/message';
import {threadWorker} from './thread-worker';

// A thread shares the machine with every other test.
vi.setConfig({testTimeout: 40_000});
/** What would go on for good is stopped by the test itself after so many: it then fails by what it counts, and does not hang. */
const FUSE = 300_000;
const limits = (errors: readonly unknown[]) => errors.map(error => error instanceof MessageStackOverflowError ? error.limit : String(error));
const next = () => new Promise(resolve => setTimeout(resolve, 2));
/** Wait for what comes from another thread; what does not come within a time that would be far too long is judged by what follows. */
const until = async (done: () => unknown, limit = 10_000) => { for (const end = performance.now() + limit; !done() && performance.now() < end;) await next(); };

const made: {dispose(): void}[] = [];
afterEach(() => { for (const each of made.splice(0)) each.dispose(); });
const scripted = (options: ScriptModuleOptions) => {
  const errors: unknown[] = [], heard: string[] = [], workers: ReturnType<typeof threadWorker>[] = [];
  const script = new ScriptModule({print: () => {}, onError: error => errors.push(error), createWorker: source => { const worker = threadWorker(source); workers.push(worker); return worker; }, ...options});
  made.push(script);
  script.outputs.out0!.subscribe(value => heard.push(formatMessage(value)));
  return {script, errors, heard, workers};
};

/** A script whose output leads back into itself by two cords, until the test ends that. */
interface Looped { readonly script: ScriptModule; readonly errors: unknown[]; readonly heard: string[]; looped?: boolean }
/** Loops may be cut more than once, on a machine with much else to do. */
const LOOP_FUSE = 2_000_000;
/** A number below zero does not go round: by that the test tries whether a script answers. */
const join = (from: Looped, to: (value: Message) => void) => {
  from.looped = true;
  for (let cord = 0; cord < 2; cord++) from.script.outputs.out0!.subscribe(value => { if (from.looped && from.heard.length < LOOP_FUSE && formatMessage(value)[0] !== '-') to(value); });
};

const inTurn = (one: Looped, other: Looped) => { join(one, value => other.script.deliver(0, value)); join(other, value => one.script.deliver(0, value)); };

describe('a script and its page', () => {
  it('cuts a script that sends without end, says so once and takes the next message', async () => {
    const {script, errors, heard} = scripted({code: `function bang() { for (let i = 0; i < ${FUSE}; i++) outlet(0, "again"); } function msg_int(n) { outlet(0, n + 1); }`});
    script.deliver(0, parseMessage('bang'));
    await until(() => errors.length || heard.length === FUSE);
    // Sent as soon as the failure is known, with the script still at what came before.
    script.deliver(0, parseMessage('6'));
    await until(() => heard.at(-1) === '7');
    expect(limits(errors)).toEqual(['waiting']);
    expect(heard.at(-1)).toBe('7');
    expect(heard.length).toBeLessThanOrEqual(100_001);
  });

  it('cuts a script that prints without end', async () => {
    const errors: unknown[] = [];
    let printed = 0;
    scripted({code: `for (let i = 0; i < ${FUSE}; i++) post("again");`, print: () => { printed++; }, onError: error => errors.push(error)});
    await until(() => errors.length || printed === FUSE);
    expect(limits(errors)).toEqual(['waiting']);
    expect(printed).toBeLessThanOrEqual(100_000);
  });

  it('answers each call of its host that was not taken: a script that waits for them goes on', async () => {
    const errors: unknown[] = [], printed: string[] = [];
    let calls = 0;
    const sandbox = new ScriptSandbox({createWorker: threadWorker, onPost: text => printed.push(text), onError: error => errors.push(error), api: {note: () => { calls++; }}});
    made.push({dispose: () => sandbox.terminate()});
    await sandbox.load(`async function bang() {
      const done = await Promise.allSettled(Array.from({length: 150_000}, (_, index) => host.note(index)));
      // Nothing passes until both ends begin again.
      for (;;) try { post(done.length, done.some(item => item.status === 'rejected')); return; } catch { await new Promise(next => setTimeout(next, 10)); }
    }`);
    sandbox.deliver(0, parseMessage('bang'));
    await until(() => printed.length);
    expect(printed).toEqual(['150000 true']);
    expect(limits(errors)).toEqual(['waiting']);
    expect(calls).toBeLessThanOrEqual(100_000);
  });

  it('ends a loop of two cords through a script, which would double without end', async () => {
    const {script, errors, heard} = scripted({code: 'function msg_int(n) { outlet(0, n + 1); }'});
    let looped = true;
    for (let cord = 0; cord < 2; cord++) script.outputs.out0!.subscribe(value => { if (looped && heard.length < FUSE) script.deliver(0, value); });
    script.deliver(0, parseMessage('1'));
    await until(() => errors.length || heard.length >= FUSE);
    looped = false;
    script.deliver(0, parseMessage('1000'));
    await until(() => heard.at(-1) === '1001');
    expect(limits(errors)).toEqual(['waiting']);
    expect(heard.at(-1)).toBe('1001');
  });

  it('takes the next message also after one flood upon another', async () => {
    const {script, errors, heard} = scripted({code: `function bang() { for (let i = 0; i < ${FUSE}; i++) outlet(0, "again"); } function msg_int(n) { outlet(0, n + 1); }`});
    for (let flood = 1; flood <= 3; flood++) {
      script.deliver(0, parseMessage('bang'));
      await until(() => errors.length === flood);
      script.deliver(0, parseMessage(String(flood)));
      await until(() => heard.at(-1) === String(flood + 1));
      expect(heard.at(-1)).toBe(String(flood + 1));
    }
    expect(limits(errors)).toEqual(['waiting', 'waiting', 'waiting']);
  });

  const add = 'function msg_int(n) { outlet(0, n + 1); }';
  it.each<[string, string, (one: Looped, other: Looped, clock: ManualMessageClock) => void, number?]>([
    ['two scripts', add, inTurn, 2],
    ['a script and a timer', add, (one, _, clock) => {
      const pipe = new Pipe({time: 20, clock});
      made.push(pipe);
      join(one, value => pipe.inputs.value.receive(value));
      pipe.outputs.value.subscribe(value => one.script.deliver(0, value));
    }, 1],
    ['what a script sends for later', 'function msg_int(n) { outletAt(messagetime + 0.02, 0, n + 1); }', one => join(one, value => one.script.deliver(0, value)), 1],
    // These do not say what they answer: one that comes after the rest, for its thread had much to do, may begin the loop again, until a longer one.
    ['two scripts that wait first', 'async function msg_int(n) { await 0; await 0; outlet(0, n + 1); }', inTurn],
    ['two scripts with timers of their own', 'function msg_int(n) { setTimeout(() => outlet(0, n + 1), 20); }', inTurn],
  ])('ends a loop through %s as a whole, and says so', async (_, code, connect, most = 12) => {
    const clock = new ManualMessageClock(0), one: Looped = scripted({code, clock}), other: Looped = scripted({code, clock});
    // Time stands still while the page is behind, so that each round is a whole one.
    const timer = setInterval(() => clock.advance(clock.now() + 0.01), 2);
    made.push({dispose: () => clearInterval(timer)});
    connect(one, other, clock);
    const errors = () => [...one.errors, ...other.errors], said = () => one.heard.length + other.heard.length;
    one.script.deliver(0, parseMessage('1'));
    await until(() => errors().length, 30_000);
    /** Whether both scripts take the next message, once they have rested, and nothing of the loop is left then, though the clock goes on. */
    const over = async () => {
      for (const {script, heard} of [one, other]) {
        const before = heard.length;
        script.deliver(0, parseMessage('-7'));
        await until(() => heard.includes('-6', before), 15_000);
        if (!heard.includes('-6', before)) return false;
      }
      const before = said();
      await new Promise(resolve => setTimeout(resolve, 300));
      return said() === before;
    };
    let ended = false;
    for (const end = performance.now() + 30_000; !ended && performance.now() < end;) ended = await over();
    expect(ended).toBe(true);
    expect(said()).toBeLessThan(LOOP_FUSE);
    expect(new Set(limits(errors()))).toEqual(new Set(['waiting']));
    // Two scripts may find their queues full at one time.
    expect(errors().length).toBeLessThanOrEqual(most);
  });

  it('ends a loop that makes a dictionary of several like it at each round, though one message waits at a time', async () => {
    const errors: unknown[] = [], heard: string[] = [];
    const script = new ScriptModule({createWorker: threadWorker, print: () => {}, onError: error => errors.push(error),
      code: 'function list(d) { outlet(0, {a: d, b: d, c: d, d: d}); } function msg_int(n) { outlet(0, n + 1); }'});
    made.push(script);
    let rounds = 0;
    script.outputs.out0!.subscribe(value => {
      if (value.selector === 'int') heard.push(formatMessage(value));
      else if (rounds++ < 10) script.deliver(0, value);
    });
    script.deliver(0, parseMessage('1 1'));
    await until(() => errors.length || rounds > 10, 30_000);
    script.deliver(0, parseMessage('6'));
    await until(() => heard.length, 30_000);
    // The tenth would hold a million and a half of them.
    expect(rounds).toBeLessThan(11);
    expect(limits(errors)).toEqual(['waiting']);
    expect(String(errors[0])).toMatch(/holds as much as 100000 others/);
    expect(heard).toEqual(['7']);
  });

  it('refuses one message that holds more than may wait, and hands over the next', () => {
    const posted: {type?: string; selector?: string}[] = [], errors: unknown[] = [];
    const worker = {onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null, terminate() {}, postMessage: (data: unknown) => { posted.push(data as {type?: string}); }};
    const sandbox = new ScriptSandbox({createWorker: () => worker, onError: error => errors.push(error)});
    const score = (notes: number): Message => message('score', [{type: 'dict', value: {notes: Array.from({length: notes}, (_, index) => ({pitch: 60, start: index}))}}]);
    sandbox.deliver(0, score(5000));
    sandbox.deliver(0, score(700_000));
    sandbox.deliver(0, parseMessage('next'));
    expect(posted.filter(data => data.type === 'message').map(data => data.selector)).toEqual(['score', 'next']);
    expect(limits(errors)).toEqual(['waiting']);
    // It is no reason to drop what waits.
    expect(posted.some(data => data.type === 'drain')).toBe(false);
    sandbox.terminate();
  });

  it('gives a script that never returns no more than may wait, and says so once', async () => {
    const {script, errors, workers} = scripted({code: 'function bang() { while (true); }'});
    await next();
    script.deliver(0, parseMessage('bang'));
    for (let sent = 0; sent < 2.5 * 100_000; sent++) script.deliver(0, parseMessage('1'));
    expect(limits(errors)).toEqual(['waiting']);
    // What its thread was handed cannot be taken back: that is little.
    expect(workers[0]!.posted.length).toBeLessThan(2000);
    await next();
    for (let sent = 0; sent < 2.5 * 100_000; sent++) script.deliver(0, parseMessage('1'));
    expect(limits(errors)).toEqual(['waiting']);
  });

  it('is at the next message soon after a cut, though each takes a while', async () => {
    const {script, errors, heard} = scripted({code: 'function msg_int(n) { const end = performance.now() + 0.2; while (performance.now() < end); if (n < 0) outlet(0, n); }'});
    for (let sent = 0; sent < 100_050; sent++) script.deliver(0, parseMessage('1'));
    expect(limits(errors)).toEqual(['waiting']);
    await next();
    script.deliver(0, parseMessage('-7'));
    // A hundred thousand of them would take twenty seconds.
    await until(() => heard.length);
    expect(heard).toEqual(['-7']);
  });

  it('leaves the page its turns while it takes what a script sent', async () => {
    const {script, heard} = scripted({code: 'function bang() { for (let i = 0; i < 40; i++) outlet(0, i); }'});
    const busy = () => { for (const end = performance.now() + 15; performance.now() < end;); };
    script.outputs.out0!.subscribe(busy);
    let turns = 0;
    const timer = setInterval(() => { if (heard.length > 0 && heard.length < 40) turns++; }, 5);
    script.deliver(0, parseMessage('bang'));
    await until(() => heard.length === 40);
    clearInterval(timer);
    // Six tenths of a second of work: without a turn of its own the page stands still for all of it.
    expect(turns).toBeGreaterThanOrEqual(4);
    expect(heard).toEqual(Array.from({length: 40}, (_, index) => String(index)));
  });

  it('gives more and more rest to a script that floods as soon as it may', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']});
    try {
      const posted: {type?: string}[] = [], errors: unknown[] = [];
      const worker = {onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null, terminate() {}, postMessage: (data: unknown) => { posted.push(data as {type?: string}); }};
      const sandbox = new ScriptSandbox({createWorker: () => worker, onError: error => errors.push(error)});
      const drains = () => posted.filter(data => data.type === 'drain').length;
      const waits: number[] = [];
      for (let flood = 1; flood <= 8; flood++) {
        worker.onmessage!({data: {type: 'full'}});
        let waited = 0;
        while (drains() < flood && waited < 60_000) { vi.advanceTimersByTime(100); waited += 100; }
        waits.push(waited);
        worker.onmessage!({data: {type: 'drained'}});
      }
      expect(waits).toEqual([0, 300, 500, 1000, 2000, 4000, 5000, 5000]);
      expect(limits(errors)).toEqual(Array(8).fill('waiting'));
      // One that has been quiet for a while begins as before.
      vi.advanceTimersByTime(6000);
      worker.onmessage!({data: {type: 'full'}});
      expect(drains()).toBe(9);
      sandbox.terminate();
    } finally { vi.useRealTimers(); }
  });

  it('hands over the last value of a parameter that found no room', async () => {
    const {script, errors, heard} = scripted({parameters: [{name: 'size', min: 0, max: 9, value: 4}] as never,
      code: 'function msg_int(n) { if (n < 0) outlet(0, params.size); } function param(name, value) { outlet(0, name, value); }'});
    for (let sent = 0; sent < 100_050; sent++) script.deliver(0, parseMessage('1'));
    script.params!.get('size')!.setBaseValue(6);
    script.params!.get('size')!.setBaseValue(8);
    await until(() => heard.length);
    script.deliver(0, parseMessage('-1'));
    await until(() => heard.length > 1);
    expect(heard).toEqual(['size 8', '8']);
    expect(limits(errors)).toEqual(['waiting']);
  });

  it('counts long messages for what they hold', async () => {
    const {script, errors, heard} = scripted({code: `function bang() { const long = 'x'.repeat(100_000); for (let i = 0; i < 3000; i++) outlet(0, long); }`});
    script.outputs.out0!.subscribe(() => { heard.length = 1; });
    script.deliver(0, parseMessage('bang'));
    await until(() => errors.length);
    // A thousand of a hundred thousand characters each are as much as a queue may hold.
    expect(limits(errors)).toEqual(['waiting']);
  });

  it('counts what the graph tells it so too: long texts do not wait by the hundred thousand', async () => {
    const {script, errors, workers} = scripted({code: 'function bang() { while (true); }'}), long = message('symbol', [symbolAtom('x'.repeat(100_000))]);
    await next();
    script.deliver(0, parseMessage('bang'));
    let sent = 0;
    while (!errors.length && sent < 3000) { script.deliver(0, long); sent++; }
    expect(sent).toBeLessThan(1500);
    expect(limits(errors)).toEqual(['waiting']);
    expect(workers[0]!.posted.length).toBeLessThan(50);
  });

  it('counts an unused message that comes back for what it holds', async () => {
    const ignored: unknown[] = [];
    const {script, workers} = scripted({code: 'function bang() {}', onIgnored: item => ignored.push(item.message.atoms.length)});
    script.deliver(0, message('symbol', [symbolAtom('x '.repeat(50_000))]));
    script.deliver(0, message('chord', Array.from({length: 4096}, (_, index) => ({type: 'float', value: index} as const))));
    await until(() => ignored.length === 2);
    expect(ignored).toEqual([1, 4096]);
    expect(workers[0]!.said.filter(data => data.type === 'ignored').map(data => data.cost)).toEqual([98, 33]);
  });

  it('tells a flood of the code itself once, though its loading fails by it', async () => {
    const {errors} = scripted({code: `for (let i = 0; i < ${FUSE}; i++) outlet(0, i);`});
    await until(() => errors.length);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(limits(errors)).toEqual(['waiting']);
    const sandbox = new ScriptSandbox({createWorker: threadWorker});
    made.push({dispose: () => sandbox.terminate()});
    await expect(sandbox.evaluate(`for (let i = 0; i < ${FUSE}; i++) post(i);`)).rejects.toMatchObject({name: 'MessageStackOverflowError', limit: 'waiting'});
    expect((await sandbox.evaluate('1 + 1')).value).toBe(2);
  });

  it('goes on after a flood of timed output its clock cannot hold', async () => {
    const {errors, heard, script} = scripted({clock: {now: () => 1, schedule: () => () => {}},
      code: 'function bang() { for (let i = 0; i < 200; i++) for (let j = 0; j < 600; j++) outletAt(100 + i, 0, j); } function msg_int(n) { outlet(0, n); }'});
    script.deliver(0, parseMessage('bang'));
    await until(() => errors.length);
    script.deliver(0, parseMessage('5'));
    await until(() => heard.length);
    expect(heard).toEqual(['5']);
    expect(limits(errors)).toEqual(['waiting']);
  });
});

describe('a script whose Worker does not start', () => {
  it('says what the page must allow, and leaves nobody waiting', async () => {
    const worker = {onmessage: null, onerror: null as ((event: {message?: string}) => void) | null, terminate: vi.fn(), postMessage() {}};
    const errors: string[] = [], sandbox = new ScriptSandbox({createWorker: () => worker, onError: error => errors.push(error.message)});
    const loading = sandbox.load('function bang() {}');
    worker.onerror!({});
    await expect(loading).rejects.toThrow(/did not start.*Content-Security-Policy.*worker-src blob:/);
    // The call was told; nothing is told twice.
    expect(errors).toEqual([]);
    expect(sandbox.terminated).toBe(true);
    await expect(sandbox.evaluate('1')).rejects.toThrow(/did not start/);
    expect(() => { sandbox.deliver(0, parseMessage('1')); sandbox.deliverNote({gate: 'on', sourceId: 'a', occurrenceId: 'a', pitch: {midi: 60}, velocity: 1, axis: 'performance-seconds', time: 0, epoch: 0} satisfies NoteEvent); }).not.toThrow();
  });
});

describe('the code a Worker is given', () => {
  it('stands by itself, also where the bundler of an application keeps the names of functions', () => {
    // esbuild wraps a function that has a name, unless it is a method, in a helper which only the page has.
    const {buildSync} = createRequire(createRequire(import.meta.url).resolve('tsup'))('esbuild') as typeof import('esbuild');
    const bundle = buildSync({entryPoints: [fileURLToPath(new URL('../src/message.ts', import.meta.url))],
      bundle: true, write: false, format: 'iife', globalName: 'message', target: 'es2022', keepNames: true, logLevel: 'silent'}).outputFiles[0]!.text;
    expect(bundle).toContain('__name(');
    const {DRAWING_PRELUDE, SCRIPT_PRELUDE} = vm.runInThisContext(`(() => {${bundle}; return message;})()`) as typeof import('../src/message');
    for (const source of [DRAWING_PRELUDE, SCRIPT_PRELUDE]) expect(source.match(/.*__name\b.*/g)).toBeNull();
  });
});
