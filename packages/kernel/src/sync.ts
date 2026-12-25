// ============================================================================
// Family-neutral synchronized-transport choreography: one master transport,
// N schedulable followers, all positions on the MASTER's position axis
// against one shared reference clock (typically AudioContext.currentTime).
//
// This is the sync machinery the score↔audio bridge proved out — command
// serialization, generation guards, drift monitoring, scheduled joins,
// master-self-stop reconciliation — hoisted here so every transport pairing
// (score+clip, future families, external masters) reuses one hardened
// implementation instead of re-writing it per pair. Since DEC-068 the group is
// a private part of SessionTransport; Bridge registers Score and Audio engines
// as Session participants instead of assembling a group itself.
//
// The master MUST expose a kernel TransportClockReader — the group anchors
// by READING the clock, the exact affine map the master plays by, with no
// sampling skew. The Session's own clock is always readable, so the group
// needs no clockless fallback.
//
// The group is the session command authority: revisioned invalidation and
// settlement wrap its existing cancellation/re-entry choreography. Engines
// still own their clocks. This is not same-instance writable-clock injection;
// see .agents/design/SHARED-CLOCK-INJECTION.md for that separate migration boundary.
// ============================================================================

import {loopIterationAt, type TransportClockReader} from './transport';
import {
  MAX_TIMER_DELAY_MS,
  createTickSource,
  type TickSource,
  type TickSourceOptions,
} from './tick';

/**
 * Master role: the transport whose clock is the group's timeline. Everything
 * is on the master's own position axis (for a score player: nominal score
 * seconds; for a clip player: clip seconds).
 */
export interface SyncMasterTransport {
  /**
   * Start the transport. `when` (optional, absolute reference-clock seconds)
   * proposes an ARMED start: a master supporting scheduled starts arms its
   * clock there so followers can join at the very same instant. Masters
   * without the capability ignore the argument and start immediately — the
   * group detects which happened by observing `clock.holding`, never
   * through a declared flag. False says that the start was given up while it
   * waited: the group starts again behind the commands that wanted a turn.
   * `asked` is false for a start that no play command asked for: it goes
   * without whoever cannot be prepared.
   */
  play(when?: number, asked?: boolean): Promise<boolean | void> | boolean | void;
  /** Pause; a continuous shared-anchor master also receives the reference time the command is for, when one was given. */
  pause(when?: number): void;
  stop(): void;
  /**
   * Seek to a position on the master's axis. A returned promise settles
   * once the seek has been applied and any mid-playback restart attempted;
   * the group awaits it before re-anchoring followers. The promise MAY
   * resolve with the transport left paused when the restart failed — the
   * group treats that as a failed resume: it pauses the followers, settles
   * into the paused state and reports 'resume after seek' through
   * {@link TransportGroupOptions.onOperationError}. While playing, the
   * group passes a proposed re-entry time the same way {@link play} does.
   * A continuous shared-anchor master also receives `isCurrent`: apply the
   * queued position change, but publish scheduling work only while it returns
   * true. A later command may already own the invalidation epoch. It receives
   * `wanted` too, the reference time the command is for, when one was given: it
   * may re-enter then, sooner than proposed, if it can call everybody in time.
   */
  seekPosition(position: number, when?: number, isCurrent?: () => boolean, wanted?: number): void | Promise<void>;
  /** Play at `rate`. A continuous shared-anchor master also receives `isCurrent`, as {@link seekPosition} does. */
  setRate?(rate: number, isCurrent?: () => boolean): void;
  /** Current position on the master's axis. */
  readonly position: number;
  /** Read-only transport clock (master position axis). REQUIRED. */
  readonly clock: TransportClockReader;
  /**
   * Optional reconciliation hook (adapters). Called on every tick, and
   * before a drift check, with the current reference time; returning 'stalled'
   * tells the group the master stopped on its own (the adapter has already
   * paused its clock) — the group then wraps or settles exactly as for an
   * observed master stop.
   */
  reconcile?(now: number): 'ok' | 'stalled';
  /** Continuous shared-anchor masters schedule loop passes themselves. */
  readonly continuousLoop?: boolean;
  /** Whether something sounds that is not one of the group's followers; a stream leads the timeline only when nothing does. */
  sounding?(): boolean;
  /** Stand still at `position` while a stream has no data: whatever was scheduled is taken back. False when an observer of that replaced it. */
  hold?(position: number): boolean;
  /** Move on from `position` at the reference time `when`: after a stream waited, or to go by what a stream plays. A master without it joins streams like any follower. */
  goOn?(when: number, position: number): boolean;
  /** A start that still waits for something gives up at once: a newer play takes its place, or a seek, a rate or a loop goes before it. */
  abandon?(): void;
  /** Synchronous cancellation before any command mutates the shared anchor. */
  invalidate?(command: TransportCommand): void;
  /** Apply queued loop metadata; publish scheduling work only while isCurrent returns true. */
  loopChanged?(loop: Readonly<SyncLoopRegion> | null, isCurrent?: () => boolean): void;
  dispose?(): void;
}

/** Follower role: a transport that can join the master's timeline. */
export interface SyncFollowerTransport {
  /**
   * Start playback. `when` (optional, absolute reference-clock seconds) is
   * the scheduled start the join dance relies on: the follower MUST honor
   * it sample-accurately for gapless joins (a follower that starts
   * immediately instead will sit one lead-in ahead and be re-corrected
   * forever by the drift monitor).
   */
  play(when?: number): Promise<void> | void;
  pause(): void;
  stop(): void;
  seek(position: number): void;
  setRate?(rate: number): void;
  /** Current position on the follower's own axis. */
  readonly position: number;
  /** Whether the follower is running, when it can say (optional). */
  readonly running?: boolean;
  /**
   * Read-only clock on the follower's own axis, when the transport has one.
   * When present, the drift monitor reads position and running state from
   * it instead of sampling `position`/`running`.
   */
  readonly clock?: TransportClockReader;
  /**
   * For a transport that plays a stream, such as a media element: it was
   * asked to play and has run out of data. It goes on by itself when it can.
   * A transport that says this and `running`, true or false, and has no
   * clock is followed instead of scheduled: while it sounds alone the
   * timeline goes by its position, beside others it is moved at most once
   * after a start, and while it waits the whole timeline waits with it.
   */
  readonly waiting?: boolean;
  /** Seconds a stream needs from being told to start or move until that place is heard. Default 0. */
  readonly latency?: number;
  dispose?(): void;
}

/** Per-follower registration options. */
export interface FollowerOptions {
  /** Follower position corresponding to master position zero. Default 0. */
  offsetSeconds?: number;
  /** Positive affine scale: local position = offsetSeconds + master position × positionScale.
   * The follower's playback rate is scaled by the same factor. Default 1.
   * This is a constant map, not nonlinear warping. */
  positionScale?: number;
  /** Local loop bounds for a transport ALREADY configured to loop natively.
   * The group maps join/seek positions and drift into this phase; it does not
   * configure or schedule that native loop. Positions before the loop end
   * retain their intro; at/past the end they wrap into [start, end). */
  loop?: SyncLoopRegion;
}

export interface TransportGroupOptions {
  /** Scheduling headroom before followers join, in seconds. Default 0.06. */
  leadInSeconds?: number;
  /** Re-join a follower when |follower − expected| exceeds this. Default 0.03 s; for a follower without a clock, whose position can only be sampled, at least 0.1 s. */
  driftToleranceSeconds?: number;
  /** Drift check cadence. Default 250 ms. 0 disables follower drift checks;
   * the playback watcher still detects natural master stops and loop ends. */
  driftCheckIntervalMs?: number;
  /** Loop region on the master axis; also settable live via {@link TransportGroup.setLoop}. */
  loop?: SyncLoopRegion | null;
  /** Injectable tick source options (tests; custom hosting). */
  tick?: TickSourceOptions;
  /**
   * Observer for failures of the group's own fire-and-forget operations
   * (drift and rate re-joins, loop wraps, pause/stop reconciliation). Those
   * run behind the command queue with no caller promise to reject, and on
   * failure they settle the group into a paused state — without an observer
   * that settlement is silent. Observer exceptions are swallowed.
   */
  onOperationError?: (operation: string, error: unknown) => void;
}

/** A loop region on the master position axis. */
export interface SyncLoopRegion {
  startSeconds: number;
  endSeconds: number;
}

/** Commands accepted by the group's single authority. Positions use the master's
 * stable content axis, never a duration divided by the current playback rate. */
export type TransportCommand =
  | {readonly type: 'play' | 'stop'}
  /** With `when`, a reference time a moment ago or ahead, it stands at the place playback has then. */
  | {readonly type: 'pause'; readonly when?: number}
  /** With `when`, a reference time that comes in a moment, playback goes on there then. */
  | {readonly type: 'seek'; readonly position: number; readonly when?: number}
  | {readonly type: 'rate'; readonly rate: number}
  | {readonly type: 'loop'; readonly loop: SyncLoopRegion | null};

/** Coherent observation at one reference-clock instant. This is a snapshot,
 * not a display timer; read again or use clock.positionAt for moving positions. */
export interface TransportSnapshot {
  readonly revision: number;
  readonly referenceTime: number;
  readonly position: number;
  readonly rate: number;
  /** The position stands still. */
  readonly paused: boolean;
  /**
   * Playback was asked for and the position stands still until it can be
   * heard: something is still being prepared, or a stream has run out of
   * data. It goes on by itself; pause gives it up. Always set by
   * `SessionTransport`, and absent from a Session implemented elsewhere that
   * does not say.
   */
  readonly waiting?: boolean;
  readonly holding: boolean;
  readonly loop: Readonly<SyncLoopRegion> | null;
  readonly pending: boolean;
  readonly disposed: boolean;
}

/** What a transport command ended in: its revision and command, committed or superseded, and the snapshot. */
export interface TransportCommit {
  readonly revision: number;
  readonly command: TransportCommand;
  /** A newer command or disposal supersedes this operation's authority. */
  readonly status: 'committed' | 'superseded';
  readonly snapshot: TransportSnapshot;
}

/** Invalidation precedes participant commands, settlement follows their
 * asynchronous work. Engines retract/re-arm through their existing commands;
 * this observer protocol does not inject a shared writable clock. */
