// What a module is doing is not what a project says (kernel's `saved: false`
// parameters): a file written while the music plays opens paused, whatever
// names the parameter, and a press still starts it.
import {afterEach, describe, expect, it} from 'vitest';
import {
  CONTROL_VALUE, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ParamHandle, ProjectPluginRegistry, applyParameters, captureParameters, moduleControlOf,
  parseMessage, parseModuleProject, type ModuleProject, type ProjectBindingRecord,
} from '../src/module';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function setup() {
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const errors: unknown[] = [];
  const plugins = new ProjectPluginRegistry();
  const clock = new ManualMessageClock(0);
  for (const plugin of createKernelPlugins({clock: () => clock, print: () => {}, onError: error => errors.push(error)})) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  const say = (id: string, text: string) => moduleControlOf(runtime.getModule(id))!.interact(parseMessage(text));
  const param = (module: string, id: string) => runtime.getModule(module)!.params!.get(id)!;
  return {runtime, errors, say, param, paused: () => runtime.session!.snapshot.paused};
}
const module = (id: string, type: string, config: object = {}, params?: Record<string, number>) =>
  ({id, contextId: 'root', plugin: {id: `webmusic.${type}`, version: '1.0.0'}, config, ...(params ? {params} : {})});
const project = (modules: readonly object[], bindings: readonly ProjectBindingRecord[] = []): ModuleProject =>
  parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}], modules, bindings});
