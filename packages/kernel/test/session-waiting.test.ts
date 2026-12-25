import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionTransport, type SessionParticipantOptions, type SessionSchedulingEvent, type SessionTransportEvent, type SessionTransportOptions, type SyncFollowerTransport} from '../src/session';
import {ManualMessageClock, createConnectionLease, createMusicalTimeSource, createTransportPort, type ConnectionLease} from '../src/module';
import {SessionControl} from '../src/message';
import {TransportClock} from '../src/transport';

const TICK = 0.025;
/** The watcher of a page that is busy or in the background. */
const BUSY_PAGE: SessionTransportOptions = {tick: {createWorker: () => null, intervalMs: 500}};

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return {promise, resolve, reject};
}

/**
 * The manners of a media element: it plays by itself from `delay` after it was
 * told to, says where it is `lag` off what is heard, and stands still where its
 * data ends.
 */
class Stream {
  /** Every move that is audible: play, pause and seek while it plays; a place it is given while it stands is `at`. */
  readonly moves: string[] = [];
  delay = 0; lag = 0; latency = 0; data = Infinity;
  refusal?: Error;
  rate = 1;
  #from = 0; #since = 0; #start = 0; #when = 0; #asked = false;
  constructor(readonly now: () => number, readonly length = 60) {}
  /** What is heard now, in seconds of its content. */
  get heard(): number {
    const run = this.#asked ? Math.max(0, this.now() - this.#since) * this.rate : 0;
    return Math.min(this.#from + run, this.data, this.length);
  }
  get position(): number { return Math.max(0, this.heard + (this.#asked && this.now() > this.#start ? this.lag : 0)); }
  get ended(): boolean { return this.heard >= this.length; }
  /** It came to its end while it played. */
  get finished(): boolean { return this.#asked && this.ended; }
  get running(): boolean { return this.#asked && !this.ended; }
  get waiting(): boolean { return this.running && this.heard >= this.data; }
  play(when = 0): Promise<void> {
    if (this.refusal) return Promise.reject(this.refusal);
    if (!this.running) { this.#when = when; this.#put(this.ended ? 0 : this.heard); this.moves.push('play'); }
    this.#asked = true;
    return Promise.resolve();
  }
  pause(): void {
    if (!this.#asked) return;
    if (!this.ended) this.moves.push('pause');
    this.#when = 0;
    this.#put(this.heard);
    this.#asked = false;
  }
  stop(): void { this.pause(); this.#from = 0; }
  seek(position: number): void { this.moves.push(`${this.#asked ? 'seek' : 'at'} ${+position.toFixed(2)}`); this.#put(position); }
  setRate(rate: number): void { this.#from = this.heard; this.#since = this.now(); this.rate = rate; }
  /** The server sends on. */
  feed(data = Infinity): void { this.#put(this.heard); this.data = data; }
  /** Told to play there it stays silent, as a player's stream does in a Session, and does not begin at 0. */
  silentAtEnd(): this { this.play = async (when) => { if (!this.ended) await Stream.prototype.play.call(this, when); }; return this; }
  /** It stands for a moment without a word of it. */
  stumble(seconds: number): void { this.#from = this.heard; this.#since = this.now() + seconds; }
  /** A start that was told its time keeps to it, whatever place it is given until then. */
  #put(position: number): void {
    this.#from = Math.min(position, this.length);
    this.#since = this.#start = Math.max(this.#when, this.now() + this.delay);
  }
}

/** A source as a host's transport shows it, which may leave out whether it runs and whether it waits. */
function saying(source: Stream, ...tells: Array<'running' | 'waiting'>): SyncFollowerTransport {
  const transport = {
    play: (when?: number) => source.play(when), pause: () => source.pause(), stop: () => source.stop(),
    seek: (position: number) => source.seek(position), setRate: (rate: number) => source.setRate(rate),
    get position() { return source.position; },
  };
  for (const name of tells) Object.defineProperty(transport, name, {get: () => source[name]});
  return transport;
}

/** A Session on a clock that the test moves in the ticks of the Session's own watcher. */
function world(options: SessionTransportOptions = {}) {
  let time = 0;
  const now = () => time;
  const session = new SessionTransport(now, {leadInSeconds: 0.05, tick: {createWorker: () => null}, ...options});
  const advance = async (seconds: number) => {
    for (let ticks = Math.round(seconds / TICK); ticks > 0; ticks--) { time += TICK; await vi.advanceTimersByTimeAsync(TICK * 1000); }
  };
  /** Play, and let what does not wait for the clock settle. */
  const start = async (when?: number) => { const playing = session.play(when); void playing.catch(() => {}); await vi.advanceTimersByTimeAsync(0); return {playing}; };
  const stream = (length?: number) => new Stream(now, length);
  /** A stream as a player registers it: it ends when the media does, and its length may be unknown. */
  const streamed = (source: Stream, metadata: Partial<SessionParticipantOptions> = {}) =>
    session.register(source, {axis: 'clip-seconds', durationSeconds: source.length, endPolicy: 'participant', ended: () => source.ended, ...metadata});
  /** A member on the shared anchor, such as a decoded clip. `starts` says where it was started, `ends` counts what it reports. */
  const scheduled = (length: number, metadata: Partial<SessionParticipantOptions> = {}) => {
    const events: SessionSchedulingEvent[] = [], starts: number[] = [];
    const member = {events, starts, attachments: 0, lease: undefined as ConnectionLease | undefined, registration: undefined as ReturnType<SessionTransport['register']> | undefined};
    const quiet = {play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), setRate: vi.fn(), position: 0};
    member.registration = session.register(quiet, {axis: 'clip-seconds', durationSeconds: length, endPolicy: 'position',
      attachScheduling: binding => {
        member.attachments++;
        const off = binding.subscribe(event => {
          events.push(event);
          if (event.type === 'anchor' && !event.snapshot.paused) starts.push(+event.snapshot.originPosition.toFixed(3));
        });
        return member.lease = createConnectionLease(off);
      }, ...metadata});
    return member;
  };
  return {now, session, advance, start, stream, streamed, scheduled};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a Session that was asked to play and is not heard yet', () => {
  it('is waiting from the call until its clock runs, and says so before anything else happens', async () => {
    const w = world(), pending = deferred(), seen: SessionTransportEvent[] = [];
    w.scheduled(10, {prepare: () => pending.promise});
    w.session.subscribe(event => seen.push(event));
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    seen.length = 0;
    const playing = w.session.play();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0, ended: false});
    expect(seen[0]).toMatchObject({type: 'invalidate', command: {type: 'play'}, snapshot: {waiting: true}});
    await w.advance(8);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    pending.resolve();
    expect(await playing).toMatchObject({status: 'committed', snapshot: {paused: false, waiting: false}});
    await w.advance(1.05);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(w.session.position).toBeCloseTo(1);
    await w.session.pause();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    w.session.dispose();
  });

  it('waits for a source that still loads, too, and stops waiting when it fails', async () => {
    const w = world(), source = w.session.holdPendingSource();
    const playing = w.session.play(), refused = expect(playing).rejects.toThrow('not found');
    expect(w.session.snapshot).toMatchObject({waiting: true, pendingSourceCount: 1});
    source.reject(new Error('not found'));
    await refused;
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    w.session.dispose();
  });

  it.each(['pause', 'stop'] as const)('gives the start up at once with %s, whatever it waits for', async command => {
    const w = world(), pending = deferred();
    const member = w.scheduled(10, {prepare: () => pending.promise});
    const playing = w.session.play();
    await w.advance(1);
    const given = w.session[command]();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    expect(await given).toMatchObject({status: 'committed'});
    expect(await playing).toMatchObject({status: 'superseded'});
    pending.resolve();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    expect(member.starts).toEqual([]);
    w.session.dispose();
  });

  it('starts at the next play although the sound asked for before never came', async () => {
    const w = world(), refused = new Promise<void>(() => {});
    let permitted = false;
    const activate = vi.fn(() => permitted ? Promise.resolve() : refused);
    const member = w.scheduled(10, {activate});
    const first = w.session.play();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    permitted = true;
    expect(await w.session.play()).toMatchObject({status: 'committed'});
    expect(await first).toMatchObject({status: 'superseded'});
    expect(activate).toHaveBeenCalledTimes(2);
    expect(member.starts).toEqual([0]);
    w.session.dispose();
  });

  it('stands still at a play while it runs as well when somebody has to be waited for, and all go on from there together', async () => {
    const w = world(), first = w.scheduled(60), stream = w.stream(60), seen: SessionTransportEvent[] = [];
    w.streamed(stream);
    await w.start();
    await w.advance(2);
    const source = w.session.holdPendingSource(), {position} = w.session;
    w.session.subscribe(event => seen.push(event));
    seen.length = 0;
    const {playing} = await w.start();
    expect(seen[0]).toMatchObject({type: 'invalidate', command: {type: 'play'}, snapshot: {paused: true, waiting: true, position}});
    await w.advance(3);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position});
    expect(stream.running).toBe(false);
    const second = w.scheduled(60);
    source.release();
    expect(await playing).toMatchObject({status: 'committed', snapshot: {paused: false, waiting: false}});
    expect([first.starts.at(-1), second.starts]).toEqual([+position.toFixed(3), [+position.toFixed(3)]]);
    await w.advance(1.05);
    expect(w.session.position).toBeCloseTo(position + 1);
    expect(stream.heard).toBeCloseTo(position + 1);
    w.session.dispose();
  });

  it('puts a refused play back to what it was, and begins at the place an observer of the play asks for', async () => {
    const w = world();
    let startable = false;
    const member = w.scheduled(10, {assertStartable: () => { if (!startable) throw new Error('no device'); }});
    await expect(w.session.play()).rejects.toThrow('no device');
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    startable = true;
    let asked = false;
    w.session.subscribe(event => {
      if (event.type !== 'invalidate' || event.command.type !== 'play' || asked) return;
      asked = true;
      void w.session.seek(4);
    });
    await w.session.play();
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false, position: 4});
    expect(member.starts).toEqual([4]);
    w.session.dispose();
  });

  it('begins where it stands after a seek that an observer put another command in the place of', async () => {
    const w = world(), member = w.scheduled(60);
    await w.start();
    await w.advance(1.05);
    const off = w.session.subscribe(event => { if (event.type === 'invalidate' && event.command.type === 'seek') void w.session.pause(); });
    await w.session.seek(30);
    off();
    expect(w.session.snapshot).toMatchObject({paused: true, position: expect.closeTo(1)});
    await w.session.play();
    expect(member.starts).toEqual([0, 1]);
    await w.session.pause();
    await w.session.play();
    expect(member.starts.at(-1)).toBeLessThan(2);
    w.session.dispose();
  });

  it('shows a speed that is set meanwhile at once, and begins with it', async () => {
    const w = world(), pending = deferred(), clip = w.scheduled(60, {prepare: () => pending.promise}), stream = w.stream(60);
    w.streamed(stream);
    const {playing} = await w.start();
    const setting = [w.session.setRate(0.5), w.session.setRate(2)];
    expect(w.session.snapshot).toMatchObject({rate: 2, position: 0, paused: true, waiting: true});
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({rate: 2, position: 0});
    pending.resolve();
    await playing;
    expect((await Promise.all(setting)).map(({snapshot}) => snapshot.rate)).toEqual([2, 2]);
    await w.advance(1.05);
    expect([w.session.position, stream.heard]).toEqual([2, 2].map(value => expect.closeTo(value, 1)));
    expect(clip.events.at(-1)).toMatchObject({type: 'anchor', snapshot: {rate: 2}});
    w.session.dispose();
  });

  it('carries a seek, a speed and a loop out although the sound never comes, and begins with them once it does', async () => {
    const w = world(), stream = w.stream(60), clip = w.scheduled(60), loop = {startSeconds: 10, endSeconds: 20};
    let permitted = false;
    const asked = vi.fn(() => permitted ? Promise.resolve() : new Promise<void>(() => {}));
    w.streamed(stream, {activate: asked});
    const {playing} = await w.start();
    await w.advance(1);
    // A page that waits for its seek before it plays again comes to that play.
    expect(await w.session.seek(12)).toMatchObject({status: 'committed', snapshot: {position: 12, paused: true, waiting: true}});
    expect(await w.session.setRate(2)).toMatchObject({status: 'committed', snapshot: {rate: 2, paused: true, waiting: true}});
    expect(await w.session.setLoop(loop)).toMatchObject({status: 'committed', snapshot: {loop, paused: true, waiting: true}});
    expect([clip.starts, stream.running]).toEqual([[], false]);
    permitted = true;
    // Asked for in one go they go before the start as well.
    const again = w.session.play(), sought = w.session.seek(14);
    expect(await sought).toMatchObject({status: 'committed', snapshot: {position: 14}});
    await Promise.all([playing, again]);
    expect(clip.starts).toEqual([14]);
    await w.advance(1.05);
    expect([w.session.position, stream.heard]).toEqual([16, 16].map(value => expect.closeTo(value, 1)));
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false, rate: 2, loop});
    w.session.dispose();
  });

  it('waits for the data of the place that a seek asks for, not for those of the one it left', async () => {
    const w = world(), stream = w.stream(60), waits: Array<{at: number; arrive: () => void}> = [];
    // As a media element does: it can play once it has the data of where it stands by then.
    const prepare = () => {
      const pending = deferred();
      waits.push({at: stream.heard, arrive: pending.resolve});
      return pending.promise;
    };
    w.streamed(stream, {prepare});
    const {playing} = await w.start();
    await w.session.seek(30);
    expect([waits.length, stream.moves]).toEqual([1, ['at 30']]);
    waits[0]!.arrive();
    await w.advance(0.5);
    await playing;
    expect(stream.moves).toEqual(['at 30', 'play']);
    expect(w.session.position).toBeCloseTo(stream.heard, 2);
    w.session.dispose();
  });

  it('shows the beginning at once when a play begins anew and has to wait for somebody', async () => {
    for (const end of ['came', 'sought', 'not yet told'] as const) {
      // A busy page looks for it seldom.
      const w = world(end === 'not yet told' ? BUSY_PAGE : {}), seen: SessionTransportEvent[] = [];
      const pending = deferred(), short = w.scheduled(2);
      if (end === 'sought') await w.session.seek(2);
      else { await w.start(); await w.advance(end === 'came' ? 2.5 : 2.075); }
      expect([w.session.snapshot.ended, w.session.position >= 2]).toEqual([end === 'came', true]);
      const late = w.scheduled(1, {prepare: () => pending.promise});
      w.session.subscribe(event => seen.push(event));
      seen.length = 0;
      const {playing} = await w.start();
      expect(seen.find(({type}) => type === 'invalidate')).toMatchObject({snapshot: {paused: true, waiting: true, ended: false, position: 0}});
      await w.advance(1);
      expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, ended: false, position: 0});
      pending.resolve();
      expect(await playing).toMatchObject({status: 'committed', snapshot: {paused: false}});
      expect([short.starts.at(-1), late.starts.at(-1)]).toEqual([0, 0]);
      w.session.dispose();
    }
  });

  it('takes the time of a start from its own play, not from one that was given up', async () => {
    const w = world();
    w.scheduled(10);
    void w.session.play(20);
    await w.session.pause();
    await w.session.dispatch({type: 'play'});
    expect(w.session.clock.state.originTime).toBeCloseTo(0.05);
    w.session.dispose();
  });
});

