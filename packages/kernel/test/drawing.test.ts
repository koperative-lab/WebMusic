// A picture drawn by code (DEC-146): the author's draw runs on its own
// thread on a canvas the page lends it, once a frame, with the Session's
// time and the module's parameters; messages reach its handlers, outlet()
// leaves the module, and a failure is shown, not thrown at the page.
import vm from 'node:vm';
import {describe, expect, it, onTestFinished, vi} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleContext, NoteOutputPort, createMusicalTimeSource, formatMessage, moduleControlOf, parseMessage,
  type DrawingPointer, type Message, type MusicalTimeSource, type NoteEvent,
} from '../src/module';
import {Drawing, type DrawingFrame, type ScriptWorkerLike} from '../src/message';
import {SessionTransport} from '../src/session';
import {TempoMap, createMusicalTempo} from '../src/transport';

/** The prelude in a VM, as a Worker runs it: what the page sends arrives as it was sent, canvas and all. */
function drawWorker(source: string): ScriptWorkerLike & {terminated: boolean} {
  const worker = {terminated: false, onmessage: null as ScriptWorkerLike['onmessage'], onerror: null as ScriptWorkerLike['onerror'],
    postMessage: (data: unknown) => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data})); },
    terminate() { worker.terminated = true; }};
  const global: Record<string, unknown> = {console, queueMicrotask, Math, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

/** A 2D context that writes down what is drawn. */
function recorder() {
  const calls: string[] = [];
  const context = new Proxy({}, {
    get: (_, name) => (...args: unknown[]) => { calls.push(`${String(name)} ${args.join(',')}`); },
    set: (_, name, value) => { calls.push(`${String(name)}=${String(value)}`); return true; },
  });
  const offscreen = {width: 0, height: 0, getContext: () => context};
  return {calls, offscreen, canvas: {transferControlToOffscreen: () => offscreen}};
}

const time: MusicalTimeSource = {
  tempo: () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}), playing: () => true, position: () => 1.25,
  barsBeatsTicks: () => ({bar: 1, beat: 3, tick: 240}), timeAt: () => 0, subscribe: () => () => {},
};

