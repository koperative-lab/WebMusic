import type {ModuleSession, SessionTransportEvent, SessionTransportSnapshot} from '@webmusic/kernel/session';
import type {ScorePlayerModule} from '../../headless/score-module';
import {mountPlayerStrip, type PlayerStripBinding} from './player-strip';
import type {PresetPlayerHandle, TimeControl, VolumeControl} from './preset-player';

/** The inline `display` a node had before it was first hidden here. */
const shownDisplay = new WeakMap<HTMLElement, string>();

/**
 * Author layout rules can override the user-agent [hidden] declaration, so a
 * hidden node also gets `display: none`. Showing it restores the inline value
 * it had before.
 */
export function setModuleTransportVisibility(element: HTMLElement, visible: boolean): void {
  if (!shownDisplay.has(element)) shownDisplay.set(element, element.style.display === 'none' ? '' : element.style.display);
  element.hidden = !visible;
  element.style.display = visible ? shownDisplay.get(element)! : 'none';
}

function requestFrame(callback: () => void): number {
  if (typeof globalThis.requestAnimationFrame === 'function') return globalThis.requestAnimationFrame(() => callback());
  return globalThis.setTimeout(callback, 16) as unknown as number;
}

function cancelFrame(handle: number): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(handle);
  else globalThis.clearTimeout(handle);
}

/** Whether a Session runs, or waits until it can be heard, whoever asked it to play: shown as playing, and a pause gives either up. */
export function plays({paused, waiting}: SessionTransportSnapshot): boolean {
  return !paused || waiting === true;
}

/** What a strip that commands a Session follows of it. */
export interface SessionFollower {
  /**
   * Whether a Session that plays is in its last moment, told once that is over.
   * False at once where more is left to play, and as soon as somebody pauses it
   * or takes it elsewhere.
   */
  over(): Promise<boolean>;
  release(): void;
}

/** The last moment of a Session, in seconds: its members tell their ends one after the other, and a stream may be shorter than it told. */
const LAST_MOMENT_SECONDS = 0.25;

function inLastMoment(state: SessionTransportSnapshot): boolean {
  const {disposed, loop, position, durationSeconds} = state;
  return plays(state) && !disposed && !loop && durationSeconds !== null && position >= durationSeconds - LAST_MOMENT_SECONDS;
}

/**
 * Call `notify` at every event of a Session and, with `frames`, once per frame
 * while it runs: its events mark state changes only, and its position advances
 * between them.
 */
export function followSession(session: ModuleSession, notify: (event?: SessionTransportEvent) => void, frames = false): SessionFollower {
  let frame: number | undefined;
  let closed = false;
  let waiting: Array<(ended: boolean) => void> = [];
  const settle = (ended: boolean) => {
    const settled = waiting;
    waiting = [];
    for (const tell of settled) tell(ended);
  };
  const schedule = () => {
    if (!frames || closed || frame !== undefined) return;
    const state = session.snapshot;
    if (state.paused || state.disposed) return;
    frame = requestFrame(() => {
      frame = undefined;
      if (closed) return;
      notify();
      schedule();
    });
  };
  const unsubscribe = session.subscribe((event) => {
    if (closed) return;
    // Moved, even to a place in its last moment, it plays from there and ends once more.
    const command = event.type === 'invalidate' ? event.command : event.type === 'commit' ? event.commit.command : undefined;
    if (command?.type === 'seek' || !inLastMoment(event.snapshot)) settle(event.snapshot.ended);
    notify(event);
    schedule();
  });
  schedule();
  return {
    over: () => closed || !inLastMoment(session.snapshot) ? Promise.resolve(false) : new Promise(resolve => { waiting.push(resolve); }),
    release() {
      closed = true;
      unsubscribe();
      settle(false);
      if (frame !== undefined) cancelFrame(frame);
      frame = undefined;
    },
  };
}

/** Whether a Session event is a command to stand still, whoever gave it. */
export function isPause(event: SessionTransportEvent | undefined): boolean {
  return event?.type === 'invalidate' && (event.command.type === 'pause' || event.command.type === 'stop');
}

/** A control view of Session authority; participant engines are never commanded here. */
export function mountModuleTransport(
  container: HTMLElement,
  session: ModuleSession,
  module: ScorePlayerModule | undefined,
  options: {visible: boolean; time: TimeControl; volume: VolumeControl; getVolume(): number; onVolumeChange(value: number): void; onError(error: unknown): void},
): PresetPlayerHandle {
  // A Session that runs goes on as it is; asked in its last moment, as from an end event, it begins anew after that.
  // One that waits is asked again: in this press the browser may grant what it refused before.
  const play = async () => { if (session.snapshot.paused || await follower?.over() && !plays(session.snapshot)) await session.play(); };
  const seek = async (seconds: number) => { await session.seek(seconds); };
  /** A Session may have no length yet, or never have one: a clock with nothing timed on it, or a live stream. */
  const knownLength = (): number | undefined => {
    const {durationSeconds} = session.snapshot;
    return durationSeconds !== null && Number.isFinite(durationSeconds) ? durationSeconds : undefined;
  };
  const seekFraction = async (value: number) => {
    const duration = knownLength();
    if (duration === undefined) return;
    await seek(Math.max(0, Math.min(1, value)) * duration);
  };
  let follower: SessionFollower | undefined;
  const binding: PlayerStripBinding = {
    snapshot: () => {
      const state = session.snapshot;
      const duration = knownLength();
      return {
        playing: plays(state),
        seconds: state.position,
        duration,
        seekable: duration !== undefined,
        progress: duration ? Math.max(0, Math.min(1, state.position / duration)) : 0,
        disabled: state.disposed,
        volume: module ? options.getVolume() : undefined,
      };
    },
    play,
    pause: () => { void session.pause().catch(options.onError); },
    seekFraction,
    ...(module ? {setVolume: (value: number) => options.onVolumeChange(value)} : {}),
    subscribe: (notify) => {
      const following = follower = followSession(session, () => notify(), true);
      return () => following.release();
    },
  };
  const ui = mountPlayerStrip(container, binding, {label: 'Score session', onError: options.onError});
  setModuleTransportVisibility(ui.element, options.visible);
  const setChrome: PresetPlayerHandle['setChrome'] = (chrome) => ui.setChrome(chrome);
  setChrome({time: options.time, volume: options.volume});
  return {
    element: ui.element,
    button: ui.button,
    progress: ui.progress,
    progressFill: ui.progressFill,
    player: module?.player,
    play,
    pause: binding.pause,
    stop: () => { void session.stop().catch(options.onError); },
    seek,
    seekFraction,
    get currentTime() { return session.snapshot.position; },
    get duration() { return session.snapshot.durationSeconds ?? 0; },
    isPlaying: () => !session.snapshot.paused,
    setChrome,
    update: () => ui.update(),
    destroy: () => ui.destroy(),
  };
}
