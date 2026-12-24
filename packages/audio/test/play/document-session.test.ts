// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext, createOfflineModuleEnvironment} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {
  createAudioClip, createAudioPositionMap, createAudioSequence, createMemoryAudioAssetStore,
  type AudioDocumentSnapshot, type AudioDocumentSource, type AudioSequence,
} from '../../src/core';
import {AudioPlayerElement, defineAudioPlayerElement} from '../../src/play/element/audio-player';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';

/** Frames a second of the documents: a sample's value is its frame, so what a source plays says from where it is. */
const RATE = 1000;
const releases: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); vi.useRealTimers(); });

/** A context that plays nothing and writes down what each source was told. */
function context() {
  let now = 0;
  const node = () => ({context: ctx, connect: vi.fn(), disconnect: vi.fn()});
  const sources: {buffer: AudioBuffer | null; playbackRate: {value: number}; at: number; offset: number; stopped: number}[] = [];
  const ctx = {
    state: 'running', sampleRate: RATE, close: async () => {}, resume: vi.fn(async () => {}),
    createGain: () => ({...node(), gain: {value: 1}}), createStereoPanner: () => ({...node(), pan: {value: 0}}),
    createAnalyser: () => ({...node(), fftSize: 0, smoothingTimeConstant: 0}),
    createBuffer: vi.fn((_channels: number, length: number) => { const data = new Float32Array(length); return {length, getChannelData: () => data}; }),
    createBufferSource: () => {
      const source = {...node(), buffer: null, playbackRate: {value: 1}, onended: null, at: Infinity, offset: 0, stopped: Infinity,
        start(at: number, offset: number) { Object.assign(source, {at, offset}); }, stop(at = now) { source.stopped = Math.min(source.stopped, at); }};
      sources.push(source);
      return source;
    },
  } as unknown as AudioContext;
  Object.defineProperties(ctx, {currentTime: {get: () => now}, destination: {value: node()}});
  /** What is heard: runs of [context second, first second of the document, second after the last]. */
  const heard = () => {
    const runs: [at: number, from: number, to: number, rate: number][] = [];
    for (const {buffer, playbackRate: {value: rate}, at, offset, stopped} of [...sources].sort((a, b) => a.at - b.at)) {
      const seconds = Math.min(buffer!.length / RATE - offset, (stopped - at) * rate), last = runs.at(-1);
      if (!(seconds > 1e-6)) continue;
      const from = buffer!.getChannelData(0)[Math.round(offset * RATE)]! / RATE;
      if (last && Math.abs(last[2] - from) < 1e-6 && last[3] === rate && Math.abs(last[0] + (last[2] - last[1]) / rate - at) < 1e-6) last[2] = from + seconds;
      else runs.push([at, from, from + seconds, rate]);
    }
    return runs.map(([at, from, to]) => [at, from, to].map(value => Math.round(value * 1000) / 1000));
  };
  const to = (time: number) => { now = time; };
  /** Let the context and the page's clock run on together. */
  const run = async (until: number) => { while (now < until - 1e-9) { to(Math.min(until, now + 0.005)); await vi.advanceTimersByTimeAsync(5); } };
  return {ctx, sources, heard, time: () => now, to, run};
}