export type TransportEvent =
  | {readonly type: 'snapshot'; readonly snapshot: TransportSnapshot}
  | {readonly type: 'reconcile'; readonly operation: string; readonly phase: 'invalidate' | 'settled'; readonly snapshot: TransportSnapshot}
  | {readonly type: 'operation-error'; readonly operation: string; readonly error: unknown; readonly snapshot: TransportSnapshot}
  | {readonly type: 'invalidate'; readonly revision: number; readonly command: TransportCommand; readonly snapshot: TransportSnapshot}
  | {readonly type: 'commit'; readonly commit: TransportCommit; readonly snapshot: TransportSnapshot}
  | {readonly type: 'error'; readonly revision: number; readonly command: TransportCommand; readonly error: unknown; readonly snapshot: TransportSnapshot};

/**
 * How many consecutive drift corrections may fail before the group stops
 * re-joining a follower and reports instead. Each correction restarts the
 * follower audibly, so a mismatch the corrections cannot fix must not
 * stutter forever.
 */
const MAX_CONSECUTIVE_DRIFT_JOINS = 3;

/** A follower without a clock is only sampled: this much of its drift, in seconds, is what a sampled position leaves open. */
const SAMPLED_TOLERANCE = 0.1;
/** Drift that comes back after a correction is how late a sampled follower is heard, up to this much in seconds; one that is further away does not follow. */
const SAMPLED_LATENESS = 1;
/** A stream this far from the timeline, in seconds, is really elsewhere; less is what a media clock leaves open. */
const STREAM_TOLERANCE = 0.05;
/** A stream that sounds alone may be this much later after a move than it says, in seconds, before the timeline stands for it: an ordinary move is no wait. */
const STREAM_MOVING = 0.15;
/** How exactly a stream is put where a command asks for it, in seconds. */
const STREAM_PLACEMENT = 0.02;
/** How long a stream is read, in seconds, before its offset counts: its clock moves in steps, so it reads late, never early, and the furthest reading is the true one. */
const STREAM_READING = 0.6;
/** How often it is read for that at least: a busy page finds the time seldom, and may read an old value. */
const STREAM_READINGS = 5;
/** A stream that got further than this, in seconds, is heard. */
const STREAM_MOVED = 0.001;
/** A stream that stops this near its end, in seconds, has ended. */
export const STREAM_END = 0.25;
/** Ticks a stream may stand stopped before it counts as failed: its own report of an end can follow the stop. */
const STREAM_STOPPED_TICKS = 2;

/** What a Session knows of a follower's content that its transport cannot say. */
export interface FollowerReach {
  /** Whether nothing is left to sound at a master position: by that place, or by its own word, which speaks of where it stands. */
  over(position: number): boolean;
  /** Whether a master position lies behind the length that it told. */
  behind(position: number): boolean;
  /** Whether it lies behind that length also where this is the length of a part, after which there may be more. */
  behindPart(position: number): boolean;
}

/** What was read of a stream since it last started or moved. */
interface StreamReading {
  /** Where it was told to be, on its own axis: past it, it is heard. */
  from: number;
  moved: boolean;
  since: number;
  /** The furthest it was read ahead of the timeline, and in how many readings. */
  ahead: number;
  readings: number;
  /** Its offset after this start is known, and corrected if it had to be. */
  settled: boolean;
  /** What was found the last time, and what it was steady at. */
  last?: number;
  level?: number;
  /** The offset that this move was to take away. */
  corrects?: number;
  /** Ticks it has been found stopped before its end. */
  stopped: number;
}

interface FollowerRecord {
  transport: SyncFollowerTransport;
  offset: number;
  scale: number;
  loop: SyncLoopRegion | null;
  /** Reference time a scheduled join is armed for; drift holds off until then. */
  joinAt: number;
  /**
   * Last rate handed to this follower. Only consulted for followers without
   * a clock to read back; `undefined` until the first application, so a
   * follower constructed at its own rate is corrected rather than assumed.
   */
  lastRate?: number;
  /** Consecutive corrections that did not bring this follower into tolerance. */
  consecutiveDriftJoins: number;
  /** Set once corrections are proven not to converge; cleared by any command. */
  driftJoinsSuppressed: boolean;
  /** The drift of a sampled follower that was corrected last. */
  corrected?: number;
  /** That drift, once it came back: it is how late the follower is heard. */
  lateness?: number;
  reach?: FollowerReach;
  stream: StreamReading;
  /** The loop pass a stream was last put into. */
  pass: number;
  /** The reference time a stream was last told to start at. */
  startAt?: number;
  /** Seconds that a move of a stream takes beyond the latency it tells, as found. */
  late: number;
  /** A stream that stopped by itself before its end: silent until it is started again. */
  failed: boolean;
  /** Nothing of it was left where it should have begun: it rests there, and may never say that it has ended. Undefined until it was put anywhere. */
  rests?: boolean;
  /** Where it had ended by its own word, on its own axis, when it was moved from there. */
  endedAt?: number;
}

interface JoinOptions {
  readonly strict?: boolean;
  /** The command that followers join for, if one does. */
  readonly command?: 'play' | 'seek' | 'rate';
}

/** The stream everything stands still for, and the play command that waits to hear it, when one does. */
interface Hold {
  readonly record: FollowerRecord;
  /** Where it stands on its own axis; past it, it sounds again. */
  from: number;
  /** Ticks it has been found stopped, once it was told to play. */
  stopped: number;
  /** Its answer to being told to play is still out. */
  asked: boolean;
  /** Resolved with true when the stream left before it was heard and the start begins again without it. */
  readonly start?: {resolve(again?: boolean): void; reject(error: unknown): void};
}

/**
 * Drives one master transport and N schedulable followers as a single
 * transport. Positions are on the MASTER's axis; each follower runs
 * `offsetSeconds` ahead of the master's zero. The reference clock is
 * injected (`now`), so the group itself is Web-Audio-free and testable
 * against any monotonic time source.
 */
export class TransportGroup {
  #master: SyncMasterTransport;
  readonly #followers: FollowerRecord[] = [];
  readonly #now: () => number;
  #leadIn: number;
  #driftTolerance: number;
  #driftIntervalMs: number;
  #ticker: TickSource | null = null;
  #tickOptions: TickSourceOptions;
  #ticksPerDriftCheck: number;
  #tickCount = 0;
  #loop: SyncLoopRegion | null = null;
  #wrapping = false;
  #generation = 0;
  #revision = 0;
  /** Last submitted command, excluding background reconciliation revisions. */
  #lastCommandRevision = 0;
  /** Revision of the latest rate command: an earlier one still queued gives way to it. */
  #rateRevision = 0;
  readonly #pendingCommands = new Set<number>();
  readonly #observers = new Set<(event: TransportEvent) => void>();
  #lastSnapshot?: TransportSnapshot;
  #pendingTransitions = 0;
  /** The seek, rate or loop that has its turn: the timeline is there at once, and the others are brought along. */
  #turn?: number;
  /** A command that left nothing to play, and the revision of the end that came with it: it was carried out. */
  #ending?: {readonly command: number; readonly end: number};
  /** Serializes transport commands so late async settlements cannot reorder state. */
  #commandActive = false;
  #queuedCommands: Array<() => void> = [];
  #intent: 'playing' | 'paused' | 'stopped' | 'disposed' = 'paused';
  /** Revision of the latest play, pause or stop. */
  #intentRevision = 0;
  /** The newest seek that is not carried out yet. */
  #sought?: {readonly position: number; readonly revision: number};
  #held?: Hold;
  #disposed = false;
  readonly #onOperationError: ((operation: string, error: unknown) => void) | undefined;

