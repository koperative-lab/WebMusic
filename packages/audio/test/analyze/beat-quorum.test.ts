import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createBeatQuorum, type BeatConsensusOptions, type Candidate} from '../../src/analyze/headless/beat-quorum';
import {createBeatMembership} from '../../src/analyze/headless/beat-membership';
import {createNetworkBeatRelay, createNetworkBeatSync} from '../../src/analyze/headless';

class Wire extends EventTarget {
  readyState = 1;
  peer!: Wire;
  constructor(private enabled: (data: string) => boolean) { super(); }
  send(data: string) {
    if (this.enabled(data)) this.peer.dispatchEvent(new MessageEvent('message', {data}));
  }
  close() { this.readyState = 3; }
}

const main = {id: 'piano', instance: 'first', priority: 20};
const backup = {id: 'synth', instance: 'second', priority: 1};

function mesh(size: number, broken?: BeatConsensusOptions['store']) {
  const voters = Array.from({length: size}, (_, i) => 'server' + i);
  const stored = voters.map(() => 0);
  const errors: Error[] = [];
  const members: Candidate[][] = voters.map(() => [main, backup]);
  let groups = voters.map(() => 0);
  const blocked = new Set<string>();
  let noPoll = -1;
  const create = (index: number) => createBeatQuorum('test', {
    id: voters[index], voters, onError(error) { errors.push(error); },
    store: broken && index === 1 ? broken : {
      load: () => stored[index],
      save(term) { expect(term).toBeGreaterThan(stored[index]); stored[index] = term; },
    },
  }, () => members[index], () => {});
  const relays = voters.map((_, i) => create(i));
  function wire(i: number, j: number) {
    const connected = (from: number) => (data: string) =>
      groups[i] === groups[j] && !blocked.has([i, j].sort().join('/')) &&
      (from !== noPoll || JSON.parse(data).kind !== 'poll');
    const a = new Wire(connected(i)), b = new Wire(connected(j));
    a.peer = b;
    b.peer = a;
    relays[i].attachRelay(voters[j], a);
    relays[j].attachRelay(voters[i], b);
  }
  for (let i = 0; i < size; i++) for (let j = 0; j < i; j++) wire(i, j);
  const read = () => relays.map(r => r.current()?.id);
  const trace = new Set<string>();
  function advance(ms: number) {
    for (let i = 0; i < ms; i += 25) {
      vi.advanceTimersByTime(25);
      const live = relays.flatMap(r => {
        const b = r.current();
        return b ? [JSON.stringify([b.id, b.instance, b.term])] : [];
      });
      if (new Set(live).size > 1) trace.add(JSON.stringify(live));
    }
    expect([...trace]).toEqual([]);
    return read();
  }
  return {
    relays, members, advance, errors, stored,
    partition(...keys: number[]) { groups = keys; },
    blockPolls(index: number) { noPoll = index; },
    cut(i: number, j: number) { blocked.add([i, j].sort().join('/')); },
    restart(index: number) {
      relays[index].dispose();
      relays[index] = create(index);
      voters.forEach((_, i) => { if (i !== index) wire(i, index); });
    },
    stop() { for (const relay of relays) relay.dispose(); },
  };
}