const store = createMemoryAudioAssetStore();
/** An editor's document of so many seconds, and how it is edited. */
function editor(seconds = 1) {
  const length = seconds * RATE, assetId = `asset-${Math.random()}`;
  store.registerClip(createAudioClip({sampleRate: RATE, channelData: [Float32Array.from({length}, (_, frame) => frame)]}), {id: assetId});
  const segment = {kind: 'asset' as const, id: 'segment', assetId, sourceStart: 0, sourceEnd: length, gain: 1, envelope: []};
  const content = createAudioSequence({sampleRate: RATE, channelLayout: ['mono'], segments: [segment]}, store);
  let snapshot: AudioDocumentSnapshot = {documentId: assetId, documentRevision: 0, contentId: 'c0', content, assets: store, status: 'ready'};
  const listeners = new Set<(snapshot: AudioDocumentSnapshot) => void>();
  const source: AudioDocumentSource = {getSnapshot: () => snapshot, subscribe: notify => { listeners.add(notify); notify(snapshot); return () => { listeners.delete(notify); }; }};
  const publish = (next: AudioSequence) => {
    const from = snapshot.documentRevision;
    snapshot = {...snapshot, content: next, contentId: `c${from + 1}`, documentRevision: from + 1, change: {origin: 'edit', label: 'Edit', fromRevision: from, toRevision: from + 1,
      operations: [], affectedRanges: [], positionMap: createAudioPositionMap(assetId, from, from + 1, [])}};
    for (const notify of [...listeners]) notify(snapshot);
  };
  /** Keep only the first seconds. */
  const cut = (to: number) => publish(createAudioSequence({...content, segments: [{...segment, sourceEnd: to * RATE}]}, store));
  const dispose = () => { snapshot = {...snapshot, status: 'disposed'}; for (const notify of [...listeners]) notify(snapshot); };
  return {source, publish, cut, dispose};
}

/** A player of a document in a Session, joined as `<audio-player>` and Bridge join it. */
async function joined({seconds = 1, offsetSeconds, options, made = context(), session, player}: {seconds?: number; offsetSeconds?: number; options?: AudioPlayerOptions;
  made?: ReturnType<typeof context>; session?: SessionTransport; player?: (options: AudioPlayerOptions) => AudioPlayer} = {}) {
  const doc = editor(seconds), at = session ?? new SessionTransport(made.time, {leadInSeconds: 0.1});
  const all = {chunkFrames: 300, ...options}, it = player?.(all) ?? new AudioPlayer(undefined, {audioContext: made.ctx, ...all});
  const errors: string[] = [], ends: number[] = [];
  it.on('error', error => errors.push(error.message)); it.on('end', () => ends.push(it.seconds));
  it.setDocumentSource(doc.source);
  await it.waitForDocumentRevision(doc.source.getSnapshot());
  const lease = at.register({
    play: when => it.play(when), pause: () => it.pause(), stop: () => it.stop(), seek: to => it.seek(to), setRate: rate => it.setRate(rate),
    get position() { return it.seconds; }, get running() { return it.playing; }, get clock() { return it.clock; },
  }, {
    axis: 'clip-seconds', identity: it, durationSeconds: () => it.duration, endPolicy: 'position', offsetSeconds, prepare: () => it.preload(),
    ...(it.timingCapabilities.sharedSessionClock && {activate: () => it.activateScheduling(), attachScheduling: binding => it.attachScheduling(binding)}),
  });
  releases.push(() => { if (!session) at.dispose(); it.dispose(); });
  return {...made, ...doc, session: at, player: it, errors, ends, lease};
}

