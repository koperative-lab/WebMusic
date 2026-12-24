import type {ModuleSession} from '@webmusic/kernel/session';
import {type Note, type Score, type ScoreDocumentSource, type TimePosition} from '../../../core';
import type {HeadlessSynth} from '../../headless/audio-contracts';
import type {PlayerController} from '../../headless/controller';
import type {Effect} from '../../headless/effects';
import {reportPlaybackOperationFailure} from '../../headless/playback-events';
import type {Rack} from '../../headless/rack';
import {RackTransportController} from '../../headless/rack-transport';
import {ScorePlayer} from '../../headless/score-player';
import {followSession, isPause, plays, type SessionFollower} from './module-transport';
import {mountPlayerStrip, type PlayerStrip, type PlayerStripBinding} from './player-strip';

/**
 * How much of the clock the chrome shows. `simple` is the elapsed time on its
 * own; `full` adds the total. The kit calls the first of those `elapsed` — the
 * word here is the one the `time-control` attribute uses.
 */
export type TimeControl = 'off' | 'simple' | 'full';

/** Which shape the volume control takes, or `off` for none. */
export type VolumeControl = 'off' | 'fader' | 'knob';

export interface PresetPlayerOptions {
  /** Borrow a document before exposing this native player's transport. */
  documentSource?: ScoreDocumentSource;
  className?: string;
  playLabel?: string;
  pauseLabel?: string;
  /** How much of the clock to show. Defaults to `off`. */
  timeControl?: TimeControl;
  /** Which volume control to render, if any. Defaults to `off`. */
  volumeControl?: VolumeControl;
  /** Volume the slider starts at, and the value the engine already has. */
  volume?: number;
  /** Called when the slider moves, so the owner can keep its own value in step. */
  onVolumeChange?: (volume: number) => void;
  /** The volume the owner holds, read on each repaint, so a volume set outside the transport shows on its control. */
  getVolume?: () => number;
  audioContext?: AudioContext;
  /** Custom synth backend (timbre). Defaults to the built-in oscillator synth. */
  synth?: HeadlessSynth;
  /** Post-processing effect chain. */
  effect?: Effect;
  /** Route the player's output into this node (e.g. an effect chain's input). */
  destination?: AudioNode;
  onCursor?: (position: TimePosition) => void;
  onNoteOn?: (note: Note) => void;
  onNoteOff?: (note: Note) => void;
  onPlay?: () => void;
  onPause?: () => void;
  /** Called after the built-in seek control moves the cursor, before any async playback restart settles. */
  onSeek?: () => void;
  onEnd?: () => void;
  onError?: (error: unknown) => void;
  /**
   * Route transport commands to the player's Session instead of the engine
   * (DEC-068): once the engine is a Session participant only the Session may
   * command it. The position and the length shown stay the engine's.
   */
  transport?: PresetTransportCommands;
}

/** Session-backed commands in the engine's own coordinates. */
export interface PresetTransportCommands {
  /**
   * The Session these commands go to. The strip reads there whether it plays,
   * or waits until it can be heard, for anybody can ask it to, and others of it
   * can play on when this piece has ended. Without it the engine answers.
   */
  readonly session?: ModuleSession;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  /** Nominal score seconds. */
  seekNominal(seconds: number): Promise<void>;
}

export interface PresetPlayerHandle {
  element: HTMLDivElement;
  button: HTMLButtonElement;
  progress: HTMLDivElement;
  progressFill: HTMLSpanElement;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  destroy(): void;
  isPlaying(): boolean;
  /** Live transport seconds; optional for custom legacy handles. */
  readonly currentTime?: number;
  /** Live transport duration; Rack follows its longest built timeline member. */
  readonly duration?: number;
  /** The same fraction-seek command used by the mounted transport. */
  seekFraction?(fraction: number): void | Promise<void>;
  /**
   * Show or hide optional chrome in place. Rebuilding the transport for a
   * display flag would restart the piece, so the nodes are mounted once and
   * only their visibility moves. A part the mount did not create is ignored.
   */
  setChrome(chrome: {time?: TimeControl; volume?: VolumeControl}): void;
  /** Repaint the transport from its binding, after a setting it shows — the volume — changed outside it. */
  update?(): void;
  /** Disable a retained native transport while its declaration has a source error. */
  setUnavailable?(error?: unknown): void;
  /** The underlying engine (score path only; undefined for a rack-driven handle). */
  player?: ScorePlayer;
  /** Optional for compatibility with existing custom mount handles. */
  seek?(seconds: number): void | Promise<void>;
}

