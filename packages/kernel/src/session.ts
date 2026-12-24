import {COMMAND, countWork, following} from './module/cascade';
import type {ConnectionLease} from './module/lease';
import {SessionSchedulingAuthority, type SessionSchedulingBinding} from './session-scheduling';
export type {SessionSchedulingBinding, SessionSchedulingSnapshot, SessionSchedulingEvent, SessionScheduleSegment} from './session-scheduling';
// TransportGroup is a Session internal (DEC-068); its participant contracts are public here.
export type {FollowerOptions, SyncFollowerTransport, SyncLoopRegion, TransportCommand, TransportCommit, TransportEvent, TransportSnapshot} from './sync';
import {TransportClock, loopIterationAt, type TransportClockReader} from './transport';
import {
  TransportGroup, foldLoop,
  type FollowerOptions,
  type SyncFollowerTransport,
  type SyncLoopRegion,
  type TransportCommand,
  type TransportCommit,
  type TransportEvent,
  type TransportGroupOptions,
  type TransportSnapshot,
} from './sync';

/**
 * How a participant actually times its sound (DEC-068). `shared-anchor`
 * schedules natively from the Session's read-only anchor; `callback` attaches
 * scheduling but starts notes from timer callbacks; `media-follower` follows
 * commands like a media element; `external` drives a device or engine the
 * Session cannot schedule (Web MIDI, a third-party engine).
 */
export type ParticipantTiming = 'shared-anchor' | 'callback' | 'media-follower' | 'external';

const timings: readonly ParticipantTiming[] = ['shared-anchor', 'callback', 'media-follower', 'external'];

/** With less than this left, in seconds, a member is at its end: a media element counts its time in steps. */
const AT_END = 1e-3;

/** Domain adapters name their stable local seconds axis explicitly. */
export interface SessionParticipantOptions extends FollowerOptions {
  axis: string;
  /** Local endpoint in the declared axis. null is unknown; Infinity is live. */
  durationSeconds: number | null | (() => number | null);
  /** Actual engine completion, never inferred from a paused transport. */
  ended?: () => boolean;
  /** Opt in to completion at the mapped finite endpoint when no ended signal exists. */
  endPolicy?: 'participant' | 'position';
  /** The borrowed engine itself; prevents duplicates through different adapters. */
  identity?: object;
  /** Prepare resources before establishing a shared start origin. */
  prepare?: () => void | Promise<void>;
  /**
   * Refuse a start this participant cannot join now: called synchronously
   * for each play, before anything is prepared, and what it throws rejects
   * that play. A preload does not ask, so `prepare` may wait for what a
   * start must not.
   */
  assertStartable?: () => void;
  /** Resume reference-clock resources only when playback is explicitly requested. */
  activate?: () => void | Promise<void>;
  /** Opt into one shared scheduling authority instead of legacy follower commands. */
  attachScheduling?: (binding: SessionSchedulingBinding) => ConnectionLease;
  /**
   * The participant's real timing. Defaults to `shared-anchor` with
   * `attachScheduling`, otherwise `media-follower`. `shared-anchor` requires
   * `attachScheduling`; a callback-timed engine must not claim it.
   */
  timing?: ParticipantTiming;
}

/** A participant's registration with a Session: its token, whether it is active, when it is ready, and the release. */
export interface SessionParticipantLease {
  readonly token: symbol;
  readonly active: boolean;
  /** Resolves after explicit play/preload preparation and registration (or release).
   * Merely discovering a member in a paused Session does not prepare resources.
   * After a rejected attempt, a retried preparation exposes a fresh promise. */
  readonly ready: Promise<void>;
  /** Resolves after release and cancellation of late preparation/play work. */
  readonly settled: Promise<void>;
  /** A failed cancellation blocks reuse until a later release() succeeds. */
  readonly cancellationError: unknown;
  /** Unregister first, then cancel only this member; never disposes its engine. */
  release(): void;
  /**
   * The member's source changed in place (a new duration or end), or it has
   * ended by itself, without a new registration: the Session looks at once
   * whether everything is over, and observers receive a `participants` event
   * and re-read the snapshot. Ignored once released.
   */
  refresh(): void;
}

/** A pending data load, never a fabricated transport participant. */
export interface SessionPendingSourceLease {
  readonly token: symbol;
  readonly active: boolean;
  readonly ready: Promise<void>;
  /** Complete only after registering the actual loaded participant. */
  resolve(): void;
  /** Keep failed readiness explicit until retry/replacement/cancellation releases it. */
  reject(error: unknown): void;
  /** Cancel this reservation and unblock waiters; stale completions are ignored. */
  release(): void;
}

