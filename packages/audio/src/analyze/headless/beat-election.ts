import {createBeatQuorum, type BeatConsensusOptions, type Candidate, type VoterBinding} from './beat-quorum';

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
  consensus?: VoterBinding;
}

interface Member extends ElectionJoin {
  until: number;
}

export const leaseMs = 1500;
const gatherMs = 150;

/** The relay owns a single, monotonically numbered authority per room.
 * Lease deadlines are local monotonic milliseconds, never audio timestamps. */
export function createBeatElection(room: string, send: (id: string, text: string) => void, retire: (id: string) => void,
                                   consensus?: BeatConsensusOptions) {
  const members = new Map<string, Member>();
  let leader: string | undefined;
  let term = 0;
  let gatherUntil: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quorum = consensus && createBeatQuorum(room, consensus, candidates, reconcile);

  function candidates() {
    const result: Candidate[] = [];
    for (const [id, member] of members) {
      if (member.consensus && member.eligible && member.echo && member.until > performance.now()) {
        result.push({id, priority: member.priority, instance: member.consensus.instance});
      }
    }
    return result;
  }

  function grant() {
    const proof = quorum?.current();
    if (!proof) return;
    const owner = members.get(proof.id);
    if (owner?.eligible && owner.echo && owner.consensus?.instance === proof.instance && owner.until > performance.now()) {
      return proof;
    }
  }

  function notify(member: Member) {
    const {from: to, epoch, seq} = member;
    const proof = grant();
    const consensus = quorum && {voter: quorum.id, roster: quorum.roster, instance: proof?.instance, remaining: proof?.remaining ?? 0};
    send(to, JSON.stringify({v: electionVersion, kind: 'authority', room, to, epoch, seq, term,
      leaderId: (quorum ? proof?.id : leader) ?? null, consensus}));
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
    const proof = grant();
    if (quorum) {
      winner = proof?.id;
    } else if (!leader || !members.get(leader)?.eligible) {
      if (!leader && best) gatherUntil ??= now + gatherMs;
      if (best && gatherUntil !== undefined && now < gatherUntil) {
        next = Math.min(next, gatherUntil);
      } else {
        gatherUntil = undefined;
        winner = best?.from;
      }
    }
    if (next !== Infinity) timer = setTimeout(reconcile, Math.ceil(next - now));
    if (winner === leader && (!proof || proof.term === term)) return;
    leader = winner;
    term = quorum ? proof?.term ?? term : term + 1;
    const revision = term;
    // Let followers accept the new term before a synchronous transport can
    // deliver the first probe. Keep the recipient list stable during sends.
    const recipients = [...members.values()].filter(member => member.from !== winner);
    if (winner) recipients.push(members.get(winner)!);
    for (const member of recipients) {
      // A send may synchronously retire the new leader and elect again.
      if (term !== revision || leader !== winner) break;
      if (members.get(member.from) === member) notify(member);
    }
  }

  return {
    attachRelay: quorum?.attachRelay,
    get leaderId() { return quorum ? grant()?.id : leader; },
    get term() { return term; },
    join(packet: ElectionJoin) {
      if (quorum ? packet.consensus?.voter !== quorum.id || packet.consensus.roster !== quorum.roster :
        packet.consensus !== undefined) return;
      const {from, epoch, seq, echo} = packet;
      const current = members.get(from);
      const now = performance.now();
      if (current && current.until <= now) {
        reconcile();
        return;
      }
      if (current && (epoch !== current.epoch || seq <= current.seq || echo < current.echo ||
          packet.consensus?.instance !== current.consensus?.instance)) return;
      if (echo > (current?.seq ?? 0)) return;
      // Only proof that the peer received a later response renews its
      // lease. A stream of one-way joins or beat messages cannot do it.
      const until = current && echo === current.echo ? current.until : now + leaseMs;
      const member = {...packet, until};
      members.set(from, member);
      const previous = term;
      // Renewal can only move a deadline later. The existing wakeup can
      // rescan then, keeping ordinary heartbeats constant-time per member.
      if (!current || current.eligible !== member.eligible || (quorum && !current.echo && member.echo)) reconcile();
      if (term === previous && members.get(from) === member) notify(member);
    },
    permits(id: string, revision?: number) {
      return revision === term && (!quorum || grant()?.term === revision) &&
        (members.get(id)?.until ?? 0) > performance.now();
    },
    leave(id: string) {
      if (members.delete(id)) reconcile();
    },
    dispose() {
      clearTimeout(timer);
      quorum?.dispose();
      members.clear();
      leader = undefined;
    },
  };
}
