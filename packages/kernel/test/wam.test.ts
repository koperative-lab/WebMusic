import {afterEach, describe, expect, it} from 'vitest';
import {
  ModuleAudioEnvironment, ModuleProjectRuntime, NoteOutputPort, ProjectPluginRegistry, WAM_MODULE, parseModuleProject, wamPlugin,
  type NoteEvent, type NoteInputPort, type WamConstructorLike,
} from '../src/module';
import {FakeContext, FakeNode} from './processor-fakes';

class FakeWamNode extends FakeNode {
  readonly scheduled: unknown[] = [];
  readonly set: Record<string, number> = {};
  destroyed = false;
  async getParameterInfo() {
    return {cutoff: {id: 'cutoff', label: 'Cutoff', type: 'float' as const, defaultValue: 1000, minValue: 20, maxValue: 20000, units: 'Hz', exponent: 1},
      mode: {id: 'mode', type: 'choice' as const, defaultValue: 0, minValue: 0, maxValue: 3}};
  }
  async getParameterValues() { return {cutoff: {value: 800}}; }
  async setParameterValues(values: Record<string, {value: number}>) { for (const [id, entry] of Object.entries(values)) this.set[id] = entry.value; }
  async getState() { return {preset: 'warm', cutoff: this.set.cutoff}; }
  scheduleEvents(...events: unknown[]) { this.scheduled.push(...events); }
  destroy() { this.destroyed = true; }
}

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function setup(load: (url: string) => Promise<WamConstructorLike>) {
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 1;
  const groups: unknown[] = [];
  const plugins = new ProjectPluginRegistry();
  plugins.register(wamPlugin({hostGroup: context => { groups.push(context); return 'host-group'; }, load}));
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  return {audio, runtime, groups};
}
const record = (id: string, url: string, state?: object) => ({id, contextId: 'root', plugin: {id: 'webmusic.wam', version: '1.0.0'}, config: {url, ...(state ? {state} : {})}});
const project = (...modules: object[]) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'w', contexts: [{id: 'root'}], modules});

