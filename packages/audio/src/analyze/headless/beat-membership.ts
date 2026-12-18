import {electionVersion, leaseMs, type ElectionJoin} from './beat-election';
import {validId} from './beat-protocol';

/** Lease time is monotonic wall time. It must keep advancing during an
 * AudioContext suspension and never participates in musical phase. */
export function createBeatMembership(
  room: string, deviceId: string, priority: number,
  eligible: () => boolean, send: (text: string) => void, reconnect: () => void,
  adopt: (leaderId: string | undefined, term: number) => void,
) {
  let epoch = '', seq = 0, echo = 0, term = 0, confirmed = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const valid = () => !!epoch && performance.now() - confirmed < leaseMs;

  function renew() {
    if (!epoch) return;
    if (!valid()) return reconnect();
    const join: ElectionJoin = {
      v: electionVersion, kind: 'join', room, from: deviceId, epoch, seq: ++seq,
      priority, eligible: eligible(), echo,
    };
    send(JSON.stringify(join));
  }

  function stop() {
    clearInterval(timer);
    epoch = '';
  }

  return {
    start(id: string) {
      stop();
      epoch = id;
      confirmed = performance.now();
      term = echo = seq = 0;
      timer = setInterval(renew, 400);
      renew();
    },
    valid, renew, stop,
    receive(text: string) {
      if (!valid()) return;
      let message;
      try { message = JSON.parse(text); } catch { return; }
      if (!message || message.v !== electionVersion || message.kind !== 'authority' ||
          message.room !== room || message.to !== deviceId || message.epoch !== epoch ||
          !Number.isSafeInteger(message.seq) || message.seq < 1 || message.seq < echo || message.seq > seq ||
          !Number.isSafeInteger(message.term) || message.term < term ||
          (message.leaderId !== null && !validId(message.leaderId))) return;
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
