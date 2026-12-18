import {createBeatConnection, incarnation, validId, type BeatConnectionTarget} from './beat-connection';
import {readPacket, version, type BeatPayload} from './beat-protocol';
import {rosterKey, type VoterBinding} from './beat-quorum';
import {createDeviceClockSync, type DeviceClockEstimate, type DeviceClockOptions} from './device-clock-sync';
import {createBeatMembership} from './beat-membership';
import {createBeatContinuity} from './beat-continuity';
import {createRelayGroup, type BeatPath, type PathEvents} from './beat-relay-group';
import {encodeBeatFrame} from './network-frame';
import {createNetworkPlayout} from './network-playout';
import type {MicrophoneTempoTrackerSnapshot} from './microphone-tempo';
import {validateTiming} from './tempo-timing';

export type NetworkBeatState = 'idle' | 'connecting' | 'syncing' | 'ready' | 'reconnecting' | 'disposed';

export type NetworkBeatOptions = DeviceClockOptions & {
  /** Use the same ordered list of independent relays on every device. */
  endpoint: BeatConnectionTarget | readonly BeatConnectionTarget[];
  room: string;
  deviceId: string;
  onStateChange?: (state: NetworkBeatState) => void;
  onRelayChange?: (index: number | undefined) => void;
  onError?: (error: Error) => void;
} & (
  | {role: 'leader'}
  | {role: 'follower'; leaderId: string; onUpdate(frame: MicrophoneTempoTrackerSnapshot): void}
  | {
    role: 'auto';
    /** Fixed voter IDs in endpoint order. Every participating server must require consensus. */
    consensus?: readonly string[];
    /** Higher integer priorities win vacancies. The incumbent keeps its lease. */
    priority?: number;
    /** Set false for a listener without a live reference source. */
    canLead?: boolean;
    onLeaderChange?(leaderId: string | undefined, term: number): void;
    onUpdate(frame: MicrophoneTempoTrackerSnapshot): void;
  }
);

export interface NetworkBeatStats {
  /** Zero-based preferred order. Undefined without an active path. */
  readonly relayIndex?: number;
  readonly relaySwitches: number;
  readonly leaderId?: string;
  /** The relay's current election term. Zero for fixed rooms. */
  readonly term: number;
  /** Local forecasts are temporarily bridging an interruption. */
  readonly holdover: boolean;
  readonly reconnects: number;
  readonly roundTripSeconds?: number;
  readonly jitterSeconds?: number;
  /** Minimum local lead plus the current network reserve, in seconds. */
  readonly lookaheadSeconds: number;
  readonly estimate?: DeviceClockEstimate;
}

export interface NetworkBeatSync {
  readonly isLeader: boolean;
  readonly state: NetworkBeatState;
  readonly stats: NetworkBeatStats;
  /** Connect once. The caller starts and owns the context. */
  start(): void;
  /** Send a live reference snapshot. Never buffers or replays a frame. */
  publish(frame: MicrophoneTempoTrackerSnapshot): boolean;
  dispose(): void;
}

interface Probe {
  referenceSent: number;
  deviceReceived: number;
  deviceSent: number;
  nonce: string;
}

export function createNetworkBeatSync(options: NetworkBeatOptions): NetworkBeatSync {
  const {endpoint} = options;
  const voters = 'consensus' in options ? options.consensus : undefined;
  if (voters !== undefined && (options.role !== 'auto' || !Array.isArray(voters) ||
      !Array.isArray(endpoint) || voters.length !== endpoint.length)) {
    throw new TypeError('Consensus needs an automatic endpoint per voter.');
  }
  const roster = voters && rosterKey(voters);
  if (typeof endpoint === 'string' || typeof endpoint === 'function') return createPath(options, endpoint);
  if (!Array.isArray(endpoint) || !endpoint.length ||
      new Set(endpoint.map(target => typeof target === 'string' ? new URL(target).href : target)).size !== endpoint.length) {
    throw new TypeError('Expected a nonempty list of distinct beat relay targets.');
  }
  if (endpoint.length === 1) return createPath(options, endpoint[0]);
  const instance = incarnation();
  return createRelayGroup(options, [...endpoint], instance, (target, events, index) =>
    createPath(options, target, events, voters && roster ? {instance, roster, voter: voters[index]} : undefined));
}

/** A relay path owns its election and four-timestamp exchanges. Only the
 * outermost link may produce playback updates or continue a lost pulse. */