export interface RackPlayerOptions {
  className?: string;
  playLabel?: string;
  pauseLabel?: string;
  /** How much of the clock to show. Defaults to `off`. */
  timeControl?: TimeControl;
  onPlay?: () => void;
  onPause?: () => void;
  onEnd?: () => void;
  onError?: (error: unknown) => void;
}

export interface ControllerPlayerOptions {
  className?: string;
  playLabel?: string;
  pauseLabel?: string;
  /** How much of the clock to show. Defaults to `off`. */
  timeControl?: TimeControl;
  onError?: (error: unknown) => void;
}

interface CompatibilityTransport {
  strip: PlayerStrip;
  element: HTMLDivElement;
  button: HTMLButtonElement;
  progress: HTMLDivElement;
  progressFill: HTMLSpanElement;
  setChrome(chrome: {time?: TimeControl; volume?: VolumeControl}): void;
  update(): void;
  destroy(): void;
}

function notifyPlayError(source: string, callback: ((error: unknown) => void) | undefined, error: unknown): void {
  try {
    callback?.(error);
  } catch (callbackError) {
    reportPlaybackOperationFailure(source, 'onError callback', callbackError);
  }
}

/**
 * Mount the player's strip of UI Kit objects (DEC-115) while retaining every
 * historic imperative DOM hook and class exposed by mountPresetPlayer and
 * mountRackPlayer.
 */
function mountCompatibilityTransport(
  container: HTMLElement,
  binding: PlayerStripBinding,
  options: {
    className?: string;
    label: string;
    playLabel: string;
    pauseLabel: string;
    timeControl?: TimeControl;
    volumeControl?: VolumeControl;
    source: 'PresetPlayer' | 'RackPlayer' | 'ControllerPlayer';
  },
): CompatibilityTransport {
  const previousChildren = Array.from(container.childNodes);
  let strip: PlayerStrip | undefined;
  try {
    // The public facade historically owned the container contents.
    container.replaceChildren();
    strip = mountPlayerStrip(container, binding, {
      label: options.label,
      playLabel: options.playLabel,
      pauseLabel: options.pauseLabel,
      classNames: {
        root: ['webscore-play-preset', options.className].filter(Boolean).join(' '),
        play: 'webscore-play-preset__button',
        seek: 'webscore-play-preset__progress',
        fill: 'webscore-play-preset__progress-fill',
        time: 'webscore-play-preset__time',
        volume: 'webscore-play-preset__volume',
      },
      onError: (error) => reportPlaybackOperationFailure(options.source, 'transport strip', error),
    });
    const mounted = strip;
    mounted.element.dataset.webscorePlayPreset = '';
    // The clock is mounted whatever the caller asked for and only its
    // visibility moves, so revealing a readout cannot restart the piece.
    // Everything starts hidden unless asked for.
    mounted.setChrome({time: options.timeControl ?? 'off', volume: options.volumeControl ?? 'off'});
    return {
      strip: mounted,
      element: mounted.element,
      button: mounted.button,
      progress: mounted.progress,
      progressFill: mounted.progressFill,
      setChrome: (chrome) => mounted.setChrome(chrome),
      update: () => mounted.update(),
      destroy: () => mounted.destroy(),
    };
  } catch (error) {
    try {
      strip?.destroy();
    } catch (cleanupError) {
      reportPlaybackOperationFailure(options.source, 'failed strip mount rollback', cleanupError);
    }
    try {
      container.replaceChildren(...previousChildren);
    } catch (cleanupError) {
      reportPlaybackOperationFailure(options.source, 'failed container mount rollback', cleanupError);
    }
    throw error;
  }
}

/**
 * Compatibility facade for a score transport. Scheduling remains in the
 * DOM-free ScorePlayer; DOM, accessibility and input behavior come from
 * the strip of UI Kit objects it mounts (DEC-115).
 */
