import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTransport} from '../src/session';
import {TransportClock} from '../src/transport';
import {createConnectionLease} from '../src/module/lease';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return {promise, resolve, reject};
}

function world() {
  let time = 0;
  const now = () => time;
  const session = new SessionTransport(now, {leadInSeconds: 0.05, driftCheckIntervalMs: 0,
    tick: {createWorker: () => null}});
  const leaf = () => {
    const clock = new TransportClock(now);
    const transport = {
      clock,
      play: vi.fn((when = now()) => { clock.startAt(when, clock.positionAt(now())); }),
      pause: vi.fn(() => clock.pause(now())),
      stop: vi.fn(() => { clock.pause(now()); clock.seekTo(0, now()); }),
      seek: vi.fn((position: number) => clock.seekTo(position, now())),
      setRate: vi.fn((rate: number) => clock.setRate(rate, now())),
      dispose: vi.fn(),
      get position() { return clock.positionAt(now()); },
      get running() { return !clock.paused; },
    };
    return transport;
  };
  return {now, session, leaf, advance: (seconds: number) => { time += seconds; }};
}

describe('source-free SessionTransport', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('conducts without a fabricated source, engine or audio context', async () => {
    const w = world();
    expect(w.session.snapshot).toMatchObject({axis: 'session-seconds', durationSeconds: null,
      participantCount: 0, paused: true, ended: false});
    expect(await w.session.play()).toMatchObject({status: 'committed', command: {type: 'play'}});
    w.advance(1.05);
    expect(w.session.position).toBeCloseTo(1);
    await w.session.pause();
    w.advance(2);
    expect(w.session.position).toBeCloseTo(1);
    w.session.dispose();
  });

  it('keeps discovery resource-free and anchors only after explicit preparation', async () => {
    const w = world();
    const pending = deferred();
    const prepare = vi.fn(() => pending.promise);
    const first = w.leaf();
    const second = w.leaf();
    w.session.register(first, {axis: 'clip-seconds', durationSeconds: 12, prepare});
    w.session.register(second, {axis: 'score-nominal-seconds', durationSeconds: 20});
    expect(prepare).not.toHaveBeenCalled();
    const playing = w.session.play();
    expect(prepare).toHaveBeenCalledOnce();
    expect(first.play).not.toHaveBeenCalled();
    w.advance(7);
    pending.resolve();
    await playing;
    expect(w.session.clock.state.originTime).toBeCloseTo(7.05);
    expect(first.play).toHaveBeenCalledWith(7.05);
    expect(second.play).toHaveBeenCalledWith(7.05);
    w.session.dispose();
  });

  it('maps seconds and rates explicitly and reports the mapped finite extent', async () => {
    const w = world();
    const leaf = w.leaf();
    w.session.register(leaf, {axis: 'score-nominal-seconds', durationSeconds: 22,
      offsetSeconds: 2, positionScale: 2});
    expect(w.session.snapshot.durationSeconds).toBe(10);
    await w.session.seek(3);
    await w.session.setRate(1.5);
    await w.session.play();
    expect(leaf.position).toBe(8);
    expect(leaf.clock.rate).toBe(3);
    w.advance(2.05);
    expect(w.session.position).toBeCloseTo(6);
    expect(leaf.position).toBeCloseTo(14);
    w.session.dispose();
  });

  it('rejects duplicate engines even through different adapters and stale releases are harmless', async () => {
    const w = world();
    const engine = {};
    const leaf = w.leaf();
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10, identity: engine});
    expect(() => w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 10, identity: engine})).toThrow(/lease/);
    await lease.ready;
    lease.release();
    await lease.settled;
    const replacement = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10, identity: engine});
    await replacement.ready;
    const pauses = leaf.pause.mock.calls.length;
    lease.release();
    expect(replacement.active).toBe(true);
    expect(leaf.pause).toHaveBeenCalledTimes(pauses);
    w.session.dispose();
  });

  it('removes one running member without disturbing peers or disposing borrowed engines', async () => {
    const w = world();
    const first = w.leaf();
    const second = w.leaf();
    const lease = w.session.register(first, {axis: 'clip-seconds', durationSeconds: 10});
    w.session.register(second, {axis: 'clip-seconds', durationSeconds: 10});
    await w.session.play();
    const peerPauses = second.pause.mock.calls.length;
    lease.release();
    await lease.settled;
    expect(first.running).toBe(false);
    expect(second.running).toBe(true);
    expect(second.pause).toHaveBeenCalledTimes(peerPauses);
    expect(w.session.snapshot.participantCount).toBe(1);
    w.session.dispose();
    expect(second.running).toBe(false);
    expect(first.dispose).not.toHaveBeenCalled();
    expect(second.dispose).not.toHaveBeenCalled();
  });

  it('quarantines an engine until a released pending start is cancelled', async () => {
    const w = world();
    const original = w.leaf();
    const pending = deferred();
    const leaf = {...original, play: vi.fn(async (when?: number) => {
      await pending.promise;
      original.play(when);
    })};
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10, identity: original});
    const playing = w.session.play();
    await vi.advanceTimersByTimeAsync(0);
    expect(leaf.play).toHaveBeenCalledOnce();
    lease.release();
    expect(() => w.session.register(original, {axis: 'clip-seconds', durationSeconds: 10})).toThrow(/settling/);
    pending.resolve();
    await lease.settled;
    await playing;
    expect(original.running).toBe(false);
    const next = w.session.register(original, {axis: 'clip-seconds', durationSeconds: 10});
    await next.ready;
    expect(next.active).toBe(true);
    w.session.dispose();
  });

  it('leaving during preparation unblocks the remaining session but waits to release identity', async () => {
    const w = world();
    const leaf = w.leaf();
    const pending = deferred();
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10,
      prepare: () => pending.promise});
    const playing = w.session.play();
    lease.release();
    await playing;
    expect(w.session.snapshot).toMatchObject({paused: false, participantCount: 0});
    expect(() => w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10})).toThrow(/settling/);
    pending.resolve();
    await lease.settled;
    expect(leaf.play).not.toHaveBeenCalled();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10});
    w.session.dispose();
  });

  it('lets a participant refuse a start before anything is prepared, while a preload does not ask', async () => {
    const w = world();
    const leaf = w.leaf(), other = w.leaf();
    let startable = false;
    const prepare = vi.fn(async () => {}), prepareOther = vi.fn(async () => {});
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10, prepare,
      assertStartable: () => { if (!startable) throw new Error('not ready'); }});
    w.session.register(other, {axis: 'clip-seconds', durationSeconds: 10, prepare: prepareOther});
    await expect(w.session.play()).rejects.toThrow('not ready');
    expect([prepare.mock.calls.length, prepareOther.mock.calls.length]).toEqual([0, 0]);
    expect(w.session.snapshot.paused).toBe(true);
    expect(leaf.play).not.toHaveBeenCalled();
    // A preload prepares without asking.
    await w.session.preload();
    expect(prepare).toHaveBeenCalledOnce();
    startable = true;
    await w.session.play();
    expect(w.session.snapshot.paused).toBe(false);
    w.session.dispose();
  });

  it('preserves command supersession when pause arrives during preparation', async () => {
    const w = world();
    const pending = deferred();
    const leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10, prepare: () => pending.promise});
    const play = w.session.play();
    const pause = w.session.pause();
    pending.resolve();
    expect(await play).toMatchObject({status: 'superseded'});
    expect(await pause).toMatchObject({status: 'committed'});
    expect(w.session.snapshot.paused).toBe(true);
    expect(leaf.play).not.toHaveBeenCalled();
    w.session.dispose();
  });

  it('prepares and joins a new member without restarting an existing peer', async () => {
    const w = world();
    const peer = w.leaf();
    w.session.register(peer, {axis: 'clip-seconds', durationSeconds: 20});
    await w.session.play();
    const starts = peer.play.mock.calls.length;
    w.advance(2);
    const leaf = w.leaf();
    const pending = deferred();
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10,
      prepare: () => pending.promise});
    expect(leaf.play).not.toHaveBeenCalled();
    w.advance(3);
    pending.resolve();
    await lease.ready;
    await vi.advanceTimersByTimeAsync(0);
    expect(peer.play).toHaveBeenCalledTimes(starts);
    expect(leaf.play).toHaveBeenCalledWith(5.05);
    expect(leaf.position).toBeCloseTo(5);
    w.session.dispose();
  });

  it('reports unknown/live durations and does not mistake pause for natural completion', async () => {
    const w = world();
    let duration: number | null = null;
    const leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: () => duration});
    expect(w.session.snapshot.durationSeconds).toBeNull();
    duration = Infinity;
    expect(w.session.snapshot.durationSeconds).toBe(Infinity);
    await w.session.play();
    w.advance(100);
    leaf.pause();
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    duration = 2;
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    w.session.dispose();
  });

  it('ends only when every finite participant explicitly ended', async () => {
    const w = world();
    let firstEnded = false;
    let secondEnded = false;
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 3, ended: () => firstEnded});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 6, ended: () => secondEnded});
    await w.session.play();
    w.advance(8);
    firstEnded = true;
    w.session.checkDrift();
    expect(w.session.snapshot.ended).toBe(false);
    secondEnded = true;
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({ended: true, paused: true, position: 6});
    await w.session.play();
    expect(w.session.snapshot).toMatchObject({ended: false, position: 0});
    w.session.dispose();
  });

  it.each([
    {ahead: 'a rate', command: (session: SessionTransport) => session.setRate(1)},
    {ahead: 'a seek', command: (session: SessionTransport) => session.seek(6)},
    {ahead: 'a loop', command: (session: SessionTransport) => session.setLoop(null)},
  ])('looks for its end at once when a member tells that it has ended, but not while a seek is on its way behind $ahead', async ({command}) => {
    const w = world(), over = [false, false];
    const [short, long] = [3, 6].map((durationSeconds, index) => w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds, ended: () => over[index]}));
    await w.session.play();
    w.advance(3.05);
    over[0] = true;
    short.refresh();
    expect(w.session.snapshot).toMatchObject({ended: false, paused: false});
    w.advance(3);
    over[1] = true;
    // The seek waits behind the other command, and the Session still stands at the end.
    void command(w.session);
    const taken = w.session.seek(5);
    long.refresh();
    over[1] = false;
    expect(await taken).toMatchObject({status: 'committed', snapshot: {ended: false, paused: false}});
    w.advance(1.05);
    over[1] = true;
    long.refresh();
    expect(w.session.snapshot).toMatchObject({ended: true, paused: true, position: expect.closeTo(6)});
    w.session.dispose();
  });

  it('supports an explicit finite position policy and loops through the existing authority', async () => {
    const w = world();
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 1, endPolicy: 'position'});
    await w.session.setLoop({startSeconds: 0, endSeconds: 1});
    await w.session.play();
    w.advance(2);
    w.session.checkDrift();
    expect(w.session.snapshot.ended).toBe(false);
    await w.session.setLoop(null);
    w.session.checkDrift();
    // With the loop gone the Session goes on from where the loop had it (0.95 s, after the lead-in),
    // not from the time it counted through the passes, and ends when that reaches the member's end.
    expect(w.session.snapshot.ended).toBe(false);
    expect(w.session.position).toBeCloseTo(0.95, 6);
    w.advance(0.1);
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({ended: true, paused: true, position: 1});
    w.session.dispose();
  });

  it('goes on from where a loop had it when the loop moves or goes, not from the time counted through its passes', async () => {
    const w = world();
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 100});
    await w.session.setLoop({startSeconds: 2, endSeconds: 4});
    await w.session.seek(2);
    await w.session.play();
    // After the lead-in, five seconds: two passes and a half, so a second into the loop.
    w.advance(5.05);
    expect(w.session.position).toBeCloseTo(3, 6);
    await w.session.setLoop({startSeconds: 8, endSeconds: 10});
    expect(w.session.position).toBeCloseTo(3, 6);
    w.advance(1);
    expect(w.session.position).toBeCloseTo(4, 6);
    await w.session.setLoop(null);
    w.advance(1);
    expect(w.session.position).toBeCloseTo(5, 6);
    const [segment, ...more] = w.session.scheduling.segments(w.now(), w.now() + 1);
    expect([segment!.positionStart, segment!.positionEnd, more.length]).toEqual([expect.closeTo(5, 6), expect.closeTo(6, 6), 0]);
    w.session.dispose();
  });

  it('an explicit session range can end a live member', async () => {
    const w = world();
    const session = new SessionTransport(w.now, {range: {startSeconds: 2, endSeconds: 4},
      leadInSeconds: 0, tick: {createWorker: () => null}});
    session.register(w.leaf(), {axis: 'live-seconds', durationSeconds: Infinity});
    await session.play();
    expect(session.snapshot.durationSeconds).toBe(4);
    w.advance(3);
    session.checkDrift();
    expect(session.snapshot).toMatchObject({ended: true, paused: true, position: 4});
    await session.stop();
    expect(session.position).toBe(2);
    session.dispose();
    w.session.dispose();
  });

  it.each((['check', 'tick'] as const).flatMap(driver =>
    (['invalidate', 'anchor'] as const).flatMap(phase =>
      (['stop', 'seek', 'play', 'dispose'] as const).map(command => ({driver, phase, command})))))(
    'preserves a newer $command from the natural-completion $phase callback during $driver', async ({driver, phase, command}) => {
      let time = 0;
      const session = new SessionTransport(() => time, {range: {startSeconds: 0, endSeconds: 1},
        leadInSeconds: 0, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
      let armed = false;
      let replaced = false;
      let replacement: ReturnType<SessionTransport['play']> | undefined;
      let immediatePosition: number | undefined;
      const anchors: number[] = [];
      const commands: string[] = [];
      session.subscribe(event => { if (armed && event.type === 'invalidate') commands.push(event.command.type); });
      session.scheduling.subscribe(event => {
        if (armed && event.type === 'anchor') anchors.push(event.snapshot.originPosition);
        if (!armed || replaced || event.type !== phase) return;
        replaced = true;
        if (command === 'dispose') session.dispose();
        else replacement = command === 'seek' ? session.seek(0.2) : session[command]();
        void replacement?.catch(() => {});
        immediatePosition = session.position;
      });
      try {
        await session.play();
        time = 1.25;
        armed = true;
        if (driver === 'check') expect(() => session.checkDrift()).not.toThrow();
        else await vi.advanceTimersByTimeAsync(25);
        expect(replaced).toBe(true);
        if (command === 'dispose') {
          expect(session.position).toBe(immediatePosition);
          expect(session.snapshot.disposed).toBe(true);
          expect(session.scheduling.snapshot.phase).toBe('disposed');
          expect(commands).toEqual([]);
        } else {
          const commit = await replacement;
          expect(commit?.status).toBe('committed');
          expect(commands).toEqual([command]);
          const position = command === 'seek' ? 0.2 : 0;
          const paused = command === 'stop' || command === 'seek' && phase === 'anchor';
          expect(session.snapshot).toMatchObject({position, paused, ended: false});
          expect(commit?.snapshot).toMatchObject({position, paused});
          expect(anchors.at(-1)).toBe(position);
          if (phase === 'invalidate') expect(anchors).not.toContain(1);
          time += 0.1;
          await vi.advanceTimersByTimeAsync(25);
          expect(session.position).toBeCloseTo(position + (paused ? 0 : 0.1));
          expect(session.snapshot.paused).toBe(paused);
        }
      } finally { session.dispose(); }
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('failed preparation rejects the command without starting any engine', async () => {
    const w = world();
    const leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10,
      prepare: () => Promise.reject(new Error('decode failed'))});
    await expect(w.session.play()).rejects.toThrow('decode failed');
    expect(w.session.snapshot.paused).toBe(true);
    expect(leaf.play).not.toHaveBeenCalled();
    w.session.dispose();
  });

  it.each(['prepare', 'activate', 'attach'] as const)('rejects member readiness when %s fails during a running join', async phase => {
    const w = world();
    await w.session.play();
    const failure = new Error(`${phase} failed`);
    const lease = w.session.register(w.leaf(), {axis: 'local', durationSeconds: 10,
      prepare: () => { if (phase === 'prepare') throw failure; },
      activate: async () => { if (phase === 'activate') throw failure; },
      attachScheduling: () => { if (phase === 'attach') throw failure; return createConnectionLease(() => {}); }});
    let readiness: unknown = 'pending';
    void lease.ready.then(() => { readiness = 'ready'; }, error => { readiness = error; });
    try {
      await expect(w.session.preload()).rejects.toBe(failure);
      await vi.advanceTimersByTimeAsync(0);
      expect(readiness).toBe(failure);
      expect(lease.active).toBe(true);
    } finally { lease.release(); await lease.settled; w.session.dispose(); }
  });

  it('exposes recovered readiness after a failed preparation is retried', async () => {
    const w = world();
    const leaf = w.leaf();
    let attempts = 0;
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10,
      prepare: () => { if (++attempts === 1) throw new Error('transient decode failure'); }});
    const first = lease.ready;
    await expect(w.session.play()).rejects.toThrow('transient decode failure');
    await expect(first).rejects.toThrow('transient decode failure');
    expect(await w.session.play()).toMatchObject({status: 'committed'});
    expect(lease.ready).not.toBe(first);
    await expect(lease.ready).resolves.toBeUndefined();
    expect(leaf.play).toHaveBeenCalled();
    lease.release();
    await lease.settled;
    w.session.dispose();
  });

  it('reprepares changed source resources and snapshots the supplied callback', async () => {
    const w = world();
    const prepare = vi.fn();
    const replacement = vi.fn();
    const options = {axis: 'clip-seconds', durationSeconds: 10, prepare};
    w.session.register(w.leaf(), options);
    options.prepare = replacement;
    await w.session.play();
    await w.session.pause();
    await w.session.play();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(replacement).not.toHaveBeenCalled();
    w.session.dispose();
  });

  it('blocks identity reuse after a failed cancellation until release is retried successfully', async () => {
    const w = world();
    const leaf = w.leaf();
    const lease = w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10});
    await w.session.play();
    const error = new Error('cannot retract sources');
    leaf.pause.mockImplementationOnce(() => { throw error; });
    expect(() => lease.release()).toThrow(error);
    expect(lease.cancellationError).toBe(error);
    expect(() => w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10})).toThrow(/settling/);
    let settled = false;
    void lease.settled.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    lease.release();
    await lease.settled;
    expect(lease.cancellationError).toBeUndefined();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10});
    w.session.dispose();
  });

  it('failed late-start cancellation retains the lease without stopping a running peer', async () => {
    const w = world();
    const leaf = w.leaf();
    const peer = w.leaf();
    const pending = deferred();
    const late = {...leaf, play: vi.fn(async (when?: number) => { await pending.promise; leaf.play(when); })};
    const lease = w.session.register(late, {axis: 'clip-seconds', durationSeconds: 10, identity: leaf});
    w.session.register(peer, {axis: 'clip-seconds', durationSeconds: 10});
    const playing = w.session.play();
    await vi.advanceTimersByTimeAsync(0);
    lease.release();
    const error = new Error('late cancellation failed');
    leaf.pause.mockImplementationOnce(() => { throw error; });
    pending.resolve();
    await playing;
    expect(peer.running).toBe(true);
    expect(lease.cancellationError).toBe(error);
    expect(() => w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 10})).toThrow(/settling/);
    lease.release();
    await lease.settled;
    expect(leaf.running).toBe(false);
    w.session.dispose();
  });

  it('observer registrations have separate lifetimes and rejected async observers are contained', async () => {
    const w = world();
    const listener = vi.fn();
    const first = w.session.subscribe(listener);
    const second = w.session.subscribe(listener);
    first();
    const before = listener.mock.calls.length;
    await w.session.seek(2);
    expect(listener.mock.calls.length).toBeGreaterThan(before);
    second();
    w.session.subscribe(async () => { throw new Error('observer failure'); });
    await w.session.play();
    expect(w.session.snapshot.paused).toBe(false);
    w.session.dispose();
  });

  it('keeps pending data separate from participants and waits before anchoring playback', async () => {
    const w = world();
    const first = w.leaf();
    const loaded = w.leaf();
    w.session.register(first, {axis: 'clip-seconds', durationSeconds: 2, endPolicy: 'position'});
    const hold = w.session.holdPendingSource();
    expect(w.session.snapshot).toMatchObject({participantCount: 1, pendingSourceCount: 1, durationSeconds: null});
    const play = w.session.play();
    await vi.advanceTimersByTimeAsync(0);
    expect(first.play).not.toHaveBeenCalled();
    w.advance(3);
    w.session.register(loaded, {axis: 'score-nominal-seconds', durationSeconds: 8, endPolicy: 'position'});
    hold.resolve();
    await play;
    expect(w.session.snapshot).toMatchObject({participantCount: 2, pendingSourceCount: 0, durationSeconds: 8});
    expect(first.play).toHaveBeenCalledWith(3.05);
    expect(loaded.play).toHaveBeenCalledWith(3.05);
    w.session.dispose();
  });

  it('does not end a partially loaded Session while its finite member has ended', async () => {
    const w = world();
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 1, ended: () => true});
    await w.session.play();
    const hold = w.session.holdPendingSource();
    w.advance(3);
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false, durationSeconds: null});
    hold.release();
    w.session.checkDrift();
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true, durationSeconds: 1});
    w.session.dispose();
  });

  it('reports a failed source and rejects current and later plays until its reservation is released', async () => {
    const w = world();
    const hold = w.session.holdPendingSource();
    const errors: unknown[] = [];
    w.session.subscribe((event) => { if (event.type === 'source-error') errors.push(event.error); });
    const play = w.session.play();
    const failure = new Error('source could not be decoded');
    hold.reject(failure);
    await expect(play).rejects.toThrow(failure);
    await expect(w.session.play()).rejects.toThrow(failure);
    expect(errors).toEqual([failure]);
    expect(w.session.snapshot).toMatchObject({pendingSourceCount: 1, participantCount: 0, durationSeconds: null});
    hold.resolve();
    expect(hold.active).toBe(true);
    hold.release();
    expect(await w.session.play()).toMatchObject({status: 'committed'});
    w.session.dispose();
  });

  it('cancelling a load unblocks playback and ignores stale completion or failure', async () => {
    const w = world();
    const hold = w.session.holdPendingSource();
    const play = w.session.play();
    hold.release();
    hold.reject(new Error('cancelled request finished late'));
    hold.resolve();
    await expect(play).resolves.toMatchObject({status: 'committed'});
    expect(w.session.snapshot.pendingSourceCount).toBe(0);
    w.session.dispose();
  });

  it('disposal releases pending loads and supersedes a waiting start', async () => {
    const w = world();
    const hold = w.session.holdPendingSource();
    const play = w.session.play();
    w.session.dispose();
    await hold.ready;
    expect(await play).toMatchObject({status: 'superseded'});
    expect(hold.active).toBe(false);
    expect(w.session.snapshot).toMatchObject({disposed: true, pendingSourceCount: 0});
  });

  it('disposal supersedes every command that waits behind another one', async () => {
    const w = world();
    w.session.holdPendingSource();
    const waiting = [w.session.play(), w.session.setRate(2), w.session.setLoop({startSeconds: 0, endSeconds: 1}),
      w.session.setLoop(null), w.session.seek(3), w.session.pause()];
    w.session.dispose();
    expect((await Promise.all(waiting)).map((commit) => commit.status)).toEqual(waiting.map(() => 'superseded'));
  });

  // A member that joins takes a revision of its own, which is no newer command.
  it.each((['a start', 'a follower slow to play'] as const).flatMap((behind) => [
    {behind, what: 'seek', command: (session: SessionTransport) => session.seek(3), at: {position: 3, rate: 1}},
    {behind, what: 'rate', command: (session: SessionTransport) => session.setRate(2), at: {position: 1, rate: 2}},
    {behind, what: 'loop', command: (session: SessionTransport) => session.setLoop({startSeconds: 0, endSeconds: 8}), at: {position: 1, rate: 1}},
  ]))('anchors its members after a $what that waits behind $behind, though a follower joins meanwhile', async ({behind, command, at}) => {
    const w = world(), phases: string[] = [], slow = w.leaf(), start = slow.play.getMockImplementation()!, plays: Array<() => void> = [];
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20,
      attachScheduling: (binding) => createConnectionLease(binding.subscribe(({type}) => { phases.push(type); }))});
    w.session.register(slow, {axis: 'media-seconds', durationSeconds: 20});
    await w.session.play();
    w.advance(1.05);
    slow.play.mockImplementation((when) => { start(when); return new Promise<void>((resolve) => { plays.push(resolve); }); });
    const source = behind === 'a start' ? w.session.holdPendingSource() : undefined;
    const waiting = [source ? w.session.play() : w.session.seek(1), command(w.session)];
    w.session.register(w.leaf(), {axis: 'media-seconds', durationSeconds: 20});
    await vi.advanceTimersByTimeAsync(0);
    // A start that waits gives way to the command, which is carried out at once: nobody plays, and everybody has an anchor there.
    expect(phases.at(-1)).toBe(source ? 'anchor' : 'invalidate');
    if (source) expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, ...at});
    source?.resolve();
    void Promise.all(waiting).finally(() => { waiting.length = 0; });
    while (waiting.length) { for (const done of plays.splice(0)) done(); await vi.advanceTimersByTimeAsync(0); }
    expect(phases.at(-1)).toBe('anchor');
    expect(w.session.scheduling.snapshot).toMatchObject({phase: 'ready', paused: false, rate: at.rate});
    expect(w.session.position).toBeCloseTo(at.position);
    w.session.dispose();
  });
});