describe('what a browser grants only inside the press', () => {
  it('is asked for in the call to play, of every member and every source that still loads, before anything is prepared', async () => {
    const w = world(), order: string[] = [];
    w.scheduled(10, {unlock: () => { order.push('member'); }, prepare: () => { order.push('prepare'); }, activate: () => { order.push('activate'); }});
    const source = w.session.holdPendingSource({unlock: () => { order.push('source'); }});
    await w.session.seek(1);
    expect(order).toEqual([]);
    const playing = w.session.play();
    expect(order.slice(0, 2)).toEqual(['member', 'source']);
    source.resolve();
    await playing;
    expect(order[2]).toBe('prepare');
    expect(order.filter(step => step === 'activate')).toHaveLength(1);
    expect(order.at(-1)).toBe('activate');
    order.length = 0;
    await w.session.dispatch({type: 'play'});
    expect(order[0]).toBe('member');
    expect(order).not.toContain('source');
    w.session.dispose();
  });

  it('leaves a refusal there to the check before the clock starts', async () => {
    const w = world(), activate = vi.fn(async () => { throw new Error('refused'); });
    w.scheduled(10, {unlock: () => { throw new Error('too early'); }});
    w.scheduled(10, {unlock: () => Promise.reject(new Error('too early')), activate});
    await expect(w.session.play()).rejects.toThrow('refused');
    expect(activate).toHaveBeenCalledOnce();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    w.session.dispose();
  });
});

describe('a member that is released while the browser still withholds its sound', () => {
  it.each(['joins a Session that runs', 'is to start with the others'])('lets its engine go at once when it %s', async (what) => {
    const w = world(), engine = {}, withheld = {identity: engine, activate: () => new Promise<void>(() => {})};
    w.scheduled(4);
    if (what.startsWith('joins')) await w.start();
    const {registration} = w.scheduled(4, withheld);
    if (!what.startsWith('joins')) await w.start();
    await w.advance(0.1);
    expect(() => w.scheduled(4, {identity: engine})).toThrow('active or settling Session lease');
    registration!.release();
    await registration!.settled;
    // Another Session can have it, or this one again.
    expect(w.scheduled(4, {identity: engine}).registration!.active).toBe(true);
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    w.session.dispose();
  });
});

