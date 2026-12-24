import type {AudioClipPlayer} from '@webmusic/audio/play/headless';
import type {ModuleSession, SessionParticipantLease} from '@webmusic/kernel/session';

/** The engine surface a participant adapter needs; `AudioPlayer` and `AudioClipPlayer` both provide it. A host's own player may leave out how a stream waits and ends. */
export type AudioParticipantPlayer = Pick<AudioClipPlayer,
  'play' | 'pause' | 'stop' | 'seek' | 'setRate' | 'seconds' | 'playing' | 'clock' | 'duration' |
  'activateScheduling' | 'attachScheduling' | 'timingCapabilities'> &
  Partial<Pick<AudioClipPlayer, 'durationSeconds' | 'waiting' | 'ended' | 'startLatencySeconds' | 'unlock'>>;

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
 * scheduling anchor. The Session coordinates media streams and borrowed queues
 * through transport commands without activation. It follows a media stream: it
 * waits while the stream has no data, and ends with it. After an edit that
 * changes a document's length, call `refresh()` on the lease.
 */
export function registerAudioParticipant(
  session: ModuleSession,
  player: AudioParticipantPlayer,
  options: AudioParticipantOptions,
): SessionParticipantLease {
  // As in <audio-player>: a media element cannot be scheduled, and it says when it waits and when it has ended.
  const stream = player.timingCapabilities.engine === 'media' && player.waiting !== undefined;
  return session.register({
    // Behind its end a stream stays silent; told to play, it would begin again at 0.
    play: (when) => stream && player.ended ? undefined : player.play(when),
    pause: () => player.pause(), stop: () => player.stop(),
    seek: (seconds) => player.seek(seconds), setRate: (rate) => player.setRate(rate),
    get position() { return player.seconds; }, get running() { return player.playing; },
    get clock() { return player.clock; }, get waiting() { return stream ? player.waiting : undefined; },
    get latency() { return player.startLatencySeconds; },
  }, {
    axis: 'clip-seconds', identity: player,
    durationSeconds: () => {
      const {durationSeconds, duration} = player;
      if (durationSeconds !== undefined) return durationSeconds;
      // A stream that knows no length says 0.
      return duration > 0 || player.timingCapabilities.engine !== 'media' ? duration : null;
    },
    ...(stream ? {endPolicy: 'participant', ended: () => player.ended === true} : {endPolicy: 'position'}),
    offsetSeconds: options.offsetSeconds, positionScale: options.positionScale,
    unlock: () => player.unlock?.(),
    prepare: options.prepare,
    // Use the same timing declaration as <audio-player> for owned and
    // borrowed engines. Stretch preparation completes before attachment.
    ...(player.timingCapabilities.sharedSessionClock && {
      activate: () => player.activateScheduling(),
      attachScheduling: (binding) => player.attachScheduling(binding),
    }),
  });
}
