import {fitsBeatMessage, validId, type BeatSocket} from './beat-connection';
import {createBeatElection, electionVersion, type ElectionJoin} from './beat-election';
import type {BeatConsensusOptions} from './beat-quorum';

export const version = 'webmusic.beat.1';

interface Envelope {
  v: typeof version;
  room: string;
  from: string;
  epoch: string;
  term?: number;
}

type Address = {to: string; targetEpoch: string};
/** One source report can travel through several independent relay epochs. */
export interface BeatReport {stream: string; seq: number}
export type BeatPayload = {seq: number; time: number} & (
  | {kind: 'ping'}
  | ({kind: 'pong' | 'ack'} & Address)
  | {kind: 'beat'; frame: unknown; report?: BeatReport}
);
export type BeatPacket = Envelope & BeatPayload;

/** Validate just the envelope here. Only the recipient reconstructs musical data. */
function readEnvelope(text: unknown, room: string): BeatPacket | ElectionJoin | undefined {
  if (!fitsBeatMessage(text)) return;
  let packet: BeatPacket | ElectionJoin;
  try { packet = JSON.parse(text); } catch { return; }
  if (!packet || packet.room !== room || !validId(packet.from) || !validId(packet.epoch) ||
      !Number.isSafeInteger(packet.seq) || packet.seq <= 0) return;
  if (packet.v === electionVersion) {
    const {kind, from, epoch, seq, priority, eligible, echo, consensus} = packet;
    if (kind !== 'join' || typeof eligible !== 'boolean' || !Number.isInteger(priority) ||
        priority < -32768 || priority > 32767 || !Number.isSafeInteger(echo) || echo < 0) return;
    if (consensus !== undefined && (!consensus || !validId(consensus.instance) ||
        !validId(consensus.voter) || typeof consensus.roster !== 'string')) return;
    return {v: electionVersion, room, kind, from, epoch, seq, priority, eligible, echo, consensus};
  }
  if (packet.v !== version || !Number.isFinite(packet.time) || packet.time < 0 || packet.time > 2 ** 32 ||
      (packet.term !== undefined && (!Number.isSafeInteger(packet.term) || packet.term <= 0))) return;
  if (packet.kind === 'beat' && packet.report !== undefined) {
    const report = packet.report;
    if (!report || !validId(report.stream) || !Number.isSafeInteger(report.seq) || report.seq < 1) return;
  }
  if (packet.kind === 'beat' || packet.kind === 'ping') return packet;
  if ((packet.kind === 'pong' || packet.kind === 'ack') && validId(packet.to) && validId(packet.targetEpoch)) return packet;
}

export function readPacket(text: unknown, room: string): BeatPacket | undefined {
  const packet = readEnvelope(text, room);
  return packet?.kind === 'join' ? undefined : packet;
}

export type NetworkBeatRelayOptions = {room: string} & (
  | {leaderId: string; election?: never; consensus?: never}
  | {election: true; leaderId?: never; consensus?: BeatConsensusOptions}
);

export interface NetworkBeatRelay {
  readonly leaderId: string | undefined;
  /** Zero for fixed rooms and before the first election. */
  readonly term: number;
  /** Borrow an accepted socket. A newer connection for the same ID replaces the old binding. */
  attach(deviceId: string, socket: BeatSocket): () => void;
  /** Borrow an authenticated full-duplex socket to another configured voter. */
  attachRelay(peerId: string, socket: BeatSocket): () => void;
  /** Release all bindings. The host still owns the sockets. */
  dispose(): void;
}

/** One room per relay. The host authenticates devices before assigning IDs.
 * Beats and probes fan out. Each timing reply travels to its recipient only. */
export function createNetworkBeatRelay({room, leaderId: fixed, election, consensus}: NetworkBeatRelayOptions): NetworkBeatRelay {
  if (consensus !== undefined && (election !== true || !consensus)) throw new TypeError('Consensus requires an election room.');
  if (!validId(room) || (election === true ? fixed !== undefined : election !== undefined || !validId(fixed))) {
    throw new TypeError('A beat room needs one fixed leader or automatic election.');
  }
  const peers = new Map<string, {socket: BeatSocket; detach(): void}>();
  const vote = election && createBeatElection(room, send, id => peers.get(id)?.detach(), consensus);
  let disposed = false;
  function send(id: string, text: string, term?: number) {
    if (term !== undefined && !vote?.permits(id, term)) return;
    const peer = peers.get(id);
    if (!peer || peer.socket.readyState !== 1 || (peer.socket.bufferedAmount ?? 0) > 16384) return;
    try { peer.socket.send(text); }
    catch { peer.detach(); }
  }
  return {
    get leaderId() { return disposed ? undefined : fixed ?? vote?.leaderId; },
    get term() { return vote?.term ?? 0; },
    attachRelay(id, socket) {
      if (disposed || !vote?.attachRelay) throw new Error('An active consensus relay is required.');
      return vote.attachRelay(id, socket);
    },
    attach(id, socket) {
      if (disposed || !validId(id) || socket.readyState !== 1) throw new Error('Expected an open beat relay and socket with a valid ID.');
      peers.get(id)?.detach();
      // Detaching a leader may synchronously notify a host which installs
      // a newer binding or disposes the room before this call resumes.
      if (disposed || peers.has(id)) return () => {};
      const receive = (event: Event) => {
        if (peers.get(id)?.detach !== detach) return;
        const text = (event as MessageEvent<string>).data;
        const packet = readEnvelope(text, room);
        if (!packet || packet.from !== id) return;
        if (packet.kind === 'join') return vote?.join(packet);
        const leaderId = fixed ?? vote?.leaderId;
        if (!leaderId || (vote ? !vote.permits(id, packet.term) : packet.term !== undefined)) return;
        if (id !== leaderId) {
          if (packet.kind === 'pong' && packet.to === leaderId) send(leaderId, text, packet.term);
        } else if (packet.kind === 'ack' && packet.to !== id) send(packet.to, text, packet.term);
        else if (packet.kind === 'beat' || packet.kind === 'ping') {
          // Echo the probe so the leader can detect a silent half-open
          // connection even when the room has no followers.
          for (const key of peers.keys()) if (key !== leaderId || packet.kind === 'ping') send(key, text, packet.term);
        }
      };
      function detach() {
        if (peers.get(id)?.detach !== detach) return;
        peers.delete(id);
        socket.removeEventListener('message', receive);
        socket.removeEventListener('close', detach);
        socket.removeEventListener('error', detach);
        vote?.leave(id);
      }
      peers.set(id, {socket, detach});
      socket.addEventListener('message', receive);
      socket.addEventListener('close', detach);
      socket.addEventListener('error', detach);
      return detach;
    },
    dispose() {
      disposed = true;
      vote?.dispose();
      for (const peer of peers.values()) peer.detach();
    },
  };
}