describe('participant timing reports', () => {
  const leafTransport = () => {
    const clock = new TransportClock(() => 0);
    return {play: () => {}, pause: () => {}, stop: () => {}, seek: () => {}, get position() { return 0; }, get running() { return false; }, clock};
  };
  it('never reports shared-anchor for a callback-timed participant and counts each timing', () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    const attach = () => createConnectionLease(() => {});
    expect(session.snapshot.schedulingMode).toBe('shared-anchor');
    session.register(leafTransport(), {axis: 'native-seconds', durationSeconds: 1, attachScheduling: attach});
    expect(session.snapshot.schedulingMode).toBe('shared-anchor');
    const callback = session.register(leafTransport(), {axis: 'callback-seconds', durationSeconds: 1, attachScheduling: attach, timing: 'callback'});
    expect(session.snapshot.schedulingMode).toBe('mixed');
    session.register(leafTransport(), {axis: 'media-seconds', durationSeconds: 1});
    session.register(leafTransport(), {axis: 'midi-seconds', durationSeconds: 1, timing: 'external'});
    expect(session.snapshot.participantTiming).toEqual({'shared-anchor': 1, callback: 1, 'media-follower': 1, external: 1});
    callback.release();
    expect(session.snapshot.participantTiming.callback).toBe(0);
    session.dispose();
  });

  it('republishes a refreshed member in place and ignores a released one', () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    let duration = 2;
    const lease = session.register(leafTransport(), {axis: 'a', durationSeconds: () => duration});
    const events: Array<{count: number; duration: number | null; revision: number}> = [];
    session.subscribe((event) => {
      if (event.type === 'participants') events.push({count: event.snapshot.participantCount, duration: event.snapshot.durationSeconds, revision: event.snapshot.membershipRevision});
    });
    duration = 6;
    lease.refresh();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({count: 1, duration: 6});
    lease.release();
    const released = events.length;
    lease.refresh();
    expect(events).toHaveLength(released);
    session.dispose();
  });

  it('rejects an unknown timing and shared-anchor without scheduling', () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    expect(() => session.register(leafTransport(), {axis: 'a', durationSeconds: 1, timing: 'shared-anchor'})).toThrow(/must attach Session scheduling/);
    expect(() => session.register(leafTransport(), {axis: 'a', durationSeconds: 1, timing: 'tight' as never})).toThrow(/Unknown participant timing/);
    session.dispose();
  });
});

