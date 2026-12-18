export const electionVersion = 'webmusic.election.1';

export interface ElectionJoin {
  v: typeof electionVersion;
  kind: 'join';
  room: string;
  from: string;
  epoch: string;
  seq: number;
  priority: number;
  eligible: boolean;
  echo: number;
}

interface Member extends ElectionJoin {
  until: number;
}

export const leaseMs = 1500;
const gatherMs = 150;

/** The relay owns a single, monotonically numbered authority per room.
 * Lease deadlines are local monotonic milliseconds, never audio timestamps. */
export function createBeatElection(room: string, send: (id: string, text: string) => void, retire: (id: string) => void) {
  const members = new Map<string, Member>();
  let leader: string | undefined;
  let term = 0;
  let gatherUntil: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function notify(member: Member) {
    const {from: to, epoch, seq} = member;
    send(to, JSON.stringify({v: electionVersion, kind: 'authority', room, to, epoch, seq, term, leaderId: leader ?? null}));
  }

  function reconcile() {
    clearTimeout(timer);
    const now = performance.now();
    let next = Infinity;
    let best: Member | undefined;
    for (const [id, member] of members) {
      if (member.until <= now) {
        members.delete(id);
        retire(id);
        continue;
      }
      next = Math.min(next, member.until);
      if (!member.eligible) continue;
      if (!best || member.priority > best.priority ||
          (member.priority === best.priority && id < best.from)) best = member;
    }
    // A healthy incumbent keeps the clock, even after a higher-ranked
    // device reconnects. Only a vacant room needs a gathering window.
    let winner = leader;
    if (!leader || !members.get(leader)?.eligible) {
      if (!leader && best) gatherUntil ??= now + gatherMs;
      if (best && gatherUntil !== undefined && now < gatherUntil) {
        next = Math.min(next, gatherUntil);
      } else {
        gatherUntil = undefined;
        winner = best?.from;
      }
    }
    if (next !== Infinity) timer = setTimeout(reconcile, Math.ceil(next - now));
    if (winner === leader) return;
    leader = winner;
    const revision = ++term;
    // Let followers accept the new term before a synchronous transport can
    // deliver the first probe. Keep the recipient list stable during sends.
    const recipients = [...members.values()].filter(member => member.from !== winner);
    if (best) recipients.push(best);
    for (const member of recipients) {
      // A send may synchronously retire the new leader and elect again.
      if (term !== revision) break;
      if (members.get(member.from) === member) notify(member);
    }
  }

  return {
    get leaderId() { return leader; },
    get term() { return term; },
    join(packet: ElectionJoin) {
      const {from, epoch, seq, echo} = packet;
      const current = members.get(from);
      const now = performance.now();
      if (current && current.until <= now) {
        reconcile();
        return;
      }
      if (current && (epoch !== current.epoch || seq <= current.seq || echo < current.echo)) return;
      if (echo > (current?.seq ?? 0)) return;
      // Only proof that the peer received a later response renews its
      // lease. A stream of one-way joins or beat messages cannot do it.
      const until = current && echo === current.echo ? current.until : now + leaseMs;
      const member = {...packet, until};
      members.set(from, member);
      const previous = term;
      // Renewal can only move a deadline later. The existing wakeup can
      // rescan then, keeping ordinary heartbeats constant-time per member.
      if (!current || current.eligible !== member.eligible) reconcile();
      if (term === previous && members.get(from) === member) notify(member);
    },
    permits(id: string, revision?: number) {
      return revision === term && (members.get(id)?.until ?? 0) > performance.now();
    },
    leave(id: string) {
      if (members.delete(id)) reconcile();
    },
    dispose() {
      clearTimeout(timer);
      members.clear();
      leader = undefined;
    },
  };
}
