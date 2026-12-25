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

/** Frames a second of the documents. One channel holds the number of the frame and the other a 1, so that a mix says which place is heard, and how loud. */
const RATE = 1000;
const releases: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); vi.useRealTimers(); });

/**
 * A context that plays nothing and writes down what each source was told, for documents of so many frames a second. It can be `late` as
 * Firefox is, which begins no source sooner than so many seconds after it was told to.
 */
function context({rate = RATE, late = 0} = {}) {
  let now = 0;
  const node = () => ({context: ctx, connect: vi.fn(), disconnect: vi.fn()});
  /** A gain that does what it was told ahead, in the order of time: it stands at a value from a moment on, or comes to it in a straight line. */
  const gain = () => {
    let told: {value: number; at: number; line: boolean}[] = [];
    const tell = (line: boolean) => (value: number, at: number) => { told.push({value, at, line}); };
    const param = {value: 1, setValueAtTime: tell(false), linearRampToValueAtTime: tell(true), cancelScheduledValues(from: number) { told = told.filter(({at}) => at < from); },
      at(time: number) {
        const last = told.filter(({at}) => at <= time).at(-1), next = told.find(({at}) => at > time);
        return !last ? param.value : next?.line ? last.value + (next.value - last.value) * (time - last.at) / (next.at - last.at) : last.value;
      }};
    return {...node(), gain: param};
  };
  const sources: {buffer: AudioBuffer | null; playbackRate: {value: number}; at: number; offset: number; stopped: number; level: ReturnType<typeof gain>}[] = [];
  const ctx = {
    state: 'running', sampleRate: rate, close: async () => {}, resume: vi.fn(async () => {}),
    createGain: gain, createStereoPanner: () => ({...node(), pan: {value: 0}}),
    createAnalyser: () => ({...node(), fftSize: 0, smoothingTimeConstant: 0}),
    createBuffer: vi.fn((channels: number, length: number) => {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {length, getChannelData: (channel: number) => data[channel]};
    }),
    createBufferSource: () => {
      const source = {...node(), buffer: null, playbackRate: {value: 1}, onended: null, at: Infinity, offset: 0, stopped: Infinity, level: gain(),
        connect(level: ReturnType<typeof gain>) { source.level = level; },
        start(at: number, offset = 0) { Object.assign(source, {at: Math.max(at, now + late), offset}); }, stop(at = now) { source.stopped = Math.min(source.stopped, at); }};
      sources.push(source);
      return source;
    },
  } as unknown as AudioContext;
  Object.defineProperties(ctx, {currentTime: {get: () => now}, destination: {value: node()}});
  /** One channel of a source at a time, between two samples as Chromium and WebKit reckon it, which go on behind the last one in a straight line. Nothing where the source does not sound. */
  const sampleAt = ({buffer, playbackRate: {value: speed}, at, offset, stopped, level}: (typeof sources)[number], channel: number, time: number) => {
    const place = (offset + (time - at) * speed) * rate, index = Math.floor(place + 1e-6);
    if (time < at - 1e-9 || index >= buffer!.length || time >= stopped - 1e-9) return 0;
    const data = buffer!.getChannelData(channel);
    return level.gain.at(time) * (data[index]! + Math.max(0, place - index) * (index + 1 < data.length ? data[index + 1]! - data[index]! : data[index]! - data[index - 1]!));
  };
  /** The place in the document and the level that all sources give together at a time. */
  const mixAt = (time: number) => {
    const level = sources.reduce((sum, source) => sum + sampleAt(source, 1, time), 0);
    return {level, place: sources.reduce((sum, source) => sum + sampleAt(source, 0, time), 0) / level};
  };
  /**
   * What has been heard since `from`, or is in a whole render: runs of [context second, first second of the document, second after the last].
   * Where the one gives way to the other two of them overlap. Together they are in full level from end to end.
   */
  const heard = (from = 0) => {
    const runs: {tick: number; last: number; from: number; to: number; step: number}[] = [], ticks = Math.round((ctx as {length?: number}).length ?? now * rate);
    for (let tick = Math.round(from * rate); tick < ticks; tick++) {
      const time = tick / rate, {level} = mixAt(time);
      if (level < 1e-3) continue;
      expect(level, `the level at ${time} s`).toBeCloseTo(1, 4);
      for (const source of sources) {
        const part = sampleAt(source, 1, time), place = sampleAt(source, 0, time) / part, step = source.playbackRate.value;
        if (part < 1e-3) continue;
        const open = runs.find(run => run.step === step && (run.last === tick - 1 && Math.abs(run.to - place) < 0.01 || run.last === tick && Math.abs(run.to - step - place) < 0.01));
        if (open) Object.assign(open, {last: tick, to: place + step}); else runs.push({tick, last: tick, from: place, to: place + step, step});
      }
    }
    return runs.map(({tick, from, to}) => [tick, from, to].map(frames => Math.round(frames / rate * 1000) / 1000));
  };
  /** Nothing is heard of where the pieces lie: every one but the first begins and ends at nothing, and all together are as loud as the document from one moment to another. */
  const expectSeamless = (from: number, to: number, within = 1e-4) => {
    const [first, ...others] = sources.map(source => ({source, ends: Math.min(source.stopped, source.at + (source.buffer!.length / rate - source.offset) / source.playbackRate.value)}));
    expect(sampleAt(first!.source, 1, first!.source.at)).toBe(1);
    for (const {source} of others) expect(sampleAt(source, 1, source.at)).toBeCloseTo(0, 6);
    for (const {source, ends} of [first!, ...others]) expect(sampleAt(source, 1, ends - 1e-6)).toBeCloseTo(0, 3);
    for (let time = from; time < to; time += 0.00037) expect(Math.abs(mixAt(time).level - 1), `the level at ${time} s`).toBeLessThan(within);
  };
  const to = (time: number) => { now = time; };
  /** Let the context and the page's clock run on together. */
  const run = async (until: number) => { while (now < until - 1e-9) { to(Math.min(until, now + 0.005)); await vi.advanceTimersByTimeAsync(5); } };
  return {ctx, sources, heard, mixAt, expectSeamless, time: () => now, to, run};
}

