import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import type {SessionSchedulingBinding, SessionSchedulingSnapshot} from '@webmusic/kernel/session';
import type {HeadlessSynth, ScoreSchedulingCapabilities} from '../audio-contracts';
import type {ScorePlayerSchedulerHost, ScorePlayerSchedulerOptions} from '../score-player-scheduler';
import {ScoreTimeline, type ScheduledScoreNote} from '../score-timeline';

interface SessionVoice {
  key: string;
  epoch: number;
  iteration: number;
  readonly entryIndex: number;
  readonly entry: ScheduledScoreNote;
  readonly id: number;
  readonly synth: HeadlessSynth;
  start: number;
  end: number;
  /** The nominal position it sounds from, past its beginning when it is taken up in its middle. */
  readonly position: number;
  readonly scheduled: boolean;
  handle?: unknown;
  started: boolean;
  attacked: boolean;
}

export function scoreSchedulingCapabilities(synth?: HeadlessSynth): ScoreSchedulingCapabilities {
  const future = synth?.supportsScheduledCancellation === true && typeof synth.cancelScheduledNote === 'function'
    && typeof synth.noteOffById === 'function';
  return Object.freeze({
    attacks: future ? 'audio-clock' : 'callback',
    releases: future && synth?.supportsScheduledDuration === true ? 'audio-clock' : 'callback',
    loopBoundary: future ? 'lookahead' : 'callback',
    cancellation: (future || synth?.supportsNoteOccurrences === true) && typeof synth?.noteOffById === 'function' ? 'occurrence' : 'pitch',
    crossingNotes: 'clip-and-retrigger',
  });
}

/** How far, in seconds, a new anchor may put playback beside where the old one had it for a note that sounds to go on through it. */
const GOES_ON_WITHIN = 0.001;
/** Positions closer than this, in seconds, are the same place: they are read back from a clock. */
const SAME_PLACE = 1e-6;

/** Schedules against the borrowed Session anchor; never creates or writes a clock. */
export class SessionScoreScheduler {
  private readonly records = new Map<string, SessionVoice>();
  private readonly committed = new Map<string, number>();
  private unsubscribe?: () => void;
  private tickSource?: TickSource;
  private generation = 0;
  private nextId = 1_000_000_000;
  private disposed = false;
  private ended = false;
  /** The piece was started and has not told its end. */
  private open = false;
  /** It had played to its end when its last anchor was taken back. */
  private over = false;
  /** Whether the Session's loop plays part of the piece in every pass. */
  private loops = false;
  private lastCursorAt = -Infinity;
  private active = false;
  /** Where playback was, and how fast it went, when another rate or loop was announced: what sounds goes on, unless that puts playback elsewhere. */
  private goingOn?: {readonly time: number; readonly position: number; readonly rate: number};

  constructor(
    readonly binding: SessionSchedulingBinding,
    private timeline: ScoreTimeline,
    private readonly host: ScorePlayerSchedulerHost,
    private readonly options: ScorePlayerSchedulerOptions,
    private readonly changed: () => void,
    /** Leave the Session: the context is closed and nothing can sound here again. */
    private readonly leave: () => void,
  ) {}

  connect(): void {
    const unsubscribe = this.binding.subscribe((event) => {
      if (event.type === 'dispose') this.dispose();
      else this.update(event.snapshot, event.cause, event.at);
    });
    if (this.disposed) unsubscribe();
    else this.unsubscribe = unsubscribe;
  }

  get running(): boolean { return this.active && !this.ended && !this.disposed; }
  get position(): number {
    const now = this.host.getContext()?.currentTime ?? this.binding.snapshot.referenceTime;
    return Math.max(0, Math.min(this.timeline.duration, this.binding.positionAt(now)));
  }

  /**
   * Schedule another timeline from the Session's position (DEC-086): what the
   * old one scheduled is cancelled and, while the Session runs, the new notes
   * are armed from where it is. The Session's clock and position are read,
   * never written.
   */
  adoptTimeline(timeline: ScoreTimeline): void {
    if (this.disposed) return;
    this.timeline = timeline;
    this.update(this.binding.snapshot, 'timeline');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    ++this.generation;
    this.changed();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.tickSource?.dispose();
    this.tickSource = undefined;
    this.cancelAll();
    this.committed.clear();
  }