describe('a stream that sounds alone', () => {
  it('is followed from the moment it is heard and never moved for what its clock says', async () => {
    const w = world(), stream = w.stream();
    Object.assign(stream, {delay: 0.4, lag: -0.1});
    w.streamed(stream);
    const playing = w.session.play();
    await w.advance(0.4);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    await w.advance(0.2);
    expect(await playing).toMatchObject({status: 'committed', snapshot: {paused: false, waiting: false}});
    for (let second = 0; second < 20; second++) {
      await w.advance(1);
      expect(Math.abs(w.session.position - stream.position)).toBeLessThan(0.03);
    }
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
  });

  it('is waited for where its data ends, and goes on by itself: nothing is skipped', async () => {
    const w = world(), stream = w.stream(20), seen: string[] = [];
    stream.data = 5;
    w.streamed(stream);
    w.session.subscribe(event => { if (event.type === 'reconcile') seen.push(`${event.operation} ${event.phase} ${event.snapshot.waiting}`); });
    await w.start();
    await w.advance(6);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, ended: false});
    expect(w.session.position).toBeCloseTo(5, 1);
    await w.advance(30);
    expect(w.session.position).toBeCloseTo(5, 1);
    expect(seen).toContain('waiting settled true');
    stream.feed();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.03);
    expect(seen.at(-1)).toBe('waiting settled false');
    await w.advance(15);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    expect(w.session.position).toBeCloseTo(20, 1);
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
  });

  it('plays on the timeline of what it says after its clock slipped', async () => {
    const w = world(), stream = w.stream();
    w.streamed(stream);
    await w.start();
    await w.advance(5);
    stream.lag = 1.3;
    await w.advance(2);
    expect(Math.abs(w.session.position - stream.position)).toBeLessThan(0.03);
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
  });

  it('is not moved for a rate, although its clock says something else at another one', async () => {
    const w = world(), stream = w.stream();
    stream.latency = 0.25;
    w.streamed(stream);
    await w.start();
    await w.advance(3);
    await w.session.setRate(1.5);
    stream.lag = -0.07;
    await w.session.setRate(0.75);
    await w.advance(2);
    expect(stream.moves).toEqual(['play']);
    expect(Math.abs(w.session.position - stream.position)).toBeLessThan(0.03);
    w.session.dispose();
  });

  it('is moved once by a seek and heard there before the timeline goes on', async () => {
    const w = world(), stream = w.stream();
    w.streamed(stream);
    await w.start();
    await w.advance(3);
    stream.delay = 2;
    const seeking = w.session.seek(30);
    await seeking;
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    expect(w.session.position).toBeCloseTo(30, 1);
    await w.advance(2);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.03);
    expect(stream.moves).toEqual(['play', 'seek 30']);
    w.session.dispose();
  });

  it.each([[0.15, false], [0.6, true]])('is waited for after a move only when that takes longer than one does: %s s, %s', async (delay, waits) => {
    const w = world(), stream = w.stream(60);
    stream.latency = 0.05;
    w.streamed(stream);
    await w.start();
    await w.advance(1);
    stream.delay = delay;
    const told: unknown[] = [];
    w.session.subscribe(({snapshot}) => { if (snapshot.waiting !== told.at(-1)) told.push(snapshot.waiting); });
    await w.session.setLoop({startSeconds: 0, endSeconds: 3});
    await w.session.seek(1);
    await w.advance(7);
    // Moved by the seek, and into two more passes.
    expect(stream.moves.filter((move) => move.startsWith('seek')).length).toBeGreaterThan(2);
    expect(told).toEqual(waits ? expect.arrayContaining([true, false]) : [false]);
    // Wherever it is heard, the timeline is with it.
    await w.advance(1);
    expect(w.session.position).toBeCloseTo(stream.heard, 1);
    w.session.dispose();
  });

  it('takes a seek, a pause and a rate while it waits for its first data', async () => {
    const w = world(), stream = w.stream();
    stream.data = 0;
    w.streamed(stream);
    const playing = w.session.play();
    await w.advance(1);
    await w.session.seek(12);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 12});
    stream.data = 12;
    await w.session.setRate(1.5);
    expect(stream.rate).toBe(1.5);
    stream.feed();
    await w.advance(1);
    expect(await playing).toMatchObject({command: {type: 'play'}});
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false, rate: 1.5});
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.05);
    stream.data = stream.heard;
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    await w.session.pause();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    stream.feed();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    expect(stream.running).toBe(false);
    w.session.dispose();
  });

  it('begins where a seek asks for that comes while it is still prepared', async () => {
    const w = world(), pending = deferred(), source = w.stream(60);
    w.streamed(source, {prepare: () => pending.promise});
    const {playing} = await w.start();
    const seeking = w.session.seek(30);
    // It is shown at once: the wait may be a long one.
    expect(w.session.snapshot).toMatchObject({position: 30, paused: true, waiting: true});
    await w.advance(1);
    expect(w.session.position).toBe(30);
    pending.resolve();
    await w.advance(0.5);
    expect([await playing, await seeking].map(({status}) => status)).toEqual(['superseded', 'committed']);
    expect(source.moves).toEqual(['at 30', 'play']);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(w.session.position).toBeCloseTo(source.heard, 2);
    // Stopped meanwhile it begins at zero again.
    const again = deferred(), other = world(), next = other.stream(60);
    other.streamed(next, {prepare: () => again.promise});
    void other.session.play().catch(() => {});
    void other.session.seek(30);
    await other.session.stop();
    again.resolve();
    await other.start();
    await other.advance(0.5);
    expect(next.heard).toBeCloseTo(0.5, 1);
    w.session.dispose();
    other.session.dispose();
  });

  it('shows and takes the newest of several places that were sought while starts waited', async () => {
    const w = world(), pending = deferred(), source = w.stream(60);
    w.streamed(source, {prepare: () => pending.promise});
    await w.start();
    void w.session.seek(30);
    void w.session.seek(20);
    void w.session.play();
    void w.session.seek(10);
    expect(w.session.position).toBe(10);
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({position: 10, waiting: true});
    pending.resolve();
    await w.advance(1);
    expect(source.moves).toEqual(['at 10', 'play']);
    expect(w.session.position).toBeCloseTo(source.heard, 2);
    w.session.dispose();
  });

  it('goes on where it was paused, without a seek that would cost sound', async () => {
    const w = world(), stream = w.stream();
    stream.lag = -0.03;
    w.streamed(stream);
    await w.start();
    await w.advance(4);
    await w.session.pause();
    await w.advance(1);
    await w.start();
    await w.advance(2);
    expect(stream.moves).toEqual(['play', 'pause', 'play']);
    expect(Math.abs(w.session.position - stream.position)).toBeLessThan(0.03);
    w.session.dispose();
  });

  it('starts at the time a start was scheduled for', async () => {
    const w = world(), stream = w.stream();
    const play = vi.spyOn(stream, 'play');
    w.streamed(stream);
    const playing = w.session.play(2);
    await w.advance(1);
    expect(await playing).toMatchObject({status: 'committed', snapshot: {holding: true, waiting: false}});
    expect(play).toHaveBeenCalledWith(2);
    await w.advance(2);
    expect(w.session.position).toBeCloseTo(1, 1);
    expect(stream.moves).toEqual(['play']);
    // While it plays, too: it is silent until then, and goes on from where it was.
    await w.start(w.now() + 2);
    await w.advance(1.95);
    expect([w.session.position, stream.heard]).toEqual([1, 1].map(value => expect.closeTo(value, 1)));
    await w.advance(1.05);
    expect([w.session.position, stream.heard]).toEqual([2, 2].map(value => expect.closeTo(value, 1)));
    expect(stream.moves).toEqual(['play', 'pause', 'play']);
    w.session.dispose();
  });

  it('ends when it ends, with an unknown or a live length as well, and starts again from zero', async () => {
    for (const durationSeconds of [null, Infinity, 3]) {
      const w = world(), stream = w.stream(3.2);
      w.streamed(stream, {durationSeconds});
      expect(w.session.snapshot.durationSeconds).toBe(durationSeconds);
      await w.start();
      await w.advance(3.1);
      expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
      await w.advance(0.5);
      expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
      expect(stream.moves).toEqual(['play']);
      await w.start();
      await w.advance(1);
      expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
      expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.05);
      w.session.dispose();
    }
  });

  it('is taken back to a loop\'s start once a pass, also when it came to its own end there', async () => {
    const w = world(), stream = w.stream(4);
    w.streamed(stream);
    await w.session.setLoop({startSeconds: 0, endSeconds: 4.05});
    await w.start();
    await w.advance(9);
    expect(stream.moves.filter(move => move.startsWith('seek'))).toHaveLength(2);
    expect(stream.moves).not.toContain('pause');
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.05);
    w.session.dispose();
  });

  it('pauses the Session when it stops before its end, and refuses the play it cannot begin', async () => {
    const w = world(), stream = w.stream();
    w.streamed(stream);
    await w.start();
    await w.advance(2);
    stream.pause();
    await w.advance(0.1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: false});
    stream.refusal = new Error('decoder failed');
    await expect(w.session.play()).rejects.toThrow('decoder failed');
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    stream.refusal = undefined;
    await w.start();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false});
    w.session.dispose();
  });

  it('is believed at once when it says itself that it has stopped', async () => {
    const w = world(), stream = w.stream(), registration = w.streamed(stream);
    await w.start();
    await w.advance(2);
    stream.pause();
    expect(w.session.snapshot).toMatchObject({paused: false});
    registration.refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: false});
    expect(w.session.position).toBeCloseTo(2, 1);
    w.session.dispose();
  });

  it('is prepared once although a member tells its length as it is prepared', async () => {
    const w = world();
    let length: number | null = null;
    const prepare = vi.fn(async () => {
      if (prepare.mock.calls.length > 9) throw new Error('prepared again and again');
      length = 7;
      member.registration!.refresh();
    });
    const member = w.scheduled(0, {durationSeconds: () => length, prepare});
    await w.session.preload();
    expect([w.session.snapshot.durationSeconds, prepare.mock.calls.length]).toEqual([7, 1]);
    await w.session.play();
    expect(w.session.snapshot).toMatchObject({paused: false, durationSeconds: 7});
    expect(prepare).toHaveBeenCalledTimes(2);
    w.session.dispose();
  });

  it('hands the start it waits for over to the source that replaces it', async () => {
    const w = world(), first = w.stream(), second = w.stream();
    first.data = 0;
    const lease = w.streamed(first);
    const playing = w.session.play();
    await w.advance(1);
    const pending = w.session.holdPendingSource();
    lease.release();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    w.streamed(second);
    pending.resolve();
    await w.advance(1);
    expect(await playing).toMatchObject({status: 'committed'});
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(Math.abs(w.session.position - second.heard)).toBeLessThan(0.05);
    w.session.dispose();
  });
});

