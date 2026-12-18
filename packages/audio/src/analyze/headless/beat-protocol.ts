import {fitsBeatMessage, type BeatSocket} from './beat-connection';

export const version = 'webmusic.beat.1';

interface Envelope {
  v: typeof version;
  room: string;
  from: string;
  epoch: string;
}

type Address = {to: string; targetEpoch: string};
export type BeatPayload = {seq: number; time: number} & (
  | {kind: 'ping'}
  | ({kind: 'pong' | 'ack'} & Address)
  | {kind: 'beat'; frame: unknown}
);
export type BeatPacket = Envelope & BeatPayload;

export function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 96 && id.trim() === id;
}

/** Validate just the envelope here. Only the recipient reconstructs musical data. */
export function readPacket(text: unknown, room: string): BeatPacket | undefined {
  if (!fitsBeatMessage(text)) return;
  let packet: BeatPacket;
  try { packet = JSON.parse(text); } catch { return; }
  if (!packet || packet.v !== version || packet.room !== room ||
      !validId(packet.from) || !validId(packet.epoch) || !Number.isSafeInteger(packet.seq) || packet.seq <= 0 ||
      !Number.isFinite(packet.time) || packet.time < 0 || packet.time > 2 ** 32) return;
  if (packet.kind === 'beat' || packet.kind === 'ping') return packet;
  if ((packet.kind === 'pong' || packet.kind === 'ack') && validId(packet.to) && validId(packet.targetEpoch)) return packet;
}

export interface NetworkBeatRelay {
  /** Borrow an accepted socket. A newer connection for the same ID replaces the old binding. */
  attach(deviceId: string, socket: BeatSocket): () => void;
  /** Release all bindings. The host still owns the sockets. */
  dispose(): void;
}

/** One room per relay. The host authenticates devices before assigning IDs.
 * Beats and probes fan out. Each timing reply travels to its recipient only. */
export function createNetworkBeatRelay({room, leaderId}: {room: string; leaderId: string}): NetworkBeatRelay {
  if (!validId(room) || !validId(leaderId)) throw new TypeError('Invalid beat room or leader ID.');
  const peers = new Map<string, {socket: BeatSocket; detach(): void}>();
  let disposed = false;
  function send(id: string, text: string) {
    const peer = peers.get(id);
    if (!peer || peer.socket.readyState !== 1 || (peer.socket.bufferedAmount ?? 0) > 16384) return;
    try { peer.socket.send(text); }
    catch { peer.detach(); }
  }
  return {
    attach(id, socket) {
      if (disposed || !validId(id) || socket.readyState !== 1) throw new Error('Expected an open beat relay and socket with a valid ID.');
      peers.get(id)?.detach();
      const receive = (event: Event) => {
        if (peers.get(id)?.detach !== detach) return;
        const text = (event as MessageEvent<string>).data;
        const packet = readPacket(text, room);
        if (!packet || packet.from !== id) return;
        if (id !== leaderId) {
          if (packet.kind === 'pong' && packet.to === leaderId) send(leaderId, text);
        } else if (packet.kind === 'ack' && packet.to !== id) send(packet.to, text);
        else if (packet.kind === 'beat' || packet.kind === 'ping') {
          // Echo the probe so the leader can detect a silent half-open
          // connection even when the room has no followers.
          for (const key of peers.keys()) if (key !== leaderId || packet.kind === 'ping') send(key, text);
        }
      };
      function detach() {
        if (peers.get(id)?.detach !== detach) return;
        peers.delete(id);
        socket.removeEventListener('message', receive);
        socket.removeEventListener('close', detach);
        socket.removeEventListener('error', detach);
      }
      peers.set(id, {socket, detach});
      socket.addEventListener('message', receive);
      socket.addEventListener('close', detach);
      socket.addEventListener('error', detach);
      return detach;
    },
    dispose() {
      disposed = true;
      for (const peer of peers.values()) peer.detach();
    },
  };
}
