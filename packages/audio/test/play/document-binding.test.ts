import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  createAudioClip, createMemoryAudioAssetStore, createAudioSequence, createAudioPositionMap, readAudioSequenceRange,
  type AudioDocumentSnapshot, type AudioDocumentSource, type AudioPositionStep, type AudioSequence, type AudioAssetSegment,
} from '../../src/core';
import {AudioPlayer, type AudioPlayerOptions} from '../../src/play/headless/audio-player';
import {ModuleAudioEnvironment, ModuleContext, createOfflineModuleEnvironment} from '@webmusic/kernel/module';
import {AudioSequenceEngine} from '../../src/play/headless/sequence-engine';

const node = () => ({connect: vi.fn(), disconnect: vi.fn()});
function context() {
  const buffers: AudioBuffer[] = [];
  const sources: Array<AudioBufferSourceNode & {starts: number[][]}> = [];
  const ctx = {
    state: 'running', currentTime: 0, destination: node(),
    close: vi.fn(async () => {}), resume: vi.fn(async () => {}),
    createGain: vi.fn(() => ({...node(), gain: {value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn()}})),
    createStereoPanner: vi.fn(() => ({...node(), pan: {value: 0}})),
    createAnalyser: vi.fn(() => ({...node(), fftSize: 0, smoothingTimeConstant: 0})),
    createBuffer: vi.fn((numberOfChannels: number, length: number, sampleRate: number) => {
      const channels = Array.from({length: numberOfChannels}, () => new Float32Array(length));
      const buffer = {numberOfChannels, length, sampleRate, duration: length / sampleRate,
        getChannelData: (channel: number) => channels[channel]} as AudioBuffer;
      buffers.push(buffer); return buffer;
    }),
    createBufferSource: vi.fn(() => {
      const starts: number[][] = [];
      const source = {...node(), playbackRate: {value: 1}, starts,
        start: vi.fn((...args: number[]) => { starts.push(args); }), stop: vi.fn(), onended: null, buffer: null} as unknown as AudioBufferSourceNode & {starts: number[][]};
      sources.push(source); return source;
    }),
  } as unknown as AudioContext;
  return {ctx, buffers, sources, advance: (seconds: number) => { Object.defineProperty(ctx, 'currentTime', {value: seconds, configurable: true}); }};
}
function document(length = 1000) {
  const assets = {...createMemoryAudioAssetStore()};
  const initialLease = assets.registerClip(createAudioClip({sampleRate: 1000,
    channelData: [Float32Array.from({length}, (_, index) => index / length)]}), {id: 'asset'});
  const content = createAudioSequence({sampleRate: 1000, channelLayout: ['mono'], segments: [
    {kind: 'asset', id: 'segment', assetId: 'asset', sourceStart: 0, sourceEnd: length, gain: 1, envelope: []},
  ]}, assets);
  let snapshot: AudioDocumentSnapshot = {documentId: 'document', documentRevision: 0, contentId: 'content-0', content, assets, status: 'ready'};
  const listeners = new Set<(snapshot: AudioDocumentSnapshot) => void>();
  const source: AudioDocumentSource = {getSnapshot: () => snapshot,
    subscribe: (notify) => { listeners.add(notify); notify(snapshot); return () => { listeners.delete(notify); }; }};
  const publish = (content: AudioSequence, steps: readonly AudioPositionStep[] = [], status: 'ready' | 'disposed' = 'ready') => {
    const from = snapshot.documentRevision;
    snapshot = {...snapshot, content, contentId: `content-${from + 1}`, documentRevision: from + 1, status,
      change: {origin: 'edit', label: 'Test edit', fromRevision: from, toRevision: from + 1, operations: [], affectedRanges: [],
        positionMap: createAudioPositionMap(snapshot.documentId, from, from + 1, steps)}};
    for (const notify of [...listeners]) notify(snapshot);
    return snapshot;
  };
  return {assets, initialLease, source, publish, content, listeners};
}
/** An audible edit: same length, a different segment gain (metadata-only revisions apply in place). */
const audible = (content: AudioSequence) => createAudioSequence({...content, segments: content.segments.map((segment) =>
  segment.kind === 'asset' ? {...segment, gain: segment.gain === 1 ? 0.5 : 1} : segment)});
const wait = (player: AudioPlayer, source: AudioDocumentSource) => player.waitForDocumentRevision(source.getSnapshot());
/** The second of the document that a source begins with where nothing came before it: it is the value of the sample there. */
const placeOf = (source: ReturnType<typeof context>['sources'][number] | undefined) =>
  source && Math.round(source.buffer!.getChannelData(0)[Math.round((source.starts[0][1] ?? 0) * 1000)] * 1e6) / 1e6;
/** A piece holds its frames, the 64 over which it gives way to the next one, and 8 of silence. */
const pieceFrames = (frames: number) => frames + 72;
afterEach(() => {vi.restoreAllMocks(); vi.useRealTimers();});

