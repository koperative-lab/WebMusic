// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {AudioClip, createAudioClip} from '@webmusic/audio';
import {ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseModuleProject, serializeModuleProject, type ModuleProject, type ProjectAssetReference, type ProjectModuleRecord, type ProjectPluginFactory} from '@webmusic/kernel/module';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {ComponentSurfaces, OFFICIAL_COMPONENTS, createComponentPlugins, findComponentManifest, type ComponentManifest, type SurfaceSlot} from '../src/component';
import {mountComponent} from '../src/component/element';
import {FakeAudioContext, FakeAudioNode} from '../../../test/web-audio';

const ended: (() => void)[] = [];
afterEach(() => { for (const end of ended.splice(0).reverse()) end(); document.body.replaceChildren(); });

/** A plugin whose module is there once the test lets it, or never. */
function late() {
  let settle!: {resolve(): void; reject(error: Error): void}, asked = () => {};
  const plugin: ProjectPluginFactory = {id: 'test.late', version: '1.0.0', create: ({record}) =>
    new Promise((resolve, reject) => { settle = {resolve: () => resolve({module: {id: record.id}, dispose() {}}), reject}; asked(); })};
  return {plugin, there: () => settle.resolve(), fails: () => settle.reject(new Error('late.wav: 404')),
    /** Resolves when it is being made, the last of the edit. */
    asked: () => new Promise<void>(resolve => { asked = resolve; })};
}
const assets = [{id: 'song', uri: 'midi/song.mid', mediaType: 'audio/midi'}, {id: 'sound', uri: 'wav/sound.wav', mediaType: 'audio/wav'}];
const tune = (pitch = 'C4') => {
  const builder = new ScoreBuilder(), part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(0), duration: Duration.quarter(), voice: VoiceId('v')});
  return builder.build();
};
/** A new score or recording each time it is asked for, as a host that reads a file gives. */
const resolveAsset = ({id}: ProjectAssetReference) => id === 'song' ? tune() : createAudioClip({sampleRate: 48000, channelData: [new Float32Array(480)]});
const box = ({name, plugin, asset}: Pick<ComponentManifest, 'name' | 'plugin' | 'asset'>) => ({id: name, contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, config: {}, ...(asset ? {assets: {[asset.kind === 'entries' || asset.kind === 'media' ? `${asset.role}1` : asset.role]: asset.kind === 'score' ? 'song' : 'sound'}} : {})});
const project = (modules: readonly object[], connections: readonly object[] = []) => ({schema: 'webmusic.module-project', version: 1, id: 'boxes', contexts: [{id: 'root'}], assets, modules, connections});
/** Every box as an edit of its settings leaves it, with one more module that is long in loading. */
const edited = (document: ModuleProject, remark: string, box: (record: ProjectModuleRecord) => ProjectModuleRecord = record => record) => ({...document, modules: [
  ...document.modules.map(record => box({...record, config: {...record.config, remark}})), {id: `late-${remark}`, contextId: 'root', plugin: {id: 'test.late', version: '1.0.0'}, config: {}}]});
const track = findComponentManifest('track')!;
const audio = (context = new FakeAudioContext()) => new ModuleAudioEnvironment({context: context as never});
/** A player's box on a page, playing. */
async function mounted(modules: readonly object[], connections?: readonly object[]) {
  const waiting = late(), host = document.body.appendChild(document.createElement('div')), errors: unknown[] = [];
  const {runtime, ready, play, destroy} = mountComponent(host, project(modules, connections), {audio: audio(), extra: [waiting.plugin], resolveAsset, onError: error => errors.push(error)});
  ended.push(destroy);
  await ready;
  await play();
  return {waiting, errors, runtime, host, player: host.querySelector('audio-player') as HTMLElement & {clip?: AudioClip; module?: {getPort?(id: string): {defaultDestination?: unknown} | undefined}}};
}