describe('wamPlugin', () => {
  it('exposes a WAM as ports, parameters, notes and a GUI', async () => {
    let node!: FakeWamNode;
    const created: unknown[] = [];
    const {audio, runtime, groups} = setup(async () => ({async createInstance(group, context, state) {
      created.push([group, state]);
      node = new FakeWamNode(context as unknown as FakeContext, 'wam');
      return {audioNode: node as never, descriptor: {name: 'Fake synth', hasAudioInput: false, hasAudioOutput: true, hasMidiInput: true}, createGui: async () => ({} as Element)};
    }}));
    await runtime.restore(project(record('synth', 'https://plugins.example/synth/index.js', {preset: 'init'})));
    expect(groups).toEqual([audio]);
    expect(created).toEqual([['host-group', {preset: 'init'}]]);
    expect(runtime.snapshot().modules[0]!.ports.map(port => port.id)).toEqual(['notes', 'output']);
    const params = runtime.getModule('synth')!.params!;
    expect(params.get('cutoff')!.snapshot.baseValue).toBe(800);
    expect(params.get('mode')!.descriptor.step).toBe(1);
    params.get('cutoff')!.setBaseValue(2000);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(node.set).toEqual({cutoff: 2000});
    expect(runtime.exportProject().modules[0]!.config).toEqual({url: 'https://plugins.example/synth/index.js', state: {preset: 'warm', cutoff: 2000}});
    const keys = new NoteOutputPort();
    (runtime.getModule('synth')!.ports!()[0] as NoteInputPort).connect(keys);
    keys.emit({occurrenceId: 'a', sourceId: 'k', pitch: {midi: 60}, velocity: 1, gate: 'on', axis: 'audio-context-seconds', time: 2, epoch: 0});
    keys.emit({occurrenceId: 'b', sourceId: 'k', pitch: {midi: 62}, velocity: 1, gate: 'on', axis: 'performance-seconds', time: 0, epoch: 0});
    audio.currentTime = 2.5;
    keys.emit({occurrenceId: 'a', sourceId: 'k', pitch: {midi: 60}, velocity: 0, gate: 'off', axis: 'performance-seconds', time: 0, epoch: 0});
    keys.emit({occurrenceId: 'b', sourceId: 'k', pitch: {midi: 62}, velocity: 0, gate: 'off', axis: 'audio-context-seconds', time: 3, epoch: 0});
    expect(node.scheduled).toEqual([[2, 0x90, 60, 127], [1, 0x90, 62, 127], [2.5, 0x80, 60, 0], [3, 0x80, 62, 0]].map(([time, ...bytes]) => ({type: 'wam-midi', time, data: {bytes}})));
    expect(runtime.getModule('synth')!.capabilities!.get(WAM_MODULE)!.name).toBe('Fake synth');
    runtime.dispose();
    expect(node.destroyed).toBe(true);
  });

  it('plays a note scheduled on the Session at its time, and none while the Session is paused (DEC-192)', async () => {
    let node!: FakeWamNode;
    const {audio, runtime} = setup(async () => ({async createInstance(_group, context) {
      node = new FakeWamNode(context as unknown as FakeContext, 'wam');
      return {audioNode: node as never, descriptor: {hasMidiInput: true}};
    }}));
    await runtime.restore(project(record('synth', 'https://plugins.example/synth/index.js')));
    const notes = runtime.getModule('synth')!.ports!()[0] as NoteInputPort;
    const note = {occurrenceId: 'a', sourceId: 'k', pitch: {midi: 60}, velocity: 1, axis: 'session-seconds', time: 0.5, epoch: 0} as const;
    notes.accept({...note, gate: 'on'});
    expect(node.scheduled).toEqual([]);
    await runtime.session!.play();
    audio.currentTime = 1.2;
    notes.accept({...note, gate: 'on'});
    notes.accept({...note, gate: 'off', time: 0.75});
    const start = runtime.session!.clock.timeAt(0);
    expect(node.scheduled).toEqual([{type: 'wam-midi', time: start + 0.5, data: {bytes: [0x90, 60, 127]}}, {type: 'wam-midi', time: start + 0.75, data: {bytes: [0x80, 60, 0]}}]);
    // Let go once, it is not let go again: another note may hold its pitch by then.
    notes.accept({...note, gate: 'off', time: 0.75});
    expect(node.scheduled).toHaveLength(2);
    // A note is always let go, also when the Session has stopped under it.
    audio.currentTime = start + 1;
    notes.accept({...note, occurrenceId: 'b', time: 1, gate: 'on'});
    audio.currentTime = start + 1.2;
    await runtime.session!.pause();
    notes.accept({...note, occurrenceId: 'b', gate: 'off', time: 1.5});
    expect(node.scheduled.at(-1)).toMatchObject({time: start + 1.2, data: {bytes: [0x80, 60, 0]}});
  });

  describe('never ends a note before it begins, for what was sent to the plug-in cannot be taken back', () => {
    /** A hosted plug-in, a cable into it and the notes it is left with: each time and MIDI's status and key. */
    async function hosted() {
      let node!: FakeWamNode;
      const {audio, runtime} = setup(async () => ({async createInstance(_group, context) {
        node = new FakeWamNode(context as unknown as FakeContext, 'wam');
        return {audioNode: node as never, descriptor: {hasMidiInput: true}};
      }}));
      await runtime.restore(project(record('synth', 'https://plugins.example/synth/index.js')));
      const cable = new NoteOutputPort(), input = runtime.getModule('synth')!.ports!()[0] as NoteInputPort;
      const sent = () => (node.scheduled as {time: number; data: {bytes: number[]}}[]).map(({time, data}) => [Math.round(time * 1000) / 1000, data.bytes[0] === 0x90 ? 'on' : 'off', data.bytes[1]]);
      return {audio, session: runtime.session!, input, cable, lease: input.connect(cable), sent};
    }
    const note = (time: number, more: Partial<NoteEvent> = {}): NoteEvent =>
      ({occurrenceId: 'a', sourceId: 'line', pitch: {midi: 60}, velocity: 1, gate: 'on', axis: 'session-seconds', time, epoch: 0, ...more});

    type Hosted = Awaited<ReturnType<typeof hosted>>;
    const moves: Record<string, (session: Hosted['session']) => Promise<unknown>> = {
      'the Session pauses': session => session.pause(), 'the Session stops': session => session.stop(),
      'the Session plays twice as fast': session => session.setRate(2), 'the Session goes on elsewhere': session => session.seek(4),
    };
    const ends: Record<string, (hosted: Hosted) => void> = {
      'let go': ({cable}) => cable.emit(note(0.52, {gate: 'off'})), 'taken back': ({cable}) => cable.emit(note(0.5, {gate: 'cancel'})),
      'left by its cable': ({lease}) => lease.release(),
    };
    it.each(Object.keys(moves).flatMap(move => Object.keys(ends).map(end => [move, end])))('%s before it begins, and it is %s', async (move, end) => {
      const test = await hosted(), {audio, session, cable, sent} = test;
      await session.play();
      const start = session.clock.timeAt(0);
      audio.currentTime = start + 0.45;
      cable.emit(note(0.5));
      await moves[move]!(session);
      ends[end]!(test);
      const begins = Math.round((start + 0.5) * 1000) / 1000;
      expect(sent()).toEqual([[begins, 'on', 60], [begins, 'off', 60]]);
    });

    it('a note on the audio clock as well, whose source goes away before it begins', async () => {
      const {audio, cable, sent} = await hosted();
      cable.emit(note(2, {axis: 'audio-context-seconds'}));
      audio.currentTime = 1.95;
      cable.dispose(1.95); // as a note maker takes back what it holds
      expect(sent()).toEqual([[2, 'on', 60], [2, 'off', 60]]);
    });

    it('and ends one that sounds at once when it is taken back, wherever the Session is by then', async () => {
      const {audio, session, cable, sent} = await hosted();
      await session.play();
      await session.seek(5);
      const start = session.clock.timeAt(5);
      audio.currentTime = start;
      cable.emit(note(5.1));
      audio.currentTime = start + 0.3;
      await session.seek(1);
      cable.emit(note(5.1, {gate: 'cancel'}));
      expect(sent().map(([time, gate]) => [Math.round((time as number - start) * 1000) / 1000, gate])).toEqual([[0.1, 'on'], [0.3, 'off']]);
    });

    it('nor ends another cable\'s note, though its own never began and both have one name for theirs', async () => {
      const {session, input, cable, sent} = await hosted(), other = new NoteOutputPort();
      input.connect(other);
      other.emit(note(0, {axis: 'performance-seconds'}));
      cable.emit(note(0.5)); // the Session is paused, so this one does not begin
      cable.emit(note(0.6, {gate: 'off'}));
      expect(session.snapshot.paused).toBe(true);
      expect(sent()).toEqual([[1, 'on', 60]]);
      other.emit(note(0, {axis: 'performance-seconds', gate: 'off'}));
      expect(sent()).toEqual([[1, 'on', 60], [1, 'off', 60]]);
    });
  });

  it('leaves a module unresolved when the WAM fails to load or its URL is refused', async () => {
    const {runtime} = setup(async () => { throw new Error('404'); });
    await runtime.restore(project(record('a', 'https://plugins.example/missing.js'), record('b', 'javascript:alert(1)'), record('c', '')));
    expect(runtime.snapshot().modules.map(module => [module.status, module.diagnostic])).toEqual([
      ['unresolved', expect.stringMatching(/did not load: 404/)],
      ['unresolved', expect.stringMatching(/does not load/)],
      ['unresolved', expect.stringMatching(/URL/)],
    ]);
  });

  it('leaves a module unresolved when the page refuses its worklet, and cancels only with the restoration', async () => {
    const refused = new DOMException("Unable to load a worklet's module.", 'AbortError');
    const {runtime} = setup(async () => ({createInstance: () => Promise.reject(refused)}));
    await expect(runtime.restore(project(record('a', 'https://plugins.example/a.js')))).resolves.toMatchObject({status: 'committed'});
    expect(runtime.snapshot().modules[0]).toMatchObject({
      status: 'unresolved', diagnostic: "The Web Audio Module did not load: Unable to load a worklet's module.",
    });
    const cancel = new AbortController();
    const slow = setup(async () => { cancel.abort(); return {createInstance: () => new Promise(() => {})}; });
    await expect(slow.runtime.restore(project(record('a', 'https://plugins.example/a.js')), {signal: cancel.signal}))
      .resolves.toMatchObject({status: 'cancelled'});
  });
});

