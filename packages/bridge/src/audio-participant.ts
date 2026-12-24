import type {AudioClipPlayer} from '@webmusic/audio/play/headless';
import type {ModuleSession, SessionParticipantLease} from '@webmusic/kernel/session';

/** The engine surface a participant adapter needs; `AudioPlayer` and `AudioClipPlayer` both provide it. */
export type AudioParticipantPlayer = Pick<AudioClipPlayer,
  'play' | 'pause' | 'stop' | 'seek' | 'setRate' | 'seconds' | 'playing' | 'clock' | 'duration' |
  'activateScheduling' | 'attachScheduling' | 'timingCapabilities'>;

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
 * through transport commands without activation. After an edit that changes a
 * document's length, call `refresh()` on the lease.
 */
export function registerAudioParticipant(
  session: ModuleSession,
  player: AudioParticipantPlayer,
  options: AudioParticipantOptions,
): SessionParticipantLease {
  return session.register({
    play: (when) => player.play(when), pause: () => player.pause(), stop: () => player.stop(),
    seek: (seconds) => player.seek(seconds), setRate: (rate) => player.setRate(rate),
    get position() { return player.seconds; }, get running() { return player.playing; },
    get clock() { return player.clock; },
  }, {
    axis: 'clip-seconds', identity: player, durationSeconds: () => player.duration, endPolicy: 'position',
    offsetSeconds: options.offsetSeconds, positionScale: options.positionScale,
    prepare: options.prepare,
    // Use the same timing declaration as <audio-player> for owned and
    // borrowed engines. Stretch preparation completes before attachment.
    ...(player.timingCapabilities.sharedSessionClock && {
      activate: () => player.activateScheduling(),
      attachScheduling: (binding) => player.attachScheduling(binding),
    }),
  });
}