describe('a document that follows a Session', () => {
  it.each([
    ['as long as the document', 0, 1, [[0.1, 0, 1], [1.1, 0, 1], [2.1, 0, 1], [3.1, 0, 0.4]]],
    ['inside it', 0.2, 0.8, [[0.1, 0, 0.8], [0.9, 0.2, 0.8], [1.5, 0.2, 0.8], [2.1, 0.2, 0.8], [2.7, 0.2, 0.8], [3.3, 0.2, 0.4]]],
    ['longer than it', 0, 1.5, [[0.1, 0, 1], [1.6, 0, 1], [3.1, 0, 0.4]]],
    ['from inside it to behind its end', 0.5, 1.25, [[0.1, 0, 1], [1.35, 0.5, 1], [2.1, 0.5, 1], [2.85, 0.5, 1]]],
  ])('sounds in every pass of a loop %s, without a gap', async (_, startSeconds, endSeconds, expected) => {
    const f = await joined();
    await f.session.setLoop({startSeconds, endSeconds}); await f.session.play();
    await f.run(3.5); await f.session.pause();
    expect(f.heard()).toEqual(expected);
    expect([f.errors, f.ends]).toEqual([[], []]);
  });

  it.each([['behind it', undefined, 1.5, 2.5, [[0.1, 0, 1]], 1], ['before it', -2, 0, 1, [], 0]])('sounds once at most where the loop lies %s', async (_, offsetSeconds, startSeconds, endSeconds, expected, ends) => {
    const f = await joined({offsetSeconds});
    await f.session.setLoop({startSeconds, endSeconds}); await f.session.play(); await f.run(4);
    expect([f.heard(), f.ends.length, f.player.playing]).toEqual([expected, ends, false]);
  });

  it('is brought into a loop that is set, moved and taken away while it plays', async () => {
    const f = await joined({seconds: 4});
    await f.session.play(); await f.run(1.1);
    await f.session.setLoop({startSeconds: 0.5, endSeconds: 1.5}); await f.run(1.7);
    await f.session.setLoop(null); await f.run(2.7); await f.session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 1.5], [1.6, 0.5, 1.6]]);
  });

  it('plays at the rate of the Session from the place it has reached, and says so', async () => {
    const f = await joined({seconds: 4});
    await f.session.play(); await f.run(0.6);
    await f.session.setRate(2); await f.run(1.1);
    expect([f.player.rate, f.player.seconds]).toEqual([2, expect.closeTo(1.5, 6)]);
    await f.session.seek(3); await f.run(1.4); await f.session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 0.5], [0.6, 0.5, 1.5], [1.2, 3, 3.4]]);
  });

  it.each([['by itself', false], ['in a Session', true]])('lets one piece end on the very moment the next one begins, also where that is between two frames, %s', async (_, follows) => {
    // A piece that is too long by a rounding error sounds into the next one: a click at every seam.
    const f = await joined({seconds: 4, options: {loop: {start: 0.3, end: 1.7}, rate: 1.1}});
    if (follows) { await f.session.setRate(1.1); await f.session.setLoop({startSeconds: 0.3004, endSeconds: 1.7007}); await f.session.play(); }
    else { f.lease.release(); await f.player.play(0.1); }
    await f.run(4.1);
    const seams = f.sources.slice(1).map((source, index) => [f.sources[index]!.stopped, source.at]);
    expect(seams.length).toBeGreaterThan(12);
    for (const [end, begin] of seams) expect(end).toBe(begin);
  });

  it('comes in later than the Session on its frame', async () => {
    const f = await joined({offsetSeconds: -0.75});
    await f.session.play(); await f.run(2);
    expect(f.heard()).toEqual([[0.85, 0, 1]]);
  });

  it('goes on at its place where the page was held up, instead of playing late what it missed', async () => {
    const f = await joined({seconds: 3});
    await f.session.play(); await f.run(0.2);
    f.to(1.6); await f.run(1.8); await f.session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 0.3], [1.625, 1.525, 1.7]]);
  });

  it.each([['in steps', true], ['also where the browser cannot stop the render, as Firefox', false]] as const)('is whole in every pass of an offline render, %s', async (_, stops) => {
    const made = context(), steps: {at: number; go: () => void}[] = [];
    const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };
    Object.assign(made.ctx, {length: 4 * RATE, ...(stops && {suspend: (at: number) => new Promise<void>(go => { steps.push({at, go}); })}),
      startRendering: async () => { for (const {at, go} of steps) { made.to(at); go(); await settle(); } return {}; }});
    const offline = createOfflineModuleEnvironment({sampleRate: RATE, durationSeconds: 4, create: () => made.ctx as never});
    const session = new SessionTransport(made.time, {driftCheckIntervalMs: 0, leadInSeconds: 0.1});
    const scope = new ModuleContext({id: 'offline', audio: offline.environment, session});
    const f = await joined({made, session, player: options => new AudioPlayer(undefined, {moduleContext: scope, ...options})});
    await session.setLoop({startSeconds: 0, endSeconds: 1.5}); await session.play(); await offline.render();
    expect(f.heard().slice(0, 2)).toEqual([[0.1, 0, 1], [1.6, 0, 1]]);
    expect(f.heard()[2]!.slice(0, 2)).toEqual([3.1, 0]);
    session.dispose();
  });

  it('tells its end once, whoever finds it first', async () => {
    const found = await joined();
    const beside = found.session.register({play() {}, pause() {}, stop() {}, seek() {}, position: 0, running: true}, {axis: 'other', durationSeconds: 3, endPolicy: 'position', attachScheduling: () => ({active: true, release() {}} as never)});
    await found.session.play(); await found.run(1.4);
    expect([found.ends, found.player.playing, found.player.seconds, found.session.snapshot.paused]).toEqual([[1], false, 1, false]);
    // It is over: another rate, a pause and what follows it change nothing about that.
    await found.session.setRate(1.5); await found.session.pause(); await found.session.play(); await found.run(1.8);
    expect(found.ends).toEqual([1]);
    beside.release();

    const paused = await joined();
    await paused.session.play(); await paused.run(1.075); paused.to(1.102);
    // What its listener asks for comes after the command that found the end, and does not take its place.
    paused.player.once('end', () => { void paused.session.seek(0); });
    await paused.session.pause(); await vi.advanceTimersByTimeAsync(50);
    expect([paused.ends.length, paused.player.playing, paused.session.snapshot.paused, paused.session.position]).toEqual([1, false, true, 0]);

    const ended = await joined();
    await ended.session.play(); await ended.run(1.6);
    expect([ended.session.snapshot.ended, ended.ends.length, ended.player.seconds]).toEqual([true, 1, 1]);
    await ended.session.play(); await ended.run(3);
    expect([ended.heard().map(run => run.slice(1)), ended.ends.length]).toEqual([[[0, 1], [0, 1]], 2]);
  });

  it('is silent, and tells no end, while the Session plays behind it', async () => {
    const f = await joined(), beside = {play() {}, pause() {}, stop() {}, seek() {}, position: 0, running: true};
    f.session.register(beside, {axis: 'other', durationSeconds: 9, endPolicy: 'position', attachScheduling: () => ({active: true, release() {}} as never)});
    await f.session.seek(2); await f.session.play(); await f.run(0.6);
    expect([f.heard(), f.ends, f.player.playing, f.player.seconds]).toEqual([[], [], false, 1]);
    await f.session.seek(0.25); await f.run(1.6);
    expect([f.heard(), f.ends]).toEqual([[[0.7, 0.25, 1]], [1]]);
    // Moved there while it sounds it is over, though it has not played out.
    await f.session.seek(0); await f.run(2); await f.session.seek(3); await f.run(2.5);
    expect([f.heard().slice(1), f.ends, f.player.playing]).toEqual([[[1.7, 0, 0.3]], [1, 1], false]);
  });

  it('goes on with an edit where the Session is', async () => {
    const f = await joined({seconds: 3}); const buffers = vi.mocked(f.ctx.createBuffer).mock.calls.length;
    await f.session.play(); await f.run(0.6);
    f.cut(2); await f.player.waitForDocumentRevision(f.source.getSnapshot());
    expect([f.player.playing, f.player.duration]).toEqual([true, 2]);
    await f.run(2.5);
    expect(f.heard()).toEqual([[0.1, 0, 2]]);
    expect([vi.mocked(f.ctx.createBuffer).mock.calls.length > buffers, f.ends, f.errors]).toEqual([true, [2], []]);
  });

  it('leaves its transport to the Session, and has its own again afterwards', async () => {
    const f = await joined({seconds: 4, options: {loop: {start: 1, end: 2}}}), states: boolean[] = [];
    f.player.on('statechange', ({playing}) => states.push(playing));
    expect([f.player.timingCapabilities, f.player.followsSession]).toEqual([{engine: 'sequence', sharedSessionClock: true, futureStart: true, nativeLoop: false}, false]);
    await f.session.play(); await f.run(0.6);
    expect([f.player.followsSession, f.player.schedulingMode, f.session.snapshot.schedulingMode, states]).toEqual([true, 'session-lookahead', 'shared-anchor', [true]]);
    expect(f.player.clock!.positionAt(1.1)).toBeCloseTo(1, 6);
    for (const command of [() => f.player.pause(), () => f.player.stop(), () => f.player.seek(1), () => f.player.setRate(2), () => f.player.setLoop(false)]) expect(command).toThrow('The Session owns this transport');
    await expect(f.player.play()).rejects.toThrow('The Session owns this transport');
    f.player.setVolume(0.5); f.player.setPan(-1);
    await f.session.setRate(2); await f.run(0.85);
    f.lease.release();
    expect([f.player.playing, f.player.followsSession, f.player.rate, f.player.seconds, states]).toEqual([false, false, 2, expect.closeTo(1, 6), [true, false]]);
    f.player.setRate(1); await f.player.play(f.time()); await f.run(2.35); f.player.pause();
    // Its own loop counts again.
    expect(f.heard()).toEqual([[0.1, 0, 0.5], [0.6, 0.5, 1], [0.85, 1, 2], [1.85, 1, 1.5]]);
  });

  it('takes the revision on its way into a start, and refuses one with a revision that failed', async () => {
    const f = await joined();
    expect(f.ctx.resume).not.toHaveBeenCalled();
    Object.assign(f.ctx, {state: 'suspended'});
    f.cut(0.5); await f.session.play();
    expect([f.player.documentBinding.status, f.player.playing]).toEqual(['ready', true]);
    expect(f.ctx.resume).toHaveBeenCalledOnce();
    await f.run(1); await f.session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 0.5]]);
    // One that comes as the last thing before the start, too.
    f.cut(0.25); await expect(f.player.activateScheduling()).resolves.toBeUndefined();
    expect(f.player.documentBinding.status).toBe('ready');
    f.publish({...f.source.getSnapshot().content, length: 9999});
    await expect(f.session.play()).rejects.toMatchObject({code: 'not-ready'});
    expect([f.session.snapshot.paused, f.player.playing, f.player.documentBinding.status]).toEqual([true, false, 'error']);
  });

  it('sounds no more in the old revision once the next one has failed, and goes on with the one after that', async () => {
    const f = await joined({seconds: 3});
    await f.session.play(); await f.run(0.6);
    const {content} = f.source.getSnapshot();
    f.publish({...content, length: 9999}); await f.run(0.8);
    await f.session.setRate(2); await f.run(1.1);
    expect([f.heard(), f.player.playing, f.ends]).toEqual([[[0.1, 0, 0.5]], false, []]);
    f.publish(content); await f.player.waitForDocumentRevision(f.source.getSnapshot());
    await f.run(1.3); await f.session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 0.5], [1.1, 1.3, 1.7]]);
  });

  it.each([['stop', (player: AudioPlayer) => player.stop()], ['seek', (player: AudioPlayer) => player.seek(1)]] as const)('is not moved by a %s it has refused, once the Session lets it go', async (_, refused) => {
    const f = await joined({seconds: 3});
    await f.session.play(); await f.run(0.6);
    f.cut(2);
    expect(() => refused(f.player)).toThrow('The Session owns this transport');
    f.lease.release(); await f.player.waitForDocumentRevision(f.source.getSnapshot());
    expect([f.player.seconds, f.player.duration]).toEqual([expect.closeTo(0.5, 6), 2]);
  });

  it('falls silent and tells it where its samples cannot be read, while the Session plays on', async () => {
    const f = await joined({seconds: 3});
    await f.session.play(); await f.run(0.3);
    vi.mocked(f.ctx.createBuffer).mockImplementation(() => { throw new Error('No memory left'); });
    await f.run(1.5);
    expect([f.errors, f.player.playing, f.session.snapshot.paused, f.ends]).toEqual([['No memory left'], false, false, []]);
    // A revision is accepted all the same.
    f.cut(2);
    expect((await f.player.waitForDocumentRevision(f.source.getSnapshot())).status).toBe('applied');
    expect([f.errors, f.player.playing]).toEqual([['No memory left', 'No memory left'], false]);
  });

  it('keeps to a context lent by its scope', async () => {
    const made = context(), session = new SessionTransport(made.time, {leadInSeconds: 0.1});
    const scope = new ModuleContext({id: 'scope', audio: new ModuleAudioEnvironment({context: made.ctx as never}), session});
    const f = await joined({made, session, player: options => new AudioPlayer(undefined, {moduleContext: scope, ...options})});
    await session.setLoop({startSeconds: 0, endSeconds: 1}); await session.play(); await f.run(2.35); await session.pause();
    expect(f.heard()).toEqual([[0.1, 0, 1], [1.1, 0, 1], [2.1, 0, 0.25]]);
    session.dispose();
  });
});

