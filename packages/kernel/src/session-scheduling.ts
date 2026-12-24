import {loopIterationAt, type TransportClockReader} from './transport';
import {foldLoop, type SyncLoopRegion, type TransportCommand} from './sync';

/**
 * The Session's scheduling binding at one moment: its epoch and phase, the anchor
 * between reference time and position, the rate, and whether it is paused.
 */
export interface SessionSchedulingSnapshot {
  readonly epoch: number;
  readonly phase: 'invalidated' | 'ready' | 'disposed';
  readonly referenceTime: number;
  readonly originTime: number;
  readonly originPosition: number;
  readonly rate: number;
  readonly paused: boolean;
  readonly holding: boolean;
  readonly loop: Readonly<SyncLoopRegion> | null;
}

/** A stretch of reference time a scheduler fills: its epoch, its loop pass, and its reference and position bounds. */
export interface SessionScheduleSegment {
  readonly epoch: number;
  /** Zero includes the intro and first pass; later loop passes increment it. */
  readonly iteration: number;
  readonly referenceStart: number;
  readonly referenceEnd: number;
  readonly positionStart: number;
  readonly positionEnd: number;
  readonly rate: number;
}

/** How far ahead, in seconds, the time that a command is for may lie: a message is delivered less than that before its own. */
const MOMENT_AHEAD = 0.1;

/** The clock time at which a command given for `when` acts: then, where that has passed or comes in a moment, and now where it lies further ahead. */
export const actsAt = (now: number, when = now): number => when <= now + MOMENT_AHEAD ? when : now;

/**
 * The passes the Session plays from `from` on, each whole to its loop's end and one after another without end; one that
 * ends at `Infinity` where it does not loop, and none while it is paused. A start armed for later begins at its origin.
 * This is the only place that reckons them: every boundary comes from the anchor, never from the pass before. Adding
 * durations and folding the sum can leave a value a hair below a boundary, and make a pass of no length. A loop shorter
 * than the clock can tell ends the row.
 */
export function* schedulePasses(state: SessionSchedulingSnapshot, from: number): Generator<SessionScheduleSegment, void, undefined> {
  if (state.paused) return;
  const {loop, rate, epoch, originTime, originPosition} = state;
  let start = state.holding ? Math.max(from, originTime) : from;
  const raw = originPosition + (start - originTime) * rate;
  if (!loop) {
    yield Object.freeze({epoch, iteration: 0, referenceStart: start, referenceEnd: Infinity, positionStart: raw, positionEnd: Infinity, rate});
    return;
  }
  const {startSeconds, endSeconds} = loop, period = endSeconds - startSeconds;
  const endOf = (iteration: number) => originTime + (endSeconds + iteration * period - originPosition) / rate;
  let iteration = loopIterationAt(raw, startSeconds, endSeconds);
  let position = foldLoop(raw, loop, iteration);
  // At a boundary the pass that ends there is over.
  if (endOf(iteration) <= start) { iteration++; position = startSeconds; }
  for (;;) {
    const end = endOf(iteration);
    if (!(end > start)) return;
    yield Object.freeze({epoch, iteration, referenceStart: start, referenceEnd: end, positionStart: position, positionEnd: endSeconds, rate});
    start = end;
    position = startSeconds;
    iteration++;
  }
}

/**
 * Why the scheduling binding changed: a command, `end` when the Session came to
 * its own end, or `waiting` when a stream made it stand still, go on, or step to
 * what the stream plays.
 */
export type SessionSchedulingCause = TransportCommand['type'] | 'end' | 'waiting';

/**
 * A change of the Session's scheduling binding: invalidated, anchored or disposed,
 * with the snapshot and what caused it. An engine whose own end lies at a paused
 * anchor with the cause `end` has played to it, even when its browser has not
 * said so yet.
 */
export interface SessionSchedulingEvent {
  readonly type: 'invalidate' | 'anchor' | 'dispose';
  readonly snapshot: SessionSchedulingSnapshot;
  readonly cause?: SessionSchedulingCause;
  /** Of an anchor: the reference time that what caused it acted at. A pause can be given for a moment ahead, or ago. */
  readonly at?: number;
}

/** A borrowed read-only view of one authority, mapped into one named local axis. */
export interface SessionSchedulingBinding {
  readonly authority: object;
  readonly axis: string;
  readonly epoch: number;
  /** Continuous unwrapped position; use segments to schedule wrapped passes. */
  readonly clock: TransportClockReader;
  readonly snapshot: SessionSchedulingSnapshot;
  positionAt(referenceTime: number): number;
  segments(fromReferenceTime: number, toReferenceTime: number): readonly SessionScheduleSegment[];
  /** Initial delivery is synchronous. Scheduling callbacks must be synchronous. */
  subscribe(listener: (event: SessionSchedulingEvent) => void): () => void;
}

interface BindingRecord {
  binding: SessionSchedulingBinding;
  alive: boolean;
  listeners: Set<(event: SessionSchedulingEvent) => void>;
}

/** Internal write side, owned only by SessionTransport. */
export class SessionSchedulingAuthority {
  readonly identity = Object.freeze({});
  private generation = 0;
  private cause?: SessionSchedulingCause;
  private phase: SessionSchedulingSnapshot['phase'] = 'ready';
  private readonly records = new Set<BindingRecord>();

  constructor(private readonly clock: TransportClockReader, private readonly now: () => number,
    private readonly loop: () => Readonly<SyncLoopRegion> | null) {}

  get epoch(): number { return this.generation; }