describe('a pause for a time of its own, and a rate or a loop that playback goes on through', () => {
  it('stands where playback was then, and goes on from there with its members', async () => {
    const w = world(), leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 100});
    await w.session.play();
    // The lead-in, two seconds, and the ten milliseconds it took to be told.
    w.advance(2.06);
    await w.session.pause(2.05);
    expect(w.session.position).toBeCloseTo(2, 9);
    w.advance(3);
    expect(w.session.position).toBeCloseTo(2, 9);
    await w.session.play();
    w.advance(1.05);
    expect([w.session.position, leaf.position]).toEqual([expect.closeTo(3, 9), expect.closeTo(3, 9)]);
    w.session.dispose();
  });

  it('stands at once where playback would be in a moment, and goes on from there', async () => {
    const w = world(), leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 100});
    await w.session.play();
    // Told 20 ms before two seconds have played.
    w.advance(2.03);
    await w.session.pause(2.05);
    expect(w.session.position).toBeCloseTo(2, 9);
    w.advance(3);
    await w.session.play();
    w.advance(1.05);
    expect([w.session.position, leaf.position]).toEqual([expect.closeTo(3, 9), expect.closeTo(3, 9)]);
    w.session.dispose();
  });

  it('changes the rate where playback is, which goes on from that place with its members', async () => {
    const w = world(), leaf = w.leaf();
    w.session.register(leaf, {axis: 'clip-seconds', durationSeconds: 100});
    await w.session.play();
    w.advance(2.05);
    const before = w.session.position;
    await w.session.setRate(2);
    expect(w.session.position).toBe(before);
    w.advance(0.005);
    expect(w.session.position - before).toBeCloseTo(0.01, 9);
    w.advance(0.995);
    // Two seconds as written, and one twice as fast.
    expect([w.session.position, leaf.position]).toEqual([expect.closeTo(4, 9), expect.closeTo(4, 9)]);
    w.session.dispose();
  });

  it.each([0, 1])('changes the rate and the loop no earlier than a start that is still to come, from %f s', async from => {
    const w = world();
    await w.session.setLoop({startSeconds: 0, endSeconds: 2});
    await w.session.seek(from);
    await w.session.play();
    await w.session.setRate(2);
    await w.session.setLoop(null);
    // It starts when it was to start, from its first place.
    expect(w.session.clock.state).toMatchObject({originTime: 0.05, originPosition: from});
    w.advance(0.05);
    expect(w.session.position).toBe(from);
    w.advance(1.5);
    expect(w.session.position).toBeCloseTo(from + 3, 9);
    w.session.dispose();
  });

  // The second pass begins at 2.05 s, and another every second from there.
  it.each([[2.03, 1.98], [2.05, 1], [2.08, 1.03], [4.04, 1.99]])('goes on from where the loop had it when that is let go, at %f s from %f s', async (told, place) => {
    const w = world();
    await w.session.setLoop({startSeconds: 1, endSeconds: 2});
    await w.session.play();
    w.advance(told);
    await w.session.setLoop(null);
    expect(w.session.position).toBeCloseTo(place, 9);
    w.advance(5);
    expect(w.session.position).toBeCloseTo(place + 5, 9);
    w.session.dispose();
  });

  it('is now for a time still further ahead, and no earlier than where playback was put last', async () => {
    const w = world();
    await w.session.play();
    w.advance(1.05);
    await w.session.pause(w.now() + 5);
    expect(w.session.position).toBeCloseTo(1, 9);
    await w.session.play();
    w.advance(0.5);
    await w.session.seek(10);
    w.advance(0.06);
    // Before the seek it played somewhere else.
    await w.session.pause(w.now() - 0.3);
    expect(w.session.position).toBeCloseTo(10, 9);
    await expect(w.session.pause(Number.NaN)).rejects.toThrow(/finite/);
    w.session.dispose();
  });

  it('stands at the end of a pass that has given way to the next', async () => {
    const w = world();
    await w.session.setLoop({startSeconds: 0, endSeconds: 2});
    await w.session.play();
    w.advance(4.06);
    expect(w.session.position).toBeCloseTo(0.01, 9);
    await w.session.pause(4.04);
    expect(w.session.position).toBeCloseTo(1.99, 9);
    w.session.dispose();
  });
});