const saved = (runtime: ModuleProjectRuntime, id: string) => runtime.exportProject().modules.find(item => item.id === id)!.params;
/** What was running has settled: a Session command answers a turn later. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

describe('a project saved while it plays', () => {
  it('opens paused, also when its file was written by a version that saved `playing`', async () => {
    const first = setup();
    await first.runtime.restore(project([module('session', 'session-control')]));
    first.param('session', 'rate').setBaseValue(0.5);
    first.param('session', 'playing').setBaseValue(1);
    await settled();
    expect([first.paused(), first.param('session', 'playing').snapshot.baseValue]).toEqual([false, 1]);
    // Tempo and rate were set; playing is what the Session does now.
    expect(saved(first.runtime, 'session')).toEqual({tempo: 120, rate: 0.5});

    // A file an earlier version wrote: the parameter is in it.
    const older = parseModuleProject({...first.runtime.exportProject(), modules: [module('session', 'session-control', {}, {tempo: 120, rate: 0.5, playing: 1})]});
    for (const [file, options] of [[first.runtime.exportProject(), {}], [older, {}], [older, {play: false}]] as const) {
      const next = setup();
      await next.runtime.restore(file, options);
      await settled();
      expect([next.paused(), next.param('session', 'playing').snapshot.baseValue, saved(next.runtime, 'session')]).toEqual([true, 0, {tempo: 120, rate: 0.5}]);
      // The control still starts it.
      next.param('session', 'playing').setBaseValue(1);
      await settled();
      expect(next.paused()).toBe(false);
    }
    // What a host asks for is done, and the parameter says so.
    const asked = setup();
    await asked.runtime.restore(older, {play: true});
    expect([asked.paused(), asked.param('session', 'playing').snapshot.baseValue]).toEqual([false, 1]);
    // Looking again for missing plugins is another opening of the project.
    await first.runtime.retryMissing();
    await settled();
    expect(first.paused()).toBe(true);
  });

  it('opens paused when a published parameter or a control stands for playing, and follows the next press', async () => {
    const play = {name: 'play', type: 'boolean', min: 0, max: 1, value: 0, targets: [{module: 'session', parameter: 'playing'}]};
    const bound: ProjectBindingRecord = {id: 'b', source: {kind: 'parameter', moduleId: 'button', param: CONTROL_VALUE}, target: {moduleId: 'session', param: 'playing'}};
    const first = setup();
    await first.runtime.restore(project([module('play', 'parameter', play), module('session', 'session-control')]));
    first.param('play', 'play').setBaseValue(1);
    await settled();
    expect(first.paused()).toBe(false);
    const next = setup();
    await next.runtime.restore(first.runtime.exportProject());
    await settled();
    expect([next.paused(), next.param('play', 'play').snapshot.baseValue]).toEqual([true, 0]);
    next.param('play', 'play').setBaseValue(1);
    await settled();
    expect(next.paused()).toBe(false);

    // A binding sets an ordinary target from its source at once; a Session is started by the next change of it.
    const other = setup();
    await other.runtime.restore(project([module('level', 'parameter', {name: 'level', min: 0, max: 1, value: 1}), module('session', 'session-control')],
      [{...bound, source: {kind: 'parameter', moduleId: 'level', param: 'level'}}]));
    await settled();
    expect(other.paused()).toBe(true);
    other.param('level', 'level').setBaseValue(0);
    other.param('level', 'level').setBaseValue(1);
    await settled();
    expect(other.paused()).toBe(false);
  });

  it('opens paused when the value reaches the Session as a message, and starts when a load bang says play', async () => {
    const play = module('play', 'parameter', {name: 'play', type: 'boolean', min: 0, max: 1, value: 1});
    const cord = (id: string, from: string, to: string) => {
      const [source, output] = from.split(':'), [target, input] = to.split(':');
      return {id, kind: 'message', from: {moduleId: source, port: output}, to: {moduleId: target, port: input}};
    };
    const whole = (modules: readonly object[], connections: readonly object[], bindings: readonly ProjectBindingRecord[] = []) =>
      parseModuleProject({...project(modules, bindings), connections});
    const session = module('session', 'session-control');
    const heard: ProjectBindingRecord = {id: 'b', source: {kind: 'message', moduleId: 'play', port: 'value'}, target: {moduleId: 'session', param: 'playing'}};
    const files: Record<string, ModuleProject> = {
      'a cord to `command`': whole([play, session], [cord('a', 'play:value', 'session:command')]),
      'a cord to `command`, the Session control first': whole([session, play], [cord('a', 'play:value', 'session:command')]),
      'a cord to a switch over it': whole([session, module('switch', 'parameter-control', {module: 'session', parameter: 'playing', control: 'toggle'}), play], [cord('a', 'play:value', 'switch:value')]),
      'a binding to the message': whole([session, play], [], [heard]),
    };
    for (const [name, file] of Object.entries(files)) {
      const {runtime, param, paused, errors} = setup();
      await runtime.restore(file);
      expect(runtime.snapshot().unresolved).toEqual([]);
      await settled();
      expect([name, paused(), param('session', 'playing').snapshot.baseValue, errors]).toEqual([name, true, 0, []]);
      param('play', 'play').setBaseValue(0);
      param('play', 'play').setBaseValue(1);
      await settled();
      expect([name, paused(), param('session', 'playing').snapshot.baseValue]).toEqual([name, false, 1]);
    }
    const authored = setup();
    await authored.runtime.restore(whole([module('go', 'load-bang'), module('words', 'message-box', {text: 'play'}), session],
      [cord('a', 'go:bang', 'words:trigger'), cord('b', 'words:message', 'session:command')]));
    await settled();
    expect(authored.paused()).toBe(false);
  });

  it('goes on playing at its rate and its tempo when an edit makes the module that shows them again', async () => {
    const {runtime, param, paused, errors} = setup();
    const file = parseModuleProject({...project([module('session', 'session-control', {}, {tempo: 100, rate: 0.5}), module('words', 'message-box', {text: 'old'})]), session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}}});
    await runtime.restore(file);
    await settled();
    // What a dial of them was saved with commands nothing: the project's own values are the Session's.
    const now = () => [runtime.session!.snapshot.rate, runtime.snapshot().project!.session.tempo!.bpm, param('session', 'rate').snapshot.baseValue, param('session', 'tempo').snapshot.baseValue];
    expect([now(), paused()]).toEqual([[1, 120, 1, 120], true]);
    param('session', 'playing').setBaseValue(1);
    param('session', 'rate').setBaseValue(0.75);
    await settled();
    expect([now(), paused()]).toEqual([[0.75, 120, 0.75, 120], false]);
    const {session} = runtime, looked = {...file, modules: file.modules.map(record => record.id === 'session' ? {...record, config: {look: {tint: 'warm'}}} : record)};
    expect((await runtime.update(looked))?.made).toEqual(['session']);
    await settled();
    expect([now(), paused(), param('session', 'playing').snapshot.baseValue, runtime.session === session, errors]).toEqual([[0.75, 120, 0.75, 120], false, 1, true, []]);
    param('session', 'playing').setBaseValue(0);
    await settled();
    expect(paused()).toBe(true);
  });

  it('is left as it is by a preset', async () => {
    const {runtime, say, param, paused} = setup();
    await runtime.restore(project([module('presets', 'preset', {count: 4, slots: {2: {'session.playing': 1, 'session.tempo': 90}}}), module('session', 'session-control')]));
    param('session', 'playing').setBaseValue(1);
    await settled();
    say('presets', 'store 1');
    expect((runtime.exportProject().modules[0]!.config.slots as Record<string, object>)[1]).toEqual({'session.tempo': 120, 'session.rate': 1});
    param('session', 'playing').setBaseValue(0);
    await settled();
    // A slot kept by an earlier version names it: the tempo is recalled and the music does not start.
    say('presets', '2');
    await settled();
    expect([paused(), param('session', 'tempo').snapshot.baseValue]).toEqual([true, 90]);
    const handles = {id: 'x', params: runtime.getModule('session')!.params!};
    expect([captureParameters([handles]), applyParameters([handles], {'x.playing': 1})]).toEqual([{'x.tempo': 90, 'x.rate': 1}, 0]);
  });

  it('starts a judge\'s count again and keeps no measured offset of another device', async () => {
    const {runtime, param} = setup();
    await runtime.restore(project([module('judge', 'judge', {}, {score: 900, combo: 3, accuracy: 0.5}), module('check', 'latency', {}, {offset: 40})]));
    expect(['score', 'combo', 'accuracy'].map(id => param('judge', id).snapshot.baseValue)).toEqual([0, 0, 1]);
    param('judge', 'score').setBaseValue(300);
    param('check', 'offset').setBaseValue(12);
    expect([saved(runtime, 'judge'), saved(runtime, 'check')]).toEqual([{}, {}]);
  });

  it('is said by a parameter\'s descriptor, a yes or a no', () => {
    const descriptor = {id: 'level', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0};
    expect(new ParamHandle({...descriptor, saved: false}).descriptor.saved).toBe(false);
    expect(() => new ParamHandle({...descriptor, saved: 'no' as unknown as boolean})).toThrow(/saved/);
  });
});