const store = createMemoryAudioAssetStore();
/** An editor's document of so many seconds, and how it is edited. */
function editor(seconds = 1, rate = RATE) {
  const length = seconds * rate, assetId = `asset-${Math.random()}`;
  store.registerClip(createAudioClip({sampleRate: rate, channelData: [Float32Array.from({length}, (_, frame) => frame), new Float32Array(length).fill(1)]}), {id: assetId});
  const segment = {kind: 'asset' as const, id: 'segment', assetId, sourceStart: 0, sourceEnd: length, gain: 1, envelope: []};
  const content = createAudioSequence({sampleRate: rate, channelLayout: ['left', 'right'], segments: [segment]}, store);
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
  const cut = (to: number) => publish(createAudioSequence({...content, segments: [{...segment, sourceEnd: to * rate}]}, store));
  const dispose = () => { snapshot = {...snapshot, status: 'disposed'}; for (const notify of [...listeners]) notify(snapshot); };
  return {source, publish, cut, dispose};
}

/** A player of a document in a Session, joined as `<audio-player>` and Bridge join it. */
async function joined({seconds = 1, offsetSeconds, options, made = context(), session, player}: {seconds?: number; offsetSeconds?: number; options?: AudioPlayerOptions;
  made?: ReturnType<typeof context>; session?: SessionTransport; player?: (options: AudioPlayerOptions) => AudioPlayer} = {}) {
  const doc = editor(seconds, made.ctx.sampleRate), at = session ?? new SessionTransport(made.time, {leadInSeconds: 0.1});
  const all = {chunkFrames: 0.3 * made.ctx.sampleRate, ...options}, it = player?.(all) ?? new AudioPlayer(undefined, {audioContext: made.ctx, ...all});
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
    // What sounds goes on until the new course fades in: a short lead behind the rate, and with the Session's own lead behind the seek.
    expect(f.heard()).toEqual([[0.1, 0, 0.562], [0.631, 0.562, 1.764], [1.201, 3.002, 3.4]]);
  });

  it.each([
    ['by itself', false, 0.3, 1.7, 1e-4], ['in a Session', true, 0.3, 1.7, 1e-4], ['in a loop shorter than what two pieces share', true, 0.5, 0.52, 1e-4],
    // The end of a pass and the next one then lie up to a frame apart: one step of the 64 in which the one gives way to the other.
    ['in a loop that lies between two frames', true, 0.3004, 1.7007, 1 / 64],
  ])('lets no piece begin or end on a level of its own while the sound goes on, %s', async (_, follows, start, end, within) => {
    // A browser that resamples does it for each source alone: Firefox makes a click of every edge, wherever the next piece begins.
    const f = await joined({seconds: 4, options: {loop: {start, end}, rate: 1.1}});
    if (follows) { await f.session.setRate(1.1); await f.session.setLoop({startSeconds: start, endSeconds: end}); await f.session.play(); }
    else { f.lease.release(); await f.player.play(0.1); }
    await f.run(4.1);
    expect(f.sources.length).toBeGreaterThan(13);
    f.expectSeamless(0.1, 4, within);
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
    // The last piece before that fades away, because none follows it.
    expect([f.mixAt(0.399), f.mixAt(0.45).level < 0.3]).toEqual([{level: 1, place: expect.closeTo(299)}, true]);
    expect(f.heard(0.47)).toEqual([[1.625, 1.525, 1.7]]);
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
    expect(f.heard()).toEqual([[0.1, 0, 0.562], [0.631, 0.562, 1], [0.85, 1, 2], [1.85, 1, 1.5]]);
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

describe('a document that goes over to something else while it plays', () => {
  type Playing = Awaited<ReturnType<typeof playing>>;
  /** Four seconds that begin at 0.1 s, by themselves or in a Session. Eight thousand frames a second make the 64 over which one piece gives way to the next short beside the lead. */
  async function playing(follows: boolean, {late = 0.0107, ...options}: AudioPlayerOptions & {late?: number} = {}) {
    const f = await joined({seconds: 4, made: context({rate: 8000, late}), options});
    if (follows) await f.session.play(); else { f.lease.release(); await f.player.play(0.1); }
    /** The same command to whichever of them conducts. */
    const loop = (start?: number, end = 0) => follows ? f.session.setLoop(start === undefined ? null : {startSeconds: start, endSeconds: end}) : f.player.setLoop(start !== undefined && {start, end});
    const rate = (value: number) => follows ? f.session.setRate(value) : f.player.setRate(value), seek = (to: number) => follows ? f.session.seek(to) : f.player.seek(to);
    return {...f, loop, rate, seek};
  }

  const ways: [string, boolean][] = [['by itself', false], ['in a Session', true]];

  it.each<[string, boolean, (f: Playing) => unknown, number[][]]>([
    ['another loop, by itself', false, f => f.loop(0.2, 1.2), [[0.1, 0, 1.2], [1.3, 0.2, 0.5]]],
    ['another loop, in a Session', true, f => f.loop(0.2, 1.2), [[0.1, 0, 1.2], [1.3, 0.2, 0.5]]],
    ['another rate, by itself', false, f => f.rate(2), [[0.1, 0, 0.534], [0.63, 0.53, 2.47]]],
    ['another rate, in a Session', true, f => f.rate(2), [[0.1, 0, 0.534], [0.63, 0.56, 2.5]]],
    ['another place, by itself', false, f => f.seek(2.5), [[0.1, 0, 0.538], [0.63, 2.5, 3.47]]],
    ['another place, in a Session', true, f => f.seek(2.5), [[0.1, 0, 0.608], [0.7, 2.5, 3.4]]],
    // What is given with one another is gone over to as one.
    ['another place and rate, by itself', false, f => { void f.seek(1.5); void f.rate(2); }, [[0.1, 0, 0.534], [0.63, 1.5, 3.44]]],
    ['another place and rate, in a Session', true, f => Promise.all([f.seek(1.5), f.rate(2)]), [[0.1, 0, 0.604], [0.7, 1.5, 3.3]]],
    ['another rate and place, in a Session', true, f => Promise.all([f.rate(2), f.seek(1.5)]), [[0.1, 0, 0.604], [0.7, 1.5, 3.3]]],
    ['a place right before the end of its loop, by itself', false, f => { void f.seek(1.49); void f.loop(1, 1.5); }, [[0.1, 0, 0.538], [0.63, 1.49, 1.5], [0.64, 1, 1.5], [1.14, 1, 1.46]]],
  ])('gives way to %s without a gap or an edge, and is where it says it is', async (_, follows, change, expected) => {
    const f = await playing(follows);
    await f.run(0.6); await change(f); await f.run(1.6);
    expect([f.heard(), f.player.seconds]).toEqual([expected, expect.closeTo(expected.at(-1)![2]!, 3)]);
    f.expectSeamless(0.1, 1.6);
  });

  it.each(ways)('returns to a loop that is set just before its end, and not to one that is taken away there, %s', async (_, follows) => {
    const f = await playing(follows, {late: 0});
    await f.run(1.09); await f.loop(0.5, 1);
    await f.run(1.59); await f.loop(); await f.run(2.1);
    expect(f.heard()).toEqual([[0.1, 0, 1], [1.1, 0.5, 1.5]]);
    f.expectSeamless(0.1, 2.1);
  });

  it.each(ways)('is in time again right behind a change that leaves the browser none to get ready, %s', async (_, follows) => {
    const f = await playing(follows);
    await f.run(1.09); await f.loop(0.5, 1); await f.run(2);
    expect(f.heard(1.13)).toEqual([[1.13, 0.53, 1], [1.6, 0.5, 0.9]]);
  });

  it.each(ways)('takes its time over the return of a loop that stays, %s', async (_, follows) => {
    const f = await playing(follows);
    await f.run(0.6); await f.loop(0.5, 1); await f.run(1.09); await f.rate(0.8); await f.run(1.9);
    f.expectSeamless(0.1, 1.9);
  });

  it.each([['by itself', false, 2.373], ['in a Session', true, 2.37]])('goes over to a slower rate before the faster one has reached the end, %s', async (_, follows, end) => {
    const f = await playing(follows, {late: 0});
    await f.run(0.6); await f.rate(2); await f.run(2.33); await f.rate(1); await f.run(2.5);
    f.expectSeamless(0.1, end - 0.0005); expect([f.heard(end + 0.0005), f.ends]).toEqual([[], [4]]);
  });

  it('keeps the moment of a start that was named, and takes along what is chosen before it', async () => {
    const f = await playing(false);
    await f.run(0.05); f.seek(1); f.rate(2); f.loop(0.5, 2); await f.run(1.1);
    expect(f.heard()).toEqual([[0.1, 1, 2], [0.6, 0.5, 1.5]]);
  });

  it.each(ways)('follows a rate that is drawn along, and lets go of the former ones, %s', async (_, follows) => {
    const f = await playing(follows);
    await f.run(0.6);
    for (let step = 1; step <= 10; step++) { await f.rate(1 + step / 20); await f.run(0.6 + step * 0.015); }
    await f.run(0.8); expect(new Set(f.sources.filter(({stopped}) => stopped > f.time()).map(({playbackRate}) => playbackRate.value))).toEqual(new Set([1.5]));
    await f.run(1.2); f.expectSeamless(0.1, 1.2);
    expect(f.mixAt(1.2).place / 8000).toBeCloseTo(f.player.seconds, 3);
  });

  it.each(ways)('goes into, between and out of loops that are shorter than the lead, %s', async (_, follows) => {
    const f = await playing(follows, {late: 0});
    const change = async (until: number, command: () => unknown) => { await f.run(until); expect(f.mixAt(until).place / 8000).toBeCloseTo(f.player.seconds, 3); await command(); };
    await change(0.6, () => f.loop(0.7, 0.71)); await change(1.004, () => f.rate(0.8)); await change(1.2, () => f.loop(0.705, 0.714)); await change(1.4, () => f.loop()); await change(1.8, () => {});
    f.expectSeamless(0.1, 1.8);
  });

  it('sounds the last one alone of the places that are sought quickly in a Session, as a clip does, and by itself all of them in passing', async () => {
    const [follows, alone] = [await playing(true), await playing(false)];
    for (const f of [follows, alone]) {
      await f.run(0.6);
      for (const place of [1, 2, 3]) { await f.seek(place); await f.run(f.time() + 0.015); }
      await f.run(1); f.expectSeamless(0.1, 1);
    }
    expect([follows.heard(), alone.heard()]).toEqual([[[0.1, 0, 0.638], [0.73, 3, 3.27]], [[0.1, 0, 0.538], [0.63, 1, 1.023], [0.645, 2, 2.023], [0.66, 3, 3.34]]]);
  });

  it.each<[string, (f: Playing) => void]>([['a pause', f => f.player.pause()], ['a stop', f => f.player.stop()], ['an edit', f => f.cut(2)]])('is silent at once with %s that comes right behind a change', async (_, command) => {
    const f = await playing(false);
    await f.run(0.6); f.player.seek(2.5); await f.run(0.61); command(f); await f.run(1);
    expect([f.heard(), f.player.playing]).toEqual([[[0.1, 0, 0.51]], false]);
  });

  it.each<[string, (made: ReturnType<typeof context>) => Promise<{errors: string[]}>]>([
    ['with an edit', async made => {
      const f = await joined({seconds: 4, made});
      await f.session.play(); await f.run(0.6);
      f.cut(3); await f.player.waitForDocumentRevision(f.source.getSnapshot());
      return f;
    }],
    ['as it is added', async made => {
      const session = new SessionTransport(made.time, {leadInSeconds: 0.1}); releases.push(() => session.dispose());
      session.register({play() {}, pause() {}, stop() {}, seek() {}, position: 0, running: true}, {axis: 'other', durationSeconds: 9, endPolicy: 'position', attachScheduling: () => ({active: true, release() {}} as never)});
      await session.play(); await made.run(0.6);
      const f = await joined({seconds: 4, made, session}); await vi.advanceTimersByTimeAsync(0);
      return f;
    }],
  ])('comes into a Session that plays %s as soon as the browser lets it, and is in time from there on', async (_, enter) => {
    const made = context({rate: 8000, late: 0.0107}), {errors} = await enter(made);
    await made.run(1.6);
    // The piece that was late would go on beside the next one, up to a chunk later, and be cut off there.
    expect([made.heard(0.6), errors]).toEqual([[[0.611, 0.5, 0.527], [0.63, 0.53, 1.5]], []]);
  });

  it('goes over at once in an offline render, which waits for what it is given', async () => {
    const made = context(), steps: {at: number; go: () => void}[] = [], settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };
    Object.assign(made.ctx, {length: 2 * RATE, suspend: (at: number) => new Promise<void>(go => { steps.push({at, go}); }), startRendering: async () => {
      for (const {at, go} of steps) { made.to(at); go(); await settle(); if (f.player.rate === 1 && at >= 1) { change = at; f.player.setRate(2); } }
      return {};
    }});
    const offline = createOfflineModuleEnvironment({sampleRate: RATE, durationSeconds: 2, create: () => made.ctx as never});
    const f = await joined({seconds: 4, made, player: options => new AudioPlayer(undefined, {moduleContext: new ModuleContext({id: 'offline', audio: offline.environment}), ...options})});
    let change = 0;
    f.lease.release(); await f.player.play(0); await offline.render();
    f.expectSeamless(0, 1.99);
    expect([0.5, change - 0.001, change + 0.05, 1.9].map(time => f.mixAt(time).place / RATE)).toEqual([0.5, change - 0.001, change + 0.1, change + 2 * (1.9 - change)].map(place => expect.closeTo(place, 6)));
  });

  it('lets go of what is on its way out where there is no room for both', async () => {
    const piece = (2400 + 72) * 2 * 4, f = await playing(false, {preparedBytesLimit: 2 * piece});
    await f.run(0.6); f.player.seek(2.5); await f.run(1.6);
    expect([f.mixAt(0.62).level, f.mixAt(0.64), f.mixAt(1.59), f.errors]).toEqual([0, {level: 1, place: expect.closeTo(2.51 * 8000)}, {level: 1, place: expect.closeTo(3.46 * 8000)}, []]);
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
    expect(f.heard()).toEqual([[0.06, 0, 1.188], [0.591, 1.031, 2], [1.56, 0, 0.5]]);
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
