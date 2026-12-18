import {validId} from './beat-connection';
import {createBeatPeers, type PeerStamp} from './beat-peers';

/** One exclusive, persistent slot per room, configuration and voter. */
export interface BeatConsensusOptions {
  id: string;
  voters: readonly string[];
  store: {
    /** Largest term ever promised by this voter, or zero on first use. */
    load(): number;
    /** Durably record the promise before returning. Throw on failure. */
    save(term: number): void;
  };
  onError?(error: Error): void;
}

export interface VoterBinding {voter: string; roster: string; instance: string}
export interface Candidate {id: string; instance: string; priority: number}
interface Ballot {id: string; instance: string; term: number}
interface View {
  high: number;
  candidates: (Candidate & {backed: boolean})[];
  vote?: Ballot & {remaining: number};
}
interface Sample {sent: PeerStamp; view: View}

const pollMs = 150, freshMs = 650, lockMs = 1800;
const validTerm = (n: number) => Number.isSafeInteger(n) && n >= 0;
const same = (a: Ballot, b: Ballot) => a.term === b.term && a.instance === b.instance && a.id === b.id;
const key = (candidate: Candidate) => JSON.stringify([candidate.id, candidate.instance, candidate.priority]);
const stamp = (): PeerStamp => ({time: performance.now(), wall: Date.now()});

// Voters hold their locks in monotonic time. Consumers also expire on a
// wall-time jump (e.g. a sleeping host whose performance clock stopped).
export const elapsedMs = (sent: PeerStamp) => Math.max(performance.now() - sent.time, Date.now() - sent.wall);

export function rosterKey(voters: readonly string[]) {
  if (!Array.isArray(voters) || voters.length < 2 || voters.length > 31 ||
      !Array.from(voters).every(validId) || new Set(voters).size !== voters.length) {
    throw new TypeError('Consensus requires 2–31 distinct voter IDs.');
  }
  return JSON.stringify([...voters].sort());
}

function validView(data: unknown): data is View {
  if (!data || typeof data !== 'object') return false;
  const {high, candidates, vote} = data as View;
  if (!validTerm(high) || !Array.isArray(candidates)) return false;
  const ids = new Set<string>();
  for (const c of candidates) {
    if (!c || !validId(c.id) || !validId(c.instance) || ids.has(c.id) || typeof c.backed !== 'boolean' ||
        !Number.isInteger(c.priority) || c.priority < -32768 || c.priority > 32767) return false;
    ids.add(c.id);
  }
  return vote === undefined || (!!vote && validId(vote.id) && validId(vote.instance) &&
    vote.term === high && high > 0 && Number.isFinite(vote.remaining) && vote.remaining > 0 && vote.remaining <= lockMs);
}