describe('a component\'s box that an edit makes again (DEC-186)', () => {
  it('lends its Element what the running module does until the edit is there, and nothing of an edit that fails', async () => {
    const surfaces = new ComponentSurfaces(), registry = new ProjectPluginRegistry(), waiting = late();
    for (const plugin of [...surfaces.plugins(), waiting.plugin]) registry.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: audio(), plugins: registry, connect: surfaces.connect, resolveAsset});
    ended.push(() => runtime.dispose());
    await runtime.restore(project(OFFICIAL_COMPONENTS.map(box)));
    expect(runtime.snapshot().unresolved).toEqual([]);

    const lent = OFFICIAL_COMPONENTS.flatMap(({name}) => {
      const slot = surfaces.slot(name);
      return (Object.keys(slot) as (keyof SurfaceSlot)[]).flatMap(key => {
        const value = slot[key] as {current?: unknown; subscribe?(listener: () => void): () => void};
        return typeof value === 'object' && value.current !== undefined ? [{name: `${name}.${key}`, value}] : [];
      });
    });
    expect(new Set(lent.map(({name}) => name.split('.')[1]))).toEqual(new Set(['notes', 'params', 'analyser', 'context', 'asset', 'score', 'insert', 'channels', 'sends', 'noteSource', 'measure']));
    const said: [string, unknown][] = [];
    for (const {name, value} of lent) ended.push(value.subscribe!(() => said.push([name, value.current])));
    const now = () => new Map(lent.map(({name, value}) => [name, value.current]));
    const before = now();
    const kept = (after: Map<string, unknown>) => [...after].filter(([name, value]) => value === before.get(name)).map(([name]) => name);

    for (const remark of ['one', 'two']) {
      const asked = waiting.asked(), update = runtime.update(edited(runtime.exportProject(), remark));
      await asked;
      expect([kept(now()).length, said]).toEqual([before.size, []]);
      if (remark === 'one') {
        waiting.fails();
        await expect(update).rejects.toThrow('late.wav: 404');
        expect([kept(now()).length, said]).toEqual([before.size, []]);
      } else {
        waiting.there();
        expect((await update)!.made).toHaveLength(OFFICIAL_COMPONENTS.length + 1);
      }
    }
    // Then what the new module says and hears is its own. What the Element plays and shows, and what it plays into, is as it was.
    const same = lent.filter(({name}) => /\.(asset|score|context|channels|insert|sends|analyser)$/.test(name)).map(({name}) => name);
    expect(kept(now())).toEqual(same);
    expect(said.map(([name]) => name).sort()).toEqual([...before.keys()].filter(name => !same.includes(name)).sort());
    expect(said.filter(([, value]) => value === undefined)).toEqual([]);
  });

  it('keeps nothing of a module that cannot be made, so its box goes over to the next one', async () => {
    const surfaces = new ComponentSurfaces(), registry = new ProjectPluginRegistry(), context = new FakeAudioContext();
    for (const plugin of surfaces.plugins()) registry.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: context as never}), plugins: registry, connect: surfaces.connect, resolveAsset});
    ended.push(() => runtime.dispose());
    await runtime.restore(project(OFFICIAL_COMPONENTS.map(box)));
    const slots = OFFICIAL_COMPONENTS.flatMap(({name}) => [surfaces.slot(name), surfaces.slot(`${name}-new`)]), document = runtime.exportProject();
    const lent = () => slots.flatMap(slot => Object.values(slot).flatMap(value => (value as {current?: unknown})?.current ?? []));
    const before = lent(), {createGain, createAnalyser} = context;
    // The edit changes every box and adds one of each. It fails at each node it makes in turn, until it makes all of them.
    let failed = 0;
    for (;; failed++) {
      let nodes = failed;
      const make = <T>(create: () => T) => () => { if (!nodes--) throw new Error('No more nodes.'); return create.call(context); };
      Object.assign(context, {createGain: make(createGain), createAnalyser: make(createAnalyser)});
      const result = await runtime.update({...document, modules: [...document.modules.map(record => ({...record, config: {...record.config, remark: 'again'}})), ...document.modules.map(record => ({...record, id: `${record.id}-new`}))]}).catch((error: Error) => error.message);
      if (typeof result !== 'string') break;
      expect([result, lent().length, lent().every((value, index) => value === before[index])]).toEqual(['No more nodes.', before.length, true]);
    }
    expect(failed).toBeGreaterThan(OFFICIAL_COMPONENTS.length);
    expect(lent()).toHaveLength(2 * before.length);
    // Every slot is empty once its box is gone: nothing of the modules that could not be made was behind.
    await runtime.update({...runtime.exportProject(), modules: []});
    expect(lent()).toEqual([]);
    // Nothing they made is connected any more: what is, is the way of the graph itself to the speakers.
    expect(context.nodes.filter(({connections}) => connections.size)).toHaveLength(1);
  });

  it('is not heard: what a player plays, through a desk and an insert, reaches the speakers as it did at every moment of an edit of all of them', async () => {
    const cord = (from: string, to: string, port: string) => ({id: `${from}-${to}`, kind: 'audio', from: {moduleId: from, port: 'output'}, to: {moduleId: to, port}, ...(to === 'meter' ? {mode: 'tap'} : {})});
    const {waiting, errors, runtime, player, host} = await mounted(['track', 'mixer', 'eq', 'meter'].map(name => box(findComponentManifest(name)!)), [cord('track', 'mixer', 'in1'), cord('mixer', 'eq', 'input'), cord('eq', 'meter', 'input')]);
    const plays = (player.module!.getPort!('output') as unknown as {node: FakeAudioNode}).node, meter = host.querySelector('audio-meter') as HTMLElement & {analyser?: unknown};
    /** How loud it is at `at`: a node passes on what it hears, a gain by its value. */
    const level = (at: unknown, node = plays): number => node === at ? 1 : [...node.connections].reduce<number>((sum, next) => next instanceof FakeAudioNode ? sum + (next.type ? 1 : next.gain.value) * level(at, next) : sum, 0);
    const heard = () => [level(plays.context.destination), level(meter.analyser)], before = heard(), levels: number[][] = [];
    expect(before.every(value => value > 0)).toBe(true);
    const {connect, disconnect} = FakeAudioNode.prototype;
    FakeAudioNode.prototype.connect = function <T>(this: FakeAudioNode, to: T) { connect.call(this, to); levels.push(heard()); return to; };
    FakeAudioNode.prototype.disconnect = function (this: FakeAudioNode, from?: unknown) { disconnect.call(this, from); levels.push(heard()); };
    try {
      for (const remark of ['one', 'two', 'three']) {
        const now = runtime.exportProject(), asked = waiting.asked(), update = runtime.update(edited({...now, modules: now.modules.slice(0, 4)}, remark));
        await asked;
        if (remark === 'one') { waiting.fails(); await expect(update).rejects.toThrow('late.wav: 404'); } else { waiting.there(); expect((await update)!.made).toHaveLength(5); }
        expect(levels.filter(at => String(at) !== String(before)), remark).toEqual([]);
      }
      expect([heard(), levels.length > 0, errors]).toEqual([before, true, []]);
    } finally { Object.assign(FakeAudioNode.prototype, {connect, disconnect}); }
  });

  it('keeps a player playing the recording it has, into where it plays', async () => {
    const {waiting, errors, runtime, player} = await mounted([box(track)]);
    const plays = () => [player.clip, player.module!.getPort!('output')!.defaultDestination];
    const before = plays(), loaded: string[] = [];
    expect(before.every(item => item !== undefined)).toBe(true);
    for (const name of ['webaudio:loaded', 'webaudio:sourcechange', 'webaudio:playerchange']) player.addEventListener(name, () => loaded.push(name));

    for (const remark of ['one', 'two']) {
      const asked = waiting.asked(), update = runtime.update(edited(runtime.exportProject(), remark));
      await asked;
      expect(plays().map((item, index) => item === before[index])).toEqual([true, true]);
      if (remark === 'one') { waiting.fails(); await expect(update).rejects.toThrow('late.wav: 404'); } else { waiting.there(); await update; }
      expect(plays().map((item, index) => item === before[index])).toEqual([true, true]);
    }
    expect([loaded, errors, runtime.session!.snapshot.paused]).toEqual([[], [], false]);
  });

  it('gives a box its first recording in the step of the edit, and none of an edit that fails', async () => {
    const {waiting, errors, runtime, player} = await mounted([box({...track, asset: undefined})]);
    for (const remark of ['one', 'two']) {
      const asked = waiting.asked(), update = runtime.update(edited(runtime.exportProject(), remark, record => ({...record, assets: {source: 'sound'}})));
      await asked;
      expect(player.clip).toBeUndefined();
      if (remark === 'one') { waiting.fails(); await expect(update).rejects.toThrow('late.wav: 404'); expect(player.clip).toBeUndefined(); } else { waiting.there(); await update; }
    }
    expect([player.clip instanceof AudioClip, errors]).toEqual([true, []]);
  });

  it('takes from a box the recording an edit takes away, as when the file is opened, and no other', async () => {
    const played = OFFICIAL_COMPONENTS.filter(({asset}) => asset), {errors, runtime, host} = await mounted(played.map(box));
    const holds = () => played.map(({name, tag, asset}) => {
      const view = host.querySelector(tag) as unknown as Record<string, unknown>;
      return [name, asset!.kind === 'media' ? [...(view.clips as Map<string, unknown>).keys()] : asset!.kind === 'entries' ? (view.entries as unknown[]).length : view[asset!.property] !== undefined];
    });
    expect(holds()).toEqual([['player', true], ['track', true], ['playlist', 1], ['part', true], ['arrange', ['media1']]]);
    const document = runtime.exportProject();
    await runtime.update({...document, modules: document.modules.map(({assets: _, ...record}) => record)});
    expect([holds(), errors]).toEqual([[['player', false], ['track', false], ['playlist', 0], ['part', false], ['arrange', []]], []]);
    // One the page gave the Element itself is not the box's to take away.
    const player = host.querySelector('audio-player') as HTMLElement & {clip?: AudioClip}, own = resolveAsset(assets[1]!) as AudioClip;
    player.clip = own;
    const next = runtime.exportProject();
    await runtime.update({...next, modules: next.modules.map(record => ({...record, config: {...record.config, remark: 'again'}}))});
    expect([player.clip === own, errors]).toEqual([true, []]);
  });

  it('starts a box from the score its config brings back once the edit is there, and keeps the one it has when the edit fails', async () => {
    for (const plugin of ['webmusic.score-player', findComponentManifest('player')!.plugin]) {
      const surfaces = new ComponentSurfaces(), registry = new ProjectPluginRegistry(), waiting = late();
      for (const factory of createComponentPlugins({surfaces, extra: [waiting.plugin]})) registry.register(factory);
      const runtime = new ModuleProjectRuntime({audio: audio(), plugins: registry, connect: surfaces.connect, resolveAsset});
      ended.push(() => runtime.dispose());
      await runtime.restore(project([{id: 'tune', contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, config: {}, assets: {source: 'song'}}]));
      const plays = () => surfaces.slot('tune').document.current!, pitch = () => plays().getSnapshot().content.parts[0]!.notes[0]!.pitch.midi;
      // A person raises the note, takes the asset back, and undoes that: the host keeps its history as text, and the
      // document it gives back holds the edited score.
      const edit = surfaces.document('tune')!;
      edit.transaction('Raise', transaction => transaction.add({type: 'transpose-notes', noteIds: [edit.getSnapshot().content.parts[0]!.notes[0]!.id], semitones: 2}));
      await surfaces.settled();
      const saved = serializeModuleProject(runtime.exportProject()), {document: raised} = parseModuleProject(saved).modules[0]!.config;
      surfaces.revert('tune');
      const asset = plays();
      expect([pitch(), runtime.exportProject().modules[0]!.config]).toEqual([60, {}]);
      for (const remark of ['one', 'two']) {
        const asked = waiting.asked(), update = runtime.update(edited(parseModuleProject(saved), remark));
        await asked;
        expect([plays() === asset, surfaces.documentState('tune')], plugin).toEqual([true, 'original']);
        if (remark === 'two') { waiting.there(); await update; break; }
        waiting.fails();
        await expect(update).rejects.toThrow('late.wav: 404');
        expect([plays() === asset, surfaces.documentState('tune')], plugin).toEqual([true, 'original']);
      }
      expect([pitch(), surfaces.documentState('tune'), runtime.exportProject().modules[0]!.config.document], plugin).toEqual([62, 'edited', raised]);
    }
  });

  it('plays the score of another asset, though a view has opened the one before, and goes on with one that was edited', async () => {
    for (const plugin of ['webmusic.score-player', findComponentManifest('player')!.plugin]) {
      const surfaces = new ComponentSurfaces(), registry = new ProjectPluginRegistry(), scores = new Map([['song', tune('C4')], ['other', tune('A4')]]);
      for (const factory of createComponentPlugins({surfaces})) registry.register(factory);
      const runtime = new ModuleProjectRuntime({audio: audio(), plugins: registry, connect: surfaces.connect, resolveAsset: ({id}) => scores.get(id)});
      ended.push(() => runtime.dispose());
      const boxed = (source: string) => ({...project([{id: 'tune', contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, config: {}, assets: {source}}]), assets: [...assets, {id: 'other', uri: 'midi/other.mid', mediaType: 'audio/midi'}]});
      await runtime.restore(boxed('song'));
      const plays = () => surfaces.slot('tune').document.current?.getSnapshot().content, first = surfaces.document('tune')!;
      expect(plays(), plugin).toBe(scores.get('song'));
      await runtime.update(boxed('other'));
      expect([plays() === scores.get('other'), surfaces.documentState('tune')], plugin).toEqual([true, 'original']);
      // The same where a restore brings the other one.
      await runtime.restore(boxed('song'));
      expect([plays() === scores.get('song'), surfaces.document('tune') === first], plugin).toEqual([true, false]);
      const edit = surfaces.document('tune')!;
      edit.transaction('Raise', transaction => transaction.add({type: 'transpose-notes', noteIds: [edit.getSnapshot().content.parts[0]!.notes[0]!.id], semitones: 2}));
      await runtime.update(boxed('other'));
      expect([surfaces.document('tune') === edit, surfaces.documentState('tune')], plugin).toEqual([true, 'edited']);
    }
  });
});