describe('a stream beside members that keep to the clock', () => {
  it('starts early by what it needs, and is moved once when it is still off', async () => {
    const w = world(), stream = w.stream(), clip = w.scheduled(60);
    Object.assign(stream, {latency: 0.3, delay: 0.42});
    w.streamed(stream);
    await w.start();
    await w.advance(10);
    expect(clip.starts).toEqual([0]);
    expect(w.session.clock.state.originTime).toBeCloseTo(0.3);
    expect(stream.moves).toEqual(['play', expect.stringMatching(/^seek /)]);
    w.session.dispose();
  });

  it('is left alone when it is off by less than can be told', async () => {
    const w = world(), stream = w.stream(), clip = w.scheduled(60);
    stream.lag = -0.04;
    w.streamed(stream);
    await w.start();
    await w.advance(20);
    expect(stream.moves).toEqual(['play']);
    expect(clip.starts).toEqual([0]);
    w.session.dispose();
  });

  it('is not moved for one late reading at a change of the rate', async () => {
    const w = world(), stream = w.stream();
    w.scheduled(60);
    w.streamed(stream);
    await w.start();
    await w.advance(3);
    stream.lag = -0.07;
    await w.session.setRate(1.5);
    await w.advance(0.1);
    stream.lag = 0;
    await w.advance(5);
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
  });

  it('is never moved again for a lag that a move does not take away', async () => {
    const w = world(), stream = w.stream(), errors: unknown[] = [];
    w.session.subscribe(event => { if (event.type === 'operation-error') errors.push(event.error); });
    w.scheduled(60);
    stream.lag = -0.2;
    w.streamed(stream);
    await w.start();
    await w.advance(20);
    expect(stream.moves.filter(move => move !== 'play')).toHaveLength(1);
    expect(errors).toEqual([]);
    w.session.dispose();
  });

  it('is corrected once more at most for being heard later than it says, and begins its moves by as much earlier from then on', async () => {
    const w = world(), stream = w.stream();
    stream.latency = 0.05;
    stream.delay = 0.05;
    w.scheduled(60);
    w.streamed(stream);
    await w.session.setLoop({startSeconds: 2, endSeconds: 5});
    await w.start();
    await w.advance(1);
    // A move takes longer than a start here, as on a slow device.
    stream.delay = 0.2;
    const passes: Array<[number, number]> = [];
    for (let pass = 0, at = 4; pass < 4; pass++, at += 3) {
      const before = stream.moves.length;
      await w.advance(at + 2.9 - (w.now() - 0.05));
      passes.push([stream.moves.length - before, Math.round((stream.heard - w.session.position) * 100)]);
    }
    // One move into each pass; the first two were followed by a correction, which showed what it needs.
    expect(passes.map(([moves]) => moves)).toEqual([2, 1, 1, 1]);
    for (const [, apart] of passes.slice(1)) expect(Math.abs(apart)).toBeLessThanOrEqual(3);
    w.session.dispose();
  });

  it('is moved once for each time it stumbled without telling, so that it is not apart from then on', async () => {
    const w = world(), stream = w.stream(120);
    w.scheduled(120);
    w.streamed(stream);
    await w.start();
    for (const [seconds, moves] of [[0.2, 1], [0.3, 2], [0.12, 3]] as const) {
      await w.advance(4);
      stream.stumble(seconds);
      await w.advance(0.5);
      expect(w.session.position - stream.heard).toBeCloseTo(seconds);
      await w.advance(5);
      expect(w.session.position - stream.heard).toBeCloseTo(0);
      expect(stream.moves).toHaveLength(1 + moves);
    }
    w.session.dispose();
  });

  it.each([0.5, 2])('is measured in the time that passes and not in that of the music, at a speed of %s', async rate => {
    const w = world(), stream = w.stream(200);
    w.scheduled(200);
    w.streamed(stream);
    await w.session.setRate(rate);
    // A clock may read forty milliseconds late, as it does at the usual speed.
    stream.lag = -0.04 * rate;
    await w.start();
    await w.advance(5);
    await w.session.setLoop({startSeconds: 0, endSeconds: 150});
    await w.start();
    await w.advance(5);
    expect(stream.moves).toEqual(['play']);
    // An eighth of a second is one all the same.
    stream.stumble(0.125);
    await w.advance(5);
    expect(stream.moves).toHaveLength(2);
    expect(stream.heard - w.session.position).toBeCloseTo(0);
    w.session.dispose();
  });

  it('is left alone while its clock drifts, reads late for a moment, or is read seldom', async () => {
    const w = world(), stream = w.stream(120);
    w.scheduled(120);
    w.streamed(stream);
    await w.start();
    await w.advance(3);
    // Four percent slow, as no element is, for ten seconds.
    stream.setRate(0.96);
    await w.advance(10);
    stream.setRate(1);
    await w.advance(3);
    stream.lag = -0.2;
    await w.advance(0.5);
    stream.lag = 0;
    await w.advance(3);
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
    // A page that is busy reads a clock once in half a second, and an old value at that.
    const busy = world(BUSY_PAGE), other = busy.stream(120);
    busy.scheduled(120);
    busy.streamed(other);
    await busy.start();
    other.lag = -0.09;
    await busy.advance(1.7);
    other.lag = 0;
    await busy.advance(6);
    expect(other.moves).toEqual(['play']);
    busy.session.dispose();
  });

  it('is taken along when a loop is set that lies elsewhere, by itself and beside others', async () => {
    for (const alone of [false, true]) {
      const w = world(), stream = w.stream(60);
      if (!alone) w.scheduled(60);
      w.streamed(stream);
      await w.start();
      // Three passes further on, so that it looks as if it were in time already.
      await w.advance(8.05);
      await w.session.setLoop({startSeconds: 1, endSeconds: 3});
      await w.advance(0.5);
      expect(w.session.position).toBeLessThan(3);
      expect(stream.heard).toBeCloseTo(w.session.position, 1);
      w.session.dispose();
    }
  });

  it.each([[0, 2.5, true], [0, 1.6, true], [1, 2.75, true], [2.5, 3.8, false]])('is heard again behind its end when a loop from %s to %s brings the timeline to a part of it: %s', async (startSeconds, endSeconds, heard) => {
    const w = world(), stream = w.stream(2).silentAtEnd();
    w.streamed(stream);
    w.scheduled(60);
    await w.session.setLoop({startSeconds: 0, endSeconds: 4});
    await w.start();
    await w.advance(7.05);
    // Its second round is over, a second before that of the others.
    expect([stream.ended, w.session.snapshot.position]).toEqual([true, expect.closeTo(3, 1)]);
    await w.session.setLoop({startSeconds, endSeconds});
    const {position} = w.session.snapshot;
    await w.advance(0.1);
    expect([stream.running, w.session.snapshot.position]).toEqual([heard, expect.closeTo(position + 0.1, 1)]);
    if (heard) expect(stream.heard).toBeCloseTo(w.session.snapshot.position, 1);
    w.session.dispose();
  });

  it('has the speed of the Session as well when a loop brings it in after a start behind its end', async () => {
    const w = world(), long = w.stream(60), short = w.stream(2).silentAtEnd();
    await w.session.setRate(2);
    w.streamed(long);
    w.streamed(short, {positionScale: 0.75});
    await w.session.setLoop({startSeconds: 1, endSeconds: 6});
    await w.session.seek(5);
    await w.start();
    await w.advance(0.8);
    const {position} = w.session.snapshot;
    expect(position).toBeLessThan(2);
    expect([long.rate, short.rate, short.running]).toEqual([2, 1.5, true]);
    expect([long.heard, short.heard / 0.75]).toEqual([expect.closeTo(position, 1), expect.closeTo(position, 1)]);
    w.session.dispose();
  });

  it('is left alone by a play while everything sounds, and stands until the time that a play names', async () => {
    const w = world(), clip = w.scheduled(60), stream = w.stream(60);
    w.streamed(stream);
    await w.start();
    await w.advance(1.05);
    await w.start();
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    await w.advance(2);
    expect(stream.moves).toEqual(['play']);
    expect(w.session.position).toBeCloseTo(3);
    expect(clip.starts).toEqual([0, 1.05]);
    await w.start(w.now() + 2);
    await w.advance(1.95);
    expect(w.session.snapshot).toMatchObject({holding: true, waiting: false});
    expect([w.session.position, stream.heard, stream.position]).toEqual([3, 3, 3].map(value => expect.closeTo(value)));
    await w.advance(1.05);
    expect([w.session.position, stream.heard, clip.starts.at(-1)]).toEqual([4, 4, 3].map(value => expect.closeTo(value)));
    expect(stream.moves).toEqual(['play', 'pause', 'play']);
    w.session.dispose();
  });

  it.each([['play', false], ['seek', false], ['play', true], ['seek', true]] as const)('begins with a %s before the time its start was scheduled for (alone: %s)', async (command, alone) => {
    const w = world(), stream = w.stream(60), place = command === 'seek' ? 10 : 0;
    if (!alone) w.scheduled(60);
    w.streamed(stream);
    await w.start(5);
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({holding: true, position: 0});
    void (command === 'seek' ? w.session.seek(place) : w.session.play());
    await w.advance(1.05);
    expect([w.session.position, stream.heard]).toEqual([place + 1, place + 1].map(value => expect.closeTo(value, 1)));
    w.session.dispose();
  });

  it('makes everybody wait when it runs out of data, and all go on together where it stopped', async () => {
    const w = world(), stream = w.stream(), clip = w.scheduled(60);
    stream.data = 5;
    w.streamed(stream);
    await w.start();
    await w.advance(6);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    expect(clip.events.at(-1)).toMatchObject({type: 'anchor', cause: 'waiting', snapshot: {paused: true}});
    expect(w.session.position).toBeCloseTo(5, 1);
    stream.feed();
    await w.advance(2);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(clip.starts).toEqual([0, expect.closeTo(5.05, 1)]);
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.03);
    expect(stream.moves).toEqual(['play']);
    w.session.dispose();
  });

  it.each([false, true])('is waited for where its next source begins when that takes the place of the one that ran out (alone: %s)', async (alone) => {
    const w = world(), stream = w.stream(12), clip = alone ? undefined : w.scheduled(60);
    stream.data = 4;
    const {refresh} = w.streamed(stream);
    const {playing} = await w.start();
    await w.advance(5);
    await playing;
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: expect.closeTo(4)});
    // A list goes on to its next entry, which has no data yet either.
    stream.data = 0;
    stream.seek(0);
    refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    refresh();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, position: 0});
    stream.feed();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(w.session.position).toBeCloseTo(stream.heard, 1);
    if (clip) expect(clip.starts).toEqual([0, expect.closeTo(0.08, 1)]);
    w.session.dispose();
  });

  it('begins together with the others where a seek asks for that comes while it has no data', async () => {
    const w = world(), seen: SessionTransportEvent[] = [], stream = w.stream(60), clip = w.scheduled(60);
    const arrival = deferred();
    let sought = false;
    w.streamed(stream, {prepare: () => sought ? arrival.promise : undefined});
    stream.latency = stream.delay = 0.1;
    stream.data = 1;
    await w.start();
    await w.advance(1.5);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    clip.starts.length = stream.moves.length = 0;
    [sought, stream.data] = [true, 20];
    expect(await w.session.seek(20)).toMatchObject({status: 'committed', snapshot: {position: 20, paused: true, waiting: true}});
    await w.advance(1);
    expect([w.session.position, stream.heard, clip.starts]).toEqual([20, 20, []]);
    w.session.subscribe(event => seen.push(event));
    seen.length = 0;
    stream.feed();
    arrival.resolve();
    await w.advance(1.1);
    // Nobody misses the first moment there, and whoever shows the Session is told that it plays.
    expect(clip.starts).toEqual([20]);
    expect(stream.moves).toEqual(['pause', 'at 20', 'play']);
    expect([w.session.position, stream.heard]).toEqual([21, 21].map(value => expect.closeTo(value, 1)));
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.001);
    expect(seen.at(-1)!.snapshot).toMatchObject({paused: false, waiting: false});
    w.session.dispose();
  });

  it('leaves the others to begin there without it when it cannot be brought back', async () => {
    const errors: unknown[] = [], w = world({onOperationError: (_operation, error) => errors.push(error)}), stream = w.stream(60), clip = w.scheduled(60);
    const lost = new Error('The audio stream broke off.');
    let broken = false;
    w.streamed(stream, {prepare: () => broken ? Promise.reject(lost) : undefined});
    stream.data = 1;
    await w.start();
    await w.advance(1.5);
    broken = true;
    stream.refusal = lost;
    expect(await w.session.seek(20)).toMatchObject({status: 'committed'});
    await w.advance(1.05);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false, position: expect.closeTo(21, 1)});
    expect([clip.starts, errors]).toEqual([[0, 20], [lost]]);
    w.session.dispose();
  });

  it('does not go on before the others when a play has to wait for somebody else meanwhile', async () => {
    const w = world(), clip = w.scheduled(60), stream = w.stream(60);
    w.streamed(stream);
    stream.data = 1;
    await w.start();
    await w.advance(1.5);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    const source = w.session.holdPendingSource(), {playing} = await w.start();
    stream.feed();
    await w.advance(1);
    expect([w.session.snapshot.waiting, stream.heard]).toEqual([true, expect.closeTo(1)]);
    source.release();
    expect(await playing).toMatchObject({status: 'committed'});
    await w.advance(1.05);
    expect([w.session.position, stream.heard, clip.starts.at(-1)]).toEqual([2, 2, 1].map(value => expect.closeTo(value)));
    w.session.dispose();
  });

  it.each([[0, false], [1, false], [0, true], [1, true]])('stands until the time that a play names also when its data, which ended at %s, come meanwhile (alone: %s)', async (data, alone) => {
    const w = world(), stream = w.stream(60);
    if (!alone) w.scheduled(60);
    w.streamed(stream);
    stream.data = data;
    await w.start(w.now() + 0.5);
    await w.advance(2);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    await w.start(w.now() + 3);
    stream.feed();
    await w.advance(2.9);
    expect([w.session.position, stream.heard]).toEqual([data, data].map(value => expect.closeTo(value, 1)));
    await w.advance(1.1);
    expect([w.session.position, stream.heard]).toEqual([data + 1, data + 1].map(value => expect.closeTo(value, 1)));
    w.session.dispose();
  });

  it.each([['has ended', false], ['has ended', true], ['stands ready', false], ['stands ready', true]] as const)(
    'keeps to the time a start was scheduled for when it %s and a loop puts the timeline elsewhere before that (alone: %s)', async (state, alone) => {
      const w = world(), stream = w.stream(12), seen: SessionTransportEvent[] = [];
      if (!alone) w.scheduled(60);
      w.streamed(stream);
      await w.session.seek(state === 'has ended' ? 20 : 11);
      if (alone && state === 'has ended') await w.session.setLoop({startSeconds: 19, endSeconds: 30});
      await w.start(4);
      await w.advance(1);
      w.session.subscribe(event => seen.push(event));
      await w.session.setLoop({startSeconds: 2, endSeconds: 8});
      const place = w.session.position;
      await w.advance(2.9);
      expect([stream.heard, w.session.position]).toEqual([place, place]);
      expect(seen.filter(({snapshot}) => snapshot.waiting)).toEqual([]);
      await w.advance(1.1);
      expect([stream.running, stream.heard, w.session.position]).toEqual([true, ...[place + 1, place + 1].map(value => expect.closeTo(value, 1))]);
      w.session.dispose();
    });

  it('holds nobody up once it is released or has failed', async () => {
    for (const how of ['release', 'fail'] as const) {
      const w = world(), stream = w.stream(), clip = w.scheduled(60);
      stream.data = 5;
      const lease = w.streamed(stream);
      await w.start();
      await w.advance(6);
      expect(w.session.snapshot.waiting).toBe(true);
      if (how === 'release') lease.release(); else stream.pause();
      await w.advance(1);
      expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
      expect(clip.starts).toHaveLength(2);
      expect(w.session.position).toBeCloseTo(5.9, 0);
      w.session.dispose();
    }
  });

  it.each(['play', 'seek'] as const)('is waited for, too, where a list goes on to it in the middle of a %s', async command => {
    const w = world(), next = w.stream(), heard = deferred(), entry = new TransportClock(w.now);
    next.data = 0;
    // An entry of 1 s that keeps to the clock. Told to play behind its end, the list goes on to the next one, which has no data yet.
    let streams = false;
    w.session.register({
      play: (when = w.now()) => {
        if (entry.positionAt(w.now()) < 1) { entry.startAt(when, entry.positionAt(w.now())); return; }
        streams = true;
        void next.play(when);
        return heard.promise;
      },
      pause: () => { entry.pause(w.now()); next.pause(); },
      stop: () => { entry.pause(w.now()); next.stop(); },
      seek: seconds => { if (streams) next.seek(seconds); else entry.seekTo(seconds, w.now()); },
      setRate: rate => next.setRate(rate),
      get position() { return streams ? next.position : entry.positionAt(w.now()); },
      get running() { return streams ? next.running : !entry.paused; },
      get waiting() { return streams && next.waiting; },
      get clock() { return streams ? undefined : entry; },
    }, {axis: 'queue-entry-seconds', durationSeconds: null, endPolicy: 'participant', ended: () => false});
    if (command === 'seek') await w.session.play();
    const behind = w.session.seek(5);
    if (command === 'play') { await behind; void w.session.play(); }
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, pending: false});
    // It takes a place meanwhile, as at any other wait.
    expect(await w.session.seek(0)).toMatchObject({status: 'committed', snapshot: {position: 0, waiting: true}});
    next.feed();
    heard.resolve();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    expect(Math.abs(w.session.position - next.heard)).toBeLessThan(0.05);
    expect(next.heard).toBeCloseTo(1, 1);
    w.session.dispose();
  });

  it('is not what a member with a clock of its own is taken for, which says that it waits until it has started: the play settles with that start', async () => {
    const w = world(), ready = deferred(), entry = new TransportClock(w.now);
    let settled = false;
    w.session.register({
      play: (when = w.now()) => ready.promise.then(() => entry.startAt(Math.max(when, w.now()), 0)),
      pause: () => entry.pause(w.now()), stop: () => entry.pause(w.now()), seek: seconds => entry.seekTo(seconds, w.now()), setRate: () => {},
      get position() { return entry.positionAt(w.now()); },
      get running() { return true; },
      get waiting() { return entry.paused; },
      clock: entry,
    }, {axis: 'queue-entry-seconds', durationSeconds: 10, endPolicy: 'participant', ended: () => false});
    const playing = w.session.play().then(commit => { settled = true; return commit; });
    await w.advance(1);
    expect(settled).toBe(false);
    ready.resolve();
    await w.advance(0.1);
    expect(settled).toBe(true);
    expect(await playing).toMatchObject({status: 'committed'});
    w.session.dispose();
  });

  it('is told where to start when it begins to stream after the others', async () => {
    const w = world(), stream = w.stream(), clip = w.scheduled(60);
    await w.start();
    await w.advance(3);
    w.streamed(stream);
    await w.advance(2);
    expect(clip.starts).toEqual([0]);
    expect(Math.abs(w.session.position - stream.heard)).toBeLessThan(0.05);
    w.session.dispose();
  });

  it('takes the timeline over when the others have ended', async () => {
    const w = world(), stream = w.stream(8);
    w.scheduled(3);
    stream.lag = -0.04;
    w.streamed(stream, {durationSeconds: null});
    await w.start();
    await w.advance(5);
    stream.lag = -0.1;
    await w.advance(2);
    expect(Math.abs(w.session.position - stream.position)).toBeLessThan(0.05);
    expect(stream.moves).toEqual(['play']);
    await w.advance(2);
    expect(w.session.snapshot).toMatchObject({ended: true, paused: true});
    w.session.dispose();
  });
});