/** Options of `SessionTransport`: a transport group's options, and explicit bounds in Session seconds. */
export interface SessionTransportOptions extends TransportGroupOptions {
  /** Explicit Session-seconds bounds override inferred member duration/end policy. */
  range?: SyncLoopRegion;
}

/**
 * The Session's state: a transport snapshot on its seconds axis, with its
 * duration, participants, pending sources and membership revision.
 */
export interface SessionTransportSnapshot extends TransportSnapshot {
  readonly axis: 'session-seconds';
  readonly durationSeconds: number | null;
  readonly participantCount: number;
  readonly pendingSourceCount: number;
  readonly membershipRevision: number;
  readonly ended: boolean;
  readonly range: Readonly<SyncLoopRegion> | null;
  readonly schedulingEpoch: number;
  /** `shared-anchor` only when every participant reports that timing; `legacy` when none attaches scheduling. */
  readonly schedulingMode: 'shared-anchor' | 'mixed' | 'legacy';
  /** Participant count per reported timing. */
  readonly participantTiming: Readonly<Record<ParticipantTiming, number>>;
}

type WithSessionSnapshot<Event> = Event extends {snapshot: TransportSnapshot}
  ? Omit<Event, 'snapshot'> & {readonly snapshot: SessionTransportSnapshot}
  : never;

/**
 * What a `SessionTransport` emits: a transport event with its snapshot, a change
 * of participants, or a source's failure.
 */
export type SessionTransportEvent = WithSessionSnapshot<TransportEvent>
  | {readonly type: 'participants'; readonly snapshot: SessionTransportSnapshot}
  | {readonly type: 'source-error'; readonly error: unknown; readonly snapshot: SessionTransportSnapshot}
  | {readonly type: 'participant-error'; readonly error: unknown; readonly snapshot: SessionTransportSnapshot};

interface Member {
  readonly identity: object;
  readonly transport: SyncFollowerTransport;
  readonly options: SessionParticipantOptions;
  proxy: SyncFollowerTransport;
  ready: Promise<void>;
  active: boolean;
  preparing: boolean;
  attached: boolean;
  scheduling?: SessionSchedulingBinding;
  schedulingLease?: ConnectionLease;
  pendingStarts: number;
  cancellationFailed: boolean;
  cancellationError: unknown;
  prepare(): Promise<void>;
  cancelPreparationWait(): void;
  settle(): void;
}

/**
 * The Session authority as modules borrow it through a ModuleContext. Kernel
 * modules depend on this interface, not on the {@link SessionTransport} class,
 * so a provider can lend a Session it does not implement itself.
 */
export interface ModuleSession {
  readonly clock: TransportClockReader;
  readonly position: number;
  readonly snapshot: SessionTransportSnapshot;
  readonly participantCount: number;
  readonly scheduling: SessionSchedulingBinding;
  subscribe(listener: (event: SessionTransportEvent) => void): () => void;
  register(transport: SyncFollowerTransport, options: SessionParticipantOptions): SessionParticipantLease;
  holdPendingSource(): SessionPendingSourceLease;
  dispatch(command: TransportCommand): Promise<TransportCommit>;
  /** Start; `when` (reference-clock time) defers the shared start origin to no earlier than it. */
  play(when?: number): Promise<TransportCommit>;
  /** Pause now; with `when`, a reference-clock time a moment ago or ahead, stand at the place playback has then. */
  pause(when?: number): Promise<TransportCommit>;
  stop(): Promise<TransportCommit>;
  seek(position: number): Promise<TransportCommit>;
  /** Play at `rate`; with `when`, as {@link pause} takes it, from the place playback has then. */
  setRate(rate: number, when?: number): Promise<TransportCommit>;
  /** Loop a region, or `null` for none; with `when`, as {@link pause} takes it, from the place playback has then. */
  setLoop(loop: SyncLoopRegion | null, when?: number): Promise<TransportCommit>;
  preload(): Promise<void>;
}

/** How far ahead, in seconds, the time a command is for may lie: a message is delivered less than that before its own. */
const MOMENT_AHEAD = 0.1;

// An inactive lease with an unresolved start retains its identity until its
// late start has been cancelled. Old cleanup cannot pause a replacement owner.
const owners = new WeakMap<object, Member>();

/**
 * A source-free conductor on Session seconds. It owns a clock and the existing
 * TransportGroup command authority, borrowing engines through leaf adapters.
 * It creates no audio resources and never elects a member as a hidden master.
 * All adapters must use the same reference clock supplied by `now`.
 */