describe('document playback application', () => {
  it('applies a grid- or marker-only revision in place, keeps playing and reads beats from the clock', async () => {
    const doc = document(); const {ctx, advance} = context();
    const player = new AudioPlayer(undefined, {audioContext: ctx});
    player.setDocumentSource(doc.source); await wait(player, doc.source);
    expect(player.tempoGrid).toBeUndefined(); expect(player.tempoClock).toBeUndefined();
    await player.play(0);
    expect(player.playing).toBe(true);
    const buffers = (ctx.createBuffer as ReturnType<typeof vi.fn>).mock.calls.length;
    doc.publish(createAudioSequence({...doc.content, beatGrid: {bpm: 120, anchorFrame: 100, beatsPerBar: 4}}));
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect(player.playing).toBe(true);
    expect(player.documentBinding).toMatchObject({status: 'ready', applied: {documentRevision: 1}, positionPolicy: 'preserve-frame'});
    expect(player.source).toMatchObject({kind: 'sequence', documentRevision: 1});
    expect(player.tempoGrid).toEqual({bpm: 120, anchor: 0.1, beatsPerBar: 4});
    advance(0.6);
    expect(player.tempoClock!.beatAt(0.6)).toBeCloseTo(1);
    expect((ctx.createBuffer as ReturnType<typeof vi.fn>).mock.calls.length).toBe(buffers);
    // A timeline change still pauses and re-adopts.
    doc.publish(createAudioSequence({...doc.source.getSnapshot().content, segments: [{...(doc.content.segments[0] as AudioAssetSegment), gain: 0.5}]}));
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect(player.playing).toBe(false);
    expect(player.tempoGrid?.bpm).toBe(120);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('adopts revisions without PCM reads/context and publishes same-transport identities', async () => {
    const doc = document(); const {ctx} = context(); const read = vi.spyOn(doc.assets, 'read');
    const player = new AudioPlayer(undefined, {audioContext: ctx}); const changes = vi.fn();
    player.on('sourcechange', changes); player.setDocumentSource(doc.source);
    expect(player.documentBinding.status).toBe('preparing');
    await expect(player.play()).rejects.toMatchObject({code: 'not-ready'});
    expect((await wait(player, doc.source)).status).toBe('applied');
    const transport = player.transport; const clock = player.clock;
    expect(player.source).toMatchObject({kind: 'sequence', sequence: doc.content, documentRevision: 0});
    expect(player.clip).toBeUndefined();
    doc.publish(createAudioSequence({...doc.content, segments: [{...(doc.content.segments[0] as AudioAssetSegment), gain: 0.5}]}));
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect(player.transport).toBe(transport); expect(player.clock).toBe(clock);
    expect(player.source).toMatchObject({kind: 'sequence', documentRevision: 1});
    expect(changes.mock.calls.at(-1)?.[0]).toMatchObject({kind: 'sequence', documentRevision: 1});
    expect(read).not.toHaveBeenCalled(); expect(ctx.createBuffer).not.toHaveBeenCalled(); expect(ctx.resume).not.toHaveBeenCalled();
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    expect(doc.assets.getStats().leases).toBe(0); expect(doc.listeners.size).toBe(0); expect(ctx.close).not.toHaveBeenCalled();
  });
  it('honors an explicit loop on the first requested document and after preparation begins', async () => {
    const doc = document(); const player = new AudioPlayer(undefined, {loop: true});
    player.setDocumentSource(doc.source); await wait(player, doc.source);
    expect((player.transport as AudioSequenceEngine).loopOption).toBe(true);
    player.setDocumentSource(undefined); player.setDocumentSource(doc.source);
    player.setLoop({start: 0.1, end: 0.5}); await wait(player, doc.source);
    expect((player.transport as AudioSequenceEngine).loopOption).toEqual({start: 0.1, end: 0.5});
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('keeps the configured loop across document replacement, detach and a later clip', async () => {
    const first = document(), second = document(400); const {ctx, sources} = context();
    const player = new AudioPlayer(undefined, {loop: true, audioContext: ctx}); const engine = () => player.transport as AudioSequenceEngine;
    player.setDocumentSource(first.source); await wait(player, first.source); expect(engine().loopOption).toBe(true);
    player.setDocumentSource(second.source); await wait(player, second.source); expect(engine().loopOption).toBe(true);
    player.setLoop({start: 0.1, end: 0.3});
    second.publish(createAudioSequence({...second.content, segments: [{kind: 'silence', id: 'short', length: 200}]}),
      [{type: 'splice', startFrame: 0, deleteCount: 200, insertCount: 0, length: 200}]);
    await wait(player, second.source); expect(engine().loopOption).toEqual({start: 0, end: 0.1});
    player.setDocumentSource(first.source); await wait(player, first.source);
    expect(engine().loopOption).toEqual({start: 0.1, end: 0.3});
    player.setDocumentSource(undefined); player.setClip(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]}));
    await player.play(); expect(sources.at(-1)).toMatchObject({loop: true, loopStart: 0.1, loopEnd: 0.3});
    player.dispose(); first.initialLease.release(); first.assets.dispose(); second.initialLease.release(); second.assets.dispose();
  });
  it('clamps a configured loop to the first applied revision and disables one left empty', async () => {
    const doc = document(); const clamped = new AudioPlayer(undefined, {loop: {start: 0.5, end: 3}});
    clamped.setDocumentSource(doc.source); expect((await wait(clamped, doc.source)).status).toBe('applied');
    expect((clamped.transport as AudioSequenceEngine).loopOption).toEqual({start: 0.5, end: 1});
    const outside = new AudioPlayer(undefined, {loop: {start: 2, end: 3}}); outside.setDocumentSource(doc.source);
    expect((await wait(outside, doc.source)).status).toBe('applied');
    expect(outside.documentBinding.status).toBe('ready'); expect((outside.transport as AudioSequenceEngine).loopOption).toBe(false);
    clamped.dispose(); outside.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('honors a reentrant detach issued while the sequence transport is being selected', async () => {
    const doc = document(); const player = new AudioPlayer(); let detached = false;
    player.on('sourcechange', () => { if (!detached) { detached = true; player.setDocumentSource(undefined); } });
    player.setDocumentSource(doc.source);
    expect(player.documentSource).toBeUndefined(); expect(player.transport).toBeUndefined();
    expect(player.documentBinding.status).toBe('empty'); expect(doc.listeners.size).toBe(0);
    player.setDocumentSource(doc.source); expect((await wait(player, doc.source)).status).toBe('applied');
    expect(player.source).toMatchObject({kind: 'sequence', documentRevision: 0});
    player.dispose(); doc.initialLease.release(); doc.assets.dispose(); expect(doc.assets.getStats().leases).toBe(0);
  });
  it('disables a mapped loop that an edit leaves too short to schedule instead of failing the revision', async () => {
    const doc = document(); const player = new AudioPlayer(undefined, {rate: 4});
    player.setDocumentSource(doc.source); await wait(player, doc.source);
    player.setLoop({start: 0.1, end: 0.5});
    const segment = doc.content.segments[0] as AudioAssetSegment;
    doc.publish(createAudioSequence({...doc.content, segments: [{...segment, sourceEnd: 101}, {...segment, id: 'tail', sourceStart: 500}]}, doc.assets),
      [{type: 'splice', startFrame: 101, deleteCount: 399, insertCount: 0, length: 601}]);
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect((player.transport as AudioSequenceEngine).loopOption).toBe(false);
    expect(() => player.setLoop({start: 0.1, end: 0.101})).toThrow(/scheduled voices/);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('rejects invalid sequence limits on every attachment attempt instead of ignoring a retry', () => {
    const doc = document(); const player = new AudioPlayer(undefined, {chunkFrames: 0});
    expect(() => player.setDocumentSource(doc.source)).toThrow(RangeError);
    expect(() => player.setDocumentSource(doc.source)).toThrow(RangeError);
    expect(player.documentSource).toBeUndefined();
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it.each<[string, AudioPlayerOptions]>([
    ['preservesPitch', {preservesPitch: true}],
    ['pitchSemitones', {engine: 'stretch', pitchSemitones: 5}],
    ['preservesFormants', {engine: 'stretch', preservesFormants: true}],
    ['formantSemitones', {engine: 'stretch', formantSemitones: -2}],
  ])('refuses a document that cannot be played with %s, and takes it once that is off', async (name, options) => {
    const doc = document(); const {ctx} = context();
    const player = new AudioPlayer(undefined, {audioContext: ctx, ...options});
    const errors: unknown[] = []; player.on('error', (error) => errors.push(error));
    expect(() => player.setDocumentSource(doc.source)).toThrow(expect.objectContaining({
      name: 'AudioDocumentApplicationError', code: 'unsupported-option', message: expect.stringContaining(name)}));
    expect(player.documentSource).toBeUndefined(); expect(player.documentBinding.status).toBe('empty');
    expect(player.transport).toBeUndefined(); expect(doc.listeners.size).toBe(0); expect(errors).toEqual([]);
    player.setPreservesPitch(false);
    if (options.engine) { player.setPitchSemitones(0); player.setPreservesFormants(false); player.setFormantSemitones(0); }
    player.setDocumentSource(doc.source);
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect([player.pitchSemitones, player.preservesFormants, player.formantSemitones]).toEqual([0, false, 0]);
    expect(() => player.setPreservesPitch(true)).toThrow(expect.objectContaining({code: 'unsupported-option'}));
    await player.play(); expect(player.playing).toBe(true);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('takes a document whatever an engine does by itself, and options that are left undefined', async () => {
    const doc = document(); const {ctx} = context();
    for (const options of [{engine: 'stretch'}, {engine: 'media'}, {engine: 'stretch', preservesPitch: undefined, pitchSemitones: 0}] as const) {
      const player = new AudioPlayer(undefined, {audioContext: ctx, ...options});
      player.setDocumentSource(doc.source);
      expect((await wait(player, doc.source)).status).toBe('applied');
      player.dispose();
    }
    doc.initialLease.release(); doc.assets.dispose();
  });
  it('keeps the configured loop when an edit supersedes the first request before adoption', async () => {
    const doc = document(); const player = new AudioPlayer(undefined, {loop: true});
    player.setDocumentSource(doc.source);
    doc.publish(createAudioSequence({...doc.content, segments: [{...(doc.content.segments[0] as AudioAssetSegment), gain: 0.5}]}));
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect((player.transport as AudioSequenceEngine).loopOption).toBe(true);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('does not reinstall a request superseded inside a borrowed asset retain callback', async () => {
    const first = document(); const second = document();
    // Distinct document identity makes accidental old-root publication visible.
    const source: AudioDocumentSource = {getSnapshot: () => ({...second.source.getSnapshot(), documentId: 'second'}),
      subscribe: (notify) => second.source.subscribe((snapshot) => notify({...snapshot, documentId: 'second'}))};
    const player = new AudioPlayer(); const retain = first.assets.retain; let replaced = false;
    first.assets.retain = (ids) => {const lease = retain(ids); if (!replaced) {replaced = true; player.setDocumentSource(source);} return lease;};
    player.setDocumentSource(first.source); await wait(player, source);
    expect(player.documentSource).toBe(source); expect(player.source).toMatchObject({kind: 'sequence', documentId: 'second'});
    expect(first.assets.getStats().leases).toBe(1); player.dispose();
    first.initialLease.release(); first.assets.dispose(); second.initialLease.release(); second.assets.dispose();
  });
  it('preserves a new attachment selected while a disposed source retires its pending attempt', async () => {
    const first = document(), second = document();
    const source: AudioDocumentSource = {getSnapshot: () => ({...second.source.getSnapshot(), documentId: 'second'}),
      subscribe: (notify) => second.source.subscribe((snapshot) => notify({...snapshot, documentId: 'second'}))};
    const player = new AudioPlayer(), retain = first.assets.retain;
    let switched = false;
    first.assets.retain = (ids) => {
      const lease = retain(ids);
      return {assetIds: lease.assetIds, get released() {return lease.released;}, release() {
        lease.release();
        if (!switched) {switched = true; player.setDocumentSource(source);}
      }};
    };
    player.setDocumentSource(first.source); const obsolete = wait(player, first.source);
    first.publish(first.content, [], 'disposed');
    expect((await obsolete).status).toBe('superseded');
    const applied = await wait(player, source);
    expect(applied.status).toBe('applied'); expect(player.documentSource).toBe(source);
    expect(player.source).toMatchObject({kind: 'sequence', documentId: 'second', documentRevision: 0});
    expect(player.documentBinding).toMatchObject({status: 'ready', requested: {documentId: 'second', documentRevision: 0}});
    expect(await wait(player, source)).toBe(applied);
    player.seek(.5); expect((await player.retryDocumentApplication()).status).toBe('applied'); expect(player.seconds).toBe(.5);
    player.dispose(); first.initialLease.release(); second.initialLease.release(); first.assets.dispose(); second.assets.dispose();
    expect(first.assets.getStats().leases).toBe(0); expect(second.assets.getStats().leases).toBe(0);
  });
  it('maps skipped deletions and keeps a collapsed anchor left-affine on undo', async () => {
    const doc = document(); const player = new AudioPlayer(); player.setDocumentSource(doc.source); await wait(player, doc.source);
    player.seek(0.5); player.setLoop({start: 0.45, end: 0.55});
    const short = createAudioSequence({...doc.content, segments: [{kind: 'silence', id: 'short', length: 800}]});
    doc.publish(short, [{type: 'splice', startFrame: 400, deleteCount: 200, insertCount: 0, length: 800}]);
    const obsolete = wait(player, doc.source);
    doc.publish(short, []);
    expect((await obsolete).status).toBe('superseded'); await wait(player, doc.source);
    expect(player.seconds).toBe(0.4); expect((player.transport as AudioSequenceEngine).loopOption).toBe(false);
    doc.publish(doc.content, [{type: 'splice', startFrame: 400, deleteCount: 0, insertCount: 200, length: 1000}]);
    await wait(player, doc.source); expect(player.seconds).toBe(0.4);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('honors stop then seek and settings during preparation, and remains paused', async () => {
    const doc = document(); const {ctx} = context(); const player = new AudioPlayer(undefined, {audioContext: ctx});
    player.setDocumentSource(doc.source); await wait(player, doc.source); player.seek(0.5);
    const longer = createAudioSequence({...doc.content, segments: [{kind: 'silence', id: 'long', length: 1200}]});
    doc.publish(longer, [{type: 'splice', startFrame: 0, deleteCount: 0, insertCount: 200, length: 1200}]);
    player.stop(); player.seek(0.7); player.setRate(2); player.setVolume(0.4); player.setPan(0.3); player.setLoop({start: 0.2, end: 0.8});
    await wait(player, doc.source); expect(player.seconds).toBe(0.9); expect(player.playing).toBe(false);
    expect(player.rate).toBe(2); expect((player.transport as AudioSequenceEngine).loopOption).toEqual({start: 0.4, end: 1});
    doc.publish(longer, []); player.stop(); await wait(player, doc.source); expect(player.seconds).toBe(0);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('keeps failed attempts terminal, gates stale play and retries without undoing content', async () => {
    const doc = document(); const player = new AudioPlayer(); player.setDocumentSource(doc.source); await wait(player, doc.source);
    const retain = vi.spyOn(doc.assets, 'retain'); retain.mockImplementationOnce(() => { throw new Error('lease failure'); });
    doc.publish(audible(doc.content)); const failed = await wait(player, doc.source);
    expect(failed.status).toBe('failed'); expect(player.source).toMatchObject({documentRevision: 0});
    await expect(player.play()).rejects.toMatchObject({code: 'not-ready'});
    player.setDocumentSource(doc.source); expect(await wait(player, doc.source)).toBe(failed);
    expect((await player.retryDocumentApplication()).status).toBe('applied');
    expect(player.source).toMatchObject({documentRevision: 1});
    expect((await player.waitForDocumentRevision({documentId: 'document', documentRevision: 5})).status).toBe('failed');
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('reports retired lease cleanup errors without failing an adopted document revision', async () => {
    const doc = document(); const retain = doc.assets.retain; let fail = false;
    doc.assets.retain = (ids) => {
      const lease = retain(ids);
      return {...lease, release() {lease.release(); if (fail) throw new Error('retired lease cleanup');}};
    };
    const player = new AudioPlayer(); const errors = vi.fn(); player.on('error', errors);
    player.on('error', () => {throw new Error('observer failure');});
    player.setDocumentSource(doc.source); await wait(player, doc.source);
    fail = true; doc.publish(audible(doc.content));
    expect((await wait(player, doc.source)).status).toBe('applied');
    expect(player.documentBinding.status).toBe('ready');
    expect(player.source).toMatchObject({kind: 'sequence', documentRevision: 1});
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({message: 'retired lease cleanup'}));
    fail = false; player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    expect(doc.assets.getStats().leases).toBe(0);
  });
  it('detaches owned sequence resources and supersedes pending work without disposing borrowed data', async () => {
    const doc = document(); const {ctx, sources} = context(); const player = new AudioPlayer(undefined, {audioContext: ctx});
    player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
    expect(sources.length).toBeGreaterThan(0); doc.publish(audible(doc.content)); const pending = wait(player, doc.source);
    player.setDocumentSource(undefined); expect((await pending).status).toBe('superseded');
    expect(player.source.kind).toBe('empty'); expect(sources[0].stop).toHaveBeenLastCalledWith(); expect(doc.listeners.size).toBe(0);
    expect(doc.assets.getStats().leases).toBe(1); expect(ctx.close).not.toHaveBeenCalled(); player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('rejects independent sources atomically and cancels a pending resume on edit', async () => {
    const doc = document(); const {ctx, sources} = context(); Object.defineProperty(ctx, 'state', {value: 'suspended'});
    let resume!: () => void; vi.mocked(ctx.resume).mockImplementation(() => new Promise<void>((resolve) => {resume = resolve;}));
    const player = new AudioPlayer(undefined, {audioContext: ctx}); player.setDocumentSource(doc.source); await wait(player, doc.source);
    expect(() => player.setClip(createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1)]}))).toThrow(/conflicts/);
    const playing = player.play(); doc.publish(audible(doc.content)); resume(); await playing; await wait(player, doc.source);
    expect(sources.length).toBe(0); expect(player.playing).toBe(false); player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('treats a zero-length ready sequence as available and a disposed source as unavailable', async () => {
    const doc = document(); const player = new AudioPlayer();
    doc.publish(createAudioSequence({sampleRate: 1000, channelLayout: ['mono']}));
    player.setDocumentSource(doc.source); expect(player.durationSeconds).toBeNull();
    await wait(player, doc.source); await player.play();
    expect(player.source.kind).toBe('sequence'); expect([player.duration, player.durationSeconds]).toEqual([0, 0]); expect(player.documentBinding.status).toBe('ready');
    doc.publish(doc.source.getSnapshot().content, [], 'disposed');
    await expect(player.play()).rejects.toMatchObject({code: 'not-ready'}); player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
});

describe('bounded sequence scheduling', () => {
  it('schedules gain/envelope/silence PCM matching sequence reads, loops and releases pinned buffers', async () => {
    vi.useFakeTimers(); const doc = document(); const {ctx, sources, buffers, advance} = context();
    const content = createAudioSequence({...doc.content, segments: [
      {...(doc.content.segments[0] as AudioAssetSegment), sourceStart: 100, sourceEnd: 300, gain: 0.5, envelope: [{frame: 0, gain: 0}, {frame: 200, gain: 1}]},
      {kind: 'silence', id: 'silence', length: 100},
    ]});
    const limit = 3 * pieceFrames(100) * 4, engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100, preparedBytesLimit: limit, volume: 0.3, pan: 0.2});
    engine.adopt(content, doc.assets, 0, {start: 0.1, end: 0.3}); await engine.play(0);
    advance(0.15); vi.advanceTimersByTime(25);
    const [first, second, third] = buffers.map((buffer) => buffer.getChannelData(0)), whole = new Float32Array(300);
    readAudioSequenceRange(content, doc.assets, 0, [whole]);
    expect(first.subarray(0, 100)).toEqual(whole.subarray(0, 100)); expect(second.subarray(64, 100)).toEqual(whole.subarray(164, 200));
    // Two pieces give what the document has there while the one gives way to the other, also where the loop returns.
    for (let frame = 0; frame < 64; frame++) {
      expect(first[100 + frame] + second[frame]).toBeCloseTo(whole[100 + frame], 6);
      expect(third[100 + frame] + second[frame]).toBeCloseTo(whole[100 + frame], 6);
    }
    expect(third.subarray(0, 100).every((value) => value === 0)).toBe(true);
    expect(sources).toHaveLength(4); sources.forEach((source, index) => expect(source.starts[0][0]).toBeCloseTo(index / 10));
    expect(sources[3].buffer).toBe(sources[1].buffer); expect(engine.preparedBytes).toBe(limit);
    advance(0.35); expect(engine.seconds).toBeCloseTo(0.15); engine.pause(); expect(vi.getTimerCount()).toBe(0);
    engine.dispose(); expect(engine.preparedBytes).toBe(0); expect(ctx.close).not.toHaveBeenCalled(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('bounds long-input reads and total active/inactive chunk allocation', async () => {
    vi.useFakeTimers(); const {ctx, advance, buffers} = context(); let leases = 0;
    const reader = {getDescriptor: () => ({id: 'large', length: 10_000_000, byteLength: 40_000_000, sampleRate: 1000, channelLayout: ['mono']}),
      read: vi.fn((_id: string, _start: number, channels: readonly Float32Array[]) => {channels[0].fill(0.25);}),
      getReferenceCount: () => leases,
      retain: (assetIds: readonly string[]) => {leases++; let released = false; return {assetIds, get released() {return released;}, release() {if (!released) {released = true; leases--;}}};}};
    const content = createAudioSequence({sampleRate: 1000, channelLayout: ['mono'], segments: [
      {kind: 'asset', id: 'large', assetId: 'large', sourceStart: 0, sourceEnd: 10_000_000, gain: 1, envelope: []},
    ]}, reader);
    const limit = 4 * pieceFrames(100) * 4, engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100, preparedBytesLimit: limit});
    engine.adopt(content, reader, 0, false); expect(reader.read).not.toHaveBeenCalled(); await engine.play();
    for (let index = 1; index < 15; index++) {advance(index * 0.1); vi.advanceTimersByTime(25);}
    expect(engine.preparedBytes).toBeLessThanOrEqual(limit); expect(buffers.every((buffer) => buffer.length <= pieceFrames(100))).toBe(true);
    expect(reader.read.mock.calls.every((call) => call[2][0].length <= pieceFrames(100))).toBe(true); engine.dispose(); expect(leases).toBe(0);
  });
  it('settles a seek to the unlooped end and emits end until an explicit play rewinds', async () => {
    const doc = document(); const {ctx, sources} = context(); const player = new AudioPlayer(undefined, {audioContext: ctx});
    player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
    const ended = vi.fn(); player.on('end', ended); const started = sources.length;
    player.seek(player.duration);
    expect(player.playing).toBe(false); expect(player.seconds).toBe(1); expect(ended).toHaveBeenCalledOnce();
    expect(sources).toHaveLength(started); expect(sources[0].stop).toHaveBeenLastCalledWith();
    await player.play(0); expect(player.playing).toBe(true);
    expect(sources).toHaveLength(started + 1); expect([sources.at(-1)!.starts[0][0], placeOf(sources.at(-1))]).toEqual([0, 0]);
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('gives its first piece time to come, so that the second one meets it', async () => {
    const doc = document(); const {ctx, sources, advance} = context(); advance(2);
    const engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100}); engine.adopt(doc.content, doc.assets, 0, false);
    // Browsers begin a source that is given for this very moment up to some 16 ms late, and the next one in time.
    await engine.play();
    expect(sources.slice(0, 2).map(({starts}) => starts[0][0])).toEqual([expect.closeTo(2.03, 9), expect.closeTo(2.13, 9)]);
    expect([engine.playing, engine.seconds]).toEqual([true, 0]);
    advance(2.53); expect(engine.seconds).toBeCloseTo(0.5, 9);
    // A moment that was asked for is kept, and one that has passed is now.
    for (const [asked, begins] of [[2.54, 2.54], [1, 2.53]]) {
      engine.stop(); const before = sources.length;
      await engine.play(asked); expect([sources[before].starts[0][0], placeOf(sources[before])]).toEqual([begins, 0]);
    }
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  describe('whose start waits for its context', () => {
    /** A context that runs once the browser lets it. */
    const held = () => {
      const made = context(); let go!: () => void;
      const hold = () => { Object.assign(made.ctx, {state: 'suspended', resume: () => new Promise<void>(resolve => { go = () => { Object.assign(made.ctx, {state: 'running'}); resolve(); }; })}); };
      hold();
      return {...made, hold, run: async () => { go(); await Promise.resolve(); await Promise.resolve(); }};
    };
    it.each<[string, (player: AudioPlayer) => void, [playing: boolean, from: number | undefined, rate: number | undefined, seconds: number]]>([
      ['its rate is changed', player => { player.setRate(2); }, [true, 0, 2, 0.5]],
      ['another place is chosen', player => { player.seek(0.4); }, [true, 0.4, 1, 0.65]],
      ['a loop is set', player => { player.setLoop({start: 0, end: 0.2}); }, [true, 0, 1, 0.05]],
      ['it is paused', player => { player.pause(); }, [false, undefined, undefined, 0]],
      ['it is stopped', player => { player.stop(); }, [false, undefined, undefined, 0]],
    ])('starts as it was asked to, or not at all, when %s meanwhile', async (_, command, expected) => {
      const doc = document(), {ctx, sources, advance, run} = held(), player = new AudioPlayer(undefined, {audioContext: ctx});
      player.setDocumentSource(doc.source); await wait(player, doc.source);
      const started = player.play(0); command(player); expect(player.playing).toBe(false);
      await run(); await started; advance(0.25);
      expect([player.playing, placeOf(sources[0]), sources[0]?.playbackRate.value, Math.round(player.seconds * 1e6) / 1e6]).toEqual(expected);
      player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    });
    it('goes on from the last place that was chosen while the browser held its context up', async () => {
      const doc = document(), {ctx, sources, advance, hold, run} = held(), player = new AudioPlayer(undefined, {audioContext: ctx});
      player.setDocumentSource(doc.source); await wait(player, doc.source);
      void player.play(0); await run(); advance(0.1); hold(); const before = sources.length;
      player.setRate(2); player.seek(0.3); player.seek(0.7);
      await run();
      expect(sources.slice(before).map(source => [placeOf(source), source.playbackRate.value])).toEqual([[0.7, 2]]);
      player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    });
  });
  it('starts an ended document over at 0 when a loop has been set since', async () => {
    const doc = document(); const {ctx, sources, advance} = context();
    const engine = new AudioSequenceEngine(() => ctx); engine.adopt(doc.content, doc.assets, 0, false);
    engine.seek(1); engine.setLoop({start: 0.5, end: 1});
    await engine.play(0); expect([sources[0].starts[0][0], placeOf(sources[0])]).toEqual([0, 0]);
    // A pause inside the loop is not the end: it goes on there.
    advance(1.2); expect(engine.seconds).toBeCloseTo(0.7); engine.pause();
    const started = sources.length; await engine.play();
    expect(placeOf(sources[started])).toBe(0.7);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it.each(['rate', 'loop'] as const)('ends once when a %s change comes after the last sample, instead of starting over', async (setting) => {
    vi.useFakeTimers(); const doc = document(); const {ctx, sources, advance} = context();
    const engine = new AudioSequenceEngine(() => ctx); engine.adopt(doc.content, doc.assets, 0, false);
    const ended = vi.fn(); engine.onEnd(ended);
    await engine.play(0); const started = sources.length;
    advance(1.01); // The next lookahead tick, which would report the end, is still due.
    if (setting === 'rate') engine.setRate(2); else engine.setLoop(false);
    await vi.advanceTimersByTimeAsync(50);
    expect([engine.playing, engine.seconds]).toEqual([false, 1]);
    expect(ended).toHaveBeenCalledOnce(); expect(sources).toHaveLength(started);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it.each(['pause', 'stop'] as const)('tells the end that a %s finds before its own tick does, once', async (command) => {
    const doc = document(); const {ctx, advance} = context(); const player = new AudioPlayer(undefined, {audioContext: ctx});
    player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
    expect(player.durationSeconds).toBe(1);
    const ended = vi.fn(); player.on('end', ended);
    advance(0.5); player[command](); await Promise.resolve();
    expect(ended).not.toHaveBeenCalled();
    await player.play(); advance(3); player[command]();
    expect(player.playing).toBe(false);
    await Promise.resolve(); player.pause(); await Promise.resolve();
    expect(ended).toHaveBeenCalledOnce();
    player.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('schedules a module-scope document on the scope tick source, not a wall-clock interval', async () => {
    vi.useFakeTimers();
    const doc = document(); const {ctx, sources, advance} = context();
    let tick: (() => void) | undefined;
    const ticks = {start: vi.fn((next: () => void) => { tick = next; }), stop: vi.fn(() => { tick = undefined; }),
      get running() { return !!tick; }, workerBacked: false, dispose: vi.fn()};
    const createTickSource = vi.fn(() => ticks);
    const moduleContext = new ModuleContext({id: 'scope', audio: new ModuleAudioEnvironment({context: ctx, createTickSource})});
    // Small chunks so lookahead needs more than one window.
    const player = new AudioPlayer(undefined, {moduleContext, chunkFrames: 100} as never);
    player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
    expect(createTickSource).toHaveBeenCalledWith(25);
    const scheduled = sources.length;
    // Only the scope's ticks advance lookahead (an offline render ticks in rendered time).
    advance(0.5); vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(scheduled);
    tick!();
    expect(sources.length).toBeGreaterThan(scheduled);
    player.pause(); expect(ticks.stop).toHaveBeenCalled();
    player.dispose(); expect(ticks.dispose).toHaveBeenCalled();
    doc.initialLease.release(); doc.assets.dispose();
  });
  describe('in an offline render', () => {
    /** The render of a context that stands still at each step it was asked for, or never. */
    const render = (made: ReturnType<typeof context>, durationSeconds: number, stops = true) => {
      const steps: {at: number; go: () => void}[] = [];
      Object.assign(made.ctx, {sampleRate: 1000, length: durationSeconds * 1000, ...(stops && {suspend: (at: number) => new Promise<void>(go => { steps.push({at, go}); })}),
        startRendering: async () => { for (const {at, go} of steps) { made.advance(at); go(); await Promise.resolve(); await Promise.resolve(); } return {}; }});
      return createOfflineModuleEnvironment({sampleRate: 1000, durationSeconds, create: () => made.ctx as never});
    };
    const starts = (sources: readonly {starts: number[][]}[]) => sources.map(source => source.starts[0]![0]!);

    it.each(['a module scope', 'the context alone'] as const)('is scheduled to its end by the rendered time, given %s', async (given) => {
      vi.useFakeTimers();
      const doc = document(), made = context(), offline = render(made, 3);
      const player = new AudioPlayer(undefined, {chunkFrames: 100, loop: true,
        ...(given === 'a module scope' ? {moduleContext: new ModuleContext({id: 'offline', audio: offline.environment})} : {audioContext: offline.context as unknown as AudioContext})} as never);
      player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
      expect(made.sources.length).toBeLessThan(5);
      await offline.render();
      expect(starts(made.sources).at(-1)).toBeGreaterThanOrEqual(2.9);
      starts(made.sources).forEach((time, index) => expect(time).toBeCloseTo(index / 10, 6));
      player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    });

    it('is scheduled whole before the start where the browser cannot stop the render, whatever a lookahead may hold', async () => {
      // 3000 chunks and 12 kB of samples: more voices and more memory than one lookahead is allowed.
      const doc = document(3000), made = context(), offline = render(made, 3, false);
      const player = new AudioPlayer(undefined, {moduleContext: new ModuleContext({id: 'offline', audio: offline.environment}), chunkFrames: 1, preparedBytesLimit: 4000} as never);
      player.setDocumentSource(doc.source); await wait(player, doc.source); await player.play();
      await offline.render();
      expect(made.sources).toHaveLength(3000);
      expect(starts(made.sources).at(-1)).toBeCloseTo(2.999, 6);
      player.dispose(); doc.initialLease.release(); doc.assets.dispose();
    });
  });
  it('counts chunk pieces of a loop straddling a boundary before scheduling voices', async () => {
    const doc = document(); const {ctx, sources} = context();
    const engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100, rate: 4});
    engine.adopt(doc.content, doc.assets, 0, false);
    // Two frames crossing frame 100 need two voices per pass: 800 voices in one 200 ms lookahead at rate 4.
    expect(() => engine.setLoop({start: 0.099, end: 0.101})).toThrow(/per lookahead window/);
    expect(engine.loopOption).toBe(false);
    engine.setLoop({start: 0.098, end: 0.1}); await engine.play(0);
    expect(engine.playing).toBe(true); expect(sources.length).toBeGreaterThan(300); expect(sources.length).toBeLessThanOrEqual(512);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('rejects pathological loop voice counts and unsupported pitch preservation', () => {
    const doc = document(); const {ctx} = context(); const engine = new AudioSequenceEngine(() => ctx);
    const content = createAudioSequence({sampleRate: 48000, channelLayout: ['mono'], segments: [{kind: 'silence', id: 'dense', length: 48000}]});
    engine.adopt(content, doc.assets, 0, false);
    expect(() => engine.setLoop({start: 0, end: 1 / 48000})).toThrow(/512 scheduled voices/);
    expect(engine.loopOption).toBe(false); expect(ctx.createBufferSource).not.toHaveBeenCalled();
    expect(() => engine.setPreservesPitch(true)).toThrow(/preservesPitch/);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('uses one frame-quantized loop for scheduling and the observed timeline', async () => {
    const doc = document(); const {ctx, sources, advance} = context();
    const engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100});
    engine.adopt(doc.content, doc.assets, 0, {start: 0, end: 0.01001});
    expect(engine.loopOption).toEqual({start: 0, end: 0.01});
    await engine.play(0);
    expect(sources.length).toBeGreaterThan(19);
    sources.forEach((source, index) => expect(source.starts[0][0]).toBeCloseTo(index * 0.01, 10));
    advance(100.005); expect(engine.seconds).toBeCloseTo(0.005, 10);
    engine.pause(); engine.setLoop({start: 0.0201, end: 0.0304});
    expect(engine.loopOption).toEqual({start: 0.02, end: 0.03});
    expect(() => engine.setLoop({start: 0.0201, end: 0.0204})).toThrow(/one output frame/);
    expect(engine.loopOption).toEqual({start: 0.02, end: 0.03});
    expect(() => engine.adopt(doc.content, doc.assets, 0, {start: 0, end: 0.0001})).toThrow(/one output frame/);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('releases the abandoned chunk reservation when a PCM read pauses playback', async () => {
    const doc = document(); const {ctx, sources} = context(); const originalRead = doc.assets.read;
    const limit = 2 * pieceFrames(100) * 4, engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100, preparedBytesLimit: limit});
    engine.adopt(doc.content, doc.assets, 0, false);
    doc.assets.read = (...args) => {engine.pause(); originalRead(...args);};
    await engine.play();
    expect(engine.preparedBytes).toBe(0); expect(sources).toHaveLength(0);
    expect(doc.assets.getStats().leases).toBe(2);
    doc.assets.read = originalRead; await engine.play();
    expect(engine.preparedBytes).toBe(limit); expect(sources).toHaveLength(2);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('disconnects the complete graph when the terminal asset lease release throws', async () => {
    const doc = document(); const {ctx, sources} = context(); const retain = doc.assets.retain; let fail = false;
    doc.assets.retain = (ids) => {
      const lease = retain(ids);
      return {...lease, release() {lease.release(); if (fail) throw new Error('lease cleanup');}};
    };
    const engine = new AudioSequenceEngine(() => ctx);
    engine.adopt(doc.content, doc.assets, 0, false); await engine.play(); fail = true;
    expect(() => engine.dispose()).toThrow('lease cleanup');
    expect(sources[0].stop).toHaveBeenLastCalledWith(); expect(sources[0].disconnect).toHaveBeenCalled();
    for (const create of [ctx.createGain, ctx.createStereoPanner, ctx.createAnalyser]) {
      expect(vi.mocked(create).mock.results[0].value.disconnect).toHaveBeenCalled();
    }
    expect(engine.analyser).toBeUndefined(); expect(engine.sequence).toBeUndefined(); expect(engine.preparedBytes).toBe(0);
    expect(() => engine.dispose()).not.toThrow(); expect(doc.assets.getStats().leases).toBe(1);
    doc.initialLease.release(); doc.assets.dispose();
  });
  it('discards a stale PCM read and preserves leases through reentrant disposal', async () => {
    const doc = document(); const {ctx, sources} = context(); const originalRead = doc.assets.read;
    const engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100});
    engine.adopt(doc.content, doc.assets, 0, false);
    doc.assets.read = (...args) => {
      engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
      expect(doc.assets.getStats().leases).toBe(1); // the in-progress read owns its lease
      originalRead(...args);
    };
    await engine.play(); expect(sources).toHaveLength(0); expect(engine.preparedBytes).toBe(0);
    expect(doc.assets.getStats().leases).toBe(0);
  });
  it('retains the newest revision after an asset read reentrantly adopts content', async () => {
    const doc = document(); const {ctx, sources} = context(); const originalRead = doc.assets.read;
    const engine = new AudioSequenceEngine(() => ctx, {chunkFrames: 100});
    engine.adopt(doc.content, doc.assets, 0, false);
    const next = createAudioSequence({sampleRate: 1000, channelLayout: ['mono'], segments: [{kind: 'silence', id: 'next', length: 500}]});
    doc.assets.read = (...args) => {engine.adopt(next, doc.assets, 0.2, false); originalRead(...args);};
    await engine.play(); expect(engine.sequence).toBe(next); expect(engine.seconds).toBe(0.2);
    expect(engine.preparedBytes).toBe(0); expect(sources).toHaveLength(0);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('releases a partial graph on construction failure and announces its lazy tap', async () => {
    const doc = document(); const {ctx} = context(); const engine = new AudioSequenceEngine(() => ctx);
    engine.adopt(doc.content, doc.assets, 0, false);
    vi.mocked(ctx.createStereoPanner).mockImplementationOnce(() => {throw new Error('graph failure');});
    await expect(engine.play()).rejects.toThrow('graph failure');
    expect(vi.mocked(ctx.createGain).mock.results[0].value.disconnect).toHaveBeenCalled();
    const loaded = vi.fn(); engine.onLoad(loaded); engine.preload();
    expect(loaded).toHaveBeenCalledOnce(); expect(engine.analyser).toBeDefined();
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
  it('fails preparation before allocating when one chunk exceeds the declared budget', () => {
    const doc = document(); const {ctx} = context(); const engine = new AudioSequenceEngine(() => ctx, {preparedBytesLimit: 4});
    expect(() => engine.adopt(doc.content, doc.assets, 0, false)).toThrow(/preparedBytesLimit/);
    expect(ctx.createBuffer).not.toHaveBeenCalled(); expect(doc.assets.getStats().leases).toBe(1);
    engine.dispose(); doc.initialLease.release(); doc.assets.dispose();
  });
});