  private update(snapshot: SessionSchedulingSnapshot, cause?: string, at?: number): void {
    if (this.disposed) return;
    const generation = ++this.generation;
    const now = this.host.getContext()?.currentTime ?? snapshot.referenceTime, duration = this.timeline.duration;
    // A command, or the Session's own end, may come before the tick that would find the end of the piece.
    if (snapshot.phase === 'invalidated' && this.running && !this.loops && this.binding.positionAt(now) >= duration - SAME_PLACE) {
      this.over = true;
      // Its last notes are let ring, as that tick would, and those that no tick has found are heard as well.
      if (cause === 'end') for (const voice of [...this.records.values()]) {
        if (!voice.started) this.start(voice, now);
        this.retire(voice, voice.end, false);
        if (generation !== this.generation || this.disposed) return;
      }
    }
    this.active = false;
    this.changed();
    this.tickSource?.stop();
    const onwards = cause === 'rate' || cause === 'loop', was = this.goingOn;
    this.goingOn = undefined;
    if (snapshot.phase === 'invalidated' && onwards) {
      this.goingOn = {time: now, position: this.binding.positionAt(now), rate: snapshot.rate};
      for (const voice of [...this.records.values()]) {
        if (!(voice.attacked && voice.start <= now && voice.end > now && voice.synth.supportsScheduledDuration === true && voice.synth.supportsScheduledRetiming === true && voice.synth.retimeScheduledNote)) this.retire(voice, now, true);
      }
    } else if (snapshot.phase === 'ready' && onwards && was && !snapshot.paused
      && Math.abs(this.binding.positionAt(at ?? now) - was.position - ((at ?? now) - was.time) * was.rate) < GOES_ON_WITHIN) {
      this.retimePreserved(now);
    } else {
      this.cancelAll();
      this.committed.clear();
    }
    if (generation !== this.generation || this.disposed) return;
    const {loop, paused} = snapshot, ready = snapshot.phase === 'ready';
    this.loops = loop !== null && loop.endSeconds > 0 && loop.startSeconds < duration - SAME_PLACE;
    const position = this.binding.positionAt(snapshot.holding ? Math.max(now, snapshot.originTime) : now);
    // Behind its end nothing is started, and an end is told once for each start: also when the piece is moved behind it. An empty piece is over as it begins.
    const behind = !this.loops && position > 0 && position >= duration - SAME_PLACE;
    if (ready && this.open && (this.over || !paused && behind)) this.reportEnd();
    this.ended = ready && behind;
    this.active = ready && !paused && !behind;
    if (ready) { this.over = false; this.open = this.active; }
    this.lastCursorAt = -Infinity;
    if (this.active) {
      this.tickSource ??= (this.options.createTickSource ?? ((intervalMs) => createTickSource({intervalMs, context: this.host.getContext()})))(this.options.schedulerIntervalMs);
      this.tickSource.start(() => this.tick());
      this.tick();
    } else this.emitCursor();
  }