  createBinding(axis: string, offset = 0, scale = 1): SessionSchedulingBinding {
    if (!axis.trim() || !Number.isFinite(offset) || !Number.isFinite(scale) || scale <= 0) throw new RangeError('Scheduling binding requires an axis and finite affine mapping with positive scale.');
    const owner = () => this;
    const mapped: TransportClockReader = Object.freeze({
      get state() { const state = owner().clock.state; return Object.freeze({...state, paused: !record.alive || state.paused, originPosition: offset + state.originPosition * scale, rate: state.rate * scale}); },
      get rate() { return owner().clock.rate * scale; },
      get paused() { return !record.alive || owner().clock.paused; },
      get holding() { return owner().clock.holding; },
      positionAt: (time: number) => offset + owner().clock.positionAt(time) * scale,
      timeAt: (position: number) => owner().clock.timeAt((position - offset) / scale),
    });
    const snapshot = (): SessionSchedulingSnapshot => {
      const state = mapped.state, loop = owner().loop();
      return Object.freeze({...state, epoch: owner().generation,
        phase: record.alive ? owner().phase : 'disposed', referenceTime: owner().now(),
        paused: mapped.paused, holding: mapped.holding,
        loop: loop ? Object.freeze({startSeconds: offset + loop.startSeconds * scale, endSeconds: offset + loop.endSeconds * scale}) : null});
    };
    const binding: SessionSchedulingBinding = Object.freeze({
      authority: this.identity, axis,
      get epoch() { return owner().generation; },
      clock: mapped,
      get snapshot() { return snapshot(); },
      positionAt(time: number) { return foldLoop(mapped.positionAt(time), snapshot().loop); },
      segments(from: number, to: number): readonly SessionScheduleSegment[] {
        if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) throw new RangeError('Scheduling windows require finite ordered reference times.');
        const state = snapshot();
        if (state.phase !== 'ready' || state.paused || from === to) return Object.freeze([]);
        const results: SessionScheduleSegment[] = [];
        let reached = state.holding ? Math.max(from, state.originTime) : from;
        for (const pass of schedulePasses(state, from)) {
          if (pass.referenceStart >= to) break;
          if (results.length >= 10000) throw new RangeError('Scheduling window exceeds 10000 loop segments; request a smaller window.');
          reached = pass.referenceEnd;
          results.push(reached <= to ? pass
            : Object.freeze({...pass, referenceEnd: to, positionEnd: pass.positionStart + (to - pass.referenceStart) * pass.rate}));
          if (reached >= to) break;
        }
        if (reached < to) throw new RangeError('Loop is too small for the reference-clock precision.');
        return Object.freeze(results);
      },
      subscribe(listener: (event: SessionSchedulingEvent) => void): () => void {
        if (!record.alive || owner().phase === 'disposed') throw new Error('Scheduling binding is disposed.');
        const registration = (event: SessionSchedulingEvent) => listener(event);
        record.listeners.add(registration);
        try { deliver(registration, {type: owner().phase === 'invalidated' ? 'invalidate' : 'anchor', snapshot: snapshot(), cause: owner().cause}); }
        catch (error) { record.listeners.delete(registration); throw error; }
        return () => { record.listeners.delete(registration); };
      },
    });
    const record: BindingRecord = {binding, alive: true, listeners: new Set()};
    this.records.add(record);
    return binding;
  }

  invalidate(cause?: SessionSchedulingCause): void {
    if (this.phase === 'disposed') return;
    ++this.generation;
    this.cause = cause;
    this.phase = 'invalidated';
    this.publish('invalidate');
  }

  anchor(at: number): void {
    if (this.phase === 'disposed') return;
    this.phase = 'ready';
    this.publish('anchor', at);
  }

  release(binding: SessionSchedulingBinding): void {
    const record = [...this.records].find(candidate => candidate.binding === binding);
    if (!record || !record.alive) return;
    record.alive = false;
    this.records.delete(record);
    try { this.publishRecord(record, 'dispose', this.generation); } finally { record.listeners.clear(); }
  }

  dispose(): void {
    if (this.phase === 'disposed') return;
    ++this.generation;
    this.phase = 'disposed';
    let failure: unknown;
    for (const record of [...this.records]) {
      try { this.release(record.binding); } catch (error) { failure ??= error; }
    }
    if (failure) throw failure;
  }

  private publish(type: SessionSchedulingEvent['type'], at?: number): void {
    const epoch = this.generation;
    let failure: unknown;
    for (const record of [...this.records]) {
      if (epoch !== this.generation) break;
      if (!record.alive) continue;
      try { this.publishRecord(record, type, epoch, at); } catch (error) { failure ??= error; }
    }
    if (failure) throw failure;
  }

  private publishRecord(record: BindingRecord, type: SessionSchedulingEvent['type'], epoch: number, at?: number): void {
    const event = Object.freeze({type, snapshot: record.binding.snapshot, cause: this.cause, ...(at === undefined ? {} : {at})});
    let failure: unknown;
    for (const listener of [...record.listeners]) {
      // A released record can never receive another event. Finish terminal
      // cancellation even if an earlier listener sends a new Session command.
      if (type !== 'dispose' && epoch !== this.generation) break;
      if (!record.listeners.has(listener)) continue;
      try { deliver(listener, event); } catch (error) { failure ??= error; }
    }
    if (failure) throw failure;
  }
}

function deliver(listener: (event: SessionSchedulingEvent) => void, event: SessionSchedulingEvent): void {
  const result: unknown = listener(event);
  if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(result).catch(() => {});
    throw new TypeError('Scheduling callbacks must complete synchronously.');
  }
}