describe('the end of a member', () => {
  it('is told apart from any other stop, at the anchor where the Session stands', async () => {
    const w = world(), clip = w.scheduled(2);
    await w.start();
    await w.advance(2.5);
    const ends = clip.events.filter(event => event.cause === 'end');
    expect(ends.map(({type, snapshot}) => [type, snapshot.paused])).toEqual([['invalidate', false], ['anchor', true]]);
    expect(ends[1]!.snapshot.originPosition).toBe(2);
    expect(w.session.snapshot).toMatchObject({ended: true, paused: true, waiting: false, position: 2});
    w.session.dispose();
  });

  it('is not started again behind its end by a seek, a rate or a play', async () => {
    const w = world();
    const clip = {play: vi.fn(() => { clip.running = true; }), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), setRate: vi.fn(), position: 0, running: false};
    w.session.register(clip, {axis: 'clip-seconds', durationSeconds: 2, endPolicy: 'position'});
    w.scheduled(20);
    await w.session.seek(5);
    await w.session.play();
    await w.advance(1);
    await w.session.setRate(1.5);
    await w.session.seek(8);
    expect(clip.play).not.toHaveBeenCalled();
    await w.session.seek(1);
    expect(clip.play).toHaveBeenCalledOnce();
    w.session.dispose();
  });

  // Told to play at its end, a media element or a host's player begins again at 0.
  it.each([
    ['its length alone', {}],
    ['its length, although it says so itself as well', {saysSo: true}],
    ['its own word', {saysSo: true, endPolicy: 'participant'}],
    ['its own word, of a length nobody knows', {saysSo: true, durationSeconds: null}],
  ] as const)('is not started again behind it when what tells it is %s', async (_, {saysSo, ...told}: {saysSo?: true} & Partial<SessionParticipantOptions>) => {
    for (const tells of [['running', 'waiting'], ['running'], []] as const) {
      const errors: unknown[] = [], w = world({onOperationError: (operation, error) => errors.push([operation, error])}), short = w.stream(3);
      w.scheduled(60);
      w.session.register(saying(short, ...tells), {axis: 'clip-seconds', durationSeconds: 3, ...(saysSo ? {ended: () => short.ended} : {}), ...told});
      const sounds = async (command: () => unknown) => {
        const before = short.moves.length;
        await Promise.all([command(), w.advance(2)]);
        return short.moves.slice(before).includes('play');
      };
      await w.start();
      await w.advance(1);
      expect(await sounds(() => w.session.seek(20)), 'a seek').toBe(false);
      expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
      expect(await sounds(() => w.session.setRate(1.5)), 'a rate').toBe(false);
      expect(await sounds(() => w.session.setLoop({startSeconds: 4, endSeconds: 9})), 'a loop').toBe(false);
      expect(await sounds(() => w.session.play()), 'a play').toBe(false);
      await w.session.pause();
      expect(await sounds(() => w.session.play()), 'a pause and a play').toBe(false);
      expect(errors).toEqual([]);
      expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
      // Taken back before its end it sounds from there, once.
      await w.session.setLoop(null);
      expect(await sounds(() => w.session.seek(0.5))).toBe(true);
      expect(short.moves.filter(move => move === 'play')).toHaveLength(2);
      w.session.dispose();
    }
  });

  // Many a host hears of the end as an event, which comes only to what plays.
  it.each(['a seek while it plays', 'a seek in a pause', 'a seek before the first play', 'its late arrival', 'its arrival while the Session waits'])(
    'does not keep the Session from its end behind it, after %s, when the member says that it has ended only once it has played to there', async (how) => {
      for (const tells of [['running', 'waiting'], ['running'], []] as const) {
        // Only a stream tells that it waits.
        if (how === 'its arrival while the Session waits' && tells.length < 2) continue;
        const w = world(), short = w.stream(3), long = w.stream(8);
        const join = (source: Stream) => {
          let over = false;
          w.session.register(saying(source, ...tells), {axis: 'clip-seconds', durationSeconds: source.length, ended: () => over ||= source.finished});
        };
        join(long);
        if (!/arrival/.test(how)) join(short);
        if (how !== 'a seek before the first play') {
          await w.start();
          await w.advance(1);
        }
        if (how === 'a seek in a pause') await w.session.pause();
        await w.session.seek(5);
        if (how === 'its arrival while the Session waits') {
          long.data = 5;
          await w.advance(0.5);
          expect(w.session.snapshot.waiting).toBe(true);
        }
        if (/arrival/.test(how)) join(short);
        else if (how !== 'a seek while it plays') await w.start();
        long.feed();
        await w.advance(2.5);
        expect(short.position).toBe(3);
        expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
        await w.advance(1);
        expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 8});
        expect(short.moves.filter(move => move === 'play')).toHaveLength(how === 'a seek before the first play' || /arrival/.test(how) ? 0 : 1);
        w.session.dispose();
      }
    });

  it.each([
    ['a seek while the Session plays', async ({session}, place) => { await session.seek(place); }],
    ['a seek in a pause', async ({session, start}, place) => { await session.pause(); await session.seek(place); await start(); }],
    ['a stop', async ({session, start}) => { await session.stop(); await start(); }],
    ['a play after the end of the whole', async ({advance, start}) => { await advance(4); await start(); }],
    ['a loop in a pause', async ({session, start}, place) => { await session.pause(); await session.setLoop({startSeconds: place, endSeconds: place + 2}); await start(); }],
  ] satisfies Array<[string, (w: ReturnType<typeof world>, place: number) => Promise<void>]>)('is behind it once it is taken back by %s, also when it says until its next start that it has ended', async (how, takeBack) => {
    for (const tells of [['running', 'waiting'], ['running'], []] as const) for (const durationSeconds of [3, null]) for (const offsetSeconds of [0, 0.5]) for (const place of how.startsWith('a seek') ? [0, 1] : [0]) {
      const w = world(), short = w.stream(3);
      let over = false;
      const transport = saying(short, ...tells), play = transport.play.bind(transport);
      transport.play = (when) => { over = false; return play(when); };
      w.scheduled(8);
      w.session.register(transport, {axis: 'clip-seconds', durationSeconds, offsetSeconds, ...(durationSeconds === null ? {endPolicy: 'participant'} : {}), ended: () => over ||= short.finished});
      await w.start();
      await w.advance(5);
      expect(short.moves.filter(move => move === 'play')).toHaveLength(1);
      await takeBack(w, place);
      await w.advance(1.05);
      expect([short.moves.filter(move => move === 'play').length, short.running, short.heard]).toEqual([2, true, expect.closeTo(w.session.position + offsetSeconds, 1)]);
      if (!w.session.snapshot.loop) expect(w.session.position).toBeCloseTo(place + 1, 1);
      w.session.dispose();
    }
  });
});