function createPath(options: NetworkBeatOptions, endpoint: BeatConnectionTarget, events?: PathEvents, binding?: VoterBinding): BeatPath {
  const {context, room, deviceId, onStateChange, onError} = options;
  const auto = options.role === 'auto' ? options : undefined;
  let leader = options.role === 'leader';
  let leaderId = options.role === 'follower' ? options.leaderId : leader ? deviceId : undefined;
  let term = 0;
  if (!validId(room) || !validId(deviceId) || (!auto && !validId(leaderId)) ||
      (options.role !== 'leader' && (leaderId === deviceId || typeof options.onUpdate !== 'function'))) {
    throw new TypeError('Expected a beat room, distinct device IDs and a follower callback.');
  }
  const priority = auto?.priority ?? 0;
  if (!Number.isInteger(priority) || priority < -32768 || priority > 32767 ||
      (auto?.canLead !== undefined && typeof auto.canLead !== 'boolean')) {
    throw new TypeError('Expected a signed 16-bit priority and boolean canLead.');
  }
  if (!context || context.state === 'closed') throw new Error('A live audio context is required.');
  validateTiming(options, context);

  let state: NetworkBeatState = 'idle';
  let open = false, disposed = false, connections = 0;
  let epoch = '', seq = 0, ping = 0, pingTime = 0;
  let lastPublish = -Infinity, previousStatus = '';
  let remote = '', beat = 0, lastExchange = 0;
  let playout: ReturnType<typeof createNetworkPlayout> | undefined;
  let local: ReturnType<typeof createDeviceClockSync> | undefined;
  let latest: MicrophoneTempoTrackerSnapshot | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let echoes = false;
  const probes = new Map<string, Probe>();
  const continuity = auto && !events ? createBeatContinuity(options, update, report) : undefined;
  const membership = auto && createBeatMembership(room, deviceId, priority,
    () => auto.canLead !== false && context.state === 'running',
    text => connection.send(text), () => connection.reconnect(), adopt, binding);

  function report(error: unknown) {
    if (!disposed) onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  function change(next: NetworkBeatState) {
    if (state === next || (disposed && next !== 'disposed')) return;
    const wasReady = state === 'ready';
    state = next;
    if (events) return events.change();
    try { onStateChange?.(next); }
    catch (error) { report(error); }
    if (!disposed && state === next && wasReady !== (next === 'ready')) {
      try { options.onRelayChange?.(wasReady ? undefined : 0); }
      catch (error) { report(error); }
    }
  }

  function update(frame: MicrophoneTempoTrackerSnapshot) {
    if (disposed || options.role === 'leader') return;
    try { options.onUpdate(frame); }
    catch (error) { report(error); }
  }

  function withdraw() {
    clearTimeout(expiry);
    const frame = latest;
    latest = undefined;
    if (frame) update(Object.freeze({status: 'lost', seconds: frame.seconds, bpm: 0, confidence: 0}));
  }

  function clearFit() {
    events?.reset();
    local?.dispose();
    local = undefined;
    playout?.dispose();
    playout = undefined;
    remote = '';
    beat = 0;
    probes.clear();
    withdraw();
  }

  function send(packet: BeatPayload, sender = epoch) {
    if (membership && (!leaderId || !membership.valid())) return false;
    return connection.send(JSON.stringify({...packet, v: version, room, from: deviceId, epoch: sender,
      term: membership ? term : undefined}));
  }

  function pulse() {
    if (!open || disposed || !leaderId || context.state !== 'running') return;
    const now = context.currentTime;
    if ((!leader || echoes || events) && now - lastExchange >= 3) {
      // No valid return even though the endpoint still looks open.
      connection.reconnect();
    } else if (leader) {
      ping = ++seq;
      pingTime = now;
      send({kind: 'ping', seq: ping, time: now});
    }
  }

  function adopt(id: string | undefined, revision: number) {
    if (disposed) return;
    const changed = leaderId !== id;
    leaderId = id;
    leader = id === deviceId;
    term = revision;
    continuity?.bridge();
    restart();
    if (!events && !disposed && changed && leaderId === id && term === revision) {
      try { auto?.onLeaderChange?.(id, revision); }
      catch (error) { report(error); }
    }
  }

  function contextChanged() {
    continuity?.clear(true);
    restart();
    membership?.renew();
  }

  function restart() {
    if (disposed) return;
    if (context.state === 'closed') return dispose();
    epoch = incarnation();
    lastExchange = context.currentTime;
    seq = ping = 0;
    lastPublish = -Infinity;
    previousStatus = '';
    clearFit();
    if (!open || disposed) return;
    if (auto && leader && context.state === 'running') {
      local = createDeviceClockSync(context);
      local.connect(deviceId, options);
    }
    change(!events && leader && context.state === 'running' ? 'ready' : 'syncing');
    pulse();
  }

  function receive(text: string) {
    if (!open || disposed) return;
    const now = context.currentTime;
    const packet = readPacket(text, room);
    if (!packet) return membership?.receive(text);
    if (context.state !== 'running' || !leaderId ||
        (membership ? packet.term !== term || !membership.valid() : packet.term !== undefined)) return;
    if (packet.from === deviceId) {
      if (leader && packet.kind === 'ping' && packet.seq === ping && packet.epoch === epoch &&
          (!events || now - pingTime <= .25)) {
        echoes = true;
        lastExchange = now;
        events?.confirmed();
        change('ready');
      }
      return;
    }
    if (leader) {
      if (packet.kind !== 'pong' || packet.to !== deviceId || packet.targetEpoch !== epoch ||
          packet.seq !== ping || now - pingTime > .25) return;
      send({kind: 'ack', seq: ping, time: now, to: packet.from, targetEpoch: packet.epoch});
      return;
    }
    if (packet.from !== leaderId) return;
    const key = packet.epoch + '/' + packet.seq;
    if (packet.kind === 'ping') {
      if (probes.has(key)) return;
      // A unique reply address for each probe prevents a previously
      // recorded ping/ack pair from restoring an obsolete clock axis.
      const nonce = epoch + '-' + ++seq;
      const sent = context.currentTime;
      probes.set(key, {referenceSent: packet.time, deviceReceived: now, deviceSent: sent, nonce});
      if (probes.size > 8) probes.delete(probes.keys().next().value!);
      send({kind: 'pong', seq: packet.seq, time: sent, to: leaderId, targetEpoch: packet.epoch}, nonce);
    } else if (packet.kind === 'ack') {
      const probe = probes.get(key);
      if (!probe || packet.to !== deviceId || packet.targetEpoch !== probe.nonce || now - probe.deviceReceived > .5) return;
      probes.delete(key);
      // A partial partition can leave membership and beat packets flowing
      // after all clock evidence has expired, even on the same socket.
      const fresh = remote !== packet.epoch || events?.expired();
      const next = fresh ? createNetworkPlayout(options) : playout!;
      if (!next.observe({...probe, referenceReceived: packet.time})) {
        if (fresh) next.dispose();
        return;
      }
      lastExchange = now;
      if (fresh) {
        clearFit();
        if (disposed || !open) return next.dispose();
        remote = packet.epoch;
        playout = next;
      }
      beat = Math.max(beat, packet.seq);
      events?.confirmed();
      change((next.stats.estimate?.samples ?? 0) >= 2 ? 'ready' : 'syncing');
    } else if (packet.kind === 'beat' && state === 'ready' && packet.epoch === remote && packet.seq > beat) {
      const current = playout;
      let frame: MicrophoneTempoTrackerSnapshot | undefined;
      try { frame = current?.receive(packet.time, packet.frame); }
      catch (error) { return report(error); }
      if (!frame || current !== playout || disposed) return;
      beat = packet.seq;
      if (events) return events.receive(frame, current?.stats.lookaheadSeconds, packet.report);
      if (continuity) {
        try { continuity.accept(frame, current?.stats.lookaheadSeconds); }
        catch (error) { report(error); }
        return;
      }
      clearTimeout(expiry);
      latest = frame;
      expiry = setTimeout(withdraw, 1000);
      update(frame);
    }
  }

  const connection = createBeatConnection(endpoint, {
    open() {
      open = true;
      connections++;
      restart();
      if (!disposed && open) membership?.start(incarnation());
    },
    close() {
      open = false;
      if (membership) {
        membership.stop();
        adopt(undefined, 0);
      } else clearFit();
      change('reconnecting');
    },
    message: receive,
    error(error) {
      if (!open) change('reconnecting');
      report(error);
    },
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(heartbeat);
    context.removeEventListener('sinkchange', contextChanged);
    context.removeEventListener('statechange', contextChanged);
    membership?.stop();
    if (auto) leaderId = undefined;
    continuity?.clear();
    connection.dispose();
    clearFit();
    change('disposed');
  }

  return {
    get authorized() { return !binding || !!membership?.valid(); },
    get isLeader() { return !disposed && leader && state === 'ready' && (!membership || membership.valid()); },
    get state() { return state; },
    get stats() {
      return Object.freeze({relayIndex: state === 'ready' ? 0 : undefined, relaySwitches: 0,
        reconnects: Math.max(0, connections - 1), leaderId, term, holdover: !!continuity?.holding,
        lookaheadSeconds: options.lookaheadSeconds ?? .02, ...playout?.stats});
    },
    start() {
      if (state !== 'idle') return;
      if (context.state === 'closed') throw new Error('Cannot start on a closed audio context.');
      context.addEventListener('sinkchange', contextChanged);
      context.addEventListener('statechange', contextChanged);
      heartbeat = setInterval(pulse, 600);
      change('connecting');
      if (!disposed) connection.start();
    },
    publish(frame, label) {
      if (!leader || state !== 'ready' || context.state !== 'running' || events?.expired()) return false;
      const time = context.currentTime;
      // Coalesce dense attack reports but always deliver a lock change or withdrawal.
      const status = frame.timing ? frame.status : 'withdrawn';
      if (status === previousStatus && time - lastPublish < .05) return false;
      const sent = send({kind: 'beat', seq: ++seq, time, frame: encodeBeatFrame(frame), report: label});
      if (sent) {
        lastPublish = time;
        previousStatus = status;
        if (local) {
          try {
            const own = frame.timing ? local.project(deviceId, frame) : frame;
            if (own && !disposed && leader) {
              if (events) events.receive(own, undefined, label);
              else continuity?.accept(own);
            }
          } catch (error) { report(error); }
        }
      }
      return sent;
    },
    dispose,
  };
}