export class SessionTransport implements ModuleSession {
  readonly #now: () => number;
  readonly #clock: TransportClock;
  readonly #reader: TransportClockReader;
  readonly #scheduling: SessionSchedulingAuthority;
  /** The read-only scheduling anchor native participants borrow: the Session position at a reference time, with the epoch that invalidates their submitted work. */
  readonly scheduling: SessionSchedulingBinding;
  readonly #group: TransportGroup;
  readonly #members = new Set<Member>();
  readonly #pendingSources = new Set<SessionPendingSourceLease>();
  readonly #listeners = new Set<(event: SessionTransportEvent) => void>();
  /** How what follows from a command that a message gave is run, by its revision, until it is done. */
  readonly #following = new Map<number, (work: () => void) => void>();
  readonly #range: Readonly<SyncLoopRegion> | null;
  readonly #leadIn: number;
  #requestedStart?: number;
  /** The clock time the last command acted at, a moment ahead perhaps: what comes after it acts no earlier. */
  #commanded = Number.NEGATIVE_INFINITY;
  #membershipRevision = 0;
  #generation = 0;
  #ended = false;
  #disposed = false;

  /** A Session on the reference clock `now` (seconds, such as an `AudioContext`'s `currentTime`), which every participant must share. It creates no audio resources. */
  constructor(now: () => number, options: SessionTransportOptions = {}) {
    this.#now = now;
    this.#clock = new TransportClock(now);
    this.#range = options.range ? Object.freeze({...options.range}) : null;
    if (this.#range && (!Number.isFinite(this.#range.startSeconds) || this.#range.startSeconds < 0
      || !Number.isFinite(this.#range.endSeconds) || this.#range.endSeconds <= this.#range.startSeconds)) {
      throw new RangeError('Session range requires finite 0 <= startSeconds < endSeconds.');
    }
    if (this.#range) this.#clock.seekTo(this.#range.startSeconds, now());
    const clock = this.#clock;
    // What is to happen on a line is told a moment before it or after it, and is done for the place playback has on the line.
    const meant = (when?: number) => { const time = now(); return this.#commanded = Math.max(this.#commanded, when !== undefined && when <= time + MOMENT_AHEAD ? when : time); };
    // Playback that goes on may change no earlier than a start that is still to come.
    const armed = () => clock.holding && clock.state.originTime > now();
    const onwards = (when?: number) => armed() ? Math.min(meant(when), clock.state.originTime) : meant(when);
    // The clock counts on so that it is at `position` at a time that may be a moment ahead: it goes that way from now on,
    // which is where this timeline begins, or waits where it would come from before the very start.
    const count = (position: number, time: number) => {
      const at = now(), first = this.#range?.startSeconds ?? 0, began = time - (position - first) / clock.rate;
      if (clock.paused || armed() || time <= at) clock.seekTo(position, time);
      else if (began > at) clock.startAt(began, first);
      else clock.seekTo(position - (time - at) * clock.rate, at);
    };
    this.#reader = Object.freeze({
      get state() { return clock.state; },
      get rate() { return clock.rate; },
      get paused() { return clock.paused; },
      get holding() { return clock.holding; },
      positionAt: (time: number) => clock.positionAt(time),
      timeAt: (position: number) => clock.timeAt(position),
    });
    this.#scheduling = new SessionSchedulingAuthority(this.#reader, now, () => this.#group ? this.#group.loop : options.loop ?? null);
    // The clock counts on through a loop's passes, and the position is folded into the loop.
    let folding: SyncLoopRegion | null = options.loop ? {...options.loop} : null;
    this.scheduling = this.#scheduling.createBinding('session-seconds');
    this.#leadIn = options.leadInSeconds ?? 0.06;
    this.#group = new TransportGroup({
      clock: this.#reader,
      get position() { return clock.positionAt(now()); },
      continuousLoop: true,
      invalidate: command => this.#scheduling.invalidate(command.type),
      loopChanged: (loop, isCurrent, when) => {
        // When the loop goes or moves, the clock is put where the music is, so it
        // goes on from there instead of ahead by the passes it played.
        const was = folding, same = was === null ? loop === null : loop !== null && loop.startSeconds === was.startSeconds && loop.endSeconds === was.endSeconds;
        folding = loop ? {...loop} : null;
        let at = onwards(when);
        if (!same) {
          const counted = clock.positionAt(at), passes = was ? loopIterationAt(counted, was.startSeconds, was.endSeconds) : 0;
          const position = foldLoop(counted, was, passes), began = passes ? at - (position - was!.startSeconds) / clock.rate : at;
          // The pass it is for may begin in a moment: playback makes that jump first.
          if (passes && !clock.paused && !armed() && began > now()) clock.startAt(at = began, was!.startSeconds); else count(position, at);
        }
        if (isCurrent?.() !== false) this.#scheduling.anchor(at);
      },
      play: () => this.#start(),
      pause: (when) => { const at = meant(when); ++this.#generation; clock.pause(at); this.#scheduling.anchor(at); },
      stop: () => {
        const at = this.#commanded = now();
        ++this.#generation;
        this.#ended = false;
        clock.pause(at);
        clock.seekTo(this.#range?.startSeconds ?? 0, at);
        this.#scheduling.anchor(at);
      },
      seekPosition: (position, when, isCurrent) => {
        this.#ended = false;
        const at = this.#commanded = now(), target = this.#range
          ? Math.max(this.#range.startSeconds, Math.min(this.#range.endSeconds, position))
          : position;
        if (!clock.paused && when !== undefined) clock.startAt(when, target);
        else clock.seekTo(target, at);
        // Preserve FIFO position changes (for example seek then rate), but a
        // superseded command cannot arm native work in the newer epoch.
        if (isCurrent?.() !== false) this.#scheduling.anchor(at);
      },
      setRate: (rate, isCurrent, when) => {
        const at = onwards(when), position = clock.positionAt(at);
        clock.setRate(rate, Math.min(at, now()));
        count(position, at);
        if (isCurrent?.() !== false) this.#scheduling.anchor(at);
      },
      reconcile: (time) => this.#reconcile(time),
      dispose: () => { ++this.#generation; clock.pause(now()); this.#scheduling.dispose(); },
    }, now, options);
    this.#group.subscribe((event) => this.#hear(event));
  }

  /** The Session's own clock, read-only: its anchor, rate and pause state. */
  get clock(): TransportClockReader { return this.#reader; }
  /** The Session position now, in Session seconds. */
  get position(): number { return this.scheduling.positionAt(this.#now()); }
  /** The committed state: position, rate, pause, loop, duration, participants, pending sources and scheduling mode. */
  get snapshot(): SessionTransportSnapshot { return this.#extend(this.#group.snapshot); }
  /** How many participants are registered. */
  get participantCount(): number { return this.#members.size; }

  /** Hold the Session's start until a source still loading resolves, rejects or is released through the returned lease. */
  holdPendingSource(): SessionPendingSourceLease {
    this.#assertActive();
    let state: 'pending' | 'failed' | 'released' = 'pending';
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const ready = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
    // Loading can fail before any play caller starts awaiting readiness.
    void ready.catch(() => {});
    const release = () => {
      if (state === 'released') return;
      state = 'released';
      this.#pendingSources.delete(lease);
      ++this.#membershipRevision;
      resolve();
      if (!this.#disposed) this.#publish({type: 'participants', snapshot: this.snapshot});
    };
    const lease: SessionPendingSourceLease = Object.freeze({
      token: Symbol('pending-source'),
      get active() { return state !== 'released'; },
      ready,
      resolve: () => { if (state === 'pending') release(); },
      reject: (error: unknown) => {
        if (state !== 'pending') return;
        state = 'failed';
        reject(error);
        ++this.#membershipRevision;
        this.#publish({type: 'source-error', error, snapshot: this.snapshot});
      },
      release,
    });
    this.#pendingSources.add(lease);
    ++this.#membershipRevision;
    this.#publish({type: 'participants', snapshot: this.snapshot});
    return lease;
  }

  /** Call `listener` with the current snapshot now and with every later event; returns the unsubscribe. */
  subscribe(listener: (event: SessionTransportEvent) => void): () => void {
    this.#assertActive();
    const registration = (event: SessionTransportEvent) => listener(event);
    this.#listeners.add(registration);
    this.#deliver(registration, {type: 'snapshot', snapshot: this.snapshot});
    return () => { this.#listeners.delete(registration); };
  }

  /** Add an engine as a participant on its named `axis`, mapped by `offsetSeconds` and `positionScale`; the lease removes it. Registration allocates nothing. */
  register(transport: SyncFollowerTransport, options: SessionParticipantOptions): SessionParticipantLease {
    this.#assertActive();
    if (!options.axis?.trim()) throw new TypeError('A participant must name its local seconds axis.');
    if (options.timing !== undefined && !timings.includes(options.timing)) {
      throw new TypeError(`Unknown participant timing: ${String(options.timing)}`);
    }
    if (options.timing === 'shared-anchor' && !options.attachScheduling) {
      throw new TypeError('A shared-anchor participant must attach Session scheduling.');
    }
    readDuration(options);
    const offset = options.offsetSeconds ?? 0;
    const scale = options.positionScale ?? 1;
    if (!Number.isFinite(offset) || (offset < 0 && !options.attachScheduling) || !Number.isFinite(scale) || scale <= 0) {
      throw new RangeError('Participant mapping requires finite offsetSeconds (negative offsets need shared scheduling) and positionScale > 0.');
    }
    if (scale !== 1 && !transport.setRate && !options.attachScheduling) throw new Error('A scaled participant must support setRate.');
    if (options.loop && (!Number.isFinite(options.loop.startSeconds) || options.loop.startSeconds < 0
      || !Number.isFinite(options.loop.endSeconds) || options.loop.endSeconds <= options.loop.startSeconds)) {
      throw new RangeError('Participant loop requires finite 0 <= startSeconds < endSeconds.');
    }
    const identity = options.identity ?? transport;
    if (owners.has(identity)) throw new Error('Participant engine already has an active or settling Session lease.');
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    let readyResolve!: () => void;
    let readyReject!: (error: unknown) => void;
    let readyState: 'pending' | 'resolved' | 'rejected' = 'pending';
    // Readiness describes the latest attempt. A rejected attempt is replaced
    // by a fresh promise when preparation is retried, so recovery is observable.
    const deferReady = (): Promise<void> => {
      readyState = 'pending';
      const promise = new Promise<void>((resolve, reject) => {
        readyResolve = () => { if (readyState === 'pending') { readyState = 'resolved'; resolve(); } };
        readyReject = (error) => { if (readyState === 'pending') { readyState = 'rejected'; reject(error); } };
      });
      // Preparation can fail before any caller awaits readiness.
      void promise.catch(() => {});
      return promise;
    };
    const ready = deferReady();
    let releasedResolve!: () => void;
    const released = new Promise<void>((resolve) => { releasedResolve = resolve; });
    let preparation: Promise<void> | undefined;
    const member: Member = {
      identity, transport, options: {...options, loop: options.loop ? {...options.loop} : undefined},
      proxy: transport, ready, active: true, preparing: false, attached: false,
      pendingStarts: 0, cancellationFailed: false, cancellationError: undefined, settle,
      cancelPreparationWait: () => { releasedResolve(); readyResolve(); },
      prepare: () => {
        if (!member.active) return Promise.resolve();
        if (member.preparing) return preparation!;
        if (member.attached && !member.options.prepare) return member.ready;
        member.preparing = true;
        if (readyState === 'rejected') member.ready = deferReady();
        let preparedResolve!: () => void;
        let preparedReject!: (error: unknown) => void;
        const progress = new Promise<void>((resolve, reject) => { preparedResolve = resolve; preparedReject = reject; });
        preparation = Promise.race([progress, released]);
        let prepared: Promise<void> | void;
        try { prepared = member.options.prepare?.(); } catch (error) { prepared = Promise.reject(error); }
        const task = Promise.resolve(prepared).then(async () => {
          if (member.active && !this.#clock.paused) await member.options.activate?.();
          if (member.active && !member.attached) {
            if (member.options.attachScheduling) {
              const binding = this.#scheduling.createBinding(member.options.axis, offset, scale);
              member.scheduling = binding;
              try {
                member.schedulingLease = member.options.attachScheduling(binding);
                if (!member.schedulingLease.active) throw new Error('Participant scheduling attachment was released during preparation.');
                if (!member.active) this.#cancel(member);
              } catch (error) {
                this.#scheduling.release(binding);
                member.scheduling = undefined;
                throw error;
              }
            } else this.#group.addFollower(member.proxy, member.options, {
              over: position => this.#memberOver(member, position), byPosition: member.options.endPolicy === 'position',
            });
            member.attached = member.active;
          }
          readyResolve();
        }).catch((error: unknown) => {
          readyReject(error);
          throw error;
        }).finally(() => {
          try { if (!member.active) this.#cancel(member); } finally {
            member.preparing = false;
            this.#settleReleased(member);
          }
        });
        void task.then(preparedResolve, preparedReject);
        void task.catch((error: unknown) => this.#participantError(error));
        return preparation;
      },
    };
    member.proxy = {
      play: async (when) => {
        if (!member.active) return;
        ++member.pendingStarts;
        try {
          await transport.play(when);
        } catch (error) {
          if (member.active) throw error;
        } finally {
          try {
            if (!member.active) this.#cancel(member);
          } catch (error) {
            this.#participantError(error);
          } finally {
            --member.pendingStarts;
            this.#settleReleased(member);
          }
        }
      },
      pause: () => { if (member.active) transport.pause(); },
      stop: () => { if (member.active) transport.stop(); },
      seek: (position) => { if (member.active) transport.seek(position); },
      ...(transport.setRate ? {setRate: (rate: number) => { if (member.active) transport.setRate!(rate); }} : {}),
      get position() { return transport.position; },
      get running() { return transport.running; },
      get clock() { return transport.clock; },
    };
    owners.set(identity, member);
    this.#members.add(member);
    ++this.#membershipRevision;
    if (!member.options.prepare || !this.#clock.paused) void member.prepare().catch(() => {});
    this.#publish({type: 'participants', snapshot: this.snapshot});
    return Object.freeze({
      token: Symbol(options.axis),
      get active() { return member.active; },
      get ready() { return member.ready; },
      settled,
      get cancellationError() { return member.cancellationError; },
      release: () => this.#release(member),
      refresh: () => {
        if (!member.active || this.#disposed) return;
        this.#group.check();
        if (this.#disposed) return;
        ++this.#membershipRevision;
        this.#publish({type: 'participants', snapshot: this.snapshot});
      },
    });
  }

  /** Run one command in order after those already queued; resolves with the committed revision and snapshot, or rejects when a later command supersedes it or it fails. */
  dispatch(command: TransportCommand): Promise<TransportCommit> {
    this.#assertActive();
    return this.#group.dispatch(command).then(commit => Object.freeze({...commit, snapshot: this.#extend(commit.snapshot)}));
  }
  /**
   * Start every participant from one shared origin. With `when` (a time on the
   * Session's reference clock) the origin is no earlier than `when`, so a
   * caller can schedule a start; an expired `when` starts after the lead-in.
   */
  play(when?: number): Promise<TransportCommit> {
    if (when !== undefined) {
      if (!Number.isFinite(when)) return Promise.reject(new RangeError('Session start time must be finite.'));
      this.#requestedStart = when;
    }
    return this.dispatch({type: 'play'});
  }
  /**
   * Pause every participant at the current position. With `when`, a time on
   * the Session's reference clock that passed a moment ago or comes in one, the
   * Session stands at the place playback has then, and not before the place it
   * last started from or was moved to: told to stop on a bar line a hair before
   * it or after it, it stands on the line. More than a tenth of a second ahead,
   * `when` is now.
   */
  pause(when?: number): Promise<TransportCommit> {
    if (when === undefined) return this.dispatch({type: 'pause'});
    return Number.isFinite(when) ? this.dispatch({type: 'pause', when}) : Promise.reject(new RangeError('Session pause time must be finite.'));
  }
  /** Stop every participant and return to the start. */
  stop(): Promise<TransportCommit> { return this.dispatch({type: 'stop'}); }
  /** Move to `position` in Session seconds. */
  seek(position: number): Promise<TransportCommit> { return this.dispatch({type: 'seek', position}); }
  /** Set the playback rate every participant follows. With `when`, as `pause` takes it, it changes at the place playback has then. */
  setRate(rate: number, when?: number): Promise<TransportCommit> {
    if (when === undefined) return this.dispatch({type: 'rate', rate});
    return Number.isFinite(when) ? this.dispatch({type: 'rate', rate, when}) : Promise.reject(new RangeError('Session rate time must be finite.'));
  }
  /** Loop the region `{startSeconds, endSeconds}` of Session seconds, or stop looping with `null`. With `when`, as `pause` takes it, it changes at the place playback has then. */
  setLoop(loop: SyncLoopRegion | null, when?: number): Promise<TransportCommit> {
    if (when === undefined) return this.dispatch({type: 'loop', loop});
    return Number.isFinite(when) ? this.dispatch({type: 'loop', loop, when}) : Promise.reject(new RangeError('Session loop time must be finite.'));
  }
  /** Measure and correct participants that have drifted from the Session position; returns the largest drift found, in seconds. */
  checkDrift(): number { return this.#group.checkDrift(); }

  /** Explicit resource preparation; registration alone cannot allocate audio. */
  async preload(): Promise<void> {
    this.#assertActive();
    let observed = -1;
    while (observed !== this.#membershipRevision) {
      observed = this.#membershipRevision;
      await Promise.all([
        ...[...this.#members].map((member) => member.prepare()),
        ...[...this.#pendingSources].map((source) => source.ready),
      ]);
      if (this.#disposed) return;
    }
  }

  /** Release pending sources and participants, then the Session itself; rethrows the first release failure after releasing the rest. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    ++this.#generation;
    const errors: unknown[] = [];
    for (const source of [...this.#pendingSources]) source.release();
    for (const member of [...this.#members]) {
      try { this.#release(member); } catch (error) { errors.push(error); }
    }
    try { this.#group.dispose(); } catch (error) { errors.push(error); }
    this.#listeners.clear();
    if (errors.length) throw errors[0];
  }

  async #start(): Promise<void> {
    // A participant may refuse the start outright, before anything is prepared or superseded for it.
    for (const member of [...this.#members]) if (member.active) member.options.assertStartable?.();
    const generation = ++this.#generation;
    const epoch = this.#scheduling.epoch;
    // New members may arrive during preparation; include them before anchoring.
    await this.preload();
    let observed = -1;
    while (!this.#disposed && generation === this.#generation && observed !== this.#membershipRevision) {
      observed = this.#membershipRevision;
      await Promise.all([...this.#members].map(async member => {
        if (!member.active) return;
        ++member.pendingStarts;
        try { await member.options.activate?.(); } finally {
          --member.pendingStarts;
          if (!member.active) this.#settleReleased(member);
        }
      }));
      if (observed !== this.#membershipRevision) await this.preload();
    }
    if (this.#disposed || generation !== this.#generation) return;
    // Playback is held from now on, or from where a command that is still to come has it.
    const time = this.#commanded = this.#clock.paused ? this.#now() : Math.max(this.#now(), this.#commanded);
    const at = this.#clock.positionAt(time);
    // It has ended, or a seek has put it where nothing is left to play: this start begins anew.
    const position = this.#ended || this.#finished(at) ? this.#range?.startSeconds ?? 0 : at;
    this.#ended = false;
    const requested = this.#requestedStart;
    this.#requestedStart = undefined;
    this.#clock.startAt(Math.max(time + this.#leadIn, requested ?? -Infinity), position);
    // A queued newer seek/rate/loop command owns the next scheduling commit.
    // The clock may be prepared for it, but old play work must not arm voices.
    if (epoch === this.#scheduling.epoch) this.#scheduling.anchor(time);
  }

  /** Whether nothing of a member is left to sound at a Session position. A length of 0 is that of a follower that does not know its own. */
  #memberOver({options}: Member, position: number): boolean {
    if (options.loop) return false;
    return options.endPolicy === 'position' ? readDuration(options) !== 0 && behindEnd(options, position) : options.ended?.() === true;
  }

  /** Whether a start at `position` would find nothing to play. */
  #finished(position: number): boolean {
    if (this.#pendingSources.size > 0 || this.#group.loop) return false;
    if (this.#range) return position >= this.#range.endSeconds;
    // What a member says of its end may be older than the move to this position.
    return this.#members.size > 0 && [...this.#members].every(({options}) => !options.loop && behindEnd(options, position)
      && (options.endPolicy === 'position' || options.ended?.() === true));
  }

  #release(member: Member): void {
    if (owners.get(member.identity) !== member) return;
    if (member.active) {
      member.active = false;
      this.#members.delete(member);
      this.#group.removeFollower(member.proxy);
      ++this.#membershipRevision;
      member.cancelPreparationWait();
    } else if (!member.cancellationFailed) return;
    try { this.#cancel(member); } finally {
      this.#settleReleased(member);
      if (!this.#disposed) this.#publish({type: 'participants', snapshot: this.snapshot});
    }
  }

  #settleReleased(member: Member): void {
    if (member.active || member.preparing || member.pendingStarts > 0 || member.cancellationFailed) return;
    if (owners.get(member.identity) === member) owners.delete(member.identity);
    member.settle();
  }

  #cancel(member: Member): void {
    try {
      if (member.options.attachScheduling) {
        let failure: unknown;
        if (member.scheduling) {
          try { this.#scheduling.release(member.scheduling); } catch (error) { failure = error; }
          member.scheduling = undefined;
        }
        try { member.schedulingLease?.release(); } catch (error) { failure ??= error; }
        if (failure) throw failure;
      } else member.transport.pause();
      member.cancellationFailed = false;
      member.cancellationError = undefined;
    } catch (error) {
      member.cancellationFailed = true;
      member.cancellationError = error;
      throw error;
    }
  }

  #participantError(error: unknown): void {
    if (!this.#disposed) this.#publish({type: 'participant-error', error, snapshot: this.snapshot});
  }

  #duration(): number | null {
    if (this.#pendingSources.size > 0) return null;
    if (this.#range) return this.#range.endSeconds;
    if (!this.#members.size) return null;
    let duration = 0;
    let unknown = false;
    for (const {options} of this.#members) {
      const local = readDuration(options);
      if (local === Infinity || options.loop) return Infinity;
      if (local === null) { unknown = true; continue; }
      duration = Math.max(duration, (local - (options.offsetSeconds ?? 0)) / (options.positionScale ?? 1));
    }
    return unknown ? null : duration;
  }

  #reconcile(time: number): 'ok' | 'stalled' {
    if (this.#pendingSources.size > 0) return 'ok';
    if (this.#clock.paused || this.#group.loop || this.#clock.holding && time < this.#clock.state.originTime) return 'ok';
    const position = this.#clock.positionAt(time);
    const duration = this.#duration();
    const complete = this.#range ? position >= this.#range.endSeconds
      : duration !== null && Number.isFinite(duration) && this.#members.size > 0
        && [...this.#members].every(({options, preparing}) => !preparing && (options.endPolicy === 'position'
          ? position * (options.positionScale ?? 1) + (options.offsetSeconds ?? 0) >= readDuration(options)!
          : options.ended?.() === true));
    if (!complete) return 'ok';
    this.#ended = true;
    const epoch = this.#scheduling.epoch + 1;
    this.#scheduling.invalidate();
    // Cancellation observers may replace this completion with a command or
    // dispose the Session. Only its own invalidation can still commit an end.
    if (this.#disposed || this.#scheduling.epoch !== epoch) return 'ok';
    this.#clock.pause(time);
    if (duration !== null && position > duration) this.#clock.seekTo(duration, time);
    this.#scheduling.anchor(time);
    // Terminal-anchor observers have the same right to restart or reposition.
    return !this.#disposed && this.#scheduling.epoch === epoch ? 'stalled' : 'ok';
  }

  #extend(snapshot: TransportSnapshot): SessionTransportSnapshot {
    const participantTiming: Record<ParticipantTiming, number> = {'shared-anchor': 0, callback: 0, 'media-follower': 0, external: 0};
    let scheduled = 0;
    for (const {options} of this.#members) {
      if (options.attachScheduling) scheduled++;
      participantTiming[options.timing ?? (options.attachScheduling ? 'shared-anchor' : 'media-follower')]++;
    }
    const anchored = participantTiming['shared-anchor'];
    return Object.freeze({...snapshot, position: this.scheduling.positionAt(snapshot.referenceTime), axis: 'session-seconds', durationSeconds: this.#duration(),
      schedulingEpoch: this.#scheduling.epoch,
      schedulingMode: anchored === this.#members.size ? 'shared-anchor' : scheduled === 0 ? 'legacy' : 'mixed',
      participantTiming: Object.freeze(participantTiming),
      participantCount: this.#members.size, pendingSourceCount: this.#pendingSources.size,
      membershipRevision: this.#membershipRevision,
      ended: this.#ended, range: this.#range});
  }

  /**
   * Tell what the group says. A command goes on after the message that gave
   * it, and everything that follows the Session is told: so it counts for more
   * than a delivery, and what is sent once it is done goes on with that message.
   */
  #hear(event: TransportEvent): void {
    const publish = () => this.#publish({...event, snapshot: this.#extend(event.snapshot)});
    if (event.type === 'invalidate') {
      countWork(COMMAND);
      const follow = following();
      if (follow) this.#following.set(event.revision, follow);
    }
    const revision = event.type === 'commit' ? event.commit.revision : event.type === 'error' ? event.revision : undefined;
    const follow = revision === undefined ? undefined : this.#following.get(revision);
    if (!follow) { publish(); return; }
    this.#following.delete(revision!);
    follow(publish);
  }

  #publish(event: SessionTransportEvent): void {
    for (const listener of [...this.#listeners]) {
      if (!this.#listeners.has(listener)) continue;
      this.#deliver(listener, event);
      if (event.snapshot.membershipRevision !== this.#membershipRevision
        || event.snapshot.revision !== this.#group.snapshot.revision) break;
    }
  }

  #deliver(listener: (event: SessionTransportEvent) => void, event: SessionTransportEvent): void {
    try {
      const result: unknown = listener(event);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => { this.#listeners.delete(listener); });
      }
    } catch { this.#listeners.delete(listener); }
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('SessionTransport has been disposed.');
  }
}

/** Whether a Session position is at or behind the end a participant's length tells. */
function behindEnd(options: SessionParticipantOptions, position: number): boolean {
  const end = readDuration(options);
  return end !== null && position * (options.positionScale ?? 1) + (options.offsetSeconds ?? 0) >= end - AT_END;
}

function readDuration(options: SessionParticipantOptions): number | null {
  const duration = typeof options.durationSeconds === 'function' ? options.durationSeconds() : options.durationSeconds;
  if (duration !== null && duration !== Infinity && (!Number.isFinite(duration) || duration < 0)) {
    throw new RangeError('Participant durationSeconds must be nonnegative finite seconds, null, or Infinity.');
  }
  return duration;
}

export {attachSessionAutomation, SessionLFO, SESSION_LFO_WAVEFORMS, type SessionLFOWaveform} from './session-modulation';
export type {SessionAutomationPoint, SessionAutomationLease, SessionAutomationOptions, SessionModulationOptions, SessionLFOOptions} from './session-modulation';