// A void-returning callback in TypeScript can still be an async function.
// A cache updated before an awaited flush is not a durable promise.
function synchronous(value: unknown) {
  if (value && typeof (value as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(value).catch(() => {});
    throw new TypeError('Consensus term storage must be synchronous.');
  }
}

// Each view is an authenticated, first-hand observation of ONE voter.
// No relay forwards a peer's vote or counts a repeated packet twice.
export function createBeatQuorum(room: string, options: BeatConsensusOptions, candidates: () => Candidate[], changed: () => void) {
  const {id, store, onError} = options;
  const roster = rosterKey(options.voters);
  const voters = [...options.voters], required = Math.floor(voters.length / 2) + 1;
  if (!voters.includes(id) || typeof store?.load !== 'function' || typeof store.save !== 'function') {
    throw new TypeError('Expected a configured voter and a synchronous term store.');
  }
  let high = store.load();
  synchronous(high);
  if (!validTerm(high)) throw new TypeError('Invalid stored consensus term.');
  // A restarted voter knows its promise but has lost its monotonic origin.
  // Wait out even the longest pre-crash grant before voting again.
  const recoverAt = performance.now() + (high > 0 ? 2200 : 0);
  let lock: (Ballot & {until: number}) | undefined;
  let authority: (Ballot & {issued: PeerStamp; duration: number}) | undefined;
  let failed = false, disposed = false;
  const samples = new Map<string, Sample>();
  const peers = createBeatPeers(room, id, voters, roster, snapshot,
    (peer, data, sent) => { if (validView(data)) samples.set(peer, {view: data, sent}); },
    peer => samples.delete(peer));

  const fresh = () => [...samples.values()].filter(s => elapsedMs(s.sent) <= freshMs);

  function snapshot(): View {
    // Keep answering polls during discovery. Until this voter can also
    // reach a majority it cannot endorse candidates or grant a ballot.
    if (failed || disposed) return {high: 0, candidates: []};
    const observations = fresh();
    if (performance.now() < recoverAt || observations.length + 1 < required) return {high, candidates: []};
    // Separate visibility from willingness to vote. A hub can see a
    // high-priority candidate on several spokes which cannot reach each
    // other. That candidate must not starve a connected majority.
    const visibility = new Map<string, number>();
    for (const {view} of observations) {
      for (const c of view.candidates) visibility.set(key(c), (visibility.get(key(c)) ?? 0) + 1);
    }
    const members = candidates().map(c => ({...c, backed: (visibility.get(key(c)) ?? 0) + 1 >= required}));
    const grant = lock;
    const remaining = grant ? grant.until - performance.now() : 0;
    const vote = grant && remaining > 0 && members.some(c => c.id === grant.id && c.instance === grant.instance)
      ? {id: grant.id, instance: grant.instance, term: grant.term, remaining} : undefined;
    return {high, candidates: members, vote};
  }

  function promise(candidate: Candidate, term: number) {
    if (term <= high || !validTerm(term)) return;
    try {
      synchronous(store.save(term));
      const saved = store.load();
      synchronous(saved);
      if (saved !== term) throw new Error('Consensus promise was not stored synchronously.');
    } catch (error) {
      failed = true;
      authority = undefined;
      onError?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    high = term;
    if (!disposed) lock = {id: candidate.id, instance: candidate.instance, term, until: performance.now() + lockMs};
  }

  function decide() {
    const now = stamp();
    if (failed || disposed || now.time < recoverAt) return;
    if (lock && lock.until <= now.time) lock = undefined;
    const local = snapshot();
    const views = [{sent: now, view: local}, ...fresh()];
    if (views.length < required) return;

    const support = new Map<string, number>();
    const votes = new Map<string, {ballot: Ballot; limits: number[]}>();
    let highest = high;
    for (const {sent, view} of views) {
      highest = Math.max(highest, view.high);
      for (const c of view.candidates) if (c.backed) support.set(key(c), (support.get(key(c)) ?? 0) + 1);
      const v = view.vote;
      if (!v) continue;
      // Start at the local poll SEND time. Delayed replies consume lease
      // time. The 20% margin also bounds the effect of oscillator skew.
      const limit = Math.min(v.remaining * .8, 1000) - elapsedMs(sent);
      if (limit <= 0) continue;
      const k = JSON.stringify([v.term, v.id, v.instance]);
      const group = votes.get(k) ?? {ballot: v, limits: []};
      group.limits.push(limit);
      votes.set(k, group);
    }
    for (const {ballot, limits} of votes.values()) {
      if (limits.length < required) continue;
      const owner = local.candidates.find(c => c.id === ballot.id && c.instance === ballot.instance);
      if (!owner) return;
      // Any two strict majorities intersect at a voter which cannot grant
      // another tuple while locked, including across a term change.
      const duration = limits.sort((a, b) => b - a)[required - 1];
      authority = {id: ballot.id, instance: ballot.instance, term: ballot.term, issued: now, duration};
      if (!lock) promise(owner, ballot.term);
      else if (same(lock, ballot)) lock.until = now.time + lockMs;
      return;
    }

    // Split votes never renew. With stable connectivity all voters rank
    // the same majority-visible candidates, joining an outstanding ballot
    // where possible. No previously promised term can be reused.
    if (lock || current()) return;
    const best = local.candidates.filter(c => c.backed && (support.get(key(c)) ?? 0) >= required).sort((a, b) =>
      b.priority - a.priority || (a.id < b.id ? -1 : 1))[0];
    if (!best) return;
    const join = [...votes.values()].some(({ballot}) =>
      ballot.term === highest && ballot.id === best.id && ballot.instance === best.instance);
    promise(best, join && highest > high ? highest : highest + 1);
  }

  function current() {
    if (!authority || failed || disposed) return;
    const remaining = authority.duration - elapsedMs(authority.issued);
    if (remaining > 0) return {...authority, remaining};
  }

  const timer = setInterval(() => {
    peers.poll();
    decide();
    if (!disposed) changed();
  }, pollMs);
  return {
    id, roster, current,
    attachRelay: peers.attachRelay,
    dispose() {
      disposed = true;
      clearInterval(timer);
      peers.dispose();
      samples.clear();
    },
  };
}