export function mountPresetPlayer(
  score: Score,
  container: HTMLElement,
  options: PresetPlayerOptions = {},
): PresetPlayerHandle {
  const player = new ScorePlayer(score, {
    audioContext: options.audioContext,
    synth: options.synth,
    effect: options.effect,
    destination: options.destination,
  });
  if (options.documentSource) {
    try {
      player.setDocumentSource(options.documentSource);
    } catch (error) {
      try {
        player.dispose();
      } catch (cleanupError) {
        reportPlaybackOperationFailure('PresetPlayer', 'failed mount player.dispose', cleanupError);
      }
      throw error;
    }
  }
  const subscribers = new Set<() => void>();
  const playerUnsubscribes: Array<() => void> = [];
  let starting = false;
  let startingErrors: Set<unknown> | undefined;
  let playGeneration = 0;
  let destroyed = false;
  let unavailableError: unknown;
  let displayProgress: number | undefined;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  const session = options.transport?.session;
  let follower: SessionFollower | undefined;
  /** Whether what this strip commands runs: its Session, which can outlast this piece, or the engine. */
  const running = () => session ? !session.snapshot.paused : player.isPlaying();
  /** The same, or a start is on its way, or the sound has stopped to wait: what a pause gives up. */
  const playing = () => starting || (session ? plays(session.snapshot) : player.isPlaying());
  // The engine has no volume read-back, so the chrome's slider position is
  // tracked here and seeded from whatever the owner already applied.
  let volumeState = Math.max(0, options.volume ?? 1);

  const notify = () => {
    for (const subscriber of [...subscribers]) {
      try {
        subscriber();
      } catch (error) {
        reportPlaybackOperationFailure('PresetPlayer', 'transport subscriber', error);
      }
    }
  };
  const clearReset = () => {
    if (resetTimer !== undefined) clearTimeout(resetTimer);
    resetTimer = undefined;
  };

  playerUnsubscribes.push(
    player.on('operationError', ({error}) => {
      if (destroyed) return;
      if (startingErrors?.has(error)) return;
      startingErrors?.add(error);
      notifyPlayError('PresetPlayer', options.onError, error);
    }),
    player.on('cursor', (position) => options.onCursor?.(position)),
    player.on('timeupdate', () => {
      displayProgress = undefined;
      notify();
    }),
    player.on('noteOn', (note) => options.onNoteOn?.(note)),
    player.on('noteOff', (note) => options.onNoteOff?.(note)),
    player.on('end', () => {
      const generation = ++playGeneration;
      starting = false;
      clearReset();
      notify();
      try {
        options.onEnd?.();
      } finally {
        // An end callback may synchronously replay or destroy the facade. Never
        // let the old pass arm a reset timer against that newer generation. In a
        // Session the piece stands at its end, where the others may play on.
        if (!destroyed && !session && generation === playGeneration) {
          resetTimer = setTimeout(() => {
            resetTimer = undefined;
            if (destroyed || generation !== playGeneration) return;
            displayProgress = 0;
            notify();
          }, 180);
        }
      }
    }),
  );
  // Native publications include every note boundary; timeupdate already
  // refreshes the position. Only readiness, adoption and settings repaint here.
  let publishedState: string | undefined;
  if (player.playback) playerUnsubscribes.push(player.playback.subscribe((snapshot) => {
    if (destroyed) return;
    const binding = snapshot.documentBinding;
    const state = `${snapshot.readiness}|${snapshot.state}|${snapshot.sourceRevision}|${snapshot.rate}|${binding?.status}|${binding?.attempt}`;
    if (state === publishedState) return;
    publishedState = state;
    if (player.documentSource && player.documentBinding.status !== 'ready') {
      playGeneration += 1;
      starting = false;
      clearReset();
    }
    displayProgress = undefined;
    notify();
  }));

  const play = async () => {
    if (unavailableError !== undefined) throw unavailableError;
    if (destroyed) return;
    // Its end event can ask for it again before the Session has found that everything is over.
    if (running() && (player.isPlaying() || !await follower?.over() || destroyed || playing())) return;
    // Asked again while a start still waits: in this press the browser may grant what it refused before.
    const again = starting;
    clearReset();
    displayProgress = undefined;
    const generation = ++playGeneration;
    const reportedErrors = new Set<unknown>();
    startingErrors = reportedErrors;
    starting = true;
    notify();
    try {
      if (!again) options.onPlay?.();
      // onPlay is application code and may synchronously pause, stop or destroy
      // this facade. Do not start a fresh backend after that newer command.
      if (generation !== playGeneration || destroyed || !starting) return;
      // ScorePlayer resumes the context before awaiting sample preparation,
      // preserving user activation from a click on the play toggle.
      await (options.transport ? options.transport.play() : player.play());
      if (generation !== playGeneration || destroyed) return;
    } catch (error) {
      if (generation !== playGeneration || destroyed) return;
      // Graph rollback can report the same failure through operationError
      // before play() rejects. Keep the facade notification singular.
      if (!reportedErrors.has(error)) notifyPlayError('PresetPlayer', options.onError, error);
      throw error;
    } finally {
      if (startingErrors === reportedErrors) startingErrors = undefined;
      if (generation === playGeneration) {
        starting = false;
        notify();
      }
    }
  };
  const pause = () => {
    if (!playing()) return;
    playGeneration += 1;
    starting = false;
    if (options.transport) options.transport.pause(); else player.pause();
    notify();
    options.onPause?.();
  };
  const stop = () => {
    playGeneration += 1;
    starting = false;
    clearReset();
    displayProgress = 0;
    if (options.transport) options.transport.stop(); else player.stop();
    notify();
  };
  const seekFraction = async (fraction: number): Promise<void> => {
    if (unavailableError !== undefined) throw unavailableError;
    if (destroyed) return;
    clearReset();
    displayProgress = undefined;
    const pending = options.transport
      ? options.transport.seekNominal(Math.max(0, Math.min(1, fraction)) * player.durationSeconds * player.rate)
      : player.seekFraction(fraction);
    try {
      // Seeking publishes a cursor synchronously, and a cursor listener can
      // replace this facade before the command returns.
      if (!destroyed) options.onSeek?.();
    } catch (error) {
      reportPlaybackOperationFailure('PresetPlayer', 'onSeek callback', error);
    }
    // A callback failure must not abandon the pending engine operation. The
    // strip's objects own rejection reporting for this UI command.
    await pending;
  };
  const seek = (seconds: number) => {
    if (unavailableError !== undefined) return Promise.reject(unavailableError);
    if (destroyed) return;
    clearReset();
    displayProgress = undefined;
    return options.transport ? options.transport.seekNominal(seconds * player.rate) : player.seek(seconds);
  };

  const binding: PlayerStripBinding = {
    snapshot: () => ({
      playing: playing(),
      disabled: unavailableError !== undefined || Boolean(player.documentSource && player.documentBinding.status !== 'ready'),
      progress: displayProgress ?? player.progress,
      seconds: player.seconds,
      duration: player.durationSeconds,
      volume: options.getVolume?.() ?? volumeState,
    }),
    play,
    pause,
    seekFraction,
    setVolume: (level) => {
      volumeState = Math.max(0, level);
      player.setVolume(volumeState);
      // The owner learns it first: what it answers from `getVolume` is what the control draws.
      try {
        options.onVolumeChange?.(volumeState);
      } catch (error) {
        reportPlaybackOperationFailure('PresetPlayer', 'onVolumeChange callback', error);
      }
      notify();
    },
    subscribe: (subscriber) => {
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
  };
  let transport: CompatibilityTransport;
  try {
    if (session) {
      follower = followSession(session, (event) => {
        if (destroyed) return;
        // Somebody else gave up the start this strip asked for.
        if (isPause(event)) starting = false;
        notify();
      });
      playerUnsubscribes.push(follower.release);
    }
    transport = mountCompatibilityTransport(container, binding, {
      className: options.className,
      label: 'Score player',
      playLabel: options.playLabel ?? 'Play',
      pauseLabel: options.pauseLabel ?? 'Pause',
      timeControl: options.timeControl,
      volumeControl: options.volumeControl,
      source: 'PresetPlayer',
    });
  } catch (error) {
    destroyed = true;
    playGeneration += 1;
    starting = false;
    clearReset();
    for (const unsubscribe of playerUnsubscribes.splice(0)) {
      try {
        unsubscribe();
      } catch (cleanupError) {
        reportPlaybackOperationFailure('PresetPlayer', 'failed mount unsubscribe', cleanupError);
      }
    }
    subscribers.clear();
    try {
      player.dispose();
    } catch (cleanupError) {
      reportPlaybackOperationFailure('PresetPlayer', 'failed mount player.dispose', cleanupError);
    }
    throw error;
  }

  return {
    element: transport.element,
    button: transport.button,
    progress: transport.progress,
    progressFill: transport.progressFill,
    setChrome: (chrome) => transport.setChrome(chrome),
    update: () => transport.update(),
    setUnavailable: (error) => {
      unavailableError = error;
      // Others of the Session play on, or are still to be heard, when this piece had already ended.
      const sounds = starting || player.isPlaying() || session?.snapshot.waiting === true && player.progress < 1;
      if (error !== undefined && sounds) pause();
      notify();
    },
    player,
    get currentTime() { return player.seconds; },
    get duration() { return player.durationSeconds; },
    seek,
    seekFraction,
    play,
    pause,
    stop,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      playGeneration += 1;
      starting = false;
      clearReset();
      let cleanupError: unknown;
      try {
        transport.destroy();
      } catch (error) {
        cleanupError ??= error;
      }
      for (const unsubscribe of playerUnsubscribes.splice(0)) {
        try {
          unsubscribe();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      subscribers.clear();
      try {
        player.dispose();
      } catch (error) {
        cleanupError ??= error;
      }
      if (cleanupError !== undefined) throw cleanupError;
    },
    isPlaying: running,
  };
}

/**
 * Compatibility facade for a borrowed Rack. All transport policy lives in the
 * DOM-free RackTransportController; this function only connects it to UI Kit.
 */
export function mountRackPlayer(
  rack: Rack,
  container: HTMLElement,
  options: RackPlayerOptions = {},
): PresetPlayerHandle {
  const controller = new RackTransportController(rack);
  const controllerUnsubscribes: Array<() => void> = [];
  let destroyed = false;
  let starting = false;
  let playGeneration = 0;
  let displayProgress: number | undefined;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let lastControllerError: unknown;
  let transport!: CompatibilityTransport;

  const clearReset = () => {
    if (resetTimer !== undefined) clearTimeout(resetTimer);
    resetTimer = undefined;
  };

  controllerUnsubscribes.push(
    controller.on('end', () => {
      const generation = ++playGeneration;
      starting = false;
      clearReset();
      try {
        options.onEnd?.();
      } finally {
        if (!destroyed && generation === playGeneration) {
          resetTimer = setTimeout(() => {
            resetTimer = undefined;
            if (destroyed || generation !== playGeneration) return;
            displayProgress = 0;
            transport.update();
          }, 180);
        }
      }
    }),
    controller.on('error', (error) => {
      lastControllerError = error;
      notifyPlayError('RackPlayer', options.onError, error);
    }),
  );

  const play = async () => {
    if (destroyed || !starting && controller.playing) return;
    const again = starting;
    clearReset();
    displayProgress = undefined;
    lastControllerError = undefined;
    const generation = ++playGeneration;
    starting = true;
    try {
      if (!again) options.onPlay?.();
      if (generation !== playGeneration || destroyed || !starting) return;
      await controller.play();
    } catch (error) {
      if (generation !== playGeneration || destroyed) return;
      if (error !== lastControllerError) notifyPlayError('RackPlayer', options.onError, error);
      throw error;
    } finally {
      if (generation === playGeneration) {
        starting = false;
        transport?.update();
      }
    }
  };
  const pause = () => {
    if (!starting && !controller.playing) return;
    playGeneration += 1;
    starting = false;
    controller.pause();
    transport?.update();
    options.onPause?.();
  };
  const stop = () => {
    playGeneration += 1;
    starting = false;
    clearReset();
    displayProgress = 0;
    controller.stop();
  };

  const binding: PlayerStripBinding = {
    snapshot: () => {
      const state = controller.snapshot;
      return {
        playing: starting || state.playing,
        progress: displayProgress ?? state.progress,
        seconds: state.currentTime,
        duration: state.duration,
      };
    },
    play,
    pause,
    seekFraction: (fraction) => {
      clearReset();
      displayProgress = undefined;
      controller.seekFraction(fraction);
    },
    subscribe: (notify) => {
      const unsubscribes = [controller.on('timeupdate', notify), controller.on('transportchange', notify)];
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
  };
  try {
    transport = mountCompatibilityTransport(container, binding, {
      className: options.className,
      label: 'Rack player',
      playLabel: options.playLabel ?? 'Play',
      pauseLabel: options.pauseLabel ?? 'Pause',
      timeControl: options.timeControl,
      source: 'RackPlayer',
    });
  } catch (error) {
    destroyed = true;
    playGeneration += 1;
    starting = false;
    clearReset();
    for (const unsubscribe of controllerUnsubscribes.splice(0)) {
      try {
        unsubscribe();
      } catch (cleanupError) {
        reportPlaybackOperationFailure('RackPlayer', 'failed mount unsubscribe', cleanupError);
      }
    }
    try {
      controller.destroy();
    } catch (cleanupError) {
      reportPlaybackOperationFailure('RackPlayer', 'failed mount controller.destroy', cleanupError);
    }
    throw error;
  }

  return {
    element: transport.element,
    button: transport.button,
    progress: transport.progress,
    progressFill: transport.progressFill,
    setChrome: (chrome) => transport.setChrome(chrome),
    update: () => transport.update(),
    get currentTime() { return controller.snapshot.currentTime; },
    get duration() { return controller.snapshot.duration; },
    seek(seconds) {
      if (destroyed) return;
      clearReset();
      displayProgress = undefined;
      controller.seek(seconds);
    },
    seekFraction(fraction) {
      if (destroyed) return;
      clearReset();
      displayProgress = undefined;
      controller.seekFraction(fraction);
    },
    play,
    pause,
    stop,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      playGeneration += 1;
      starting = false;
      clearReset();
      let cleanupError: unknown;
      // The historic compatibility facade always stopped its transport on a
      // successful destroy. Keep that promise here; the headless controller's
      // own destroy remains conservative for failed mounts and other borrowers.
      try {
        controller.stop();
      } catch (error) {
        cleanupError ??= error;
      }
      try {
        transport.destroy();
      } catch (error) {
        cleanupError ??= error;
      }
      for (const unsubscribe of controllerUnsubscribes.splice(0)) {
        try {
          unsubscribe();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      try {
        controller.destroy();
      } catch (error) {
        cleanupError ??= error;
      }
      if (cleanupError !== undefined) throw cleanupError;
    },
    isPlaying() {
      return starting || controller.playing;
    },
  };
}

/**
 * Compatibility facade over a borrowed {@link PlayerController}: the same
 * preset transport chrome, with no engine ownership. The caller keeps the
 * controller (and its player) alive — `destroy()` only unmounts the UI and
 * releases the subscriptions, and playback state is never pushed onto the
 * controller at mount time.
 */
export function mountControllerPlayer(
  controller: PlayerController,
  container: HTMLElement,
  options: ControllerPlayerOptions = {},
): PresetPlayerHandle {
  const controllerUnsubscribes: Array<() => void> = [];
  let destroyed = false;

  controllerUnsubscribes.push(
    controller.on('error', (error) => notifyPlayError('ControllerPlayer', options.onError, error)),
  );

  const binding: PlayerStripBinding = {
    snapshot: () => ({
      playing: controller.playing,
      progress: controller.progress,
      seconds: controller.currentTime,
      duration: controller.duration,
    }),
    play: () => controller.play(),
    pause: () => controller.pause(),
    seekFraction: (fraction) => controller.seekFraction(fraction),
    subscribe: (notify) => {
      const unsubscribes = [
        controller.on('timeupdate', notify),
        controller.on('transportchange', notify),
        controller.on('error', () => notify()),
      ];
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
  };
  let transport: CompatibilityTransport;
  try {
    transport = mountCompatibilityTransport(container, binding, {
      className: options.className,
      label: 'Controller player',
      playLabel: options.playLabel ?? 'Play',
      pauseLabel: options.pauseLabel ?? 'Pause',
      timeControl: options.timeControl,
      source: 'ControllerPlayer',
    });
  } catch (error) {
    destroyed = true;
    for (const unsubscribe of controllerUnsubscribes.splice(0)) {
      try {
        unsubscribe();
      } catch (cleanupError) {
        reportPlaybackOperationFailure('ControllerPlayer', 'failed mount unsubscribe', cleanupError);
      }
    }
    throw error;
  }

  return {
    element: transport.element,
    button: transport.button,
    progress: transport.progress,
    progressFill: transport.progressFill,
    setChrome: (chrome) => transport.setChrome(chrome),
    update: () => transport.update(),
    get currentTime() { return controller.currentTime; },
    get duration() { return controller.duration; },
    seekFraction: (fraction) => { if (!destroyed) controller.seekFraction(fraction); },
    seek: (seconds) => { if (!destroyed) controller.seek(seconds); },
    // Failures surface through the controller's own 'error' channel, so the
    // returned promise resolves like every other controller-initiated play.
    play: async () => controller.play(),
    pause: () => controller.pause(),
    stop: () => controller.stop(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      let cleanupError: unknown;
      try {
        transport.destroy();
      } catch (error) {
        cleanupError ??= error;
      }
      for (const unsubscribe of controllerUnsubscribes.splice(0)) {
        try {
          unsubscribe();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      if (cleanupError !== undefined) throw cleanupError;
    },
    isPlaying() {
      return controller.playing;
    },
  };
}