  private tick(): void {
    const context = this.host.getContext();
    if (!this.running || !context || this.binding.snapshot.phase !== 'ready') return;
    if (context.state === 'closed') {
      this.report('session playback', new Error('The AudioContext is closed.'));
      this.leave();
      return;
    }
    // Wall-clock ticks do not imply elapsed audio time during interruptions.
    if (context.state !== 'running') return;
    const generation = this.generation;
    const now = context.currentTime;
    const epoch = this.binding.epoch;
    for (const voice of [...this.records.values()]) {
      if (voice.epoch !== epoch) this.retire(voice, now, true);
      else if (voice.started && voice.end <= now) this.retire(voice, voice.end, false);
      if (generation !== this.generation) return;
    }
    const segments = this.binding.segments(now, now + this.options.lookaheadSeconds);
    const synth = this.host.getSynth();
    if (!synth) return;
    const capabilities = scoreSchedulingCapabilities(synth);
    const loop = this.binding.snapshot.loop;
    const notes = this.timeline.prepare();
    for (const segment of segments) {
      const gateLimit = loop?.endSeconds ?? this.timeline.duration;
      let index = this.timeline.lowerBound(segment.positionStart - this.timeline.maxNoteDuration);
      for (; index < notes.length; ++index) {
        const entry = notes[index];
        if (entry.start > segment.positionEnd || entry.start >= gateLimit - SAME_PLACE) break;
        if (entry.end <= segment.positionStart + SAME_PLACE) continue;
        const key = `${epoch}:${segment.iteration}:${index}`;
        if (this.committed.has(key)) continue;
        const startPosition = Math.max(entry.start, segment.positionStart);
        const endPosition = Math.min(entry.end, gateLimit);
        if (endPosition <= startPosition) continue;
        const start = segment.referenceStart + (startPosition - segment.positionStart) / segment.rate;
        const end = segment.referenceStart + (endPosition - segment.positionStart) / segment.rate;
        // A segment's right boundary belongs to its successor, except for the
        // lookahead horizon where the same occurrence key deduplicates it.
        if (loop && startPosition >= loop.endSeconds) continue;
        const voice: SessionVoice = {
          key, epoch, iteration: segment.iteration, entryIndex: index, entry, synth, start, end, position: startPosition,
          id: this.nextId++, scheduled: capabilities.attacks === 'audio-clock', started: false, attacked: false,
        };
        this.committed.set(key, segment.iteration);
        this.records.set(key, voice);
        if (voice.scheduled) this.attack(voice, start, end - start);
        if (generation !== this.generation || !this.running) return;
      }
    }
    for (const voice of [...this.records.values()]) {
      if (!voice.started && voice.start <= now) this.start(voice, now);
      if (generation !== this.generation || !this.running) return;
    }
    const iteration = segments[0]?.iteration;
    if (iteration !== undefined) for (const [key, pass] of this.committed) {
      if (pass < iteration && !this.records.has(key)) this.committed.delete(key);
    }
    if (!this.loops && this.position >= this.timeline.duration && this.records.size === 0) {
      this.ended = true;
      this.active = this.open = false;
      this.tickSource?.stop();
      this.changed();
      this.host.onEnd();
    }
    if (generation !== this.generation || this.disposed) return;
    if (now - this.lastCursorAt >= this.options.cursorIntervalMs / 1000) {
      this.lastCursorAt = now;
      this.emitCursor();
    }
  }

  /** Tell the end behind the command that found it. */
  private reportEnd(): void {
    queueMicrotask(() => { if (!this.disposed) this.host.onEnd(); });
  }

  /** What sounds goes on to its new end. Instruments have let go of what the stream of notes gave them, so it is given out again. */
  private retimePreserved(now: number): void {
    const generation = this.generation;
    const segment = this.binding.segments(now, now + this.options.lookaheadSeconds)[0];
    const limit = this.binding.snapshot.loop?.endSeconds ?? this.timeline.duration;
    const retained = [...this.records.values()];
    this.committed.clear();
    for (const voice of retained) {
      if (!segment || voice.entry.end <= segment.positionStart + SAME_PLACE) { this.retire(voice, now, true); continue; }
      this.records.delete(voice.key);
      voice.epoch = this.binding.epoch;
      voice.iteration = segment.iteration;
      voice.key = `${voice.epoch}:${segment.iteration}:${voice.entryIndex}`;
      voice.end = segment.referenceStart + (Math.min(voice.entry.end, limit) - segment.positionStart) / segment.rate;
      this.records.set(voice.key, voice);
      this.committed.set(voice.key, voice.iteration);
      try { voice.synth.retimeScheduledNote!(voice.handle, voice.end); } catch (error) {
        this.report('session retimeScheduledNote', error);
        this.retire(voice, now, true);
      }
      if (this.records.has(voice.key)) this.announce(voice, now, voice.end - now, segment.positionStart);
      if (generation !== this.generation) return;
    }
  }