describe('the end of the whole', () => {
  it.each([0.5, 0.61, 0.72, 0.83, 0.94])('is found in the tick in which it comes, after %s s', async (length) => {
    const w = world();
    w.scheduled(length);
    await w.start();
    while (!w.session.snapshot.ended && w.now() < 2) await w.advance(TICK);
    expect(w.now() - (length + 0.05)).toBeLessThan(TICK + 1e-6);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, position: length});
    w.session.dispose();
  });

  it.each(['clips', 'a clip and a stream', 'members that tell a length and their end'])('comes with a seek behind it, of %s', async (kind) => {
    const w = world(), seen: SessionTransportEvent[] = [], stream = w.stream(4);
    w.scheduled(2);
    if (kind === 'clips') w.scheduled(4);
    else if (kind === 'a clip and a stream') w.streamed(stream);
    else w.session.register(saying(stream, 'running'), {axis: 'clip-seconds', durationSeconds: 4, ended: () => stream.ended});
    await w.start();
    await w.advance(1);
    w.session.subscribe(event => seen.push(event));
    seen.length = 0;
    expect(await w.session.seek(20)).toMatchObject({status: 'committed', snapshot: {paused: true, waiting: false, ended: true, position: 4}});
    expect(seen.filter(({type, snapshot}) => type === 'commit' && !snapshot.paused)).toEqual([]);
    await w.start();
    await w.advance(1.05);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false, position: expect.closeTo(1, 1)});
    w.session.dispose();
  });

  it('comes with the loop that held it off, when that is taken away behind it', async () => {
    const w = world();
    w.scheduled(2);
    await w.session.setLoop({startSeconds: 0, endSeconds: 6});
    await w.start();
    await w.advance(4);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    expect(await w.session.setLoop(null)).toMatchObject({status: 'committed', snapshot: {paused: true, ended: true, loop: null}});
    w.session.dispose();
  });

  it('is not where members end that tell a length and nothing else, but a play begins anew there', async () => {
    const w = world(), stream = w.stream(3);
    w.session.register(saying(stream, 'running'), {axis: 'clip-seconds', durationSeconds: 3});
    await w.start();
    await w.advance(5);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    await w.session.pause();
    await w.start();
    await w.advance(1.05);
    expect([w.session.position, stream.heard]).toEqual([1, 1].map(value => expect.closeTo(value, 1)));
    w.session.dispose();
  });

  it('has come as soon as a member tells its own, and a play from there begins anew', async () => {
    // A busy page looks for the end seldom.
    const w = world(BUSY_PAGE), clip = w.scheduled(2);
    await w.start();
    await w.advance(2.075);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    clip.registration!.refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 2});
    await w.session.play();
    expect(clip.starts).toEqual([0, 0]);
    // Nobody has told it yet.
    await w.advance(2.075);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    await w.session.play();
    expect(clip.starts).toEqual([0, 0, 0]);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    await w.advance(1.05);
    expect(w.session.position).toBeCloseTo(1);
    w.session.dispose();
  });

  it('is found where it lies, whatever the axis of the member is reckoned from', async () => {
    // Session second 0.3 is the end of this member; reckoned from there, it is a hair before it.
    const w = world(), member = w.scheduled(1, {offsetSeconds: 0.1, positionScale: 3});
    expect(w.session.snapshot.durationSeconds).toBe(0.3);
    await w.session.seek(0.3);
    await w.start();
    await w.advance(0.1);
    expect([member.starts, w.session.snapshot.paused]).toEqual([[0.1], false]);
    w.session.dispose();
  });

  it('is where a play begins anew as well when a seek has put the Session there, and nowhere before', async () => {
    const w = world(), clip = w.scheduled(2), stream = w.stream(4);
    w.streamed(stream);
    await w.session.seek(4);
    await w.start();
    await w.advance(1);
    expect([clip.starts, w.session.snapshot.ended]).toEqual([[0], false]);
    expect(w.session.position).toBeCloseTo(0.95, 1);
    await w.advance(3.5);
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 4});
    // The stream says that it has ended until it is moved, which is not what counts after the move.
    await w.session.seek(3);
    await w.start();
    await w.advance(0.5);
    expect(w.session.position).toBeCloseTo(3.5, 1);
    await w.session.pause();
    // Asked for after the play it is where that one is meant to go.
    void w.session.play();
    void w.session.seek(5);
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true});
    w.session.dispose();
  });

  it.each(['a clip', 'a stream'])('is where a play begins anew also when %s that was still to come turns out to end before the place', async kind => {
    const w = world(), stream = w.stream(2).silentAtEnd();
    await w.session.seek(5);
    const pending = w.session.holdPendingSource();
    const {playing} = await w.start();
    expect(w.session.snapshot).toMatchObject({waiting: true, position: 5});
    // Of a stream the length is known only once it can play.
    let length: number | null = null, arrive!: () => void;
    const clip = kind === 'a clip' ? w.scheduled(2) : undefined;
    const arrives = new Promise<void>((resolve) => { arrive = () => { length = 2; resolve(); }; });
    if (!clip) w.streamed(stream, {durationSeconds: () => length, prepare: () => arrives});
    pending.release();
    await w.advance(0.5);
    if (!clip) { expect(w.session.snapshot).toMatchObject({waiting: true, position: 5}); arrive(); await w.advance(0.5); }
    await playing;
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false, position: expect.closeTo(0.45, 1)});
    if (clip) expect(clip.starts).toEqual([0]); else expect(stream.heard).toBeCloseTo(0.45, 1);
    w.session.dispose();
  });

  it('comes with a seek behind it as soon as the last member says so, although the clock has not set off from there', async () => {
    const w = world(), found: unknown[] = [];
    // An engine tells its end a moment after it finds nothing to start.
    const tells = (member: ReturnType<typeof w.scheduled>, length: number) => w.session.scheduling.subscribe((event) => {
      if (event.type === 'anchor' && !event.snapshot.paused && event.snapshot.originPosition >= length) queueMicrotask(() => {
        member.registration!.refresh();
        found.push([length, w.session.snapshot.ended, w.session.snapshot.paused]);
      });
    });
    tells(w.scheduled(2), 2);
    tells(w.scheduled(4), 4);
    await w.start();
    await w.advance(1);
    await w.session.seek(3);
    expect([w.session.position, found]).toEqual([3, [[2, false, false]]]);
    found.length = 0;
    const commit = await w.session.seek(9);
    expect([commit.status, w.session.position, found]).toEqual(['committed', 4, [[2, true, true], [4, true, true]]]);
    w.session.dispose();
  });

  it('comes at once, and where the Session stands, when the stream it waits for ends instead of going on', async () => {
    const w = world(), at = {position: 0, waiting: false, running: true, ended: false};
    // As a queue does between two entries, and after its last.
    const queue = {play: async () => { at.running = true; }, pause: () => { at.running = false; }, stop: () => {}, seek: () => {},
      get position() { return at.position; }, get waiting() { return at.waiting; }, get running() { return at.running; }};
    const registration = w.session.register(queue, {axis: 'queue-entry-seconds', durationSeconds: null, endPolicy: 'participant', ended: () => at.ended});
    await w.start();
    for (let position = 0; position < 3; position += TICK) { at.position = position; await w.advance(TICK); }
    at.waiting = true;
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: true});
    const {position} = w.session;
    expect(position).toBeCloseTo(3, 1);
    Object.assign(at, {waiting: false, running: false, ended: true, position: 0});
    registration.refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    expect(w.session.position).toBeCloseTo(position, 5);
    w.session.dispose();
  });

  it('is not told by a member that is not over, nor by one that ends while others play on', async () => {
    const w = world(), clip = w.scheduled(2);
    w.scheduled(4);
    await w.start();
    await w.advance(1);
    clip.registration!.refresh();
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    await w.advance(1.075);
    clip.registration!.refresh();
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    w.session.dispose();
  });

  it('lies at the length that was told, although the stream was a moment shorter', async () => {
    const w = world(), stream = w.stream(9.9);
    const registration = w.streamed(stream, {durationSeconds: 10});
    await w.start();
    await w.advance(9.95);
    registration.refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 10, durationSeconds: 10});
    await w.start();
    expect(stream.heard).toBe(0);
    await w.advance(1);
    expect(w.session.position).toBeCloseTo(stream.heard, 1);
    w.session.dispose();
  });

  it.each([['tells that it waits', ['running', 'waiting']], ['can only be sampled', ['running']]] as const)(
    'leaves its last moment to a member that is heard later than the timeline, when it %s', async (_, tells) => {
      const w = world(), late = w.stream(0.6);
      late.delay = 0.14;
      w.scheduled(0.6);
      w.session.register(saying(late, ...tells), {axis: 'clip-seconds', durationSeconds: 0.6, endPolicy: 'position'});
      await w.start();
      await w.advance(0.675);
      expect(w.session.position).toBeGreaterThan(0.6);
      expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
      await w.advance(0.1);
      expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 0.6});
      expect(late.moves.at(-1)).toBe('play');
      expect(late.heard).toBe(0.6);
    });

  it('waits no longer than a quarter of a second for that, and not for a list that begins its next entry', async () => {
    const w = world(), stuck = w.stream(0.6);
    w.session.register(stuck, {axis: 'clip-seconds', durationSeconds: 0.6, endPolicy: 'position'});
    await w.start();
    await w.advance(0.55);
    stuck.stumble(5);
    await w.advance(0.2);
    expect(w.session.snapshot).toMatchObject({paused: false, ended: false});
    await w.advance(0.15);
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true, position: 0.6});
    const other = world(), list = {play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), running: true, get position() { return other.session.position % 0.6; }};
    other.session.register(list, {axis: 'clip-seconds', durationSeconds: 0.6, endPolicy: 'position'});
    await other.start();
    await other.advance(0.625);
    expect(other.session.snapshot).toMatchObject({paused: false, ended: false});
    await other.advance(TICK);
    expect(other.session.snapshot).toMatchObject({paused: true, ended: true});
  });

  it.each([['after its start', 0.19, false], ['after its start', 0.19, true], ['at its start', 0, false], ['at its start', 0, true]] as const)(
    'is reached %s by a stream whose last data come late, before it is heard to go on (%s s played, beside another: %s)', async (_, played, beside) => {
      const w = world(), source = w.stream(0.02 + played);
      source.data = played;
      if (beside) w.scheduled(0.5);
      w.session.register(source, {axis: 'clip-seconds', durationSeconds: source.length, endPolicy: 'position'});
      const {playing} = await w.start();
      await w.advance(1);
      expect(w.session.snapshot).toMatchObject({paused: true, waiting: true, ended: false});
      source.feed();
      await w.advance(0.2);
      await playing;
      expect(w.session.snapshot).toMatchObject(beside ? {paused: false, waiting: false, ended: false} : {paused: true, waiting: false, ended: true});
      await w.advance(0.5);
      expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: true});
    });

  it('does not move a stream any more that plays on behind the length it told', async () => {
    const w = world(), longer = w.stream(1.2);
    longer.delay = 0.14;
    w.scheduled(3);
    w.streamed(longer, {durationSeconds: 0.5, endPolicy: 'position'});
    await w.start();
    await w.advance(1.5);
    expect(longer.moves).toEqual(['play']);
    expect(longer.finished).toBe(true);
  });
});