  constructor(
    master: SyncMasterTransport,
    now: () => number,
    options: TransportGroupOptions = {},
  ) {
    this.#master = master;
    this.#now = now;
    this.#leadIn = options.leadInSeconds ?? 0.06;
    this.#driftTolerance = options.driftToleranceSeconds ?? 0.03;
    this.#driftIntervalMs = options.driftCheckIntervalMs ?? 250;
    this.#onOperationError = options.onOperationError;
    this.#tickOptions = {intervalMs: 25, ...options.tick};
    assertFiniteNonNegative('leadInSeconds', this.#leadIn);
    assertFiniteNonNegative('driftToleranceSeconds', this.#driftTolerance);
    assertFiniteNonNegative('driftCheckIntervalMs', this.#driftIntervalMs);
    const tickInterval = this.#tickOptions.intervalMs ?? 25;
    if (!Number.isSafeInteger(tickInterval) || tickInterval < 1 || tickInterval > MAX_TIMER_DELAY_MS) {
      throw new RangeError(
        `tick.intervalMs must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}.`,
      );
    }
    this.#ticksPerDriftCheck = Math.max(1, Math.round(this.#driftIntervalMs / tickInterval));
    if (options.loop) {
      assertValidLoop(options.loop);
      this.#loop = {...options.loop};
    }
  }

  /** The group timeline: a read-through to the master's own clock. */
  get clock(): TransportClockReader {
    return this.#master.clock;
  }

  /** Current position on the master axis. */
  get position(): number {
    return this.#master.position;
  }

  /** Read one coherent state on the master's stable position axis. */
  get snapshot(): TransportSnapshot {
    if (this.#disposed && this.#lastSnapshot) {
      return Object.freeze({...this.#lastSnapshot, revision: this.#revision, pending: false, disposed: true});
    }
    const referenceTime = this.#now();
    const clock = this.clock;
    const loop = this.loop;
    const snapshot: TransportSnapshot = Object.freeze({
      revision: this.#revision,
      referenceTime,
      position: clock.positionAt(referenceTime),
      rate: clock.rate,
      paused: clock.paused,
      waiting: this.#intent === 'playing' && clock.paused,
      holding: clock.holding && clock.state.originTime > referenceTime,
      loop: loop ? Object.freeze(loop) : null,
      pending: this.#pendingCommands.size > 0 || this.#pendingTransitions > 0,
      disposed: this.#disposed,
    });
    this.#lastSnapshot = snapshot;
    return snapshot;
  }

  /** Register before synchronously delivering the initial snapshot. Observer
   * failures are contained. Unsubscribe never stops borrowed playback. */
  subscribe(listener: (event: TransportEvent) => void): () => void {
    this.#assertActive();
    this.#observers.add(listener);
    try { listener({type: 'snapshot', snapshot: this.snapshot}); } catch {
      // A failed initial delivery must not leave an orphan subscription.
      this.#observers.delete(listener);
    }
    return () => { this.#observers.delete(listener); };
  }

  /** Submit a command and await its actual participant settlement. Failures
   * reject and emit an error; superseded work cannot claim a committed result.
   * Pause/stop take effect synchronously and await any late-start reconciliation.
   * Call this authority exclusively while coordinating a session. */
  dispatch(command: TransportCommand): Promise<TransportCommit> {
    return this.#dispatch(command, true);
  }

  #dispatch(input: TransportCommand, strict: boolean): Promise<TransportCommit> {
    this.#assertActive();
    validateCommand(input);
    const command = Object.freeze(input.type === 'loop'
      ? {...input, loop: input.loop ? Object.freeze({...input.loop}) : null}
      : {...input});
    const revision = ++this.#revision;
    this.#lastCommandRevision = revision;
    this.#pendingCommands.add(revision);
    // Place, rate and loop say nothing about playing: asked for by an observer, they replace no play, pause or stop.
    const decides = command.type === 'play' || command.type === 'pause' || command.type === 'stop';
    if (decides) this.#intentRevision = revision;
    // Whoever is told of a play finds it asked for, and can call it off.
    if (command.type === 'play') this.#intent = 'playing';
    const sought = this.#sought;
    if (command.type === 'seek') this.#sought = {position: command.position, revision};
    let invalidationError: unknown;
    try { this.#master.invalidate?.(command); } catch (error) { invalidationError = error; }
    this.#publish({type: 'invalidate', revision, command, snapshot: this.snapshot});
    // An observer may synchronously replace this command or dispose us.
    const accepted = invalidationError === undefined && !this.#disposed
      && revision === (decides ? this.#intentRevision : this.#revision);
    if (!accepted && this.#sought?.revision === revision) this.#sought = sought;
    let operation: Promise<void> | void = undefined;
    try {
      if (invalidationError !== undefined) throw invalidationError;
      if (accepted) {
        // A start may wait for something that never comes. What says where and how to begin goes before it, and it begins anew with that.
        if (!decides) this.#master.abandon?.();
        switch (command.type) {
          case 'play': operation = this.#play(strict); break;
          case 'pause': operation = this.#pause(command.when); break;
          case 'stop': operation = this.#stop(); break;
          case 'seek': operation = this.#seek(command.position, strict, revision, command.when); break;
          case 'rate': operation = this.#setRate(command.rate, strict, revision); break;
          case 'loop': operation = this.#setLoop(command.loop, revision); break;
        }
      }
    } catch (error) {
      operation = Promise.reject(error);
    }
    return Promise.resolve(operation).then(() => {
      this.#pendingCommands.delete(revision);
      const snapshot = this.snapshot;
      const commit: TransportCommit = Object.freeze({
        revision, command,
        status: !this.#disposed && (revision === this.#revision || revision === this.#ending?.command && this.#ending.end === this.#revision) ? 'committed' : 'superseded',
        snapshot,
      });
      this.#publish({type: 'commit', commit, snapshot});
      return commit;
    }, (error: unknown) => {
      if (strict && revision === this.#revision && !this.#disposed) this.#rollbackFailedPlay();
      this.#pendingCommands.delete(revision);
      this.#publish({type: 'error', revision, command, error, snapshot: this.snapshot});
      throw error;
    });
  }

  #publish(event: TransportEvent): void {
    for (const listener of [...this.#observers]) {
      if (!this.#observers.has(listener)) continue;
      try { listener(event); } catch { /* Observers cannot interrupt transport cleanup. */ }
      // A reentrant command publishes its newer state first; do not then
      // deliver this stale snapshot to the remaining observers.
      if (event.snapshot.revision !== this.#revision) break;
    }
  }

  /**
   * Register a follower. While the group is playing, the follower joins the
   * running timeline on the next scheduled join. `reach` says where its
   * content ends.
   */
  addFollower(transport: SyncFollowerTransport, options: FollowerOptions = {}, reach?: FollowerReach): void {
    this.#assertActive();
    const offset = options.offsetSeconds ?? 0;
    assertFiniteNonNegative('offsetSeconds', offset);
    const scale = options.positionScale ?? 1;
    if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('positionScale must be finite and > 0.');
    if (scale !== 1 && !transport.setRate) throw new Error('A scaled follower must support setRate.');
    if (options.loop) assertValidLoop(options.loop);
    const record: FollowerRecord = {
      transport,
      offset,
      scale,
      loop: options.loop ? {...options.loop} : null,
      joinAt: 0,
      consecutiveDriftJoins: 0,
      driftJoinsSuppressed: false,
      reach,
      stream: {from: 0, moved: false, since: 0, ahead: -Infinity, readings: 0, settled: false, stopped: 0},
      pass: 0,
      late: 0,
      failed: false,
    };
    this.#followers.push(record);
    if (!this.clock.paused) {
      this.#observeReconciliation('follower join', () => this.#queueJoin(this.#generation, 'follower join', [record]));
    }
  }

  /**
   * Remove a follower from the group (the transport itself is left as-is,
   * still playing if it was; the caller owns its lifecycle from here).
   * Returns false when the transport was not a member.
   */
  removeFollower(transport: SyncFollowerTransport): boolean {
    const index = this.#followers.findIndex((record) => record.transport === transport);
    if (index < 0) return false;
    this.#followers.splice(index, 1);
    return true;
  }

  /** Number of registered followers. */
  get followerCount(): number {
    return this.#followers.length;
  }

  /** Whether a follower has something left to sound where the timeline is. */
  get sounding(): boolean {
    return this.#sounding().length > 0;
  }

  /** Whether everything stands still for a stream that has run out of data. */
  get held(): boolean {
    return this.#held !== undefined;
  }

  /** Whether a start still waits for what it needs. */
  get starting(): boolean {
    return this.#intent === 'playing' && this.clock.paused && !this.#held;
  }

  /** Where the newest seek asks for, as long as it has not had its turn. */
  get sought(): number | undefined {
    return this.#sought?.position;
  }

  /** Whether the timeline goes by a stream, because it alone sounds. */
  get led(): boolean {
    return this.#leader() !== undefined;
  }

  /** Whether a stream plays: a start that changes nothing for it leaves it alone. */
  get streaming(): boolean {
    return this.#followers.some((record) => this.#plays(record));
  }

  /** Headroom of a start in seconds: the lead-in, or what the slowest stream needs to be heard. With `goesOn` the streams that play need none. */
  headroom(goesOn = false): number {
    return this.#leadInFor(this.#followers, !goesOn);
  }

  /** Silence every follower while a start waits for somebody else: it plays again with the others. */
  rest(): void {
    this.#letGo();
    for (const record of [...this.#followers]) if (this.#followers.includes(record)) record.transport.pause();
  }

  /** Whether a stream stopped by itself before its end. */
  hasFailed(transport: SyncFollowerTransport): boolean {
    return this.#followers.some((record) => record.failed && record.transport === transport);
  }

  /** Whether a follower was not started, because nothing of it was left there. */
  rests(transport: SyncFollowerTransport): boolean {
    return this.#followers.some((record) => record.rests === true && record.transport === transport);
  }

  /** Put the streams that do not play where a start will begin; true when one had to be moved. */
  cue(position: number): boolean {
    let moved = false;
    for (const record of [...this.#followers]) {
      this.#noteEnd(record);
      // Alone, it goes on where it was paused, and the timeline with it: a move would cost sound.
      if (cueStream(record.transport, this.#localPosition(record, position), this.#leader() === record ? STREAM_TOLERANCE : STREAM_PLACEMENT)) moved = true;
    }
    return moved;
  }

  /** Look now instead of at the next tick: a follower is known to have ended or stopped. */
  check(transport: SyncFollowerTransport): void {
    if (this.#disposed) return;
    const revision = this.#revision, turn = this.#turn;
    // What is over by now may go on with the command that waits behind the one that has its turn.
    const waits = turn === undefined ? this.#pendingTransitions > 0 : !this.#isNewestCommand(turn);
    try {
      if (waits || !this.#endsNow(turn)) this.#watchStreams(transport);
    } catch (error) { this.#failMonitor(revision, error); }
  }

  /** Look for the end where the timeline runs. The command that brought it there, if one did, was carried out all the same. */
  #endsNow(command?: number): boolean {
    const runs = this.#intent === 'playing' && !this.#held && !this.clock.paused;
    if (!runs || !this.#atEnd(this.#now())) return false;
    if (command !== undefined && this.#intent === 'paused') this.#ending = {command, end: this.#revision};
    return true;
  }

  /**
   * Set (or clear) a loop region on the master axis, live. The wrap runs
   * through {@link seek}, so it inherits the shared re-entry origin; the
   * boundary is detected by a worker-backed tick watcher, so the wrap
   * instant may trail the boundary by the watcher/preparation delay and lead-in.
   * Browser throttling means this is not a bounded timing guarantee.
   */
  setLoop(loop: SyncLoopRegion | null): void {
    this.#assertActive();
    if (loop) assertValidLoop(loop);
    void this.#dispatch({type: 'loop', loop}, false).catch((error: unknown) => this.#reportOperationError('loop', error));
  }

  #setLoop(loop: SyncLoopRegion | null, revision: number, queued = false): void | Promise<void> {
    if (this.#master.continuousLoop && !queued) return this.#enqueueCommand(() => this.#setLoop(loop, revision, true), revision);
    if (queued && this.#disposed) return;
    this.#assertActive();
    if (loop) assertValidLoop(loop);
    this.#loop = loop ? {...loop} : null;
    this.#master.loopChanged?.(this.loop, () => this.#isNewestCommand(revision));
    // The loop may have put the timeline elsewhere: a stream is moved after it, and heard again where that is well before its end.
    const now = this.#now(), sounds = this.#intent === 'playing' && !this.clock.paused;
    for (const record of [...this.#followers]) {
      if (!this.#streams(record)) continue;
      const over = sounds && !record.failed && record.transport.running === false;
      if (over && this.#apart(record, record.transport.position, this.clock.positionAt(now)) > STREAM_END) this.#bring(record, now);
      else this.#follow(record);
    }
    // A master may have stopped outside the group just before this call;
    // preserve the watcher until that stop is reconciled against our intent.
    if (this.#intent === 'playing') {
      this.#startDriftMonitor();
    } else {
      this.#stopDriftMonitor();
    }
  }

  get loop(): SyncLoopRegion | null {
    return this.#loop ? {...this.#loop} : null;
  }

  /**
   * Start master and followers on one shared origin. The group proposes
   * `now + leadInSeconds` to the master; one that supports scheduled starts
   * arms there and every follower joins at that very instant. A master that
   * ignores the proposal starts immediately and followers join a lead-in
   * later, offset-matched to its anchor.
   */
  async play(): Promise<void> {
    await this.#dispatch({type: 'play'}, false);
  }

  async #play(strict: boolean): Promise<void> {
    this.#assertActive();
    const generation = ++this.#generation;
    this.#letGo();
    this.#master.abandon?.();
    this.#pendingTransitions += 1;
    this.#intent = 'playing';
    this.#resetDriftConvergence();
    for (;;) {
      const heard = await this.#start(generation, strict);
      if (!heard) return;
      // Later commands do not queue behind the stream's data: a seek moves it, a pause gives it up.
      try {
        if (!await heard.sound || !this.#isCurrent(generation)) return;
      } catch (error) {
        if (this.#isCurrent(generation)) this.#rollbackFailedPlay();
        throw error;
      }
      this.#pendingTransitions += 1;
    }
  }

  /** Whether the stream everything stands for has others to begin with where the timeline was put. */
  #beginsWithOthers({record, start}: Hold): boolean {
    return !start && this.#leader() !== record && !this.#silent(record, this.position);
  }

  /** Start again without a command: nobody has been heard yet where a seek put a timeline that stood, so all begin there from one origin. */
  #beginAnew(): void {
    void this.#play(false).then(() => {
      if (!this.#disposed) this.#publish({type: 'reconcile', operation: 'waiting', phase: 'settled', snapshot: this.snapshot});
    }, (error: unknown) => this.#reportOperationError('seek', error));
  }

  /** Start on one origin, or hand back what to wait for outside the queue of commands: a stream that sounds alone, or nothing where the start begins anew. */
  #start(generation: number, strict: boolean): Promise<{sound: Promise<boolean>} | undefined> {
    return this.#enqueueCommand(async () => {
      try {
        let heard: {sound: Promise<boolean>} | undefined;
        if (!this.#isCurrent(generation)) return undefined;
        // What was asked for behind it goes first: it begins with that, and may have to wait for long.
        const began = this.#queuedCommands.length === 0 && await this.#master.play(this.#now() + this.headroom(), strict);
        if (!this.#isCurrent(generation)) {
          this.#reapplySynchronousIntent();
          return undefined;
        }
        if (began === false) return {sound: Promise.resolve(true)};
        const leader = this.clock.paused ? this.#leader() : undefined;
        if (leader) heard = {sound: this.#lead(leader, strict)};
        else {
          if (strict && this.clock.paused) throw new Error('Master transport did not start.');
          // Refused with a stream that cannot start is the play that asked for it, not the rest of a seek.
          await this.#joinFollowers(generation, this.#followers, {strict, command: strict ? 'play' : 'seek'});
        }
        if (this.#isCurrent(generation)) this.#startDriftMonitor();
        return heard;
      } catch (error) {
        if (this.#isCurrent(generation)) this.#rollbackFailedPlay();
        throw error;
      } finally {
        this.#pendingTransitions -= 1;
      }
    });
  }

  pause(): void {
    if (this.#disposed) return;
    void this.#dispatch({type: 'pause'}, false).catch((error: unknown) => this.#reportOperationError('pause', error));
  }

  #pause(when?: number): Promise<void> | void {
    if (this.#disposed) return;
    const hadPendingTransition = this.#pendingTransitions > 0;
    ++this.#generation;
    this.#intent = 'paused';
    this.#letGo();
    this.#resetDriftConvergence();
    this.#stopDriftMonitor();
    this.#applyPause(when);
    if (hadPendingTransition) {
      return this.#enqueueCommand(() => {
        if (!this.#disposed) this.#applyPause();
      });
    }
  }

  stop(): void {
    if (this.#disposed) return;
    void this.#dispatch({type: 'stop'}, false).catch((error: unknown) => this.#reportOperationError('stop', error));
  }

  #stop(): Promise<void> | void {
    if (this.#disposed) return;
    const hadPendingTransition = this.#pendingTransitions > 0;
    ++this.#generation;
    this.#intent = 'stopped';
    this.#sought = undefined;
    this.#letGo();
    this.#resetDriftConvergence();
    this.#stopDriftMonitor();
    this.#applyStop();
    if (hadPendingTransition) {
      return this.#enqueueCommand(() => {
        if (!this.#disposed) this.#applyStop();
      });
    }
  }

  /**
   * Seek master and followers to a master-axis position. While playing, the
   * group proposes a shared re-entry origin exactly as {@link play} does
   * and re-joins the followers there, so all sides come back in together.
   * Loop wraps run through this path and inherit the same shared origin.
   */
  async seek(position: number): Promise<void> {
    await this.#dispatch({type: 'seek', position}, false);
  }

  async #seek(position: number, strict: boolean, revision: number, wanted?: number): Promise<void> {
    this.#assertActive();
    assertFiniteNonNegative('position', position);
    this.#pendingTransitions += 1;
    this.#resetDriftConvergence();
    return this.#enqueueCommand(async () => {
      try {
        if (this.#disposed) return;
        const generation = this.#generation;
        const wasRunning = !this.clock.paused;
        if (this.#sought?.revision === revision) this.#sought = undefined;
        // Propose a shared re-entry origin only for a mid-playback seek: a
        // seek while paused must not start playback.
        const when = wasRunning ? this.#now() + this.headroom() : undefined;
        await (this.#master.continuousLoop
          ? this.#master.seekPosition(position, when, () => this.#isNewestCommand(revision), wanted)
          : this.#master.seekPosition(position, when));
        const settled = this.#readSettledMasterPosition();
        if (!this.#isCurrent(generation)) {
          this.#reconcileStaleSeek(settled);
          this.#reapplySynchronousIntent();
          return;
        }
        if (this.clock.paused) {
          // A master that was running but comes back paused failed to
          // resume (seekPosition resolves even then) — mirror the stop
          // instead of seeking still-running followers out from under it.
          if (wasRunning && this.#intent === 'playing' && !this.#held) {
            this.#settleFailedResume();
            if (strict) throw new Error('Master transport stayed paused after seek.');
            this.#reconcileStaleSeek(settled);
            return;
          }
          const anew = this.#held !== undefined && this.#beginsWithOthers(this.#held);
          if (anew) this.#letGo();
          for (const record of [...this.#followers]) {
            if (!this.#isCurrent(generation)) break;
            if (!this.#followers.includes(record)) continue;
            if (this.#held?.record === record) {
              // The stream everything waits for waits at the new place.
              const local = this.#localPosition(record, settled);
              if (Math.abs(record.transport.position - local) >= STREAM_PLACEMENT) this.#put(record, local);
              this.#held.from = record.transport.position;
              continue;
            }
            // The master may have stopped naturally while a longer follower
            // is still sounding. Its seek could restart sound immediately;
            // park it before positioning for the shared loop re-entry.
            record.transport.pause();
            if (!this.#isCurrent(generation) || !this.#followers.includes(record)) continue;
            this.#put(record, this.#localPosition(record, settled));
          }
          if (anew && this.#isCurrent(generation)) this.#beginAnew();
        } else {
          await this.#joinFollowers(generation, this.#followers, {strict, command: 'seek'});
        }
      } finally {
        this.#pendingTransitions -= 1;
      }
    }, revision);
  }

  /**
   * Set the playback rate on the master and every follower. Followers
   * re-join immediately on the shared clock. NOTE: the group does not clamp
   * the rate beyond finite-and-positive — a domain wrapper owns any shared
   * range its transports require.
   */
  setRate(rate: number): void {
    this.#assertActive();
    validateCommand({type: 'rate', rate});
    void this.#dispatch({type: 'rate', rate}, false).catch((error: unknown) => this.#reportOperationError('rate', error));
  }

  #setRate(rate: number, strict: boolean, revision: number, queued = false): Promise<void> | void {
    // A shared-anchor master keeps a queued rate through a later seek, loop,
    // play or pause, as it keeps a queued position: only a later rate replaces it.
    if (!queued) this.#rateRevision = revision;
    const replaced = () => this.#disposed
      || revision !== (this.#master.continuousLoop ? this.#rateRevision : this.#revision);
    if (strict && !queued) {
      this.#pendingTransitions += 1;
      return this.#enqueueCommand(async () => {
        try {
          if (replaced()) return;
          await this.#setRate(rate, strict, revision, true);
        } finally {
          this.#pendingTransitions -= 1;
        }
      }, revision);
    }
    this.#assertActive();
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new RangeError(`rate must be finite and > 0, got ${rate}.`);
    }
    const generation = this.#generation;
    this.#resetDriftConvergence();
    try {
      this.#master.setRate?.(rate, ...(this.#master.continuousLoop ? [() => this.#isNewestCommand(revision)] : []));
    } catch (error) {
      if (strict) throw error;
      this.#reportOperationError('master rate match', error);
    }
    if (replaced()) return;
    if (strict && this.clock.rate !== rate) throw new Error('Master transport did not accept the requested rate.');
    for (const record of [...this.#followers]) {
      if (replaced()) return;
      if (!this.#followers.includes(record)) continue;
      this.#applyFollowerRate(record, rate, strict);
    }
    if (replaced()) return;
    if (!this.clock.paused) {
      return queued
        ? this.#joinFollowers(generation, this.#followers, {strict, command: 'rate'})
        : this.#queueJoin(generation, 'rate re-join', this.#followers, {strict, command: 'rate'});
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    try {
      this.#lastSnapshot = this.snapshot;
    } catch {
      // A failed clock read must not prevent releasing participants. Keep the
      // last coherent snapshot, if any, for the final disposed notification.
    }
    this.#disposed = true;
    ++this.#revision;
    ++this.#generation;
    this.#intent = 'disposed';
    this.#letGo();
    const ticker = this.#ticker;
    this.#ticker = null;
    const errors: unknown[] = [];
    const releases: Array<() => void> = [() => ticker?.dispose()];
    for (const record of this.#followers) {
      releases.push(() => record.transport.dispose?.());
    }
    releases.push(() => this.#master.dispose?.());
    for (const release of releases) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    let snapshot: TransportSnapshot | undefined;
    try { snapshot = this.snapshot; } catch { /* No readable snapshot remains. */ }
    if (snapshot) this.#publish({type: 'snapshot', snapshot});
    this.#observers.clear();
    if (errors.length > 0) throw errors[0];
  }

  /**
   * One drift check: every follower is measured against the master clock,
   * and each one out of tolerance is re-joined on the shared clock (the
   * same scheduled-start dance as {@link play}). A follower that ends by
   * position is left out where a re-join would come at or behind its end.
   * Returns the largest absolute drift observed (0 with no followers or
   * while holding off).
   */
  checkDrift(): number {
    this.#assertActive();
    if (this.#pendingTransitions > 0 || this.#held) return 0;
    const now = this.#now();
    if (this.#atEnd(now)) return 0;
    let worst = 0;
    const stragglers: FollowerRecord[] = [];
    for (const record of this.#followers) {
      // Hold off while a scheduled join is still pending — the follower's
      // position deliberately parks at its offset through the pre-roll.
      if (now < record.joinAt) continue;
      // What a correction would start again is over by then: a follower rings out, and behind its end it is where it stopped.
      if (this.#silent(record, this.clock.positionAt(now + this.#leadIn))) continue;
      // Prefer the follower's own clock over sampling: exact read at `now`,
      // and `paused` is authoritative where the optional `running` getter
      // may be absent entirely.
      const followerClock = record.transport.clock;
      // A follower's own pre-roll may extend past the common join instant.
      // Its parked position is not drift until that actual start arrives.
      if (followerClock?.holding && now < followerClock.state.originTime) continue;
      const followerRunning = followerClock
        ? !followerClock.paused
        : record.transport.running !== false;
      const drift = this.#ahead(record, now);
      // Drift is REPORTED for every member measured here, running or not — a
      // follower whose clock reports paused (halted, torn down) before its end
      // is a real divergence a caller may want to see. It is simply never
      // corrected into a re-join thrash.
      if (Math.abs(drift) > Math.abs(worst)) worst = drift;
      // A stream is read every tick and set right there: joining it again would tear its sound.
      if (!followerRunning || this.#streams(record)) continue;
      // A slope mismatch counts as divergence in its own right: re-joining on
      // position alone re-diverges immediately, which is a re-join every
      // check forever rather than convergence. Both axes carry the same rate
      // scalar after applying the explicit local-axis scale, so an
      // inequality here is real divergence, not a unit difference.
      const rateMismatch = followerClock !== undefined && followerClock.rate !== this.clock.rate * record.scale;
      const tolerance = followerClock ? this.#driftTolerance : Math.max(this.#driftTolerance, SAMPLED_TOLERANCE);
      const same = (value?: number) => !followerClock && value !== undefined && Math.abs(value) <= SAMPLED_LATENESS && Math.abs(drift - value) <= tolerance;
      if (same(record.corrected)) record.lateness = drift;
      if (same(record.lateness)) continue;
      if (Math.abs(drift) <= tolerance && !rateMismatch) {
        // In tolerance on both axes: whatever the last correction did, it stuck.
        record.consecutiveDriftJoins = 0;
        record.driftJoinsSuppressed = false;
        record.corrected = record.lateness = undefined;
        continue;
      }
      if (record.driftJoinsSuppressed) continue;
      record.consecutiveDriftJoins += 1;
      if (record.consecutiveDriftJoins > MAX_CONSECUTIVE_DRIFT_JOINS) {
        // Every correction so far re-anchored this follower and the drift
        // came straight back, so it cannot hold the master's slope (an
        // unclampable master rate, a follower without setRate). Re-joining
        // forever would just restart it once per check with no prospect of
        // converging; stop and say so instead. A check that lands back in
        // tolerance, or any explicit command, re-arms corrections.
        record.driftJoinsSuppressed = true;
        this.#reportOperationError(
          'drift re-join',
          new Error(
            `TransportGroup: ${record.consecutiveDriftJoins} consecutive drift corrections failed to ` +
              `converge (drift ${drift.toFixed(4)}s, master rate ${this.clock.rate}). The follower ` +
              'cannot follow the master rate; automatic re-joins are paused until they agree again.',
          ),
        );
        continue;
      }
      record.corrected = drift;
      stragglers.push(record);
    }
    if (stragglers.length > 0) {
      this.#observeReconciliation('drift re-join', () => this.#queueJoin(this.#generation, 'drift re-join', stragglers));
    }
    return worst;
  }

  #folded(masterPosition: number): number {
    return this.#master.continuousLoop ? foldLoop(masterPosition, this.#loop) : masterPosition;
  }

  #localPosition(record: FollowerRecord, masterPosition: number): number {
    return foldLoop(record.offset + this.#folded(masterPosition) * record.scale, record.loop);
  }

  /** How far a follower is ahead of the timeline, in seconds of the master axis. */
  #ahead(record: FollowerRecord, now: number): number {
    const {clock} = record.transport;
    return this.#apart(record, clock ? clock.positionAt(now) : record.transport.position, this.clock.positionAt(now));
  }

  /** How far a position of a follower is ahead of one of the timeline, in seconds of the master axis. */
  #apart(record: FollowerRecord, position: number, masterPosition: number): number {
    const {loop} = record, expected = this.#localPosition(record, masterPosition);
    let ahead = foldLoop(position, loop) - expected;
    // Across the seam of its own loop the shorter way round counts.
    if (loop && position >= loop.startSeconds && expected >= loop.startSeconds) {
      const period = loop.endSeconds - loop.startSeconds;
      ahead = ((ahead + period / 2) % period + period) % period - period / 2;
    }
    return ahead / record.scale;
  }

  /** Whether a follower plays a stream, which is followed instead of scheduled. */
  #streams({transport}: FollowerRecord): boolean {
    return isStream(transport) && this.#master.goOn !== undefined;
  }

  /** Headroom to start or move these followers; a stream that is left playing needs none. */
  #leadInFor(records: readonly FollowerRecord[], moving = true): number {
    return records.reduce((most, record) => this.#streams(record) && (moving || !this.#plays(record))
      ? Math.max(most, this.#latency(record)) : most, this.#leadIn);
  }

  /** When followers join a playing master: after the headroom they need, or at its own start, where that is still to come. */
  #joinTime(records: readonly FollowerRecord[], moving: boolean): number {
    const now = this.#now();
    return this.#standsUntil(now) ?? now + this.#leadInFor(records, moving);
  }

  /** The time a start is scheduled for, as long as it is still to come. */
  #standsUntil(now: number): number | undefined {
    const {holding, state} = this.clock;
    return holding && state.originTime > now ? state.originTime : undefined;
  }

  /** Seconds until a stream is heard: what it says, and for a move what was found besides. */
  #latency(record: FollowerRecord): number {
    return Math.max(0, (record.transport.latency ?? 0) + (this.#plays(record) ? record.late : 0));
  }

  /** The followers with something left to play: from here on, or in the loop the timeline is in. */
  #sounding(): FollowerRecord[] {
    const position = this.#folded(this.position);
    const loop = this.#master.continuousLoop && this.#loop && position >= this.#loop.startSeconds ? this.#loop : null;
    return this.#followers.filter((record) => !record.failed && !this.#silent(record, loop ? loop.startSeconds : position));
  }

  /** The stream that sounds alone. Nothing else keeps to a clock, so the timeline goes by it. */
  #leader(): FollowerRecord | undefined {
    if (this.#master.sounding?.()) return undefined;
    const [first, ...others] = this.#sounding();
    return first && others.length === 0 && this.#streams(first) ? first : undefined;
  }

  /**
   * Start the stream that sounds alone. The timeline stands still until it
   * is heard and goes by it from there, so it starts as soon as its data
   * allows and no position runs ahead of the sound.
   */
  #lead(record: FollowerRecord, strict: boolean): Promise<boolean> {
    const {transport} = record;
    this.#applyFollowerRate(record, this.clock.rate, strict);
    // Where it was paused it goes on: moving it would cost sound.
    const local = this.#localPosition(record, this.position);
    if (Math.abs(transport.position - local) >= STREAM_TOLERANCE) this.#put(record, local);
    let start!: NonNullable<Hold['start']>;
    const heard = new Promise<boolean>((resolve, reject) => { start = {resolve: (again = false) => resolve(again), reject}; });
    const held: Hold = this.#held = {record, from: transport.position, stopped: 0, asked: true, start};
    void this.#begin(record).then(() => { held.asked = false; }, start.reject);
    return heard;
  }

  /** Nothing waits for a stream any more; a play command that waited to hear it gives way. */
  #letGo(): void {
    const start = this.#held?.start;
    this.#held = undefined;
    start?.resolve();
  }

  /**
   * Streams are read every tick. The timeline stands still for one that has
   * run out of data, and one that stopped has either ended or failed. Its
   * offset is settled once after a start: the timeline is set to a stream
   * that sounds alone, and a stream beside others is moved. A stream that
   * tells of itself is taken at its word.
   */
  #watchStreams(telling?: SyncFollowerTransport): void {
    if (this.#intent !== 'playing' || this.#pendingTransitions > 0) return;
    const now = this.#now();
    if (this.#held) { this.#watchHeld(this.#held, telling); return; }
    if (this.clock.paused) return;
    for (const record of [...this.#followers]) {
      if (!this.#streams(record) || record.failed || now < record.joinAt) continue;
      const revision = this.#revision;
      if (this.#passLoop(record, now)) continue;
      const at = this.clock.positionAt(now);
      if (record.transport.waiting && !this.#silent(record, at)) this.#hold(record);
      else if (record.transport.running === false) this.#stopped(record, now, telling);
      // Behind the length that it told it plays out: there is no place left to move it to.
      else if (!this.#behindEnd(record, at)) this.#read(record, now);
      if (this.#disposed || revision !== this.#revision) return;
    }
  }

  /** Go on once the stream everything waits for sounds again, or can be waited for no longer. */
  #watchHeld(held: Hold, telling: SyncFollowerTransport | undefined): void {
    const {record, start} = held, {transport} = record;
    if (!this.#followers.includes(record)) {
      if (start) { this.#held = undefined; start.resolve(true); return; }
    } else {
      if (transport.waiting) {
        if (telling !== transport) return;
        // Its source has changed, as when a list goes on to the next entry: everybody stands where that begins.
        const now = this.#now(), at = this.clock.positionAt(now), ahead = this.#ahead(record, now);
        if (Math.abs(ahead) < STREAM_TOLERANCE) return;
        held.from = transport.position;
        this.#observeReconciliation('waiting', async () => { this.#master.hold!(Math.max(0, at + ahead)); });
        return;
      }
      // As one that stops while it plays, it may have come to its end between two looks at it.
      if (transport.running === false && !this.#silent(record, this.position) && !record.reach?.behind(this.#folded(this.position) + STREAM_END)) {
        if (held.asked || !this.#stands(held, transport, telling)) return;
        record.failed = true;
        if (start) { start.reject(new Error('Follower transport did not start.')); return; }
        if (!this.#othersSound()) { this.#settleMasterStopped(); return; }
      } else if (transport.running) {
        const {position} = transport;
        // It may have been taken to another place, or gone on to another entry.
        if (position < held.from) held.from = position;
        if (position <= held.from + STREAM_MOVED) return;
      }
    }
    const apply = () => this.#goOn(record);
    if (start) void apply().then(() => start.resolve(), start.reject);
    else this.#observeReconciliation('waiting', apply);
  }

  /** Stand still where a stream ran out of data. It is left alone, to go on by itself; everything else stops. */
  #hold(record: FollowerRecord): void {
    this.#observeReconciliation('waiting', async () => {
      const now = this.#now(), revision = this.#revision;
      const position = Math.max(0, this.clock.positionAt(now) + this.#ahead(record, now));
      this.#held = {record, from: record.transport.position, stopped: 0, asked: false};
      if (!this.#master.hold!(position)) return;
      for (const other of [...this.#followers]) {
        if (this.#disposed || revision !== this.#revision) return;
        if (other !== record && this.#followers.includes(other)) other.transport.pause();
      }
    });
  }

  /** The stream sounds again: everything else joins it where it is. One that has ended or left has no place any more, and it may have been the last. */
  async #goOn(record: FollowerRecord): Promise<void> {
    const generation = this.#generation;
    this.#held = undefined;
    const present = !record.failed && this.#followers.includes(record) && !this.#silent(record, this.position);
    const others = this.#followers.filter((other) => other !== record);
    const alone = present && this.#leader() === record, last = !present && !this.#othersSound();
    const now = this.#now();
    const when = alone || last ? now : now + this.#leadInFor(others);
    const ahead = present ? this.#ahead(record, now) + (when - now) * this.clock.rate : 0;
    if (!this.#master.goOn!(when, Math.max(0, this.clock.positionAt(now) + ahead)) || (last && this.#atEnd(now))) return;
    if (present) this.#readFrom(record, when);
    // Alone, it has nobody to take along but who came meanwhile and has nothing left there.
    const joining = alone ? others.filter(({rests}) => rests === undefined) : others;
    if (joining.length > 0) await this.#queueJoin(generation, 'waiting', joining);
  }

  /** Whether anything sounds that is not a stream which failed. */
  #othersSound(): boolean {
    return this.#master.sounding?.() === true || this.#sounding().length > 0;
  }

  /** Whether a stream that is found stopped stays so: it says it, or was found so often enough. */
  #stands(found: {stopped: number}, transport: SyncFollowerTransport, telling: SyncFollowerTransport | undefined): boolean {
    return telling === transport || (telling === undefined && ++found.stopped >= STREAM_STOPPED_TICKS);
  }

  /** A stream that no longer runs has ended, which may be the end of everything, or it failed. */
  #stopped(record: FollowerRecord, now: number, telling: SyncFollowerTransport | undefined): void {
    if (this.#atEnd(now)) return;
    // Media ends a little before or after the length it told, and before a loop takes it back.
    const soon = this.#folded(this.clock.positionAt(now)) + STREAM_END;
    if (record.reach?.over(soon) || (this.#master.continuousLoop && this.#loop && soon >= this.#loop.endSeconds)) return;
    if (!this.#stands(record.stream, record.transport, telling)) return;
    record.failed = true;
    if (!this.#othersSound()) this.#settleMasterStopped();
  }

  /** Read a stream's offset, and settle it once it can be told. */
  #read(record: FollowerRecord, now: number): void {
    const {stream} = record, {position} = record.transport;
    const ahead = this.#ahead(record, now);
    const alone = this.#leader() === record;
    // What is heard apart, and what a clock reads late, are seconds that pass, not seconds of the music.
    const tolerance = STREAM_TOLERANCE * this.clock.rate;
    stream.stopped = 0;
    if (!stream.moved) {
      if (position < stream.from) stream.from = position;
      if (position <= stream.from + STREAM_MOVED) {
        // Alone, it takes the time it needs: the timeline does not run ahead of it.
        if (alone && now - record.joinAt >= STREAM_MOVING) this.#hold(record);
        return;
      }
      stream.moved = true;
      stream.since = now;
      // It was heard later than its usual delay: the timeline did not wait for it, so it steps back.
      if (alone && Math.abs(ahead) >= tolerance) { this.#set(record, ahead); return; }
    }
    stream.ahead = Math.max(stream.ahead, ahead);
    stream.readings += 1;
    if (now - stream.since < STREAM_READING || stream.readings < STREAM_READINGS) return;
    const {ahead: offset, settled, corrects, last = offset, level = offset} = stream, steady = Math.abs(offset - last) < tolerance / 2;
    Object.assign(stream, {settled: true, since: now, ahead: -Infinity, readings: 0, corrects: undefined, last: offset, level: steady ? offset : level});
    if (Math.abs(offset) < (alone && !settled ? tolerance / 2 : tolerance)) return;
    if (alone) { this.#set(record, offset); return; }
    if (this.#driftIntervalMs === 0) return;
    // It fell behind all at once and stays there: its data stopped for less time than it takes to tell. A slow drift is steady all along.
    const stumbled = steady && offset <= -2 * tolerance && level - offset >= tolerance;
    if (!settled || stumbled) {
      this.#observeReconciliation('drift re-join', async () => {
        this.#move(record, this.#now());
        Object.assign(record.stream, {settled: true, corrects: offset});
      });
    } else if (corrects !== undefined && Math.abs(offset - corrects) < tolerance) {
      // The move did not help: so much longer than it says does this stream need. Its next one begins earlier.
      record.late -= offset / this.clock.rate;
    }
  }

  /** Set the timeline to what a stream that sounds alone plays. */
  #set(record: FollowerRecord, ahead: number): void {
    this.#observeReconciliation('stream position', async () => {
      const now = this.#now();
      if (!this.#master.goOn!(now, Math.max(0, this.clock.positionAt(now) + ahead))) return;
      record.pass = this.#passAt(now);
      Object.assign(record.stream, {since: now, ahead: -Infinity, readings: 0});
    });
  }

  /** Put a follower at a place of its own. */
  #put(record: FollowerRecord, local: number): void {
    this.#noteEnd(record);
    record.transport.seek(local);
  }

  /** Remember where a follower has ended before it is taken from there: many a host says so until its next start. One that rewinds itself was over by where the timeline is. */
  #noteEnd(record: FollowerRecord): void {
    const at = this.position, {transport, reach} = record;
    if (!reach?.over(this.#folded(at))) record.endedAt = undefined;
    else record.endedAt ??= transport.position > 0 ? transport.position : this.#localPosition(record, at);
  }

  /**
   * Put a follower where it belongs at a master position. False when nothing of
   * it is left there: told to play behind its end it would begin again at 0.
   */
  #place(record: FollowerRecord, position: number, tolerance = 0): boolean {
    const local = this.#localPosition(record, position);
    if (Math.abs(record.transport.position - local) >= tolerance) this.#put(record, local);
    else this.#noteEnd(record);
    record.rests = this.#silent(record, position);
    return !record.rests;
  }

  /** Put a stream that plays where the timeline will be once the stream is heard there. False when nothing of it is left there. */
  #move(record: FollowerRecord, now: number): boolean {
    const at = Math.max(now + this.#latency(record), this.#standsUntil(now) ?? now);
    record.joinAt = at;
    record.pass = this.#passAt(at);
    const left = this.#place(record, this.clock.positionAt(at));
    this.#readFrom(record, at, false);
    return left;
  }

  /** Bring a stream after a command to the timeline it changed: moved when it is elsewhere, left alone when it is there. False when it would be heard well before `when`. */
  #follow(record: FollowerRecord, when = this.#now(), tolerance = STREAM_TOLERANCE): boolean {
    const {transport, stream} = record;
    const held = this.#held?.record === record ? this.#held : undefined;
    const {clock} = this;
    if (!transport.running || (clock.paused && !held)) return true;
    const now = this.#now();
    if (held) {
      const local = this.#localPosition(record, this.position);
      if (Math.abs(transport.position - local) < tolerance) return true;
      this.#put(record, local);
      held.from = transport.position;
      return true;
    }
    const early = when - now - this.#latency(record) > STREAM_TOLERANCE + STREAM_MOVED, {waiting} = transport;
    // Its data may come any moment.
    if (waiting && early) return false;
    // The timeline may stand for its start, and the stream may not be heard yet: what counts is where they are once both go.
    const begins = clock.holding ? Math.max(now, clock.state.originTime) : now;
    const heard = waiting ? begins : stream.moved ? now : Math.max(now, record.joinAt), both = Math.max(heard, begins);
    const ahead = this.#apart(record, transport.position + (both - heard) * clock.rate * record.scale, clock.positionAt(both));
    if (Math.abs(ahead) < tolerance * clock.rate) this.#readFrom(record, Math.max(when, heard), stream.moved && !waiting);
    else if (early) return false;
    else this.#move(record, now);
    return true;
  }

  /** Begin to read a stream anew: after a start or a move, or where it goes on without one. */
  #readFrom(record: FollowerRecord, when: number, moved = true): void {
    record.joinAt = when;
    record.pass = this.#passAt(when);
    record.stream = {from: record.transport.position, moved, since: when, ahead: -Infinity, readings: 0, settled: false, stopped: 0};
  }

  #passAt(time: number): number {
    const loop = this.#master.continuousLoop ? this.#loop : null;
    return loop ? loopIterationAt(this.clock.positionAt(time), loop.startSeconds, loop.endSeconds) : 0;
  }

  /** Take a stream to a loop's start, early by what it needs to be heard there; it may have come to its own end. */
  #passLoop(record: FollowerRecord, now: number): boolean {
    if (this.#passAt(now + this.#latency(record)) === record.pass) return false;
    this.#bring(record, now);
    return true;
  }

  /** Move a stream to where the timeline is, and start it again when it had come to its end. */
  #bring(record: FollowerRecord, now: number): void {
    // One that was over when everybody started has not been told the speed yet.
    const generation = this.#generation;
    this.#applyFollowerRate(record, this.clock.rate);
    if (!this.#isCurrent(generation) || !this.#followers.includes(record)) return;
    if (this.#move(record, now) && record.transport.running === false) void this.#startStream(record, this.#generation, this.#standsUntil(now));
  }

  /** Whether a stream was told to play and has not stopped. */
  #plays(record: FollowerRecord): boolean {
    return this.#streams(record) && record.transport.running === true;
  }

  /** Whether a master position lies behind the end that a follower told: it is put there, and does not start. */
  #behindEnd({reach}: FollowerRecord, position: number): boolean {
    return reach?.behind(this.#folded(position)) === true;
  }

  /** Whether a follower that plays comes to the end of its part when it is moved to a master position: a list, which goes on from there by itself, or is over. */
  #endsPart({transport, reach}: FollowerRecord, position: number): boolean {
    return transport.running === true && !transport.waiting && !isStream(transport) && reach?.behindPart(this.#folded(position)) === true;
  }

  /**
   * Whether nothing of a follower is left at a master position, or `played`
   * seconds after it: by its length, or by its own word. Taken back from its end
   * it is not believed, as long as it has not been started again.
   */
  #silent(record: FollowerRecord, position: number, played = 0): boolean {
    const {reach, endedAt} = record, at = this.#folded(position) + played;
    if (!reach || reach.behind(at)) return reach !== undefined;
    const local = this.#localPosition(record, position);
    return reach.over(at) && (endedAt === undefined || (local >= endedAt && local > 0));
  }

  /** Whether a stream still stands for a start at another time than `when`. */
  #standsFor(record: FollowerRecord, when: number): boolean {
    const {startAt = -Infinity, transport} = record;
    return startAt !== when && startAt - (transport.latency ?? 0) > this.#now();
  }

  #begin(record: FollowerRecord, when?: number): Promise<void> {
    record.failed = false;
    record.endedAt = undefined;
    record.startAt = when;
    return new Promise<void>((resolve) => { resolve(record.transport.play(when)); });
  }

  /** Start a stream beside a running timeline. That it fails is its own affair: the rest plays on. */
  #startStream(record: FollowerRecord, generation: number, when?: number): Promise<void> {
    return this.#begin(record, when).catch((error: unknown) => {
      if (!this.#isCurrent(generation) || !this.#followers.includes(record)) return;
      record.failed = true;
      this.#reportOperationError('follower join', error);
      if (this.#intent === 'playing' && !this.#othersSound()) this.#settleMasterStopped();
    });
  }

  /** Settles when a follower has started, or plays a stream by now that is found to wait for its data, which leaves its own promise open. A list may go on to one. */
  #startedOrWaiting(record: FollowerRecord, start: Promise<void>, generation: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => { if (this.#streams(record) && (record.transport.waiting || !this.#isCurrent(generation))) done(resolve); }, 25);
      const done = (settle: () => void) => { clearInterval(timer); settle(); };
      start.then(() => done(resolve), (error: unknown) => done(() => reject(error)));
    });
  }

  /** Ask the master whether this is its end, and settle when it is. */
  #atEnd(now: number): boolean {
    if (!this.#master.reconcile) return false;
    const revision = this.#revision;
    const verdict = this.#master.reconcile(now);
    // Reconciliation can synchronously submit a newer command or dispose
    // the group. Neither its verdict nor an old drift sample owns that state.
    if (this.#disposed || revision !== this.#revision) return true;
    if (verdict !== 'stalled' || this.#intent !== 'playing') return false;
    this.#handleMasterStopped();
    return true;
  }

  /**
   * Schedule followers to (re)join the running master: one reference-clock
   * read, the seek target exact-by-construction for `when` — the same
   * affine map the master plays by. A holding (scheduled-start) master
   * clock whose origin is still in the future is taken as-is, even inside
   * the lead-in horizon: the master has not made a sound yet, so joining
   * exactly at the armed origin is what makes the shared start gapless.
   * A stream that plays is moved in place, and only when it has to be.
   */
  async #joinFollowers(generation: number, targets: readonly FollowerRecord[],
    {strict = false, command}: JoinOptions = {}): Promise<void> {
    if (!this.#isCurrent(generation)) return;
    // External callbacks may remove members while this operation is visiting
    // them. Preserve the visit order without skipping the next live member.
    const members = [...targets], moving = command === 'play' || command === 'seek';
    // One that has nothing left there is not paused for it: moved there while it plays, it ends by itself, and tells so.
    const soon = this.clock.positionAt(this.#joinTime(members, moving));
    const ending = new Set(this.clock.paused ? [] : members.filter((record) => this.#behindEnd(record, soon) || this.#endsPart(record, soon)));
    for (const record of members) {
      if (!this.#isCurrent(generation)) return;
      if (this.#followers.includes(record) && !this.#plays(record) && !ending.has(record)) record.transport.pause();
    }
    const clock = this.clock;
    if (clock.paused) return;
    const when = this.#joinTime(members, moving);
    const position = clock.positionAt(when);
    const starts: Array<Promise<void> | void> = [], started: FollowerRecord[] = [];
    for (const record of members) {
      if (!this.#isCurrent(generation)) break;
      if (!this.#followers.includes(record)) continue;
      try {
        const streams = this.#streams(record), over = ending.has(record) || this.#behindEnd(record, position);
        if (!streams || over) record.joinAt = when;
        // Align the local slope before seeking the mapped future phase.
        this.#applyFollowerRate(record, clock.rate, strict);
        // Rate callbacks can detach a follower or synchronously replace
        // the command. Its old join must not mutate either lifetime.
        if (!this.#isCurrent(generation) || !this.#followers.includes(record)) continue;
        // A rate takes the timeline nowhere else, so what one reading says of the stream then is no reason to move it.
        if (command === 'rate' && this.#plays(record)) { this.#readFrom(record, Math.max(when, record.joinAt), record.stream.moved); continue; }
        if (over) { record.rests = this.#behindEnd(record, position); this.#put(record, this.#localPosition(record, position)); continue; }
        if (this.#plays(record)) {
          if (!this.#standsFor(record, when) && this.#follow(record, when, command === 'seek' ? STREAM_PLACEMENT : STREAM_TOLERANCE)) continue;
          // Its time is another one: it stands until then, and starts like one that did not play.
          // Where the place is behind its end it is told so while it plays: that is how it comes to its end.
          if (command === 'seek') this.#put(record, this.#localPosition(record, position));
          record.transport.pause();
        }
        const left = this.#place(record, position, streams ? STREAM_PLACEMENT : 0);
        if (!left || !this.#isCurrent(generation) || !this.#followers.includes(record)) continue;
        started.push(record);
        if (!streams) {
          record.endedAt = undefined;
          const start = record.transport.play(when);
          starts.push(start && record.transport.waiting !== undefined ? this.#startedOrWaiting(record, start, generation) : start);
          continue;
        }
        this.#readFrom(record, when, false);
        // A play is refused with its stream; after any other command the rest goes on without it.
        const start = command === 'play' ? this.#begin(record, when) : this.#startStream(record, generation, when);
        starts.push(this.#startedOrWaiting(record, start, generation));
      } catch (error) {
        starts.push(Promise.reject(error));
        break;
      }
    }
    // A rejected participant must not leave a still-pending sibling able to
    // restart after failure cleanup has already been reported as complete.
    const settled = await Promise.allSettled(starts);
    if (!this.#isCurrent(generation)) this.#reapplySynchronousIntent();
    const failure = settled.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (strict && this.#isCurrent(generation)) {
      // They start one by one: what had a moment left may have run out before the last of them was there.
      const played = Math.max(0, this.#now() + this.#leadIn - when) * clock.rate;
      for (const record of started) {
        // One that waits for its data, or has nothing left to play, has not failed to start.
        if (!this.#followers.includes(record) || record.failed || record.transport.waiting || this.#silent(record, position, played)) continue;
        const followerClock = record.transport.clock;
        const running = followerClock ? !followerClock.paused : record.transport.running;
        if (running === false) throw new Error('Follower transport did not start.');
      }
    }
  }

  /**
   * Hand a follower a rate, skipping the call when it already runs at it.
   * A follower with a clock is asked directly; for one without, the last
   * applied value is remembered. Best-effort by contract: `setRate` is
   * optional on {@link SyncFollowerTransport}, and a transport that has one
   * may still clamp or refuse it — the convergence check below is what
   * surfaces a mismatch neither side can resolve.
   */
  #applyFollowerRate(record: FollowerRecord, rate: number, strict = false): void {
    rate *= record.scale;
    if (!record.transport.setRate) {
      if (strict && (record.transport.clock?.rate ?? 1) !== rate) {
        throw new Error('Follower transport cannot accept the requested rate.');
      }
      return;
    }
    if (!Number.isFinite(rate) || rate <= 0) return;
    const current = record.transport.clock?.rate ?? record.lastRate;
    if (current === rate) return;
    try {
      record.transport.setRate(rate);
      if (strict && record.transport.clock && record.transport.clock.rate !== rate) {
        throw new Error('Follower transport did not accept the requested rate.');
      }
      record.lastRate = rate;
    } catch (error) {
      if (strict) throw error;
      this.#reportOperationError('follower rate match', error);
    }
  }

  /** Re-arm drift corrections; any explicit command counts as a fresh start. */
  #resetDriftConvergence(): void {
    for (const record of this.#followers) {
      record.consecutiveDriftJoins = 0;
      record.driftJoinsSuppressed = false;
      record.corrected = record.lateness = undefined;
    }
  }

  /**
   * One watcher drives every concern off a kernel tick source (worker-backed
   * where the platform allows, so background-tab throttling does not starve
   * it): the end, a master that stopped and the loop boundary every tick,
   * drift every `driftCheckIntervalMs` worth of ticks.
   */
  #onTick(): void {
    if (this.#disposed) return;
    const revision = this.#revision;
    try {
      if (!this.#wrapping && this.#pendingTransitions === 0 && this.#endsNow()) return;
      this.#reconcileMasterStop();
      this.#watchStreams();
      if (this.#disposed || revision !== this.#revision) return;
      this.#checkLoop();
      this.#tickCount += 1;
      if (this.#driftIntervalMs > 0 && this.#tickCount % this.#ticksPerDriftCheck === 0) {
        this.checkDrift();
      }
    } catch (error) {
      this.#failMonitor(revision, error);
    }
  }

  /**
   * There is no awaiting caller for a timer callback. Report its failure
   * after settling the current session, without pausing a newer command
   * that an adapter may have synchronously dispatched before throwing.
   */
  #failMonitor(revision: number, error: unknown): void {
    if (this.#disposed) return;
    if (revision === this.#revision) this.#rollbackFailedPlay();
    this.#reportOperationError('transport monitor', error);
  }

  /**
   * The master can stop on its own (a score player finishing at its natural
   * end pauses and rewinds its clock, racing the group's boundary watcher
   * tick-for-tick). A self-stopped clock while the group means to play
   * either wraps (loop active — the loop's continuation intent outranks the
   * master's own finish) or settles into the paused state.
   */
  #reconcileMasterStop(): void {
    if (this.#intent !== 'playing' || this.#wrapping || this.#pendingTransitions > 0) return;
    if (!this.clock.paused || this.#held) return;
    this.#handleMasterStopped();
  }

  #handleMasterStopped(): void {
    if (this.#loop && !this.#wrapping && !this.#master.continuousLoop) {
      this.#wrap(this.#loop.startSeconds);
    } else {
      this.#settleMasterStopped();
    }
  }

  #checkLoop(): void {
    const loop = this.#loop;
    if (!loop || this.#master.continuousLoop || this.clock.paused || this.#wrapping || this.#pendingTransitions > 0) return;
    if (this.clock.positionAt(this.#now()) >= loop.endSeconds) {
      this.#wrap(loop.startSeconds);
    }
  }

  /**
   * Wrap to the loop start. A running master re-joins inside seek(); a
   * master that stopped on its own (natural finish at or past the loop end)
   * is restarted afterwards. A failed wrap settles into the paused state
   * instead of retrying every tick, and is reported as 'loop wrap'.
   */
  #wrap(startSeconds: number): void {
    this.#wrapping = true;
    const generation = this.#generation;
    const wrapCommandRevision = this.#revision + 1;
    const stillCurrent = () =>
      this.#isCurrent(generation) && this.#lastCommandRevision === wrapCommandRevision;
    void this.seek(startSeconds)
      .then(() => {
        if (stillCurrent() && this.#intent === 'playing' && this.clock.paused) {
          return this.play();
        }
      })
      .catch((error: unknown) => {
        // An older wrap failure cannot pause a newer play or seek. Its
        // dispatch already published the rejection to command observers.
        if (!stillCurrent()) return;
        this.#reportOperationError('loop wrap', error);
        if (stillCurrent() && this.#intent === 'playing') this.#settleMasterStopped();
      })
      .finally(() => {
        this.#wrapping = false;
      });
  }

  #startDriftMonitor(): void {
    this.#ticker ??= createTickSource(this.#tickOptions);
    this.#ticker.start(() => this.#onTick());
  }

  #stopDriftMonitor(): void {
    this.#ticker?.stop();
    this.#tickCount = 0;
  }

  #isCurrent(generation: number): boolean {
    return !this.#disposed && generation === this.#generation;
  }

  /** Whether no newer command owns the next anchor. A member that joins, which takes a revision too, does not. */
  #isNewestCommand(revision: number): boolean {
    return !this.#disposed && revision === this.#lastCommandRevision;
  }

  #reportOperationError(operation: string, error: unknown): void {
    let snapshot: TransportSnapshot | undefined;
    try {
      snapshot = this.snapshot;
    } catch {
      // A failing clock read can be the error being reported. Keep the last
      // known position/reference time and expose the current command state,
      // rather than letting the error reporter throw from the same read.
      if (this.#lastSnapshot) {
        snapshot = Object.freeze({
          ...this.#lastSnapshot,
          revision: this.#revision,
          paused: this.#intent !== 'playing',
          waiting: false,
          holding: false,
          pending: this.#pendingCommands.size > 0 || this.#pendingTransitions > 0,
          disposed: this.#disposed,
        });
        this.#lastSnapshot = snapshot;
      }
    }
    if (snapshot) this.#publish({type: 'operation-error', operation, error, snapshot});
    try {
      this.#onOperationError?.(operation, error);
    } catch {
      // The observer must never disturb transport-state handling.
    }
  }

  /**
   * The master stopped although the group meant to be playing (a swallowed
   * restart failure, or the master ending on its own): pause the followers
   * and settle, exactly as an explicit pause() would.
   */
  #settleMasterStopped(): void {
    this.pause();
  }

  #settleFailedResume(): void {
    this.#settleMasterStopped();
    this.#reportOperationError(
      'resume after seek',
      new Error('TransportGroup: the master transport stayed paused after a mid-playback seek.'),
    );
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('TransportGroup has been disposed.');
  }

  #observeReconciliation(operation: string, apply: () => Promise<void>): void {
    const revision = ++this.#revision;
    this.#pendingCommands.add(revision);
    this.#publish({type: 'reconcile', operation, phase: 'invalidate', snapshot: this.snapshot});
    const pending = revision === this.#revision && !this.#disposed ? apply() : Promise.resolve();
    void pending.catch((error: unknown) => this.#reportOperationError(operation, error)).finally(() => {
      this.#pendingCommands.delete(revision);
      this.#publish({type: 'reconcile', operation, phase: 'settled', snapshot: this.snapshot});
    });
  }

  /**
   * Queue an independent re-join as a visible transition. Public pause/stop
   * calls can then schedule one final reconciliation behind it, preventing
   * a late follower play() settlement from reviving playback.
   */
  #queueJoin(generation: number, operation: string, targets: readonly FollowerRecord[], options: JoinOptions = {}): Promise<void> {
    const revision = this.#revision;
    this.#pendingTransitions += 1;
    return this.#enqueueCommand(async () => {
      try {
        await this.#joinFollowers(generation, targets, options);
      } finally {
        this.#pendingTransitions -= 1;
      }
    }).catch((error: unknown) => {
      // The FIFO may already have begun a newer seek/rate command before
      // this rejection handler runs. Old failure must not pause that owner.
      if (this.#isCurrent(generation) && revision === this.#revision) this.#rollbackFailedPlay();
      if (!this.#disposed) this.#reportOperationError(operation, error);
      if (options.strict) throw error;
    });
  }

  /**
   * Run the first idle command immediately so master.play() remains inside
   * the browser's transient user-activation stack. Only commands that
   * actually have an async predecessor wait in the FIFO. `turn` is the
   * revision of a seek, a rate or a loop: one that leaves nothing to play
   * ends the whole itself, so that nobody is shown a timeline that runs in
   * silence until the next tick.
   */
  #enqueueCommand<Result>(operation: () => Result | PromiseLike<Result>, turn?: number): Promise<Result> {
    return new Promise<Result>((resolve, reject) => {
      const fail = (error: unknown) => {
        this.#turn = undefined;
        reject(error);
        this.#finishCommand();
      };
      const run = () => {
        let result: Result | PromiseLike<Result>;
        this.#turn = turn;
        try {
          result = operation();
        } catch (error) {
          fail(error);
          return;
        }
        Promise.resolve(result).then((value) => {
          try {
            if (turn !== undefined && turn === this.#revision) this.#endsNow(turn);
          } catch (error) {
            fail(error);
            return;
          }
          this.#turn = undefined;
          resolve(value);
          this.#finishCommand();
        }, fail);
      };

      if (this.#commandActive) {
        this.#queuedCommands.push(run);
      } else {
        this.#commandActive = true;
        run();
      }
    });
  }

  #finishCommand(): void {
    const next = this.#queuedCommands.shift();
    if (next) {
      next();
    } else {
      this.#commandActive = false;
    }
  }

  /** Read the master's actual post-seek position (it may clamp). */
  #readSettledMasterPosition(): number {
    const position = this.#master.position;
    if (!Number.isFinite(position) || position < 0) {
      throw new RangeError('Master transport returned an invalid position after seek.');
    }
    return position;
  }

  /** Preserve the completed seek position when pause superseded it. */
  #reconcileStaleSeek(position: number): void {
    if (this.#disposed || this.#intent !== 'paused') return;
    const generation = this.#generation;
    for (const record of [...this.#followers]) {
      if (!this.#isCurrent(generation)) break;
      if (!this.#followers.includes(record)) continue;
      this.#put(record, this.#localPosition(record, position));
    }
  }

  /** Re-apply pause/stop after an older async master command settles late. */
  #reapplySynchronousIntent(): void {
    if (this.#disposed) return;
    if (this.#intent === 'paused') {
      this.#applyPause();
    } else if (this.#intent === 'stopped') {
      this.#applyStop();
    }
  }

  #applyPause(when?: number): void {
    const generation = this.#generation;
    const errors: unknown[] = [];
    for (const record of [...this.#followers]) {
      if (!this.#isCurrent(generation)) break;
      if (!this.#followers.includes(record)) continue;
      try { record.transport.pause(); } catch (error) { errors.push(error); }
    }
    if (this.#isCurrent(generation)) {
      try { this.#master.pause(...(this.#master.continuousLoop && when !== undefined ? [when] : [])); } catch (error) { errors.push(error); }
    }
    if (errors.length > 0) throw errors[0];
  }

  #applyStop(): void {
    const generation = this.#generation;
    const errors: unknown[] = [];
    for (const record of [...this.#followers]) {
      if (!this.#isCurrent(generation)) break;
      if (!this.#followers.includes(record)) continue;
      try { this.#noteEnd(record); record.transport.stop(); } catch (error) { errors.push(error); }
    }
    if (this.#isCurrent(generation)) {
      try { this.#master.stop(); } catch (error) { errors.push(error); }
    }
    if (errors.length > 0) throw errors[0];
  }

  #rollbackFailedPlay(): void {
    ++this.#generation;
    this.#intent = 'paused';
    this.#letGo();
    this.#stopDriftMonitor();
    try {
      this.#applyPause();
    } catch {
      // Preserve the original failure while respecting callback re-entry.
    }
  }
}

function isStream({waiting, running, clock}: SyncFollowerTransport): boolean {
  return waiting !== undefined && running !== undefined && !clock;
}

/** Put a stream that does not play at the place of its own where it will start. True when it had to be moved: it waits for the data of that place then. */
export function cueStream(transport: SyncFollowerTransport, position: number, tolerance = STREAM_PLACEMENT): boolean {
  if (!isStream(transport) || transport.running || Math.abs(transport.position - position) < tolerance) return false;
  transport.seek(position);
  return true;
}

export function foldLoop(position: number, loop: Readonly<SyncLoopRegion> | null, iteration?: number): number {
  if (!loop) return position;
  const count = iteration ?? loopIterationAt(position, loop.startSeconds, loop.endSeconds);
  return count ? Math.max(loop.startSeconds, position - count * (loop.endSeconds - loop.startSeconds)) : position;
}

function assertFiniteNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be finite and >= 0.`);
  }
}

function assertValidLoop(loop: SyncLoopRegion): void {
  if (
    !Number.isFinite(loop.startSeconds) || loop.startSeconds < 0 ||
    !Number.isFinite(loop.endSeconds) || !(loop.endSeconds > loop.startSeconds)
  ) {
    throw new RangeError('Loop bounds must be finite, non-negative, and endSeconds must be greater than startSeconds.');
  }
}

/** Validate before changing revision or touching participants. */
function validateCommand(command: TransportCommand): void {
  switch (command.type) {
    case 'play': case 'stop': return;
    case 'pause': case 'seek':
      if (command.type === 'seek') assertFiniteNonNegative('position', command.position);
      if (command.when !== undefined && !Number.isFinite(command.when)) throw new RangeError(`The time a ${command.type} is for must be finite.`);
      return;
    case 'rate':
      if (!Number.isFinite(command.rate) || command.rate <= 0) throw new RangeError('rate must be finite and > 0.');
      return;
    case 'loop': if (command.loop) assertValidLoop(command.loop); return;
    default: throw new TypeError('Unknown transport command.');
  }
}