  /**
   * A note begins to sound, and is told: its synth has had it since it was planned, or is given it now. One that began and
   * ended between two ticks is given its whole length, but not long after its time, as where the page stood still.
   */
  private start(voice: SessionVoice, now: number): void {
    const generation = this.generation;
    if (!voice.scheduled) {
      const late = now - voice.start;
      if (voice.end <= now) {
        if (late > Math.max(this.options.lookaheadSeconds, this.options.schedulerIntervalMs / 1000)) { this.retire(voice, now, false); return; }
        voice.start += late;
        voice.end += late;
      }
      this.attack(voice, now, voice.end - now);
    }
    if (!this.records.has(voice.key) || generation !== this.generation) return;
    voice.started = true;
    this.host.onNoteOn(voice.entry.note, {id: voice.id, entry: voice.entry});
    if (voice.end <= now) this.retire(voice, voice.end, false);
  }

  private attack(voice: SessionVoice, when: number, duration: number): void {
    const epoch = this.binding.epoch;
    let handle: unknown;
    try { handle = voice.synth.noteOn(voice.entry.midi, voice.entry.velocity, when, duration); } catch (error) {
      this.records.delete(voice.key);
      this.report('session noteOn', error);
      return;
    }
    const duplicate = handle != null && [...this.records.values()].some((other) => other !== voice && other.synth === voice.synth && other.handle === handle);
    if (duplicate || voice.scheduled && handle == null) {
      this.records.delete(voice.key);
      this.report('session noteOn', new Error('Scheduled synth must return a unique occurrence handle.'));
      return;
    }
    voice.handle = handle;
    voice.attacked = true;
    this.announce(voice, when, duration, voice.position + (when - voice.start) * this.binding.clock.rate);
    if (!this.records.has(voice.key) || this.disposed || epoch !== this.binding.epoch) this.release(voice, this.host.getContext()?.currentTime ?? when, true);
  }

  /** Committed to sound (DEC-143): a judge or a lane view hears it now, with its time and the nominal position it sounds from. */
  private announce(voice: SessionVoice, when: number, duration: number, position: number): void {
    try { this.host.onScheduled?.(voice.entry, when, duration, position); } catch (error) { this.report('onScheduled', error); }
  }

  private cancelAll(): void {
    const now = this.host.getContext()?.currentTime ?? 0;
    for (const voice of [...this.records.values()]) this.retire(voice, now, true);
  }

  private retire(voice: SessionVoice, time: number, cancelled: boolean): void {
    if (!this.records.delete(voice.key)) return;
    // Native duration scheduling already owns the precise gate and release
    // tail. A late UI tick must not rewrite that envelope using a late time.
    if (cancelled || !voice.scheduled || voice.synth.supportsScheduledDuration !== true) this.release(voice, time, cancelled);
    if (voice.started) this.host.onNoteOff(voice.entry.note, {id: voice.id, entry: voice.entry});
  }

  private release(voice: SessionVoice, time: number, cancelled: boolean): void {
    if (!voice.attacked) return;
    const {synth, handle} = voice;
    try {
      if (cancelled && voice.scheduled && handle != null && synth.cancelScheduledNote) synth.cancelScheduledNote(handle, time);
      else if (handle != null && synth.noteOffById) synth.noteOffById(handle, time);
      else if (![...this.records.values()].some((other) => other.synth === synth && other.entry.midi === voice.entry.midi && other.started)) synth.noteOff?.(voice.entry.midi, time);
    } catch (error) { this.report('session note release', error); }
  }

  private emitCursor(): void {
    const nominalSeconds = this.position;
    const rate = this.binding.clock.rate;
    const duration = this.timeline.duration / rate;
    this.host.onCursor({nominalSeconds, seconds: nominalSeconds / rate, duration,
      progress: duration > 0 ? Math.min(1, nominalSeconds / (duration * rate)) : 0});
  }

  private report(operation: string, error: unknown): void { this.host.onOperationError?.(operation, error); }
}