describe('an <audio-player> with an editor', () => {
  /** An element with the editor of a document, attached and applied. */
  async function mounted({seconds = 1, attributes = {}, inside}: {seconds?: number; attributes?: Record<string, string>; inside?: AudioPlayerElement} = {}) {
    defineAudioPlayerElement();
    const made = context(), doc = editor(seconds), element = document.createElement('audio-player') as AudioPlayerElement, errors: string[] = [];
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.addEventListener('webaudio:error', event => errors.push((event as CustomEvent<Error>).detail.message));
    if (!inside) element.audioContext = made.ctx;
    element.editor = doc.source;
    (inside ?? document.body).append(element);
    releases.push(() => element.remove());
    await element.waitForDocumentRevision(doc.source.getSnapshot()); await vi.advanceTimersByTimeAsync(1);
    const session = element.sessionTransport!;
    return {...made, ...doc, element, errors, session, state: () => [element.playing, session.snapshot.paused, element.seconds, element.duration]};
  }

  it('gives its rate and its loop to the Session, also while it plays', async () => {
    const f = await mounted({seconds: 2, attributes: {rate: '2'}});
    await f.element.play(); await f.run(0.56);
    f.element.rate = 1; await f.run(0.86);
    f.element.loop = true; await f.run(1.76);
    f.element.setAttribute('loop', '0.2,0.7'); await f.run(2.06);
    expect(f.session.snapshot).toMatchObject({rate: 1, loop: {startSeconds: 0, endSeconds: 2}});
    f.element.removeAttribute('rate'); f.element.pause();
    expect(f.heard()).toEqual([[0.06, 0, 1], [0.56, 1, 2], [1.56, 0, 0.5]]);
    expect([f.element.seconds, f.errors]).toEqual([expect.closeTo(0.5, 6), []]);
  });

  it.each([['its whole document', '', 1, [[0.06, 0, 1], [1.06, 0, 1], [2.06, 0, 0.5]]], ['a part of it', '0.25,0.75', 1, [[0.06, 0, 0.75], [0.81, 0.25, 0.75], [1.31, 0.25, 0.75], [1.81, 0.25, 0.75], [2.31, 0.25, 0.5]]]] as const)('loops %s without a gap', async (_, loop, seconds, expected) => {
    const f = await mounted({seconds, attributes: {loop}});
    await f.element.play(); await f.run(2.56); f.element.pause();
    expect(f.heard()).toEqual(expected);
  });

  it('pauses its Session for an edit, and plays the edited document from there at the next play', async () => {
    const f = await mounted({seconds: 3, attributes: {loop: ''}});
    await f.element.play(); await f.run(0.56);
    f.cut(1);
    // At once: nothing sounds any more.
    expect([f.element.playing, f.session.snapshot.paused]).toEqual([false, true]);
    await f.element.waitForDocumentRevision(f.source.getSnapshot()); await f.run(0.9);
    expect(f.state()).toEqual([false, true, expect.closeTo(0.5, 6), 1]);
    // The whole of it is what loops from now on.
    expect(f.session.snapshot).toMatchObject({durationSeconds: 1, loop: {startSeconds: 0, endSeconds: 1}});
    await f.element.play(); await f.run(2); f.element.pause();
    expect(f.heard()).toEqual([[0.06, 0, 0.5], [0.96, 0.5, 1], [1.46, 0, 0.54]]);
    expect(f.errors).toEqual([]);
  });

  it('plays the edit of a moment ago at once when play() follows it, and is not stopped by what only marks the document', async () => {
    const f = await mounted({seconds: 3});
    await f.element.play(); await f.run(0.56);
    f.cut(2); await f.element.play();
    expect([f.element.documentBinding.status, f.element.playing]).toEqual(['ready', true]);
    await f.run(1.12);
    f.publish({...f.source.getSnapshot().content, beatGrid: {bpm: 120, anchorFrame: 0, beatsPerBar: 4}}); await f.run(1.62);
    expect([f.element.playing, f.element.tempoGrid?.bpm]).toEqual([true, 120]);
    f.element.pause();
    expect(f.heard()).toEqual([[0.06, 0, 0.5], [0.62, 0.5, 1.5]]);
  });

  it('goes over to another document without a pause', async () => {
    const f = await mounted({seconds: 3}), next = editor(4);
    await f.element.play(); await f.run(0.56);
    f.element.editor = next.source; await f.element.waitForDocumentRevision(next.source.getSnapshot()); await f.run(0.8);
    expect([f.element.playing, f.session.snapshot.paused, f.element.duration, f.errors]).toEqual([true, false, 4, []]);
  });

  it('pauses its Session where a revision fails or the document is gone', async () => {
    const failed = await mounted({seconds: 3});
    await failed.element.play(); await failed.run(0.56);
    failed.publish({...failed.source.getSnapshot().content, length: 9999}); await vi.advanceTimersByTimeAsync(1);
    expect([failed.element.documentBinding.status, failed.session.snapshot.paused]).toEqual(['error', true]);
    await expect(failed.element.play()).rejects.toMatchObject({code: 'not-ready'});

    const gone = await mounted({seconds: 3});
    await gone.element.play(); await gone.run(0.56);
    gone.dispose();
    expect([gone.element.documentBinding.status, gone.session.snapshot.paused, gone.element.playing]).toEqual(['empty', true, false]);
  });

  it('falls silent with a source conflict while it plays, and tells that alone', async () => {
    const f = await mounted({seconds: 3});
    await f.element.play(); await f.run(0.56);
    f.element.setAttribute('src', ''); await f.run(1);
    expect([f.heard(), f.element.getAttribute('data-editor-state')]).toEqual([[[0.06, 0, 0.5]], 'source-conflict']);
    expect(f.errors).toEqual(['An editor cannot be combined with src, clip, player or transport']);
  });

  it('pauses the Session it shares for an edit, without a word about its own rate or loop there', async () => {
    const outer = await mounted({seconds: 4}), f = await mounted({seconds: 3, attributes: {rate: '2', loop: ''}, inside: outer.element});
    expect(f.session).toBe(outer.session);
    await outer.element.play(); await outer.run(0.56);
    expect(f.session.snapshot).toMatchObject({paused: false, rate: 1, loop: null});
    f.cut(1); await outer.run(0.7);
    expect([outer.element.playing, outer.element.seconds, f.errors, outer.errors]).toEqual([false, expect.closeTo(0.5, 6), [], []]);
  });
});
