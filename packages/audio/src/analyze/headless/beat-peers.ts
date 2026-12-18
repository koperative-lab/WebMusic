import {fitsBeatMessage, incarnation, validId, type BeatSocket} from './beat-connection';

export interface PeerStamp {time: number; wall: number}

interface Binding {
  poll(): void;
  detach(): void;
}

const version = 'webmusic.peers.1';
const maxAgeMs = 600;

/** Each poll establishes a conservative local start for the remote
 * observation. Neither clock value is exchanged between hosts. */
export function createBeatPeers(
  room: string, id: string, voters: readonly string[], roster: string,
  snapshot: () => unknown, observe: (id: string, data: unknown, sent: PeerStamp) => void,
  forget: (id: string) => void,
) {
  const allowed = new Set(voters);
  const bindings = new Map<string, Binding>();
  const boot = incarnation();
  let generation = 0, disposed = false;

  function attachRelay(peerId: string, socket: BeatSocket) {
    if (disposed || id === peerId || !allowed.has(peerId) || socket.readyState !== 1) {
      throw new Error('Expected an open connection to another configured beat relay.');
    }
    bindings.get(peerId)?.detach();
    // A forgetting callback can synchronously dispose or replace this peer.
    if (disposed || bindings.has(peerId)) return () => {};
    const prefix = boot + '/' + ++generation + '/';
    let sequence = 0;
    const pending = new Map<string, PeerStamp>();
    const current = () => bindings.get(peerId)?.detach === detach;

    function detach() {
      if (!current()) return;
      bindings.delete(peerId);
      pending.clear();
      socket.removeEventListener('message', receive);
      socket.removeEventListener('error', detach);
      socket.removeEventListener('close', detach);
      forget(peerId);
    }

    function send(kind: 'poll' | 'reply', nonce: string, data?: unknown) {
      const text = JSON.stringify({v: version, room, roster, from: id, to: peerId, kind, nonce, data});
      if (!current()) return;
      if (socket.readyState !== 1) return detach();
      if (!fitsBeatMessage(text) || (socket.bufferedAmount ?? 0) > 16384) return;
      if (kind === 'poll') {
        // Register before send, including on synchronous test transports.
        pending.set(nonce, {time: performance.now(), wall: Date.now()});
        if (pending.size > 6) pending.delete(pending.keys().next().value!);
      }
      try { socket.send(text); }
      catch { detach(); }
    }

    function receive(event: Event) {
      if (!current()) return;
      if (socket.readyState !== 1) return detach();
      const text: unknown = (event as MessageEvent).data;
      if (!fitsBeatMessage(text)) return;
      let message;
      try { message = JSON.parse(text); } catch { return; }
      if (!message || message.v !== version || message.room !== room || message.roster !== roster ||
          message.from !== peerId || message.to !== id || !validId(message.nonce)) return;
      const {kind, nonce, data} = message;
      if (kind === 'poll') return send('reply', nonce, snapshot());
      if (kind !== 'reply' || data === undefined) return;
      const sent = pending.get(nonce);
      if (!sent) return;
      // Consume this response and all earlier polls before invoking user
      // code, even if one clock jumped and made the reply unusable.
      for (const key of pending.keys()) {
        pending.delete(key);
        if (key === nonce) break;
      }
      const age = performance.now() - sent.time, wallAge = Date.now() - sent.wall;
      if (age >= 0 && age < maxAgeMs && wallAge >= 0 && wallAge < maxAgeMs) observe(peerId, data, sent);
    }

    function poll() { send('poll', prefix + ++sequence); }
    bindings.set(peerId, {poll, detach});
    socket.addEventListener('message', receive);
    socket.addEventListener('error', detach);
    socket.addEventListener('close', detach);
    return detach;
  }

  return {
    attachRelay,
    poll() { for (const peer of [...bindings.values()]) peer.poll(); },
    dispose() {
      disposed = true;
      for (const peer of [...bindings.values()]) peer.detach();
    },
  };
}
