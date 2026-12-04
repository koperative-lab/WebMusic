// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {notifyModuleContext, provideModuleContext, requestModuleContext} from '@webmusic/kernel/element';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {ScoreRackModule, type HeadlessSynth} from '../../src/play/headless';
import {defineScorePlayerElement, ScorePlayerElement} from '../../src/play/element/score-player';
import {defineRackControlElement, RackControlElement} from '../../src/play/element/score-rack-control';
import {defineRackPartElement, RackPartElement} from '../../src/play/element/score-rack-part';
import {defineScoreEffectElement} from '../../src/play/element/score-effect';

vi.mock('../../src/io/load', () => ({loadScoreFromUrl: vi.fn()}));

defineScorePlayerElement();
defineRackControlElement();
defineRackPartElement();
class DelayedScoreElement extends ScorePlayerElement {
  pending!: Promise<Score>;
  protected override resolveScore(): Promise<Score> { return this.pending; }
}
customElements.define('lifecycle-delayed-score', DelayedScoreElement);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function score(durationSeconds = 2) {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO,
    durationQuarters: new Rational(4), timeSignature: {numerator: 4, denominator: 4}});
  builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole(), performed: {onsetSec: 0, durationSec: durationSeconds, velocity: 100}});
  return builder.build();
}

function fixture() {
  const context = {} as AudioContext;
  const edges = new Map<AudioNode, Set<AudioNode>>();
  const node = () => {
    const parameter = () => ({value: 1, defaultValue: 1, minValue: -100, maxValue: 100,
      setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn()});
    const result = {context, gain: parameter(), pan: parameter(),
      connect: vi.fn((to: AudioNode) => { edges.get(result)!.add(to); return to; }),
      disconnect: vi.fn((to?: AudioNode) => { if (to) edges.get(result)!.delete(to); else edges.get(result)!.clear(); }),
    } as unknown as GainNode;
    edges.set(result, new Set());
    return result;
  };
  Object.assign(context, {state: 'running', currentTime: 0, sampleRate: 48000,
    destination: node(), createGain: vi.fn(node), createStereoPanner: vi.fn(node),
    resume: vi.fn(async () => {}), close: vi.fn(async () => {})});
  const synth: HeadlessSynth = {connect: vi.fn(() => vi.fn()), noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn()};
  const session = new SessionTransport(() => context.currentTime);
  const audio = new ModuleAudioEnvironment({context});
  const scope = new ModuleContext({id: 'root', audio, session});
  return {context, edges, synth, session, scope, audio};
}

const cleanups: Array<() => void> = [];
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
afterEach(async () => {
  document.body.replaceChildren();
  await settle();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});