describe('a drawing (DEC-146)', () => {
  it('hands a pointer to the code only where the code takes one, with the time of the gesture (DEC-188)', async () => {
    const said: unknown[] = [];
    const clock = new ManualMessageClock(4);
    const drawing = new Drawing({createWorker: drawWorker, clock, print: text => said.push(JSON.parse(text)), code: 'function draw() {}'});
    const control = moduleControlOf(drawing)!;
    const down: DrawingPointer = {type: 'down', id: 1, x: 12, y: 30, pressed: true, pressure: 0.5, kind: 'mouse', shift: false};
    await settle();
    expect((control.snapshot() as {pointer?: boolean}).pointer).toBeUndefined();
    control.surface!.pointer!(down);
    let changes = 0;
    control.subscribe(() => { changes += 1; });
    drawing.setCode('function pointer(event) { if (!Object.isFrozen(event)) throw new Error("Mutable event"); post(event); outlet(0, event.type, event.x); }');
    const sent: string[] = [];
    drawing.outputs.out.subscribe(value => sent.push(formatMessage(value)));
    await settle();
    expect((control.snapshot() as {pointer?: boolean}).pointer).toBe(true);
    expect(changes).toBeGreaterThan(0);
    control.surface!.pointer!(down);
    await settle();
    expect(said).toEqual([{...down, time: 4}]);
    expect(sent).toEqual(['down 12']);
    drawing.dispose();
  });

  it('delivers scheduled note gates by occurrence and cancels only the disconnected producer', async () => {
    const events: NoteEvent[] = [];
    const drawing = new Drawing({createWorker: drawWorker, print: text => events.push(JSON.parse(text)),
      code: `function noteEvent(e) {
        if (!Object.isFrozen(e) || !Object.isFrozen(e.pitch)) throw new Error('Mutable event');
        post(e);
      }
      function anything() { throw new Error('Note sent as a message'); }`});
    expect(drawing.describePorts().map(port => [port.id, port.kind, port.direction])).toEqual([
      ['control', 'message', 'input'], ['notes', 'note', 'input'], ['out', 'message', 'output'],
    ]);
    const keys = new NoteOutputPort(), player = new NoteOutputPort();
    const cable = drawing.notes.connect(keys);
    const score = drawing.notes.connect(player);
    const first: NoteEvent = {gate: 'on', sourceId: 'keys', occurrenceId: 'a', pitch: {midi: 62, cents: -4},
      velocity: 0.85, axis: 'audio-context-seconds', time: 2, epoch: 7};
    const second = {...first, sourceId: 'player', time: 2.25};
    const off = {...second, gate: 'off' as const, time: 3.5};
    keys.emit(first);
    player.emit(second);
    cable.release();
    player.emit(off);
    await settle();
    expect(events).toEqual([first, second, {...first, gate: 'cancel'}, off]);
    expect(() => drawing.notes.accept({...first, velocity: 2})).toThrow(RangeError);
    drawing.dispose();
    drawing.dispose();
    expect(score.active).toBe(false);
    expect(drawing.notes.disposed).toBe(true);
    keys.dispose();
    player.dispose();
  });

  it('gives a live note its time on the audio clock, where `frame.time` is, as a pointer has it (DEC-192)', async () => {
    const heard: unknown[] = [];
    // The speakers played 9.97 s at performance time 5000 ms.
    const audio = new ModuleAudioEnvironment({context: {currentTime: 10, getOutputTimestamp: () => ({contextTime: 9.97, performanceTime: 5000})} as unknown as BaseAudioContext});
    const drawing = new Drawing({createWorker: drawWorker, context: new ModuleContext({id: 'root', audio}), print: text => heard.push(JSON.parse(text)),
      code: `function noteEvent(e) { post([e.axis, Math.round(e.time * 1000) / 1000]); }
      function pointer(e) { post(['pointer', Math.round(e.time * 1000) / 1000]); }`});
    await settle();
    const page = vi.spyOn(performance, 'now').mockReturnValue(5000);
    drawing.notes.accept({gate: 'on', sourceId: 'keys', occurrenceId: 'a', pitch: {midi: 60}, velocity: 1, axis: 'performance-seconds', time: 4.98, epoch: 0});
    moduleControlOf(drawing)!.surface!.pointer!({type: 'down', id: 1, x: 0, y: 0, pressed: true, pressure: 0.5, kind: 'mouse', shift: false}, {timeStamp: 4980});
    page.mockRestore();
    await settle();
    expect(heard).toEqual([['audio-context-seconds', 9.95], ['pointer', 9.95]]);
    drawing.dispose(); audio.dispose();
  });

  it('keeps note traffic separate from a drawing with only a message handler', async () => {
    const lines: string[] = [];
    const drawing = new Drawing({createWorker: drawWorker, print: text => lines.push(text),
      code: 'function anything(selector) { post(selector); }'});
    drawing.notes.accept({gate: 'on', sourceId: 'keys', occurrenceId: 'a', pitch: {midi: 60},
      velocity: 1, axis: 'audio-context-seconds', time: 0, epoch: 0});
    drawing.inputs.control.receive(parseMessage('clear'));
    await settle();
    expect(lines).toEqual(['clear']);
    drawing.dispose();
  });

  it('reads a private copy of time-indexed resources, exposes layer values and freezes without running another clock', async () => {
    const {calls, canvas} = recorder();
    const drawing = new Drawing({musicalTime: time, clock: new ManualMessageClock(0), createWorker: drawWorker, data: {version: 1}, layers: [{id: 'a', x: 7}],
      code: `function draw(ctx, f) {
        const t = f.timeline;
        const bytes = f.bytes('palette');
        ctx.fillRect(f.position, t.get('a', f.position), t.range(0, 1).length, f.layers.a.x);
        ctx.fillRect(f.data.version, bytes[0], t.at(100).a, t.at(-1).a);
        bytes[0] = 9;
      }`});
    const surface = moduleControlOf(drawing)!.surface!;
    const release = surface.attach(canvas, {width: 60, height: 100});
    drawing.setTimeline({duration: 1.5, fps: 2, frames: 3, columns: {a: new Float32Array([0, 4, 8])}});
    drawing.setResource('palette', new Uint8Array([42]), 'binary');
    surface.freeze!(0.25);
    await settle();
    surface.frame();
    await settle();
    expect(calls.filter(c => c.startsWith('fillRect'))).toEqual(['fillRect 0.25,2,2,7', 'fillRect 1,42,8,0']);
    surface.freeze!(null);
    surface.frame();
    surface.frame();
    await settle();
    expect(calls.slice(-2)).toEqual(['fillRect 1.25,8,2,7', 'fillRect 1,42,8,0']);
    expect(surface.statistics!()).toMatchObject({frames: 2, dropped: 1});
    expect(() => surface.freeze!(-1)).toThrow();
    expect(() => drawing.setTimeline({duration: 1, fps: 2, frames: 2, columns: {a: new Float32Array(1)}})).toThrow();
    release();
    drawing.dispose();
  });
  it('draws once a frame on the canvas it is lent, with the Session\'s time, and never two frames at once', async () => {
    const {calls, offscreen, canvas} = recorder();
    const failures: unknown[] = [];
    const module = new Drawing({id: 'draw', width: 100, height: 50, musicalTime: time, clock: new ManualMessageClock(0), createWorker: drawWorker, print: () => {}, onError: error => failures.push(error),
      code: 'function draw(ctx, frame) { ctx.fillRect(frame.phase, frame.beat, frame.width, frame.height); }'});
    const control = moduleControlOf(module)!;
    expect([control.kind, control.snapshot()]).toEqual(['canvas', {width: 100, height: 50}]);
    const release = control.surface!.attach(canvas, {width: 100, height: 50, ratio: 2});
    await settle();
    // The canvas is as many device pixels as it is shown at.
    expect([offscreen.width, offscreen.height]).toEqual([200, 100]);
    control.surface!.frame();
    control.surface!.frame();
    await settle();
    expect(calls).toEqual(['setTransform 2,0,0,2,0,0', 'fillRect 0.5,3,100,50']);
    control.surface!.frame();
    await settle();
    expect(calls.filter(call => call.startsWith('fillRect'))).toHaveLength(2);
    // Given back, it draws nowhere until it is lent another.
    release();
    control.surface!.frame();
    await settle();
    expect(calls.filter(call => call.startsWith('fillRect'))).toHaveLength(2);
    expect(() => control.surface!.attach({}, {width: 10, height: 10})).not.toThrow();
    expect(moduleControlOf(module)!.snapshot()).toMatchObject({error: expect.stringMatching(/cannot draw off the page/)});
    expect(failures).toHaveLength(1);
    module.dispose();
  });

  it('gives a frame the Session as heard: the position, bar, beat and phase the output\'s latency ago', () => {
    const sent: {type?: string; frame?: DrawingFrame}[] = [];
    const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { sent.push(data as never); }, terminate: () => {}};
    // What leaves the speakers now was scheduled a tenth of a second ago. The page's clock stands still, however busy the machine is.
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    onTestFinished(() => { vi.restoreAllMocks(); });
    const audio = {currentTime: 10, sampleRate: 48000, state: 'running', getOutputTimestamp: () => ({contextTime: 9.9, performanceTime: 5000})};
    const context = new ModuleContext({id: 'heard', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    let playing = true;
    const map = new TempoMap(createMusicalTempo({bpm: 120, beatsPerBar: 4, beatUnit: 4}));
    const heard: MusicalTimeSource = {...time, playing: () => playing, position: () => 5, timeAt: position => 10 + position - 5, map: () => map};
    const module = new Drawing({id: 'draw', context, musicalTime: heard, clock: new ManualMessageClock(10), createWorker: () => worker, print: () => {}});
    const control = moduleControlOf(module)!;
    control.surface!.attach({transferControlToOffscreen: () => ({})}, {width: 10, height: 10});
    const next = () => { control.surface!.frame(); const frame = sent.filter(item => item.type === 'frame').at(-1)!.frame!; worker.onmessage?.({data: {type: 'drawn'}}); return frame; };
    // 4.9 s at 120 to the quarter is the tenth beat: bar 3, beat 2, eight tenths through it.
    const playingFrame = next();
    expect(playingFrame.position).toBeCloseTo(4.9, 3);
    expect([playingFrame.bar, playingFrame.beat, Math.round(playingFrame.phase * 10) / 10]).toEqual([3, 2, 0.8]);
    // Paused, nothing is on its way: the frame is where the Session is.
    playing = false;
    expect(next().position).toBe(5);
    module.dispose();
  });

  /** A drawing of a Session at an output that is heard a fifth of a second late, and the place it is given at a clock time. */
  const heard = () => {
    const sent: {type?: string; frame?: DrawingFrame}[] = [];
    const worker: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { sent.push(data as never); }, terminate: () => {}};
    // What leaves the speakers now was scheduled a fifth of a second ago.
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    onTestFinished(() => { vi.restoreAllMocks(); });
    const audio = {currentTime: 10, sampleRate: 48000, state: 'running', getOutputTimestamp: () => ({contextTime: audio.currentTime - 0.2, performanceTime: 5000})};
    const session = new SessionTransport(() => audio.currentTime, {leadInSeconds: 0, driftCheckIntervalMs: 0});
    const context = new ModuleContext({id: 'heard', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), session});
    const module = new Drawing({id: 'draw', context, musicalTime: createMusicalTimeSource(session, () => createMusicalTempo({bpm: 120})), clock: new ManualMessageClock(10), createWorker: () => worker, print: () => {}});
    const control = moduleControlOf(module)!;
    control.surface!.attach({transferControlToOffscreen: () => ({})}, {width: 10, height: 10});
    const at = (time: number) => {
      audio.currentTime = time;
      control.surface!.frame();
      worker.onmessage?.({data: {type: 'drawn'}});
      return Math.round(sent.filter(item => item.type === 'frame').at(-1)!.frame!.position * 100) / 100;
    };
    return {at, session, module};
  };

  it('gives a frame what was playing until a rate or a loop that moves playback is heard', async () => {
    for (const [change, after] of [['rate', [1, 1.02, 1.2]], ['loop', [0.4, 0.41, 0.5]]] as const) {
      const {at, session, module} = heard();
      await session.play();
      expect([10.9, 10.99, 11].map(at)).toEqual([0.7, 0.79, 0.8]);
      if (change === 'rate') await session.setRate(2); else await session.setLoop({startSeconds: 0, endSeconds: 0.6});
      expect([11, 11.05, 11.15].map(at)).toEqual([0.8, 0.85, 0.95]);
      expect([11.2, 11.21, 11.3].map(at)).toEqual(after);
      module.dispose(); session.dispose();
    }
  });

  it('gives a frame the end of the pass before while a loop\'s jump is on its way to the ear, and where playback begins until it is heard', async () => {
    const {at, session, module} = heard();
    await session.setLoop({startSeconds: 1, endSeconds: 3});
    await session.seek(1);
    await session.play();
    // The start is heard at 10.2, and the jump at 12 is heard at 12.2.
    expect([10, 10.1, 10.2, 10.5, 11.9, 12, 12.1, 12.19, 12.21, 12.5].map(at)).toEqual([1, 1, 1, 1.3, 2.7, 2.8, 2.9, 2.99, 1.01, 1.3]);
    // At twice the pace from 2.3 s: until that is heard, what was playing before it.
    at(13.3);
    await session.setRate(2);
    expect([13.3, 13.4, 13.5, 13.7].map(at)).toEqual([2.1, 2.2, 2.3, 2.7]);
    await session.pause();
    expect(at(13.7)).toBeCloseTo(session.position, 2);
    module.dispose(); session.dispose();
  });

  it('hears its messages and parameters, sends from outlet(), and shows what failed', async () => {
    const failures: unknown[] = [];
    const sent: Message[] = [];
    const created: (ScriptWorkerLike & {terminated: boolean})[] = [];
    const module = new Drawing({id: 'draw', musicalTime: time, clock: new ManualMessageClock(0), print: () => {}, onError: error => failures.push(error),
      createWorker: source => { const worker = drawWorker(source); created.push(worker); return worker; },
      parameters: [{name: 'size', min: 0, max: 10, value: 4}] as never,
      code: 'function bang() { outlet(0, "size", params.size); }\nfunction draw() {}'});
    module.outputs.out.subscribe(value => sent.push(value));
    expect(module.exportOptions()).toMatchObject({width: 192, height: 96, parameters: [{name: 'size', min: 0, max: 10}]});
    await settle();
    module.inputs.control.receive(parseMessage('bang'));
    await settle();
    module.params!.get('size')!.setBaseValue(7);
    module.inputs.control.receive(parseMessage('bang'));
    await settle();
    expect(sent.map(value => `${value.selector} ${value.atoms.map(atom => atom.value).join(' ')}`)).toEqual(['size 4', 'size 7']);
    // A failure is the drawing's: it is shown and reported, and the next code draws again.
    const {canvas} = recorder();
    const control = moduleControlOf(module)!;
    control.surface!.attach(canvas, {width: 20, height: 20});
    module.setCode('function draw() { throw new Error("no ink"); }');
    await settle();
    control.surface!.frame();
    await settle();
    expect(control.snapshot()).toMatchObject({error: 'no ink'});
    expect(String(failures.at(-1))).toMatch(/canvas: no ink/);
    module.setCode('function draw() {}');
    await settle();
    expect(control.snapshot()).toEqual({width: 192, height: 96});
    module.dispose();
    expect(created[0]!.terminated).toBe(true);
  });

  it('says what is written on it now: cleared words go, words written over are the newer (DEC-186)', async () => {
    const plain = {fillText() {}, fillRect() {}, clearRect() {}, setTransform() {}, globalAlpha: 1};
    const module = new Drawing({id: 'words', width: 100, height: 50, musicalTime: time, clock: new ManualMessageClock(0), createWorker: drawWorker, print: () => {},
      code: 'let score = 0; function msg_int(n) { score = n; } function draw(ctx, frame) { if (score < 2) ctx.clearRect(0, 0, 100, 50); ctx.fillText("Score " + score, 10, 20); if (score === 0) ctx.fillText("Late", 60, 20); }'});
    const surface = moduleControlOf(module)!.surface!;
    expect(await surface.read!()).toBeUndefined();
    surface.attach({transferControlToOffscreen: () => ({width: 0, height: 0, getContext: () => plain})}, {width: 100, height: 50});
    const shown = async () => { surface.frame(); await settle(); return surface.read!(); };
    expect(await shown()).toEqual({texts: [{text: 'Score 0', x: 10, y: 20}, {text: 'Late', x: 60, y: 20}], frames: 1});
    moduleControlOf(module)!.interact!(parseMessage('1'));
    expect((await shown())!.texts.map(item => item.text)).toEqual(['Score 1']);
    moduleControlOf(module)!.interact!(parseMessage('2'));
    expect((await shown())!.texts.map(item => item.text)).toEqual(['Score 2']);
    const left = surface.read!();
    module.dispose();
    expect(await left).toBeUndefined();
  });

  it('hands over its picture where a hidden page has none of it, when asked (DEC-189)', async () => {
    const posted: Record<string, unknown>[] = [];
    const worker = {onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null, terminate() {}, postMessage: (data: unknown) => { posted.push(data as Record<string, unknown>); }};
    const module = new Drawing({id: 'picture', musicalTime: time, clock: new ManualMessageClock(0), createWorker: () => worker as never, print: () => {}});
    const surface = moduleControlOf(module)!.surface!;
    surface.attach({transferControlToOffscreen: () => ({})}, {width: 100, height: 50});
    const plain = surface.read!(), pictured = surface.read!({image: true});
    const asked = posted.filter(data => data.type === 'read');
    expect(asked).toEqual([{type: 'read', id: 1}, {type: 'read', id: 2, image: true}]);
    const image = {width: 100, height: 50};
    worker.onmessage!({data: {type: 'read', id: 1, reading: {texts: [], frames: 1}}});
    worker.onmessage!({data: {type: 'read', id: 2, reading: {texts: [], frames: 1, image}}});
    expect(await plain).toEqual({texts: [], frames: 1});
    expect((await pictured)!.image).toBe(image);
    module.dispose();
  });
});