describe('a stream that broke off', () => {
  it.each([false, true])('leaves nobody to play for once the last one that sounded is released (while a source loads: %s)', async (loads) => {
    const w = world(), stream = w.stream(60), clip = w.scheduled(60);
    w.streamed(stream);
    await w.start();
    await w.advance(1);
    stream.pause();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false, waiting: false});
    const next = loads ? w.session.holdPendingSource() : undefined;
    clip.registration!.release();
    await w.advance(0.1);
    // What still loads goes on where it comes in.
    expect(w.session.snapshot.paused).toBe(!loads);
    next?.release();
    await w.advance(0.1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: false});
    await w.start();
    await w.advance(1.05);
    expect([stream.running, stream.heard]).toEqual([true, expect.closeTo(w.session.position, 1)]);
    w.session.dispose();
  });
});

describe('a member whose engine left the schedule by itself', () => {
  it('pauses a Session in which nothing else sounds, and comes back with the next play', async () => {
    const w = world(), clip = w.scheduled(20);
    await w.start();
    await w.advance(3);
    clip.lease!.release();
    clip.registration!.refresh();
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false, ended: false});
    expect(w.session.position).toBeCloseTo(2.95);
    await w.session.play();
    await w.advance(1);
    expect(clip.attachments).toBe(2);
    expect(clip.starts).toEqual([0, 2.95]);
    expect(w.session.snapshot).toMatchObject({paused: false});
    w.session.dispose();
  });

  it('is why a play fails when nobody else is there and it cannot be brought back', async () => {
    const w = world();
    let broken = false;
    const clip = w.scheduled(20, {prepare: () => { if (broken) throw new Error('processor gone'); }});
    await w.start();
    await w.advance(1);
    clip.lease!.release();
    clip.registration!.refresh();
    broken = true;
    await expect(w.session.play()).rejects.toThrow('processor gone');
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    broken = false;
    await w.session.play();
    expect(w.session.snapshot).toMatchObject({paused: false});
    w.session.dispose();
  });

  it('is noticed without being told of it', async () => {
    const w = world(), clip = w.scheduled(20);
    await w.start();
    await w.advance(3);
    clip.lease!.release();
    await w.advance(0.3);
    expect(w.session.snapshot).toMatchObject({paused: true, ended: false});
    w.session.dispose();
  });

  it('is silent beside others, in the way of no command, and back with the next anchor', async () => {
    const w = world(), clip = w.scheduled(20), other = w.scheduled(20);
    let broken = false;
    const third = w.scheduled(20, {prepare: () => { if (broken) throw new Error('processor gone'); }});
    await w.start();
    await w.advance(2);
    clip.lease!.release();
    third.lease!.release();
    broken = true;
    clip.registration!.refresh();
    expect(w.session.snapshot).toMatchObject({paused: false});
    expect(await w.session.seek(8)).toMatchObject({status: 'committed'});
    expect(await w.session.setRate(2)).toMatchObject({status: 'committed'});
    await w.advance(0.5);
    expect(w.session.snapshot).toMatchObject({paused: false, rate: 2});
    expect(other.starts).toHaveLength(3);
    expect(clip.attachments).toBe(2);
    expect(clip.starts.at(-1)).toBeGreaterThanOrEqual(8);
    expect(third.attachments).toBe(1);
    // Nor of a play: what it says of itself is its error.
    const errors: unknown[] = [];
    w.session.subscribe(event => { if (event.type === 'participant-error') errors.push(event.error); });
    await w.session.pause();
    expect(await w.session.play()).toMatchObject({status: 'committed', snapshot: {paused: false}});
    expect(errors).toEqual([new Error('processor gone')]);
    broken = false;
    await w.session.play();
    expect(third.attachments).toBe(2);
    w.session.dispose();
  });

  it('counts as ended once the others have', async () => {
    const w = world(), clip = w.scheduled(20);
    w.scheduled(4);
    await w.start();
    await w.advance(2);
    clip.lease!.release();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: false});
    await w.advance(1.5);
    expect(w.session.snapshot).toMatchObject({paused: true, ended: true});
    w.session.dispose();
  });
});

