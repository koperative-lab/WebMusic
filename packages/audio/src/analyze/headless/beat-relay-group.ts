import type {BeatConnectionTarget} from './beat-connection';
import {createBeatContinuity} from './beat-continuity';
import type {BeatReport} from './beat-protocol';
import type {MicrophoneTempoTrackerSnapshot as Frame} from './microphone-tempo';
import type {NetworkBeatOptions, NetworkBeatState, NetworkBeatSync} from './network-beat-sync';

export interface BeatPath extends NetworkBeatSync {
  readonly authorized: boolean;
  publish(frame: Frame, report?: BeatReport): boolean;
}

export interface PathEvents {
  reset(): void;
  expired(): boolean;
  confirmed(): void;
  change(): void;
  receive(frame: Frame, lead?: number, report?: BeatReport): void;
}

interface Path {
  link: BeatPath;
  confirmed: number;
  freshUntil: number;
  stableSince: number;
  receivingSince: number;
}

// Use monotonic wall time for link health only. Phase and playback deadlines
// always come from the selected fit in the borrowed AudioContext's seconds.
const exchangeTimeout = 1500;
const reportTimeout = 1000;
const recoveryMs = 1500;
const initialGraceMs = 150;

function reset(path: Path) {
  path.confirmed = path.freshUntil = -Infinity;
  path.stableSince = path.receivingSince = Infinity;
}