describe('a WAM host group', () => {
  it('is asked for again after it failed, so the same project can be restored later', async () => {
    const audio = new FakeContext(), plugins = new ProjectPluginRegistry();
    let offline = true, asked = 0;
    plugins.register(wamPlugin({
      hostGroup: async () => { asked++; if (offline) throw new Error('offline'); return 'host-group'; },
      load: async () => ({createInstance: async (_group, context) => ({audioNode: new FakeWamNode(context as unknown as FakeContext, 'wam') as never})}),
    }));
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const saved = project(record('a', 'https://plugins.example/a.js'), record('b', 'https://plugins.example/a.js'));
    await runtime.restore(saved);
    expect(runtime.snapshot().modules.map(module => module.diagnostic)).toEqual(Array(2).fill(expect.stringMatching(/did not load: offline/)));
    offline = false;
    const before = asked;
    await runtime.restore(saved);
    expect(runtime.snapshot().modules.map(module => module.status)).not.toContain('unresolved');
    expect(asked).toBe(before + 1);
  });
});

describe('a WAM parameter\'s exponent', () => {
  it('reads 1 as a straight line, so a parameter whose range starts at 0 loads', async () => {
    class Linear extends FakeWamNode {
      override async getParameterInfo() {
        return {mix: {id: 'mix', type: 'float' as const, defaultValue: 0.5, minValue: 0, maxValue: 1, exponent: 1},
          curve: {id: 'curve', type: 'float' as const, defaultValue: 100, minValue: 20, maxValue: 20000, exponent: 3},
          flat: {id: 'flat', type: 'float' as const, defaultValue: 0, minValue: -1, maxValue: 1, exponent: 2}} as never;
      }
      override async getParameterValues() { return {} as never; }
    }
    const {runtime} = setup(async () => ({createInstance: async (_group, context) => ({audioNode: new Linear(context as unknown as FakeContext, 'wam') as never})}));
    await runtime.restore(project(record('fx', 'https://example.org/fx.js')));
    expect(runtime.snapshot().unresolved).toEqual([]);
    const scales = [...runtime.getModule('fx')!.params!].map(handle => [handle.descriptor.id, handle.descriptor.scale]);
    // A curved exponent is shown by ratio only where the range is above zero.
    expect(scales).toEqual([['mix', undefined], ['curve', 'logarithmic'], ['flat', undefined]]);
  });
});