describe('durable clock promises', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('waits out a pre-crash promise at the intersection of two different majorities', () => {
    const band = mesh(3);
    band.partition(0, 0, 1);
    expect(band.advance(3000)).toEqual(['piano', 'piano', undefined]);
    const first = band.stored[1];
    expect(first).toBeGreaterThan(0);
    band.partition(0, 1, 1);
    band.members[1] = band.members[2] = [backup];
    band.restart(1);
    expect(band.advance(1800)).toEqual([undefined, undefined, undefined]);
    expect(band.stored[1]).toBe(first);
    expect(band.advance(3400)).toEqual([undefined, 'synth', 'synth']);
    expect(band.stored[1]).toBeGreaterThan(first);
    band.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cannot turn two disjoint pairs into a majority of five or reuse their expired grants', () => {
    const band = mesh(5);
    band.partition(0, 0, 1, 1, 2);
    expect(band.advance(4000)).toEqual(Array(5).fill(undefined));
    band.partition(0, 0, 0, 1, 1);
    expect(band.advance(2500)).toEqual(['piano', 'piano', 'piano', undefined, undefined]);
    const first = band.stored[2];
    band.members[2] = band.members[3] = band.members[4] = [backup];
    band.partition(0, 0, 1, 1, 1);
    expect(band.advance(6000)).toEqual([undefined, undefined, 'synth', 'synth', 'synth']);
    expect(band.stored[2]).toBeGreaterThan(first);
    band.partition(0, 0, 0, 0, 0);
    expect(band.advance(4000)).toEqual(Array(5).fill('synth'));
    band.stop();
  });

  it('requires a strict majority even for four voters', () => {
    const band = mesh(4);
    band.partition(0, 0, 1, 1);
    expect(band.advance(3000)).toEqual(Array(4).fill(undefined));
    band.partition(0, 0, 0, 1);
    expect(band.advance(3000)).toEqual(['piano', 'piano', 'piano', undefined]);
    band.stop();
  });

  it('allows an existing two-site room to fence both partitions on link loss', () => {
    const band = mesh(2);
    expect(band.advance(2400)).toEqual(['piano', 'piano']);
    band.partition(0, 1);
    expect(band.advance(2300)).toEqual([undefined, undefined]);
    band.stop();
  });

  it.each(['throw', 'ignore', 'async'])('fails closed when a store attempts a write in mode %s', mode => {
    let saved = 0;
    const band = mesh(3, {load: () => saved, save(term) {
      if (mode === 'throw') throw new Error('disk offline');
      if (mode === 'async') { saved = term; return Promise.resolve(); }
    }});
    band.partition(0, 0, 1);
    expect(band.advance(4500)).toEqual([undefined, undefined, undefined]);
    expect(band.errors).toHaveLength(1);
    band.stop();
  });

  it('does not let a failed voter block the surviving majority with an unreachable candidate', () => {
    const band = mesh(3, {load: () => 0, save() { throw new Error('offline'); }});
    band.members[1] = [main];
    band.members[2] = [backup];
    expect(band.advance(8000)).toEqual(['synth', undefined, 'synth']);
    expect(band.errors).toHaveLength(1);
    band.stop();
  });

  it('ignores endorsements from a voter which can answer polls but cannot reach a quorum itself', () => {
    const band = mesh(3);
    band.members[1] = [main];
    band.members[2] = [backup];
    band.blockPolls(1);
    expect(band.advance(8000)).toEqual(['synth', undefined, 'synth']);
    band.stop();
  });

  it('chooses a candidate whose supporters can communicate across a partially connected mesh', () => {
    const band = mesh(5);
    // Only voter 0 can see three supporters for piano. Voters 0, 1, 2
    // can all see each other and the lower priority synth.
    band.cut(1, 4);
    band.cut(2, 3);
    band.cut(3, 4);
    band.members[1] = band.members[2] = [backup];
    band.members[3] = band.members[4] = [main];
    expect(band.advance(8000)).toEqual(['synth', 'synth', 'synth', undefined, undefined]);
    band.stop();
  });

  it('requires distinct voters, synchronous storage and one ordered client binding per voter', () => {
    const voters = ['a', 'b', 'c'];
    const base = {id: 'a', voters, store: {load: () => 0, save() {}}};
    for (const consensus of [{...base, id: 'd'}, {...base, voters: ['a', 'b', 'b']},
      {...base, voters: ['a']}, {...base, store: {load: () => -1, save() {}}}]) {
      expect(() => createNetworkBeatRelay({room: 'test', election: true, consensus})).toThrow();
    }
    expect(() => createNetworkBeatSync({room: 'test', deviceId: 'd', context: {} as AudioContext,
      role: 'auto', consensus: voters, endpoint: ['wss://a/', 'wss://b/'], onUpdate() {}})).toThrow();
    const fixed = createNetworkBeatRelay({room: 'test', leaderId: 'device'});
    expect(() => fixed.attachRelay('b', new Wire(() => true))).toThrow();
    fixed.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never extends client authority with a replay, a legacy announcement or a different roster', () => {
    const adopt = vi.fn();
    const binding = {instance: 'sender', voter: 'a', roster: 'abc'};
    const client = createBeatMembership('test', 'device', 1, () => true, () => true, vi.fn(), adopt, binding);
    client.start('epoch');
    const message = {v: 'webmusic.election.1', kind: 'authority', room: 'test', to: 'device',
      epoch: 'epoch', seq: 1, term: 1, leaderId: 'device'};
    const consensus = {...binding, remaining: 800};
    client.receive(JSON.stringify(message));
    client.receive(JSON.stringify({...message, consensus: {...consensus, roster: 'bad'}}));
    expect(client.valid()).toBe(false);
    expect(adopt).not.toHaveBeenCalled();
    const valid = JSON.stringify({...message, consensus});
    client.receive(valid);
    expect(client.valid()).toBe(true);
    vi.advanceTimersByTime(500);
    client.receive(valid);
    vi.advanceTimersByTime(180);
    expect(client.valid()).toBe(false);
    client.receive(valid);
    expect(client.valid()).toBe(false);
    client.stop();
  });
});
