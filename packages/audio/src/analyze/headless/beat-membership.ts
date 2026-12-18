import {electionVersion, leaseMs, type ElectionJoin} from './beat-election';
import {validId} from './beat-connection';
import type {PeerStamp} from './beat-peers';
import {elapsedMs, type VoterBinding} from './beat-quorum';

/** Lease time is monotonic wall time. It must keep advancing during an
 * AudioContext suspension and never participates in musical phase. */
export function createBeatMembership(
  room: string, deviceId: string, priority: number,
  eligible: () => boolean, send: (text: string) => void, reconnect: () => void,
  adopt: (leaderId: string | undefined, term: number) => void,
  binding?: VoterBinding,
) {
  let epoch = '', seq = 0, echo = 0, term = 0, confirmed = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const pending = new Map<number, PeerStamp>();
  let authority: {leader: string; sent: PeerStamp; duration: number} | undefined;
  const connected = () => !!epoch && performance.now() - confirmed < leaseMs;
  const valid = () => connected() && (!binding || (!!authority && elapsedMs(authority.sent) < authority.duration));

  function renew() {
    if (!epoch) return;
    if (!connected()) return reconnect();
    if (authority && !valid()) {
      authority = undefined;
      adopt(undefined, term);
      if (!epoch) return;
    }
    const join: ElectionJoin = {
      v: electionVersion, kind: 'join', room, from: deviceId, epoch, seq: ++seq,
      priority, eligible: eligible(), echo, consensus: binding,
    };
    if (binding) {
      pending.set(seq, {time: performance.now(), wall: Date.now()});
      if (pending.size > 8) pending.delete(pending.keys().next().value!);
    }
    send(JSON.stringify(join));
  }

  function stop() {
    clearInterval(timer);
    pending.clear();
    authority = undefined;
    epoch = '';
  }

  return {
    start(id: string) {
      stop();
      epoch = id;
      confirmed = performance.now();
      term = echo = seq = 0;
      timer = setInterval(renew, binding ? 200 : 400);
      renew();
    },
    valid, renew, stop,
    receive(text: string) {
      if (!connected()) return;
      let message;
      try { message = JSON.parse(text); } catch { return; }
      if (!message || message.v !== electionVersion || message.kind !== 'authority' ||
          message.room !== room || message.to !== deviceId || message.epoch !== epoch ||
          !Number.isSafeInteger(message.seq) || message.seq < 1 || message.seq < echo || message.seq > seq ||
          !Number.isSafeInteger(message.term) || message.term < term ||
          (message.leaderId !== null && !validId(message.leaderId))) return;
      if (binding) {
        const proof = message.consensus, sent = pending.get(message.seq);
        if (!sent || proof?.voter !== binding.voter || proof.roster !== binding.roster ||
            !Number.isFinite(proof.remaining) || proof.remaining < 0 || proof.remaining > 1000 ||
            (message.leaderId && (!validId(proof.instance) || !message.term))) return;
        // Anchor at our join, never at receipt. A delayed or replayed
        // announcement cannot grant time beyond the relay's own proof.
        const duration = proof.remaining * .8;
        const leader = message.leaderId && elapsedMs(sent) < duration &&
          (message.leaderId !== deviceId || proof.instance === binding.instance) ? message.leaderId : undefined;
        const changed = message.term !== term || authority?.leader !== leader || (leader && !valid());
        if (message.seq > echo) {
          confirmed = performance.now();
          echo = message.seq;
        }
        term = message.term;
        authority = leader ? {leader, sent, duration} : undefined;
        if (changed) adopt(leader, term);
        return;
      }
      if (message.consensus !== undefined) return;
      if (message.seq > echo) {
        confirmed = performance.now();
        echo = message.seq;
      }
      // A broadcast can change the authority without acknowledging a new
      // join. Replaying a broadcast cannot extend the local lease.
      if (message.term === term) return;
      term = message.term;
      adopt(message.leaderId ?? undefined, term);
    },
  };
}
