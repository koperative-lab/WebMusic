import {COMMAND, countWork, following} from './module/cascade';
import type {ConnectionLease} from './module/lease';
import {SessionSchedulingAuthority, actsAt, type SessionSchedulingBinding} from './session-scheduling';
export type {SessionSchedulingBinding, SessionSchedulingSnapshot, SessionSchedulingCause, SessionSchedulingEvent, SessionScheduleSegment} from './session-scheduling';
// TransportGroup is a Session internal (DEC-068); its participant contracts are public here.
export type {FollowerOptions, SyncFollowerTransport, SyncLoopRegion, TransportCommand, TransportCommit, TransportEvent, TransportSnapshot} from './sync';
import {TransportClock, type TransportClockReader} from './transport';
import {
  STREAM_END, TransportGroup, cueStream, foldLoop,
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
const timingOf = ({timing, attachScheduling}: SessionParticipantOptions): ParticipantTiming => timing ?? (attachScheduling ? 'shared-anchor' : 'media-follower');

/** The part of the lead-in a start for a near time needs where every participant schedules it: sound given to Web Audio that shortly ahead begins on time. */
const NEAR_START = 1 / 4;

/** Positions closer than this, in seconds, are the same place: they are read back from a clock and from another axis. */
const SAME_PLACE = 1e-6;
/** With less than this left, in seconds, a member is at its end, and a start there finds nothing: a media element counts its time in steps. */
const AT_END = 1e-3;

/** Domain adapters name their stable local seconds axis explicitly. */
export interface SessionParticipantOptions extends FollowerOptions {
  axis: string;
  /** Local endpoint in the declared axis. null is unknown; Infinity is live. The participant is not started behind it, unless its end is its own (`endPolicy: 'participant'`). */
  durationSeconds: number | null | (() => number | null);
  /** Actual engine completion, never inferred from a paused transport. It ends a member of unknown or live length as well. Asked on every tick, and again after the participant was put elsewhere. */
  ended?: () => boolean;
  /** What completes the participant: the mapped finite endpoint (`position`), or `ended` alone, whatever length it told (`participant`). Without one, `ended` completes it. */
  endPolicy?: 'participant' | 'position';
  /** The borrowed engine itself; prevents duplicates through different adapters. */
  identity?: object;
  /** Prepare resources before establishing a shared start origin. */
  prepare?: () => void | Promise<void>;
  /**
   * Called synchronously inside every play, before anything is prepared or
   * awaited: ask the browser for what it grants only in the user's press,
   * such as `AudioContext.resume()`. It must not wait, and what it throws or
   * rejects is not reported: `activate` asks again before the clock starts.
   */
  unlock?: () => unknown;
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
   * ended or stopped by itself, without a new registration: the Session looks
   * at once whether everything is over, and observers receive a `participants`
   * event and re-read the snapshot. Ignored once released.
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

/** Options of `holdPendingSource`. */
export interface SessionPendingSourceOptions {
  /** As a participant's `unlock`, for a source that is asked to play while it still loads. */
  unlock?: () => unknown;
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
  /** Its engine left the schedule by itself; it is silent until it is prepared again. */
  lost: boolean;
  /** Settles when the member is released. */
  readonly released: Promise<void>;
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
  holdPendingSource(options?: SessionPendingSourceOptions): SessionPendingSourceLease;
  dispatch(command: TransportCommand): Promise<TransportCommit>;
  /** Start; with `when`, a reference-clock time still ahead, at that time. */
  play(when?: number): Promise<TransportCommit>;
  /** Pause now; with `when`, a reference-clock time a moment ago or ahead, stand at the place playback has then. */
  pause(when?: number): Promise<TransportCommit>;
  stop(): Promise<TransportCommit>;
  /** Move to `position`; with `when`, a reference-clock time that comes in a moment, playback goes on there then. */
  seek(position: number, when?: number): Promise<TransportCommit>;
  setRate(rate: number): Promise<TransportCommit>;
  setLoop(loop: SyncLoopRegion | null): Promise<TransportCommit>;
  preload(): Promise<void>;
}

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
  readonly #pendingSources = new Map<SessionPendingSourceLease, (() => unknown) | undefined>();
  readonly #listeners = new Set<(event: SessionTransportEvent) => void>();
  /** How what follows from a command that a message gave is run, by its revision, until it is done. */
  readonly #following = new Map<number, (work: () => void) => void>();
  readonly #range: Readonly<SyncLoopRegion> | null;
  #requestedStart?: number;
  /** The clock time the last command acted at, a moment ahead perhaps: what comes after it acts no earlier. */
  #commanded = Number.NEGATIVE_INFINITY;
  #membershipRevision = 0;
  /** Counts the members and sources that came or went: a preparation goes round again for them, not for a refresh. */
  #joined = 0;
  #generation = 0;
  /** Ends the waits of the start under way. */
  #giveUp?: () => void;
  #ended = false;
  /** Whether a play was asked for since the end. */
  #asked = false;
  /** Whether a place was asked for while the Session waited: its start goes there, even where nothing is left to play. */
  #placed = false;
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
    // When a command acts: a pause that is to stand on a line is told a moment before the line or after it, and is done
    // for the place playback has there. What playback goes on through, another rate or loop, changes now: whatever
    // plays by itself, a recording or a score, would hear a change ahead of its time as a jump.
    const meant = (when?: number) => this.#commanded = Math.max(this.#commanded, actsAt(now(), when));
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
    this.#group = new TransportGroup({
      clock: this.#reader,
      get position() { return clock.positionAt(now()); },
      continuousLoop: true,
      sounding: () => this.#scheduledSounding(),
      invalidate: command => {
        if (command.type === 'play') { this.#asked = true; this.#placed = false; }
        // Place and speed have their turn once the start that waits has given way: they are shown at once.
        else if (this.#group.starting) {
          if (command.type === 'seek') clock.seekTo(this.#ranged(command.position), now());
          else if (command.type === 'rate') clock.setRate(command.rate, now());
        }
        this.#dropLost();
        this.#scheduling.invalidate(command.type);
        if (command.type === 'play') {
          this.#beginAnew();
          // What played is silent from the call on. When the start has to wait for somebody, the timeline stands with it.
          if (this.#running && this.#incomplete) {
            if (!clock.paused) clock.pause(now());
            this.#group.rest();
          }
        }
        // A member whose engine had failed comes back with the next anchor that plays, and holds nobody up.
        if (this.#running && (command.type === 'seek' || command.type === 'rate' || command.type === 'loop')) {
          for (const member of this.#members) if (member.lost && !member.preparing) void member.prepare().catch(() => {});
        }
      },
      abandon: () => { this.#supersede(); },
      hold: position => this.#reanchor(() => { clock.pause(now()); clock.seekTo(position, now()); }),
      goOn: (when, position) => this.#reanchor(() => clock.startAt(when, position)),
      loopChanged: (loop, isCurrent) => {
        // When the loop goes or moves, the clock is put where the music is, so it
        // goes on from there instead of ahead by the passes it played. A loop that
        // playback is past puts it somewhere else: that way it plays from now on.
        const was = folding, at = meant(), same = was === null ? loop === null : loop !== null && loop.startSeconds === was.startSeconds && loop.endSeconds === was.endSeconds;
        folding = loop ? {...loop} : null;
        if (!same) clock.seekTo(foldLoop(clock.positionAt(at), was), at);
        if (isCurrent?.() !== false) this.#scheduling.anchor(at);
      },
      play: (_when, asked) => this.#start(asked),
      pause: (when) => { const at = meant(when); this.#supersede(); clock.pause(at); this.#scheduling.anchor(at); },
      stop: () => {
        const at = this.#commanded = now();
        this.#supersede();
        this.#ended = false;
        clock.pause(at);
        clock.seekTo(this.#range?.startSeconds ?? 0, at);
        this.#scheduling.anchor(at);
      },
      seekPosition: (position, when, isCurrent, wanted) => {
        this.#ended = false;
        this.#placed = this.#group.starting || this.#group.held;
        // One that had to wait its turn goes to the newest place at once.
        const at = this.#commanded = now(), target = this.#sought ?? this.#ranged(position);
        if (!clock.paused && when !== undefined) clock.startAt(this.#begins(at, wanted === undefined ? undefined : actsAt(at, wanted)), target);
        else clock.seekTo(target, at);
        // Preserve FIFO position changes (for example seek then rate), but a
        // superseded command cannot arm native work in the newer epoch.
        if (isCurrent?.() !== false) this.#scheduling.anchor(at);
      },
      setRate: (rate, isCurrent) => { const at = meant(); clock.setRate(rate, at); if (isCurrent?.() !== false) this.#scheduling.anchor(at); },
      reconcile: (time) => this.#reconcile(time),
      dispose: () => { this.#supersede(); clock.pause(now()); this.#scheduling.dispose(); },
    }, now, options);
    this.#group.subscribe((event) => this.#hear(event));
  }

  /** The Session's own clock, read-only: its anchor, rate and pause state. */
  get clock(): TransportClockReader { return this.#reader; }
  /** The Session position now, in Session seconds. */
  get position(): number { return this.scheduling.positionAt(this.#now()); }
  /** The committed state: position, rate, pause, waiting, loop, duration, participants, pending sources and scheduling mode. */
  get snapshot(): SessionTransportSnapshot { return this.#extend(this.#group.snapshot); }
  /** How many participants are registered. */
  get participantCount(): number { return this.#members.size; }

  /** Hold the Session's start until a source still loading resolves, rejects or is released through the returned lease. `unlock` is called inside every play meanwhile, as a participant's is. */
  holdPendingSource(options: SessionPendingSourceOptions = {}): SessionPendingSourceLease {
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
      ++this.#joined;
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
    this.#pendingSources.set(lease, options.unlock);
    ++this.#membershipRevision;
    ++this.#joined;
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
      proxy: transport, ready, active: true, preparing: false, attached: false, lost: false, released,
      pendingStarts: 0, cancellationFailed: false, cancellationError: undefined, settle,
      cancelPreparationWait: () => { releasedResolve(); readyResolve(); },
      prepare: () => {
        if (!member.active) return Promise.resolve();
        if (member.preparing) return preparation!;
        if (member.attached && !member.options.prepare) return member.ready;
        member.preparing = true;
        if (readyState === 'rejected' || member.lost) member.ready = deferReady();
        let preparedResolve!: () => void;
        let preparedReject!: (error: unknown) => void;
        const progress = new Promise<void>((resolve, reject) => { preparedResolve = resolve; preparedReject = reject; });
        preparation = Promise.race([progress, released]);
        let prepared: Promise<void> | void;
        try { prepared = member.options.prepare?.(); } catch (error) { prepared = Promise.reject(error); }
        const task = Promise.resolve(prepared).then(async () => {
          if (member.active && this.#running) await Promise.race([member.options.activate?.(), released]);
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
              over: position => this.#memberOver(member, position), behind: position => this.#memberBehind(member, position),
              behindPart: position => !member.options.loop && behindEnd(member.options, position, AT_END),
            });
            member.attached = member.active;
            member.lost = false;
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
      get waiting() { return transport.waiting; },
      get latency() { return transport.latency; },
    };
    owners.set(identity, member);
    this.#members.add(member);
    ++this.#membershipRevision;
    ++this.#joined;
    if (!member.options.prepare || this.#running) void member.prepare().catch(() => {});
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
        if (this.#dropLost()) this.#settleLost();
        this.#group.check(member.proxy);
        if (this.#disposed) return;
        ++this.#membershipRevision;
        this.#publish({type: 'participants', snapshot: this.snapshot});
      },
    });
  }

  /** Run one command in order after those already queued; resolves with its revision and the snapshot it came to, `superseded` where a later command took its place, and rejects when it fails. */
  dispatch(command: TransportCommand): Promise<TransportCommit> { return this.#command(command); }
  #command(command: TransportCommand, when?: number): Promise<TransportCommit> {
    this.#assertActive();
    if (command.type === 'play') {
      this.#requestedStart = when;
      this.#unlock();
    }
    return this.#group.dispatch(command).then(commit => Object.freeze({...commit, snapshot: this.#extend(commit.snapshot)}));
  }
  /**
   * Start every participant from one shared origin. With `when`, a time on the
   * Session's reference clock, they start then, so a caller can schedule a
   * start on a line. That takes the lead-in, or a quarter of it where every
   * participant schedules from the shared anchor; a `when` that is nearer or
   * has passed starts after the lead-in. Until the first sound the snapshot is
   * `waiting`; a pause gives the start up, and a newer play takes its place,
   * with the time it names or without one.
   */
  play(when?: number): Promise<TransportCommit> {
    if (when !== undefined && !Number.isFinite(when)) return Promise.reject(new RangeError('Session start time must be finite.'));
    return this.#command({type: 'play'}, when);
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
  /**
   * Move to `position` in Session seconds. Playback goes on there after the
   * lead-in or, with `when`, a time on the Session's reference clock that comes
   * in a moment, at that time, as `play` takes it: told of a seek a hair before
   * a bar, it goes on from there right on the bar. More than a tenth of a second
   * ahead, `when` is now.
   */
  seek(position: number, when?: number): Promise<TransportCommit> {
    if (when === undefined) return this.dispatch({type: 'seek', position});
    return Number.isFinite(when) ? this.dispatch({type: 'seek', position, when}) : Promise.reject(new RangeError('Session seek time must be finite.'));
  }
  /** Set the playback rate every participant follows, from the place playback has now. */
  setRate(rate: number): Promise<TransportCommit> { return this.dispatch({type: 'rate', rate}); }
  /** Loop the region `{startSeconds, endSeconds}` of Session seconds, or stop looping with `null`. Playback goes on from the place it has now, folded into the loop where that lies past its end. */
  setLoop(loop: SyncLoopRegion | null): Promise<TransportCommit> { return this.dispatch({type: 'loop', loop}); }
  /** Measure and correct participants that have drifted from the Session position; returns the largest drift found, in seconds. */
  checkDrift(): number { return this.#group.checkDrift(); }

  /** Explicit resource preparation; registration alone cannot allocate audio. */
  async preload(): Promise<void> {
    this.#assertActive();
    await this.#prepare(member => member.prepare());
  }

  async #prepare(one: (member: Member) => Promise<void>): Promise<void> {
    let observed = -1;
    while (observed !== this.#joined) {
      observed = this.#joined;
      await Promise.all([...[...this.#members].map(one), ...[...this.#pendingSources.keys()].map((source) => source.ready)]);
      if (this.#disposed) return;
    }
  }

  /** Prepare a start. A member that had failed and fails again is left out of it, as long as somebody else is there; so is any that fails where no play asked for the start. */
  #prepareStart(asked: boolean): Promise<void> {
    return this.#prepare(member => member.lost || !asked ? member.prepare().catch((error: unknown) => {
      if (member.active && ![...this.#members].some(other => other !== member && !other.lost)) throw error;
    }) : member.prepare());
  }

  /** Release pending sources and participants, then the Session itself; rethrows the first release failure after releasing the rest. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#supersede();
    const errors: unknown[] = [];
    for (const source of [...this.#pendingSources.keys()]) source.release();
    for (const member of [...this.#members]) {
      try { this.#release(member); } catch (error) { errors.push(error); }
    }
    try { this.#group.dispose(); } catch (error) { errors.push(error); }
    this.#listeners.clear();
    if (errors.length) throw errors[0];
  }

  /** Whether the Session is under way: its clock runs, or stands still for a stream. */
  get #running(): boolean { return !this.#clock.paused || this.#group.held; }

  /** Whether a source still loads, or a member is not on the schedule yet. */
  get #incomplete(): boolean {
    return this.#pendingSources.size > 0 || [...this.#members].some(member => member.active && !member.attached);
  }

  #ranged(position: number): number {
    const range = this.#range;
    return range ? Math.max(range.startSeconds, Math.min(range.endSeconds, position)) : position;
  }

  /** Where the newest seek asks for, until it is carried out: a start that still prepares begins there. */
  get #sought(): number | undefined {
    const {sought} = this.#group;
    return sought === undefined ? undefined : this.#ranged(sought);
  }

  /** Where everything is over, a play begins anew: the clock goes there at once, however long the start has to wait. */
  #beginAnew(): boolean {
    const time = this.#now(), sought = this.#sought;
    if (!this.#ended && !this.#over(time) && (this.#placed || sought !== undefined || !this.#finished(this.#clock.positionAt(time)))) return false;
    this.#ended = false;
    this.#commanded = time;
    this.#clock.pause(time);
    this.#clock.seekTo(sought ?? this.#range?.startSeconds ?? 0, time);
    return true;
  }

  /** Begin a new generation; a start that still waits for something gives up at once. */
  #supersede(): number {
    this.#giveUp?.();
    this.#giveUp = undefined;
    return ++this.#generation;
  }

  /** Inside the call itself, while the browser still knows the user's press; what is refused here is asked for again by `activate`. */
  #unlock(): void {
    for (const unlock of [...[...this.#members].map(({options}) => options.unlock), ...this.#pendingSources.values()]) {
      try { void Promise.resolve(unlock?.()).catch(() => {}); } catch { /* The start itself says what is missing. */ }
    }
  }

  /** Put the streams where the start will begin; true when one had to be moved. One that is still being prepared is on no schedule yet, but waits for the data of where it stands. */
  #cue(position: number): boolean {
    for (const {preparing, attached, options: {attachScheduling, offsetSeconds = 0, positionScale = 1, loop = null}, transport} of [...this.#members]) {
      if (!preparing || attached || attachScheduling) continue;
      // What a host's player does not take while it is prepared it is told again once it is.
      try { cueStream(transport, foldLoop(position * positionScale + offsetSeconds, loop)); } catch { /* It is put there then. */ }
    }
    return this.#group.cue(position);
  }

  /** Start from one origin. False when the start was given up while it waited. */
  async #start(asked = true): Promise<boolean> {
    // A participant may refuse the start outright, before anything is prepared or superseded for it.
    for (const member of [...this.#members]) if (member.active) member.options.assertStartable?.();
    const generation = this.#supersede();
    const epoch = this.#scheduling.epoch;
    // What a start waits for may never come: a refused context, a server that does not answer. The next command does not wait for it, whichever it is.
    const givenUp = new Promise<void>((resolve) => { this.#giveUp = resolve; });
    const after = async (work: Promise<unknown>): Promise<boolean> => {
      await Promise.race([work, givenUp]);
      return !this.#disposed && generation === this.#generation;
    };
    const start = () => this.#sought ?? this.#clock.positionAt(this.#now());
    // What it had to wait for may have put it at its end.
    this.#beginAnew();
    this.#cue(start());
    // New members may arrive during preparation; include them before anchoring.
    if (!await after(this.#prepareStart(asked))) return false;
    // A stream that joined now, or was left elsewhere, waits for the data of the place it starts at.
    let moved = this.#cue(start());
    // The lengths, known only now, may leave nothing from there on.
    if (this.#beginAnew()) moved = this.#cue(start()) || moved;
    if (moved && !await after(this.#prepareStart(asked))) return false;
    let observed = -1;
    while (observed !== this.#joined) {
      observed = this.#joined;
      if (!await after(Promise.all([...this.#members].map(member => this.#activate(member, givenUp))))) return false;
      if (observed !== this.#joined && !await after(this.#prepareStart(asked))) return false;
    }
    // While it runs it goes on, for a stream that plays: that is left alone, and the others come in where it is by then.
    const goesOn = !this.#clock.paused && this.#sought === undefined && this.#group.streaming;
    const position = start(), time = this.#commanded = this.#now(), leadIn = this.#group.headroom(goesOn);
    if (this.#clock.paused) this.#clock.seekTo(position, time);
    const requested = this.#requestedStart, begins = this.#begins(time, requested, goesOn);
    this.#requestedStart = undefined;
    // A stream that sounds alone moves the clock once it is heard; the group starts it. One that stands for a later start begins now.
    const early = this.#clock.holding && this.#clock.state.originTime > time + leadIn;
    if (begins === requested) this.#clock.startAt(begins, position);
    else if (!this.#group.led || early) this.#clock.startAt(begins, goesOn ? this.#clock.positionAt(begins) : position);
    // A queued newer seek/rate/loop command owns the next scheduling commit.
    // The clock may be prepared for it, but old play work must not arm voices.
    if (epoch === this.#scheduling.epoch) this.#scheduling.anchor(time);
    return true;
  }

  /** Activate one member, as long as the start and the member are wanted. */
  async #activate(member: Member, givenUp: Promise<void>): Promise<void> {
    if (!member.active || member.lost || !member.options.activate) return;
    ++member.pendingStarts;
    try { await Promise.race([member.options.activate(), givenUp, member.released]); } finally {
      --member.pendingStarts;
      if (!member.active) this.#settleReleased(member);
    }
  }

  /** Whether nothing of a member is left to sound at a Session position, as far as the end of the whole goes, or no more than `within` seconds. */
  #memberOver(member: Member, position: number, within = AT_END): boolean {
    const {options} = member;
    return options.endPolicy === 'position' ? this.#memberBehind(member, position, within) : !options.loop && options.ended?.() === true;
  }

  /** Whether a Session position lies behind the length that a member told, or no more than `within` seconds before it, where that is more than the length of a part. */
  #memberBehind({options, transport}: Member, position: number, within = AT_END): boolean {
    if (options.loop || options.endPolicy === 'participant' || !behindEnd(options, position, within)) return false;
    // The length of a stream is an estimate: one that plays on behind it, and can tell its end, has not ended.
    return options.endPolicy === 'position' || !options.ended || transport.waiting === undefined || transport.running !== true || options.ended();
  }

  /**
   * Whether a member that nobody can schedule still plays the last moment of its
   * length: it is heard a little later than the timeline, and ends by itself.
   */
  #ringsOut({options, transport}: Member, position: number): boolean {
    if (options.attachScheduling || transport.clock || transport.running !== true || behindEnd(options, position, -STREAM_END)) return false;
    const left = (readDuration(options) ?? 0) - transport.position;
    return left > SAME_PLACE && left <= STREAM_END;
  }

  /** Whether a member on the schedule has something left to sound: from here on, or in the loop the Session is in. */
  #scheduledSounding(): boolean {
    const loop = this.#group.loop, at = this.position;
    const position = loop && at >= loop.startSeconds ? loop.startSeconds : at;
    return [...this.#members].some(member => member.attached && member.schedulingLease?.active === true
      && !this.#memberOver(member, position) && !this.#memberBehind(member, position));
  }

  /**
   * Let go of members whose engine left the schedule by itself: a processor
   * died or a context closed. They are silent and in nobody's way until they
   * are prepared again. True when there was one.
   */
  #dropLost(): boolean {
    let found = false;
    for (const member of [...this.#members]) {
      if (!member.attached || !member.schedulingLease || member.schedulingLease.active) continue;
      found = member.lost = true;
      member.attached = false;
      member.schedulingLease = undefined;
      const binding = member.scheduling;
      member.scheduling = undefined;
      try { if (binding) this.#scheduling.release(binding); } catch (error) { this.#participantError(error); }
    }
    return found;
  }

  /** Put the clock elsewhere for a stream. False when an observer replaced that by a command of its own. */
  #reanchor(place: () => void): boolean {
    const epoch = this.#scheduling.epoch + 1;
    this.#scheduling.invalidate('waiting');
    if (this.#disposed || this.#scheduling.epoch !== epoch) return false;
    place();
    this.#scheduling.anchor(this.#commanded = this.#now());
    return !this.#disposed && this.#scheduling.epoch === epoch;
  }

  /** Pause when a member has failed and nothing else sounds or is on its way. */
  #settleLost(): void {
    const members = [...this.#members];
    if (!this.#disposed && this.#running && members.some(member => member.lost || this.#group.hasFailed(member.proxy))
      && this.#pendingSources.size === 0 && !members.some(member => member.preparing)
      && !this.#scheduledSounding() && !this.#group.sounding) this.#group.pause();
  }

  /**
   * The clock time at which playback that is wanted from `when` on begins: then, as long as that leaves time to call
   * everybody, and otherwise after the lead-in. A bar tells its command a hair before it. Who schedules from the shared
   * anchor is on time with that; whoever has to be called, as a stream has, needs the whole lead-in.
   */
  #begins(time: number, when = Number.NEGATIVE_INFINITY, goesOn = false): number {
    const leadIn = this.#group.headroom(goesOn), scheduled = [...this.#members].every(({options}) => timingOf(options) === 'shared-anchor');
    return when >= time + leadIn * (scheduled ? NEAR_START : 1) ? when : time + leadIn;
  }

  #release(member: Member): void {
    if (owners.get(member.identity) !== member) return;
    if (member.active) {
      member.active = false;
      this.#members.delete(member);
      this.#group.removeFollower(member.proxy);
      ++this.#membershipRevision;
      ++this.#joined;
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

  /** Whether the Session runs and has come to its end: a range's, or that of every member. */
  #over(time: number): boolean {
    if (this.#pendingSources.size > 0) return false;
    if (this.#clock.paused || this.#group.loop) return false;
    const position = this.#clock.positionAt(time), {originTime, originPosition} = this.#clock.state;
    // While it sounds a member plays to the very end of its length. One that had nothing left to begin with may never say that it has ended.
    const members = [...this.#members], over = (member: Member) => this.#memberOver(member, position, SAME_PLACE) && !this.#ringsOut(member, position)
      || member.options.ended !== undefined && this.#group.rests(member.proxy) && this.#memberBehind(member, position);
    // Where nothing was left to start nobody was started, and nobody will say that it has ended. A member without a word or a policy for its end has none.
    if (this.#finished(originPosition) && (this.#range || members.every(({options}) => options.ended || options.endPolicy === 'position'))) return true;
    if (this.#clock.holding && time < originTime) return false;
    if (this.#range) return position >= this.#range.endSeconds;
    // A member that failed has nothing left to wait for, but its silence alone is not an end.
    return members.some(over)
      && members.every(member => !member.preparing && (member.lost || this.#group.hasFailed(member.proxy) || over(member)));
  }

  /** Whether a start at `position` would find nothing to play. */
  #finished(position: number): boolean {
    if (this.#pendingSources.size > 0 || this.#group.loop) return false;
    // A pause for the very line of the end stands there but for the rounding of the clock.
    if (this.#range) return position > this.#range.endSeconds - SAME_PLACE;
    // What a member says of its end may be older than the move to this position.
    return this.#members.size > 0 && [...this.#members].every((member) => this.#memberBehind(member, position)
      || this.#memberOver(member, position) && behindEnd(member.options, position, STREAM_END));
  }

  #reconcile(time: number): 'ok' | 'stalled' {
    if (this.#dropLost()) this.#settleLost();
    if (!this.#over(time)) { this.#settleLost(); return 'ok'; }
    const position = this.#clock.positionAt(time), duration = this.#duration();
    this.#ended = true;
    this.#asked = false;
    const epoch = this.#scheduling.epoch + 1;
    this.#scheduling.invalidate('end');
    // Cancellation observers may replace this completion with a command or
    // dispose the Session. Only its own invalidation can still commit an end.
    if (this.#disposed || this.#scheduling.epoch !== epoch) return 'ok';
    this.#clock.pause(time);
    // A stream may be a moment shorter than it told; its end is the end all the same.
    if (duration !== null && position > duration - STREAM_END) this.#clock.seekTo(duration, time);
    this.#scheduling.anchor(time);
    // Terminal-anchor observers have the same right to restart or reposition.
    return !this.#disposed && this.#scheduling.epoch === epoch ? 'stalled' : 'ok';
  }

  #extend(snapshot: TransportSnapshot): SessionTransportSnapshot {
    const participantTiming: Record<ParticipantTiming, number> = {'shared-anchor': 0, callback: 0, 'media-follower': 0, external: 0};
    let scheduled = 0;
    for (const {options} of this.#members) {
      if (options.attachScheduling) scheduled++;
      participantTiming[timingOf(options)]++;
    }
    const anchored = participantTiming['shared-anchor'];
    return Object.freeze({...snapshot, position: this.scheduling.positionAt(snapshot.referenceTime), axis: 'session-seconds', durationSeconds: this.#duration(),
      // At its own end the Session stands still and waits for nothing.
      waiting: snapshot.waiting === true && (!this.#ended || this.#asked),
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

/**
 * Whether a Session position is at or behind the end a participant's length tells, or less than `within` seconds
 * before it. A length of 0 tells none: a stream does not know its own before it loads.
 */
function behindEnd(options: SessionParticipantOptions, position: number, within: number): boolean {
  const end = readDuration(options);
  return end !== null && end > 0 && position * (options.positionScale ?? 1) + (options.offsetSeconds ?? 0) >= end - within;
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