describe('Score modular scope and source lifecycle', () => {
  it('honors a root destination assigned after connection', async () => {
    const f = fixture(); f.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context; root.sound = f.synth; root.score = score();
    const probe = document.createElement('div'); root.append(probe); document.body.append(root); await settle();
    await requestModuleContext(probe)!.session!.preload();
    const requested = f.context.createGain(); root.destination = requested; await settle();
    await requestModuleContext(probe)!.session!.preload();
    expect(root.module!.getPort!('output')!.defaultDestination === requested).toBe(true);
    expect(root.module!.getPort!('output')!.defaultDestination === f.context.destination).toBe(false);
  });

  it('exposes its documented SessionTransport property', async () => {
    const root = document.createElement('score-player') as ScorePlayerElement;
    const probe = document.createElement('div'); root.append(probe);
    document.body.append(root); await settle();
    expect(requestModuleContext(probe)!.session).toBeDefined();
    expect(root.sessionTransport).toBe(requestModuleContext(probe)!.session);
  });

  it('conducts the Session it is lent with session="conduct", and waits for a score without it (DEC-098)', async () => {
    const f = fixture();
    const box = document.createElement('div');
    cleanups.push(provideModuleContext(box, () => f.scope));
    const waiting = document.createElement('score-player') as ScorePlayerElement;
    const conducting = document.createElement('score-player') as ScorePlayerElement;
    conducting.setAttribute('session', 'conduct');
    box.append(waiting, conducting); document.body.append(box); await settle();
    // Neither has a score, and nothing else is in the Session.
    expect([waiting.sessionTransport, conducting.sessionTransport, f.session.participantCount]).toEqual([f.session, f.session, 0]);
    const button = (player: Element) => player.querySelector('[part~="toggle-cell"]') as HTMLButtonElement;
    // Without the attribute a source-free player waits: its transport is there, disabled, under the indicator.
    expect([button(waiting).disabled, waiting.querySelector('.wui-status') !== null]).toEqual([true, true]);
    // Told to conduct, it is the borrowed Session's transport at once and registers no participant of its own.
    expect([button(conducting).disabled, conducting.querySelector('.wui-status')]).toEqual([false, null]);
    button(conducting).click(); await settle();
    expect([f.session.snapshot.paused, f.session.participantCount]).toEqual([false, 0]);
    // A Session with nothing timed on it has no length: a drag on the track seeks nowhere and reports nothing.
    const failed = vi.fn();
    conducting.addEventListener('webscore:error', failed);
    conducting.seekFraction(0.5); await settle();
    expect(failed).not.toHaveBeenCalled();
    button(conducting).click(); await settle();
    expect(f.session.snapshot.paused).toBe(true);
  });

  it('transfers pending-source ownership when an unresolved rack part moves Sessions', async () => {
    const {loadScoreFromUrl} = await import('../../src/io/load');
    const load = deferred<Score>(); vi.mocked(loadScoreFromUrl).mockReturnValueOnce(load.promise);
    const a = fixture(), b = fixture();
    const first = document.createElement('div'), second = document.createElement('div');

    cleanups.push(() => a.session.dispose(), () => b.session.dispose(), provideModuleContext(first, () => a.scope), provideModuleContext(second, () => b.scope));
    const deskA = document.createElement('score-rack-control'), deskB = document.createElement('score-rack-control');
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.setAttribute('src', 'slow.mid'); part.sound = a.synth;
    deskA.append(part); first.append(deskA); second.append(deskB); document.body.append(first, second); await settle();
    expect(a.session.snapshot.pendingSourceCount).toBe(1); expect(b.session.snapshot.pendingSourceCount).toBe(0);
    deskB.append(part); await settle();
    expect(a.session.snapshot.pendingSourceCount).toBe(0);
    expect(b.session.snapshot.pendingSourceCount).toBe(1);
    let oldReady = false, newReady = false;
    const oldPreparation = a.session.preload().then(() => { oldReady = true; });
    const newPreparation = b.session.preload().then(() => { newReady = true; });
    await settle();
    expect(oldReady).toBe(true);
    expect(newReady).toBe(false);
    expect(loadScoreFromUrl).toHaveBeenCalledTimes(1);
    load.resolve(score()); await settle();
    await Promise.all([oldPreparation, newPreparation]);
    expect(b.session.snapshot.pendingSourceCount).toBe(0);
    expect(b.session.snapshot.participantCount).toBe(1);
  });

  it('uses declared DOM ids as module and channel IDs', async () => {
    const f = fixture();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context;
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.id = 'bass'; part.score = score(); part.sound = f.synth;
    const lead = document.createElement('score-player') as ScorePlayerElement;
    lead.id = 'lead'; lead.score = score(); lead.sound = f.synth;
    desk.append(part, lead); root.append(desk); document.body.append(root); await settle();
    await root.sessionTransport!.preload(); await settle();
    const rack = desk.module as unknown as ScoreRackModule;
    expect(rack.list().map(channel => channel.id).sort()).toEqual(['bass', 'lead']);
    expect(rack.context.registry.get('bass')).toBe(part.module);
    expect(lead.module!.id).toBe('lead');
    expect(rack.getPort('channel:lead')).toBeDefined();
    cleanups.push(() => f.session.dispose());
  });

  it('places an effect written inside a Rack part on that part channel', async () => {
    defineScoreEffectElement();
    const f = fixture();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context;
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.id = 'lead'; part.score = score(); part.sound = f.synth;
    const channelEffect = document.createElement('score-effect');
    channelEffect.setAttribute('type', 'gain');
    const masterEffect = document.createElement('score-effect');
    masterEffect.setAttribute('type', 'gain');
    part.append(channelEffect);
    desk.append(part, masterEffect); root.append(desk); document.body.append(root); await settle();
    await root.sessionTransport!.preload(); await settle();
    const rack = desk.module as unknown as ScoreRackModule;
    expect(rack.channelInserts('lead')!.instances).toHaveLength(1);
    expect(rack.inserts!.instances.filter(instance => instance.slotId !== '$compat')).toHaveLength(1);
    cleanups.push(() => f.session.dispose());
  });

  it('revokes old playback data when its provider becomes pending', async () => {
    const f = fixture(); let scope: ModuleContext | undefined = f.scope;
    const host = document.createElement('div');
    cleanups.push(() => f.session.dispose(), provideModuleContext(host, () => scope));
    const child = document.createElement('score-player') as ScorePlayerElement;
    child.score = score(); child.sound = f.synth; child.setAttribute('controls', 'show'); host.append(child); document.body.append(host); await settle();
    expect(child.playback.snapshot().readiness).toBe('ready');
    const oldButton = child.querySelector<HTMLButtonElement>('button')!;
    scope = undefined; notifyModuleContext(host); await settle();
    expect(f.session.snapshot.participantCount).toBe(0); expect(child.module).toBeUndefined();
    expect(child.playback.snapshot().readiness).not.toBe('ready');
    expect(child.playback.snapshot().score).toBeUndefined();
    expect(child.querySelector('button')).toBeNull();
    oldButton.click(); await settle();
    expect(f.session.snapshot.paused).toBe(true);
    scope = f.scope; notifyModuleContext(host); await settle();
    expect(child.sessionTransport).toBe(f.session);
    expect(child.playback.snapshot().readiness).toBe('ready');
    expect(child.playback.snapshot().score).toBe(child.score);
  });

  it('moves failed source readiness without an implicit retry and clears it on replacement', async () => {
    const {loadScoreFromUrl} = await import('../../src/io/load');
    const load = deferred<Score>(); vi.mocked(loadScoreFromUrl).mockReturnValueOnce(load.promise);
    const a = fixture(), b = fixture();
    const first = document.createElement('div'), second = document.createElement('div');

    cleanups.push(() => a.session.dispose(), () => b.session.dispose(), provideModuleContext(first, () => a.scope), provideModuleContext(second, () => b.scope));
    const deskA = document.createElement('score-rack-control'), deskB = document.createElement('score-rack-control');
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.setAttribute('src', 'failed.mid'); part.sound = a.synth;
    deskA.append(part); first.append(deskA); second.append(deskB); document.body.append(first, second); await settle();
    load.reject(new Error('download failed')); await settle();
    await expect(a.session.preload()).rejects.toThrow('download failed');
    deskB.append(part); await settle();
    await expect(a.session.preload()).resolves.toBeUndefined();
    await expect(b.session.preload()).rejects.toThrow('download failed');
    expect(loadScoreFromUrl).toHaveBeenCalledTimes(1);
    part.score = score(); await settle();
    await expect(b.session.preload()).resolves.toBeUndefined();
    expect(b.session.snapshot.pendingSourceCount).toBe(0);
    expect(b.session.snapshot.participantCount).toBe(1);
  });

  it('applies the aggregate loop once a late child supplies duration', async () => {
    const {context, synth, session: unusedSession} = fixture();
    unusedSession.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.setAttribute('loop', ''); root.audioContext = context;
    const child = document.createElement('lifecycle-delayed-score') as DelayedScoreElement;
    const pending = deferred<Score>(); child.pending = pending.promise; child.setAttribute('src', 'pending.mid'); child.sound = synth;
    root.append(child); document.body.append(root); await settle();
    const session = requestModuleContext(child)!.session!;
    expect(session.snapshot.durationSeconds).toBeNull();
    pending.resolve(score()); await settle();
    expect(session.snapshot.durationSeconds).toBe(2);
    expect(root.loop).toBe(true);
    expect(session.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 2});
  });

  it('uses declaration ids as channel labels', async () => {
    const {context, synth, session: unusedSession} = fixture(); unusedSession.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = context;
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.id = 'lead'; part.score = score(); part.sound = synth; desk.append(part); root.append(desk); document.body.append(root); await settle();
    await requestModuleContext(part)!.session!.preload();
    expect(Array.from(desk.shadowRoot!.querySelectorAll('[part~=score-rack-control-label]')).map(e => e.textContent)).toContain('lead');
  });

  it('a root audioContext replacement is used by its replacement engine', async () => {
    const f = fixture(), g = fixture(); f.session.dispose(); g.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context; root.sound = f.synth; root.score = score();
    const probe = document.createElement('div'); root.append(probe); document.body.append(root); await settle(); await requestModuleContext(probe)!.session!.preload();
    root.audioContext = g.context; await settle();
    await expect(requestModuleContext(probe)!.session!.preload()).resolves.toBeUndefined();
    expect(root.module!.getPort!('output')!.context).toBe(g.context);
    expect(f.context.close).not.toHaveBeenCalled();
    expect(g.context.close).not.toHaveBeenCalled();
  });

  it('rejects incompatible audio edits before disturbing the current source', async () => {
    const f = fixture(), g = fixture(); f.session.dispose(); g.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context; root.destination = f.context.createGain();
    root.score = score(); root.sound = f.synth; document.body.append(root); await settle();
    const session = root.sessionTransport!;
    await session.preload();
    const output = root.module!.getPort!('output');
    const revision = root.playback.snapshot().sourceRevision;
    expect(() => { root.audioContext = g.context; }).toThrow(/same AudioContext/);
    expect(() => { root.destination = g.context.createGain(); }).toThrow(/same AudioContext/);
    expect(root.audioContext).toBe(f.context);
    expect(root.module!.getPort!('output')).toBe(output);
    expect(root.playback.snapshot().sourceRevision).toBe(revision);
    expect(root.sessionTransport).toBe(session);
    expect(f.context.close).not.toHaveBeenCalled();
  });

  it('re-routes descendant buses in place on a changed root route and rebinds on a new reference context', async () => {
    const f = fixture(), g = fixture(); f.session.dispose(); g.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context;
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const leaf = document.createElement('score-player') as ScorePlayerElement;
    leaf.score = score(); leaf.sound = f.synth; desk.append(leaf); root.append(desk); document.body.append(root); await settle();
    const firstSession = root.sessionTransport!;
    await firstSession.preload();
    const firstOutput = desk.module!.getPort!('output')!;
    const rack = desk.module as unknown as ScoreRackModule;
    const channel = rack.list()[0]!.id;
    rack.setVolume(channel, 0.3);
    rack.mute(channel, true);
    const firstLeaf = leaf.module;
    const destination = f.context.createGain(); root.destination = destination; await settle();
    await root.sessionTransport!.preload();
    // A destination-only change re-routes in place (DEC-065, MOD-13): the desk
    // output, its channel levels and mute, and the leaf engine all stay.
    expect(root.sessionTransport).toBe(firstSession);
    expect(firstOutput.disposed).toBe(false);
    expect(desk.module!.getPort!('output')).toBe(firstOutput);
    expect(firstOutput.defaultDestination).toBe(destination);
    expect(rack.list()[0]).toMatchObject({id: channel, volume: 0.3, muted: true});
    expect(leaf.module).toBe(firstLeaf);
    root.destination = undefined; root.audioContext = g.context; await settle();
    await root.sessionTransport!.preload();
    expect(root.sessionTransport).not.toBe(firstSession);
    expect(firstSession.snapshot.disposed).toBe(true);
    expect(leaf.sessionTransport).toBe(root.sessionTransport);
    expect(root.sessionTransport!.snapshot.participantCount).toBe(1);
    expect(leaf.module!.getPort!('output')!.context).toBe(g.context);
    expect(desk.module!.getPort!('output')!.defaultDestination).toBe(g.context.destination);
    expect(f.context.close).not.toHaveBeenCalled();
    expect(g.context.close).not.toHaveBeenCalled();
  });

  it('drops and restores a loading part reservation across a pending provider', async () => {
    const {loadScoreFromUrl} = await import('../../src/io/load');
    const load = deferred<Score>(); vi.mocked(loadScoreFromUrl).mockReturnValueOnce(load.promise);
    const f = fixture(); let scope: ModuleContext | undefined = f.scope;
    const host = document.createElement('div');
    cleanups.push(() => f.session.dispose(), provideModuleContext(host, () => scope));
    const desk = document.createElement('score-rack-control');
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.setAttribute('src', 'pending.mid'); part.sound = f.synth;
    desk.append(part); host.append(desk); document.body.append(host); await settle();
    expect(f.session.snapshot.pendingSourceCount).toBe(1);
    scope = undefined; notifyModuleContext(host); await settle();
    expect(f.session.snapshot.pendingSourceCount).toBe(0);
    scope = f.scope; notifyModuleContext(host); await settle();
    expect(f.session.snapshot.pendingSourceCount).toBe(1);
    load.resolve(score()); await settle(); await f.session.preload();
    expect(loadScoreFromUrl).toHaveBeenCalledTimes(1);
    expect(f.session.snapshot.pendingSourceCount).toBe(0);
    expect(f.session.snapshot.participantCount).toBe(1);
    part.remove(); await settle();
    expect(f.session.snapshot.participantCount).toBe(0);
    expect(f.context.close).not.toHaveBeenCalled();
  });

  it('keeps loop bounds current as aggregate sources are replaced or removed', async () => {
    const f = fixture(); f.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.loop = true; root.audioContext = f.context;
    const child = document.createElement('score-player') as ScorePlayerElement;
    child.score = score(); child.sound = f.synth; root.append(child); document.body.append(root); await settle();
    expect(root.sessionTransport!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 2});
    child.score = score(6); await settle();
    expect(root.sessionTransport!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 6});
    child.remove(); await settle();
    expect(root.loop).toBe(true);
    expect(root.sessionTransport!.snapshot.loop).toBeNull();
    root.append(child); await settle();
    expect(root.sessionTransport!.snapshot.loop).toEqual({startSeconds: 0, endSeconds: 6});
    root.remove(); await settle();
    expect(root.sessionTransport).toBeUndefined();
    expect(child.playback.snapshot().readiness).toBe('disposed');
  });

  it('keeps declaration order and rename edits separate from module identity and mix', async () => {
    const {loadScoreFromUrl} = await import('../../src/io/load');
    const leadLoad = deferred<Score>(), bassLoad = deferred<Score>();
    vi.mocked(loadScoreFromUrl).mockImplementation(url => url === 'lead.mid' ? leadLoad.promise : bassLoad.promise);
    const f = fixture(); f.session.dispose();
    const root = document.createElement('score-player') as ScorePlayerElement;
    root.audioContext = f.context;
    const desk = document.createElement('score-rack-control') as RackControlElement;
    const lead = document.createElement('score-rack-part') as RackPartElement;
    const bass = document.createElement('score-rack-part') as RackPartElement;
    lead.id = 'lead'; bass.id = 'bass'; lead.sound = f.synth; bass.sound = f.synth;
    lead.setAttribute('src', 'lead.mid'); bass.setAttribute('src', 'bass.mid');
    desk.append(lead); root.append(desk); document.body.append(root); await settle();
    desk.append(bass); await settle();
    bassLoad.resolve(score()); await settle(); leadLoad.resolve(score()); await settle();
    await root.sessionTransport!.preload();
    const labels = () => Array.from(desk.shadowRoot!.querySelectorAll('[part~=score-rack-control-label]')).map(element => element.textContent);
    expect(labels()).toEqual(['master', 'lead', 'bass']);
    const module = lead.module!;
    const rack = desk.module as ScoreRackModule;
    rack.setVolume(module.id, 0.3); rack.mute(module.id, true);
    lead.id = 'melody'; await settle();
    expect(labels()).toEqual(['master', 'melody', 'bass']);
    desk.prepend(bass); await settle();
    expect(labels()).toEqual(['master', 'bass', 'melody']);
    expect(lead.module).toBe(module);
    expect(rack.list().find(channel => channel.id === module.id)).toMatchObject({volume: 0.3, muted: true});
    expect(loadScoreFromUrl).toHaveBeenCalledTimes(2);
  });

  it('plays a replaced .score and .sound on the same engine, Session membership and route', async () => {
    const f = fixture(); f.session.dispose();
    const player = document.createElement('score-player') as ScorePlayerElement;
    player.audioContext = f.context; player.sound = f.synth; player.score = score(2);
    document.body.append(player); await settle();
    await player.module!.prepare!();
    const session = player.sessionTransport!;
    const engine = player.module!.getPort!('main');
    const participants: number[] = [];
    cleanups.push(session.subscribe((event) => { if (event.type === 'participants') participants.push(session.participantCount); }));
    expect(session.snapshot.durationSeconds).toBe(2);

    const next = score(6);
    player.score = next; await settle();
    expect(player.playback.snapshot().score).toBe(next);
    expect(player.resolvedScore).toBe(next);
    expect(session.snapshot.durationSeconds).toBe(6);
    expect(session.participantCount).toBe(1);
    expect(participants.every((count) => count === 1)).toBe(true);
    expect(player.module!.getPort!('main')).toBe(engine);

    const other: HeadlessSynth = {connect: vi.fn(() => vi.fn()), noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn()};
    player.sound = other; await settle();
    expect(other.connect).toHaveBeenCalledOnce();
    expect(f.synth.dispose).not.toHaveBeenCalled();
    expect(player.module!.getPort!('main')).toBe(engine);
    expect(player.playback.snapshot().score).toBe(next);
    player.remove(); await settle();
    expect(other.dispose).not.toHaveBeenCalled();
  });

  it('replaces .score while the Session is playing, without a direct engine command', async () => {
    const f = fixture(); f.session.dispose();
    const player = document.createElement('score-player') as ScorePlayerElement;
    player.audioContext = f.context; player.sound = f.synth; player.score = score(2);
    document.body.append(player); await settle();
    const errors: unknown[] = [];
    player.addEventListener('webscore:error', (event) => errors.push((event as CustomEvent).detail));
    const session = player.sessionTransport!;
    await session.play(); await settle();
    expect(session.snapshot.paused).toBe(false);

    const next = score(6);
    player.score = next; await settle();
    expect(errors).toEqual([]);
    expect(player.playback.snapshot().score).toBe(next);
    expect(session.snapshot.durationSeconds).toBe(6);
    expect(session.snapshot.position).toBe(0);
    expect(session.participantCount).toBe(1);
    // The Session still commands the same engine afterwards.
    await session.play(); await settle();
    expect(session.snapshot.paused).toBe(false);
    await session.stop();
    player.remove(); await settle();
  });

  it('swaps in place a sound whose capabilities appear only once connected', async () => {
    const f = fixture(); f.session.dispose();
    // A Sound builds its backend on connect; until then it reports no capabilities.
    const lazy = () => {
      let connected = false;
      return {connect: vi.fn(() => { connected = true; return vi.fn(() => { connected = false; }); }),
        noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn(), cancelScheduledNote: vi.fn(), noteOffById: vi.fn(),
        get supportsScheduledCancellation() { return connected; }} as unknown as HeadlessSynth;
    };
    const player = document.createElement('score-player') as ScorePlayerElement;
    player.audioContext = f.context; player.sound = lazy(); player.score = score(2);
    document.body.append(player); await settle();
    await player.module!.prepare!();
    const engine = player.module!.getPort!('main');
    const next = lazy();
    player.sound = next; await settle();
    expect(next.connect).toHaveBeenCalledOnce();
    expect(player.module!.getPort!('main')).toBe(engine);
    player.remove(); await settle();
  });

  it('rebuilds when a new sound changes the engine timing class', async () => {
    const f = fixture(); f.session.dispose();
    const player = document.createElement('score-player') as ScorePlayerElement;
    player.audioContext = f.context; player.sound = f.synth; player.score = score(2);
    document.body.append(player); await settle();
    await player.module!.prepare!();
    const engine = player.module!.getPort!('main');
    // A synth that schedules attacks on the audio clock reports shared-anchor timing.
    const scheduled = {connect: vi.fn(() => vi.fn()), noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn(),
      supportsScheduledCancellation: true, cancelScheduledNote: vi.fn(), noteOffById: vi.fn()} as unknown as HeadlessSynth;
    player.sound = scheduled; await settle();
    await player.module!.prepare!();
    expect(player.module!.getPort!('main')).not.toBe(engine);
    player.remove(); await settle();
  });
});