describe('what shows and steers a Session that waits', () => {
  function control(session: SessionTransport) {
    const sent: string[] = [], module = new SessionControl({session, clock: new ManualMessageClock(0)});
    for (const port of ['start', 'stop', 'end'] as const) module.outputs[port].subscribe(() => sent.push(port));
    module.activate();
    const playing = () => module.params.get('playing')!.snapshot.baseValue;
    return {module, sent, playing};
  }

  it('shows it as playing, and starts when it is heard', async () => {
    const w = world(), stream = w.stream(), {module, sent, playing} = control(w.session), port = createTransportPort(w.session);
    stream.data = 0;
    w.streamed(stream);
    module.play();
    expect([module.playing, playing(), port.snapshot().playing, port.snapshot().waiting]).toEqual([true, 1, false, true]);
    await w.advance(2);
    expect(sent).toEqual([]);
    stream.feed(3);
    await w.advance(1);
    expect(sent).toEqual(['start']);
    expect(port.snapshot()).toMatchObject({playing: true, waiting: false});
    await w.advance(3);
    expect(port.snapshot()).toMatchObject({playing: false, waiting: true});
    expect([module.playing, playing()]).toEqual([true, 1]);
    stream.feed();
    await w.advance(1);
    expect(sent).toEqual(['start']);
    module.dispose();
    w.session.dispose();
  });

  it('gives a start up with the same press that would pause it, and stops one that was heard', async () => {
    const w = world(), stream = w.stream(), {module, sent, playing} = control(w.session);
    stream.data = 0;
    w.streamed(stream);
    module.toggle();
    await w.advance(1);
    module.toggle();
    await w.advance(1);
    expect(w.session.snapshot).toMatchObject({paused: true, waiting: false});
    expect([module.playing, playing(), sent]).toEqual([false, 0, []]);
    stream.feed(2);
    module.toggle();
    await w.advance(4);
    expect(w.session.snapshot.waiting).toBe(true);
    module.toggle();
    await w.advance(1);
    expect(sent).toEqual(['start', 'stop']);
    module.dispose();
    w.session.dispose();
  });

  it('is a pause to those who follow its music, until the stream is heard and again where it stands still', async () => {
    const w = world(), stream = w.stream(20), told: unknown[] = [];
    stream.data = 0;
    w.streamed(stream);
    const time = createMusicalTimeSource(w.session, () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}));
    const release = time.subscribe(change => told.push(`${change} ${time.playing()}`));
    const next = async (seconds: number) => { told.length = 0; await w.advance(seconds); return [...told]; };
    await w.start();
    expect([...told]).toEqual(['pause false']);
    expect(await next(2)).toEqual([]);
    stream.feed(3);
    expect(await next(2)).toEqual(['play true']);
    expect(await next(3)).toEqual(['pause false']);
    stream.feed();
    expect(await next(2)).toEqual(['play true']);
    told.length = 0;
    await w.session.seek(19);
    expect(told[0]).toMatch(/^seek/);
    expect((await next(2)).slice(-2)).toEqual(['end false', 'pause false']);
    release();
    w.session.dispose();
  });
});
