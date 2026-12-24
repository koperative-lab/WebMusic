import type {AudioClipPlayer, AudioPlayer} from '@webmusic/audio/play/headless';
import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import type {ModuleSession, SessionParticipantLease} from '@webmusic/kernel/session';

/** The engine surface a participant adapter needs; `AudioPlayer` and `AudioClipPlayer` both provide it. A host's own player may leave out how a stream waits and ends, and which context it is heard in. */
export type AudioParticipantPlayer = Pick<AudioClipPlayer,
  'play' | 'pause' | 'stop' | 'seek' | 'setRate' | 'seconds' | 'playing' | 'clock' | 'duration' |
  'activateScheduling' | 'attachScheduling' | 'timingCapabilities'> &
  Partial<Pick<AudioClipPlayer, 'durationSeconds' | 'waiting' | 'ended' | 'startLatencySeconds' | 'unlock'> &
    Pick<AudioPlayer, 'peekAudioContext'>>;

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
 * has no data. It ends with a stream of its own. After an edit that changes a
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
  return session.register({
    // Behind its end a stream stays silent; told to play, it would begin again at 0.
    play: (when) => stream && player.ended ? undefined : player.play(when),
    pause: () => player.pause(), stop: () => player.stop(),
    seek: (seconds) => player.seek(seconds), setRate: (rate) => player.setRate(rate),
    get position() { return player.seconds; }, get running() { return player.playing || follows && player.waiting === true; },
    get clock() { return player.clock; }, get waiting() { return follows ? player.waiting : undefined; },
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