export function createRelayGroup(
  options: NetworkBeatOptions, targets: BeatConnectionTarget[], stream: string,
  connect: (target: BeatConnectionTarget, events: PathEvents, index: number) => BeatPath,
): NetworkBeatSync {
  const {context} = options;
  let state: NetworkBeatState = 'idle';
  let active: number | undefined, previous: number | undefined, leader: string | undefined;
  let switches = 0, sequence = 0, generation = 0, started = 0;
  let disposed = false, hasReports = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const heard = new Map<string, number>();
  const continuity = options.role !== 'leader' ? createBeatContinuity(options,
    frame => { if (!disposed) notify(() => options.onUpdate(frame)); }, fail) : undefined;
  const paths: Path[] = targets.map((target, index) => {
    const path: Path = {
      confirmed: -Infinity, freshUntil: -Infinity, stableSince: Infinity, receivingSince: Infinity,
      link: connect(target, {
        reset() { reset(path); },
        expired() { return performance.now() - path.confirmed >= exchangeTimeout; },
        confirmed() {
          const now = performance.now();
          if (now - path.confirmed >= exchangeTimeout) reset(path);
          path.confirmed = now;
        },
        change: select,
        receive(frame, lead, report) {
          const now = performance.now();
          if (disposed || now - path.confirmed >= exchangeTimeout) return;
          hasReports = true;
          if (now >= path.freshUntil) path.receivingSince = now;
          // A source can report once per pulse, including at 30 BPM.
          const periodMs = frame.bpm > 0 ? 60000 / Math.max(30, frame.bpm) : 0;
          path.freshUntil = now + Math.max(reportTimeout, periodMs + 250);
          select();
          if (disposed || active !== index || !continuity || !path.link.authorized) return;
          if (report) {
            // A late copy on a slower route can pass its own socket's
            // sequence check after failover. Fence on the original report.
            const key = JSON.stringify([leader, report.stream]);
            if ((heard.get(key) ?? 0) >= report.seq) return;
            heard.delete(key);
            heard.set(key, report.seq);
            if (heard.size > paths.length * 2) heard.delete(heard.keys().next().value!);
          }
          try { continuity.accept(frame, lead); }
          catch (error) { fail(error); }
        },
      }, index),
    };
    return path;
  });

  function fail(error: unknown) {
    if (!disposed) options.onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  function notify(fn: () => void) {
    try { fn(); } catch (error) { fail(error); }
  }

  function select() {
    if (disposed) return;
    const now = performance.now();
    const available = (path: Path) => path.link.authorized && path.link.state === 'ready' && now - path.confirmed < exchangeTimeout;
    const receiving = (path: Path) => now < path.freshUntil;
    let best: number | undefined;
    for (const [i, path] of paths.entries()) {
      if (!available(path)) {
        path.stableSince = Infinity;
        continue;
      }
      path.stableSince = Math.min(path.stableSince, now);
      if (best === undefined || (!receiving(paths[best]) && receiving(path))) best = i;
    }
    if (best !== undefined && best !== active) {
      const candidate = paths[best];
      if (active !== undefined && available(paths[active])) {
        const current = paths[active];
        // A healthy heartbeat cannot conceal a failed beat stream. For
        // voluntary failback require both a stable fit and continuous data.
        const stalled = !receiving(current) && receiving(candidate) && now - current.stableSince >= reportTimeout;
        // Before capture starts (and on send-only links) the clock is the
        // only signal. Rejoining cannot depend on an unpublished beat.
        const stableData = !hasReports || (receiving(candidate) && now - candidate.receivingSince >= recoveryMs);
        const preferred = best < active && stableData && now - candidate.stableSince >= recoveryMs;
        if (!stalled && !preferred) best = active;
      } else if (previous === undefined && best > 0 && now - started < initialGraceMs) {
        best = undefined;
      }
    }

    const next = best === undefined ? undefined : paths[best].link.stats;
    const nextState: NetworkBeatState = next ? 'ready' :
      paths.some(p => p.link.state === 'syncing' || p.link.state === 'ready') ? 'syncing' :
      paths.some(p => p.link.state === 'connecting' || p.link.state === 'idle') ? 'connecting' : 'reconnecting';
    const switched = best !== active, changed = state !== nextState, elected = leader !== next?.leaderId;
    if (!changed && !switched && !elected) return;
    const revision = ++generation;
    if (switched || elected) continuity?.bridge();
    if (best !== undefined) {
      if (previous !== undefined && previous !== best) switches++;
      previous = best;
    }
    active = best;
    state = nextState;
    leader = next?.leaderId;
    if (switched) notify(() => options.onRelayChange?.(best));
    if (revision !== generation) return;
    if (elected && options.role === 'auto') notify(() => options.onLeaderChange?.(leader, next?.term ?? 0));
    if (revision === generation && changed) notify(() => options.onStateChange?.(nextState));
  }

  function contextChanged() {
    if (context.state === 'closed') return dispose();
    // Installed before the path listeners. No previous device fit can
    // become the fallback while the other paths are being invalidated.
    for (const path of paths) reset(path);
    hasReports = false;
    continuity?.clear(true);
    select();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    state = 'disposed';
    active = leader = undefined;
    clearInterval(timer);
    context.removeEventListener('sinkchange', contextChanged);
    context.removeEventListener('statechange', contextChanged);
    continuity?.clear();
    heard.clear();
    for (const path of paths) path.link.dispose();
    notify(() => options.onStateChange?.('disposed'));
  }

  return {
    get isLeader() { return active !== undefined && paths[active].link.isLeader; },
    get state() { return state; },
    get stats() {
      const selected = active === undefined || !paths[active].link.authorized ? undefined : paths[active].link.stats;
      const reconnects = paths.reduce((n, path) => n + path.link.stats.reconnects, 0);
      return Object.freeze({term: 0, lookaheadSeconds: options.lookaheadSeconds ?? .02, ...selected,
        reconnects, holdover: !!continuity?.holding, relayIndex: selected && active, relaySwitches: switches});
    },
    start() {
      if (state !== 'idle') return;
      if (context.state === 'closed') throw new Error('Cannot start on a closed audio context.');
      started = performance.now();
      context.addEventListener('sinkchange', contextChanged);
      context.addEventListener('statechange', contextChanged);
      timer = setInterval(select, 100);
      for (const path of paths) {
        if (disposed) break;
        path.link.start();
      }
    },
    publish(frame) {
      if (disposed || state === 'idle') return false;
      const report = {stream, seq: ++sequence};
      let sent = false;
      // Independent rooms may elect different devices during a partition.
      // The local tracker feeds every room that elected this device.
      for (const path of paths) {
        if (disposed || report.seq !== sequence) break;
        if (path.link.publish(frame, report)) sent = true;
      }
      return sent;
    },
    dispose,
  };
}