describe('scheduled Session starts', () => {
  it('defers the shared origin to a requested start time and rejects a non-finite one', async () => {
    let time = 0;
    const session = new SessionTransport(() => time, {leadInSeconds: 0.05, driftCheckIntervalMs: 0});
    await expect(session.play(Number.NaN)).rejects.toThrow(/finite/);
    await session.play(2);
    expect(session.clock.state.originTime).toBe(2);
    await session.pause();
    time = 10;
    await session.play(1);
    expect(session.clock.state.originTime).toBeCloseTo(10.05);
    session.dispose();
  });

  it.each([
    {what: 'play() and play(2)', times: [undefined, 2], origin: 2},
    {what: 'play(2) and play()', times: [2, undefined], origin: 0.05},
    {what: 'play(3) and play(2)', times: [3, 2], origin: 2},
    {what: 'play(2), pause() and play()', times: [2, 'pause', undefined], origin: 0.05},
  ] as const)('begins once, when its newest start says: $what', async ({times, origin}) => {
    for (const waits of [false, true]) {
      const session = new SessionTransport(() => 0, {leadInSeconds: 0.05, driftCheckIntervalMs: 0});
      const source = waits ? session.holdPendingSource() : undefined;
      const begun: number[] = [];
      session.scheduling.subscribe(({snapshot}) => { if (!snapshot.paused && snapshot.phase === 'ready') begun.push(session.clock.state.originTime); });
      const commands = times.map((time) => time === 'pause' ? session.pause() : session.play(time));
      await Promise.resolve();
      source?.resolve();
      expect((await Promise.all(commands)).map(({status}) => status)).toEqual([...times.slice(1).map(() => 'superseded'), 'committed']);
      expect(begun).toEqual([origin]);
      session.dispose();
    }
  });

  it('begins at a time nearer than the lead-in where everybody schedules it, as long as a quarter of the lead-in is left', async () => {
    let time = 4;
    const session = new SessionTransport(() => time, {leadInSeconds: 0.08, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    const begins = async (when: number) => { await session.stop(); await session.play(when); return Math.round((session.clock.state.originTime - time) * 1e6) / 1e6; };
    const near = async () => { const found: number[] = []; for (const ahead of [0.2, 0.05, 0.02, 0.015, -0.01]) found.push(await begins(time + ahead)); return found; };
    // Nobody to wait for; then one that schedules from the anchor; then one that has to be called, as a stream is.
    expect(await near()).toEqual([0.2, 0.05, 0.02, 0.08, 0.08]);
    const clock = new TransportClock(() => time);
    const leaf = {clock, play() {}, pause() {}, stop() {}, seek() {}, get position() { return 0; }, get running() { return !session.clock.paused; }};
    session.register(leaf, {axis: 'clip-seconds', durationSeconds: 9, attachScheduling: () => createConnectionLease(() => {})});
    expect(await near()).toEqual([0.2, 0.05, 0.02, 0.08, 0.08]);
    const called = session.register({...leaf}, {axis: 'callback-seconds', durationSeconds: 9, attachScheduling: () => createConnectionLease(() => {}), timing: 'callback'});
    expect(await near()).toEqual([0.2, 0.08, 0.08, 0.08, 0.08]);
    called.release();
    time = 5;
    expect(await begins(5.03)).toBe(0.03);
    session.dispose();
  });

  it('goes on after a seek at the time the seek is for, where that comes in a moment', async () => {
    let time = 4;
    const session = new SessionTransport(() => time, {leadInSeconds: 0.08, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    await expect(session.seek(2, Number.NaN)).rejects.toThrow(/finite/);
    // Paused, it is there at once.
    await session.seek(2, 4.03);
    expect(session.position).toBe(2);
    await session.play();
    const found: number[] = [];
    // One further ahead than a tenth of a second is for now, as a pause is, and one that has passed as well.
    for (const ahead of [0.05, 0.02, 0.015, -0.01, 0.2]) {
      time += 1;
      await session.seek(3, time + ahead);
      const {originTime, originPosition} = session.scheduling.snapshot;
      expect([originPosition, session.position]).toEqual([3, 3]);
      found.push(Math.round((originTime - time) * 1e6) / 1e6);
    }
    expect(found).toEqual([0.05, 0.02, 0.08, 0.08, 0.08]);
    const clock = new TransportClock(() => time);
    session.register({clock, play() {}, pause() {}, stop() {}, seek() {}, get position() { return 0; }, get running() { return !session.clock.paused; }}, {axis: 'media-seconds', durationSeconds: 9});
    time += 1;
    await session.seek(1, time + 0.05);
    expect(session.scheduling.snapshot.originTime - time).toBeCloseTo(0.08, 9);
    session.dispose();
  });
});

describe('a place where nothing is left to play', () => {
  /** A follower of `seconds` that is only sampled, as a mix or a media element is: told to play at its end, it begins again, and moved there while it plays, it tells that it has ended. */
  function sampled(w: ReturnType<typeof world>, seconds: number) {
    const clock = new TransportClock(w.now), starts: number[] = [], ended = vi.fn();
    return {
      starts, ended, clockOf: clock,
      play: vi.fn((when = w.now()) => {
        const from = clock.positionAt(w.now());
        clock.startAt(when, from >= seconds ? 0 : from);
        starts.push(clock.state.originPosition);
      }),
      pause: vi.fn(() => clock.pause(w.now())), stop: vi.fn(() => clock.pause(w.now())),
      seek: vi.fn((position: number) => {
        const played = !clock.paused && clock.positionAt(w.now()) < seconds;
        clock.seekTo(Math.min(position, seconds), w.now());
        if (played && position >= seconds) { clock.pause(w.now()); ended(); }
      }),
      setRate: vi.fn((rate: number) => clock.setRate(rate, w.now())),
      get position() { return Math.min(seconds, clock.positionAt(w.now())); },
      get running() { return !clock.paused && clock.positionAt(w.now()) < seconds; },
    };
  }

  it('leaves a member silent behind its own end, whatever the Session is told, and takes it along again before that', async () => {
    const w = world(), short = sampled(w, 2), long = w.leaf();
    w.session.register(short, {axis: 'mix-seconds', durationSeconds: 2, endPolicy: 'position'});
    w.session.register(long, {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.play();
    w.advance(3.05);
    await w.session.pause();
    await w.session.play();
    w.advance(1);
    await w.session.setRate(1.5);
    await w.session.seek(8);
    w.advance(1);
    expect(w.session.checkDrift()).toBeCloseTo(0, 6);
    expect([short.starts, short.running, short.position]).toEqual([[0], false, 2]);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    expect(long.position).toBeCloseTo(w.session.position, 6);
    await w.session.seek(0.5);
    expect(short.starts).toEqual([0, 0.5]);
    w.session.dispose();
  });

  it('lets a member end there by itself where a seek takes it behind its end while it plays, and only then', async () => {
    const w = world(), short = sampled(w, 2);
    w.session.register(short, {axis: 'mix-seconds', offsetSeconds: 0.5, durationSeconds: 2, endPolicy: 'position'});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.play();
    w.advance(0.5);
    await w.session.seek(1.5);
    expect([short.starts, short.ended.mock.calls.length, short.running, short.position]).toEqual([[0.5], 1, false, 2]);
    await w.session.seek(8);
    await w.session.pause();
    await w.session.seek(0.2);
    await w.session.seek(9);
    await w.session.play();
    expect([short.starts, short.ended.mock.calls.length, w.session.snapshot.paused]).toEqual([[0.5], 1, false]);
    w.session.dispose();
  });

  it('lets a list come to the end of its part by itself as well, and starts it there where it does not play', async () => {
    const w = world(), list = sampled(w, 2);
    w.session.register(list, {axis: 'queue-entry-seconds', durationSeconds: 2, endPolicy: 'participant', ended: () => false});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.play();
    w.advance(0.5);
    const pauses = list.pause.mock.calls.length;
    await w.session.seek(3);
    expect([list.starts, list.ended.mock.calls.length, list.pause.mock.calls.length]).toEqual([[0], 1, pauses]);
    // Told to play there it goes on with its next part.
    await w.session.pause();
    await w.session.play();
    expect([list.starts.length, list.ended.mock.calls.length, w.session.snapshot.paused]).toEqual([2, 1, false]);
    w.session.dispose();
  });

  it('lets a member that has drifted ring out where a correction would come behind its end', async () => {
    const w = world(), short = sampled(w, 2);
    w.session.register(short, {axis: 'media-seconds', durationSeconds: 2, endPolicy: 'position'});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.play();
    w.advance(1.05);
    short.clockOf.seekTo(1.15, w.now());
    w.session.checkDrift();
    await new Promise(resolve => setTimeout(resolve));
    expect(short.starts).toEqual([0, expect.closeTo(1.05, 6)]);
    w.advance(0.99);
    short.clockOf.seekTo(1.85, w.now());
    const pauses = short.pause.mock.calls.length;
    w.session.checkDrift();
    await new Promise(resolve => setTimeout(resolve));
    w.advance(0.1);
    w.session.checkDrift();
    await new Promise(resolve => setTimeout(resolve));
    expect([short.starts.length, short.pause.mock.calls.length, short.running]).toEqual([2, pauses, true]);
    w.session.dispose();
  });

  // They arrive one by one: a media element takes its time to start, and what had a moment left has run out by then.
  it.each([['with the others', 0.01, null], ['at once', 0.001, null], ['with the others, at the end of a loop', 0.01, {startSeconds: 0.5, endSeconds: 2}]] as const)(
    'goes on where a member that has started %s runs out before another one has', async (how, late, loop) => {
      const w = world(), short = sampled(w, 2), start = short.play.getMockImplementation()!;
      if (how === 'at once') short.play.mockImplementation(() => start(w.now()));
      let arrive = () => {};
      const slow = {play: vi.fn(() => new Promise<void>(go => { arrive = go; })), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), position: 0, running: true};
      w.session.register(short, {axis: 'mix-seconds', durationSeconds: 2, endPolicy: 'position'});
      w.session.register(slow, {axis: 'media-seconds', durationSeconds: 20, endPolicy: 'position'});
      await w.session.setLoop(loop);
      const played = w.session.play();
      await vi.waitFor(() => expect(slow.play).toHaveBeenCalledTimes(1));
      arrive();
      await played;
      w.advance(0.5);
      const sought = w.session.seek(1.997);
      await vi.waitFor(() => expect(slow.play).toHaveBeenCalledTimes(2));
      w.advance(0.05 + late);
      arrive();
      await expect(sought).resolves.toMatchObject({status: 'committed'});
      expect([short.starts, short.running, w.session.snapshot.paused]).toEqual([[0, 1.997], false, false]);
      w.session.dispose();
    });

  it('still tells of a member that has not started while it has something left', async () => {
    const w = world(), dead = sampled(w, 2);
    w.session.register(dead, {axis: 'mix-seconds', durationSeconds: 2, endPolicy: 'position'});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    dead.play.mockImplementation(() => {});
    await w.session.seek(1.8);
    await expect(w.session.play()).rejects.toThrow('Follower transport did not start.');
    expect(w.session.snapshot.paused).toBe(true);
    w.session.dispose();
  });

  it('starts a member that does not know its length wherever the Session is', async () => {
    const w = world(), mix = w.leaf();
    w.session.register(mix, {axis: 'mix-seconds', durationSeconds: () => 0, endPolicy: 'position'});
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.play();
    await w.session.seek(5);
    expect(mix.play).toHaveBeenCalledTimes(2);
    expect(mix.position).toBe(5);
    w.session.dispose();
  });

  it.each([['0', 0], ['null', null]] as const)('goes on from the place that was chosen while a length of %s tells nothing about the end', async (_, unknown) => {
    // A stream says how long it is once it has begun to load, which may be at the first play only.
    const w = world(), stream = w.leaf(); let length: number | null = unknown;
    w.session.register(stream, {axis: 'media-seconds', durationSeconds: () => length, endPolicy: 'position'});
    await w.session.seek(5);
    await w.session.play();
    w.advance(1.05);
    expect([w.session.position, stream.position]).toEqual([expect.closeTo(6, 6), expect.closeTo(6, 6)]);
    // Known, it counts like any other.
    await w.session.pause();
    length = 4;
    await w.session.play();
    expect(w.session.position).toBe(0);
    w.session.dispose();
  });

  it('counts a member that says it has ended as started, whatever its transport tells', async () => {
    const w = world(), long = w.leaf();
    const over = {play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), position: 0, running: false};
    w.session.register(over, {axis: 'queue-entry-seconds', durationSeconds: 1, ended: () => true});
    w.session.register(long, {axis: 'clip-seconds', durationSeconds: 20, endPolicy: 'position'});
    await w.session.seek(5);
    await expect(w.session.play()).resolves.toMatchObject({status: 'committed'});
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    w.session.dispose();
  });

  it('is where a play begins anew, also when a seek has put the Session there', async () => {
    const w = world(), clip = w.leaf(), piece = {over: false};
    w.session.register(clip, {axis: 'clip-seconds', durationSeconds: 2, endPolicy: 'position'});
    const queue = w.session.register(w.leaf(), {axis: 'queue-entry-seconds', durationSeconds: 3, ended: () => piece.over, endPolicy: 'participant'});
    await w.session.seek(3);
    // One member has more to play than its length tells, such as a queue at the end of an entry.
    await w.session.play();
    expect(w.session.position).toBe(3);
    await w.session.pause();
    await w.session.seek(3);
    piece.over = true;
    await w.session.play();
    expect([w.session.position, clip.position]).toEqual([0, 0]);
    // What a member says of its end may be older than the move to another place.
    await w.session.pause();
    await w.session.seek(2.5);
    await w.session.play();
    expect(w.session.position).toBe(2.5);
    queue.release();
    // Nothing is left of the clip here, nor has it anything before 0.
    await w.session.play();
    expect(w.session.position).toBe(0);
    w.session.dispose();
  });

  it('is the end of a range, of which a play begins at the start, and never the end of a loop', async () => {
    const w = world(), session = new SessionTransport(w.now, {range: {startSeconds: 2, endSeconds: 4}, tick: {createWorker: () => null}});
    session.register(w.leaf(), {axis: 'live-seconds', durationSeconds: Infinity});
    await session.seek(9);
    expect(session.position).toBe(4);
    await session.play();
    expect(session.position).toBe(2);
    session.dispose();
    w.session.register(w.leaf(), {axis: 'clip-seconds', durationSeconds: 3, endPolicy: 'position'});
    await w.session.setLoop({startSeconds: 1, endSeconds: 3});
    await w.session.seek(3);
    await w.session.play();
    expect(w.session.position).toBe(1);
    w.session.dispose();
  });
});
