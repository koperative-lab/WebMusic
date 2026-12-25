import type {AudioClipPlayer, AudioPlayer} from '@webmusic/audio/play/headless';
import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import type {ModuleSession, SessionParticipantLease} from '@webmusic/kernel/session';

/** The engine surface a participant adapter needs; `AudioPlayer` and `AudioClipPlayer` both provide it. A host's own player may leave out how a stream waits and ends, and which context it is heard in. */
export type AudioParticipantPlayer = Pick<AudioClipPlayer,
  'play' | 'pause' | 'stop' | 'seek' | 'setRate' | 'seconds' | 'playing' | 'clock' | 'duration' |
  'activateScheduling' | 'attachScheduling' | 'timingCapabilities'> &
  Partial<Pick<AudioClipPlayer, 'durationSeconds' | 'waiting' | 'ended' | 'startLatencySeconds' | 'unlock'> &
    Pick<AudioPlayer, 'peekAudioContext' | 'transport' | 'clip'>>;

/** How many seconds of its entry a queue has left at most, by the last look at it, where it goes on to the next one by itself. */
const ENTRY_END = 0.25;

/**
 * Options of `registerAudioParticipant`: where the engine's timeline sits against
 * the Session's (`offsetSeconds`, `positionScale`), and the `prepare` the Session
 * awaits before it anchors a start.
 */
export interface AudioParticipantOptions {
  offsetSeconds?: number;
  positionScale?: number;
  /** Await player.preload() and route the output before scheduling attaches. */
  prepare: () => void | Promise<void>;
}

/**
 * Register a Headless Audio engine with a Session on the `clip-seconds` axis —
 * the same axis `<audio-player>` uses, so Score and Audio mappings agree
 * (DEC-068). Buffer and stretch clips and editor documents borrow the shared
 * scheduling anchor. The Session coordinates media streams, borrowed queues and
 * mixes through transport commands, once the context they are heard in runs. It
 * follows a media stream, also in a queue or a mix: it waits while the stream
 * has no data. It ends with a stream of its own; a Session that plays nothing
 * but a queue ends with the entry that took part. After an edit that changes a
 * document's length, call `refresh()` on the lease.
 */
export function registerAudioParticipant(
  session: ModuleSession,
  player: AudioParticipantPlayer,
  options: AudioParticipantOptions,
): SessionParticipantLease {
  // The same timing declaration as <audio-player> uses, for owned and borrowed engines.
  const {engine, sharedSessionClock: scheduled} = player.timingCapabilities;
  // A media element cannot be scheduled, alone or in a queue or a mix: the player says when it waits.
  const follows = !scheduled && player.waiting !== undefined, stream = follows && engine === 'media';
  const lengthOf = (): number | null => {
    const {durationSeconds, duration} = player;
    if (durationSeconds !== undefined) return durationSeconds;
    // A stream that knows no length says 0.
    return duration > 0 || player.timingCapabilities.engine !== 'media' ? duration : null;
  };
  const look = () => ({clip: player.clip, position: player.seconds, length: lengthOf()});
  // A queue goes on by itself from the entry that takes part, a moment before the timeline has come to its end or after that.
  // A Session that plays nothing else ends there: until its next command it is told of the entry that is over.
  let part = look(), over = false, asking = false;
  const played = (): boolean => {
    if (over || asking || !player.transport?.onTrackChange) return over;
    const {clip, position, length} = part;
    if (player.clip !== clip && length !== null && length - position <= Math.min(ENTRY_END, length / 2)) {
      // The snapshot asks for the length again.
      asking = true;
      const {paused, waiting, loop, range, participantCount, pendingSourceCount} = session.snapshot;
      asking = false;
      over = (!paused || waiting === true) && !loop && !range && participantCount === 1 && pendingSourceCount === 0;
    }
    if (!over) part = look();
    return over;
  };
  /** The entry that is selected takes part from this command on. */
  const command = <T>(act: () => T): T => { over = false; const result = act(); part = look(); return result; };
  return session.register({
    // Behind its end a stream stays silent; told to play, it would begin again at 0.
    play: (when) => command(() => stream && player.ended ? undefined : player.play(when)),
    pause: () => command(() => player.pause()), stop: () => command(() => player.stop()),
    seek: (seconds) => command(() => player.seek(seconds)), setRate: (rate) => player.setRate(rate),
    get position() { return played() ? part.length! : player.seconds; },
    get running() { return player.playing || follows && player.waiting === true; },
    get clock() { return played() ? undefined : player.clock; }, get waiting() { return follows ? !played() && player.waiting : undefined; },
    get latency() { return player.startLatencySeconds; },
  }, {
    axis: 'clip-seconds', identity: player,
    durationSeconds: () => played() ? part.length : lengthOf(),
    ...(stream ? {endPolicy: 'participant', ended: () => player.ended === true} : {endPolicy: 'position'}),
    offsetSeconds: options.offsetSeconds, positionScale: options.positionScale,
    unlock: () => player.unlock?.(),
    prepare: options.prepare,
    // Until the browser lets the context run, its clock stands: nobody could start by it.
    activate: () => {
      if (scheduled) return player.activateScheduling();
      const context = player.peekAudioContext?.();
      return context && resumeAudioContext(context);
    },
    // Stretch preparation completes before attachment.
    ...(scheduled && {attachScheduling: (binding) => player.attachScheduling(binding)}),
  });
}
