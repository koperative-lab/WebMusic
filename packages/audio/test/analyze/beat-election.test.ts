import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createNetworkBeatRelay} from '../../src/analyze/headless/beat-protocol';

const room = 'stage';
const relay = () => createNetworkBeatRelay({room, election: true});

class Member extends EventTarget {
  readyState = 1;
  sent: string[] = [];
  close = vi.fn(() => this.dispatchEvent(new Event('close')));
  send(text: string) { this.sent.push(text); }
  get packets() { return this.sent.map(text => JSON.parse(text)); }
  get authority() { return this.packets.filter(p => p.kind === 'authority').at(-1); }
  receive(packet: unknown) { this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(packet)})); }
  private seq = 0;
  constructor(readonly id: string, roomRelay: ReturnType<typeof relay>, readonly priority = 0) {
    super();
    roomRelay.attach(id, this);
  }
  join(extra = {}) {
    const packet = {v: 'webmusic.election.1', room, kind: 'join', from: this.id, epoch: 'join-' + this.id,
      seq: ++this.seq, priority: this.priority, eligible: true, echo: this.authority?.seq ?? 0, ...extra};
    this.receive(packet);
    return packet;
  }
  beat(extra = {}) {
    this.receive({v: 'webmusic.beat.1', room, kind: 'beat', from: this.id, epoch: 'clock',
      seq: 1, time: 3, term: this.authority?.term, frame: {}, ...extra});
  }
}

describe('automatic beat relay authority', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('gathers simultaneous devices, breaks priority ties by ID and never preempts a healthy leader', () => {
    const hub = relay();
    const b = new Member('b', hub, 5), c = new Member('c', hub, 4), a = new Member('a', hub, 5);
    b.join();
    expect(b.authority).toEqual({v: 'webmusic.election.1', kind: 'authority', room,
      to: 'b', seq: 1, epoch: 'join-b', term: 0, leaderId: null});
    vi.advanceTimersByTime(149);
    c.join(); a.join();
    expect(hub.leaderId).toBeUndefined();
    vi.advanceTimersByTime(1);
    for (const peer of [a, b, c]) {
      expect(peer.authority).toMatchObject({to: peer.id, epoch: 'join-' + peer.id, term: 1, leaderId: 'a'});
    }
    const late = new Member('late', hub, 9);
    late.join();
    expect(late.authority).toMatchObject({term: 1, leaderId: 'a'});
    a.join({eligible: false});
    expect(hub.leaderId).toBe('late');
    expect(hub.term).toBe(2);
    a.join();
    expect(a.authority.leaderId).toBe('late');
    late.close();
    expect(hub.leaderId).toBe('a');
    expect(hub.term).toBe(3);
    hub.dispose(); hub.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(a.close).not.toHaveBeenCalled();
  });

  it('revokes a silent or one-way leader after 1.5 seconds even if it continues sending beat traffic', () => {
    const hub = relay();
    const a = new Member('a', hub), b = new Member('b', hub);
    a.join(); b.join();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(400);
      a.join({echo: 0});
      a.beat();
      b.join();
    }
    vi.setSystemTime(Date.now() + 86_400_000);
    vi.advanceTimersByTime(299);
    expect(hub.leaderId).toBe('a');
    vi.advanceTimersByTime(1);
    expect(hub.leaderId).toBe('b');
    const oldCount = a.sent.length;
    a.join(); a.beat({term: 2});
    expect(a.sent).toHaveLength(oldCount);
    expect(b.authority).toMatchObject({leaderId: 'b', term: 2});
    vi.advanceTimersByTime(1200);
    expect(hub.leaderId).toBeUndefined();
    expect(hub.term).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
    hub.dispose();
  });

  it('fences stale terms, forged identities, malformed joins and replaced bindings', () => {
    const hub = relay();
    const a = new Member('a', hub, 2), b = new Member('b', hub);
    for (const malformed of [{room: 'other'}, {v: 'other'}, {priority: 32768}, {priority: 1.5}, {eligible: 1},
      {echo: 2}, {seq: 0}, {epoch: ''}, {from: 'b'}, {kind: 'authority'}]) a.join(malformed);
    expect(a.sent).toHaveLength(0);
    const first = a.join();
    a.receive(first);
    a.join({epoch: 'other'});
    a.join({echo: first.seq + 1});
    expect(a.sent).toHaveLength(1);
    b.join();
    vi.advanceTimersByTime(150);
    a.beat();
    expect(b.packets.filter(p => p.kind === 'beat')).toHaveLength(1);
    const replacement = new Member('a', hub, 9);
    replacement.join({epoch: 'new'});
    expect(hub.leaderId).toBe('b');
    expect(hub.term).toBe(2);
    a.close(); a.beat({term: 2});
    b.beat({term: 1}); b.beat({term: undefined}); b.beat({from: 'a'});
    replacement.beat();
    expect(replacement.packets.filter(p => p.kind === 'beat')).toHaveLength(0);
    expect(b.packets.filter(p => p.kind === 'beat')).toHaveLength(1);
    b.beat();
    expect(replacement.packets.filter(p => p.kind === 'beat')).toHaveLength(1);
    hub.dispose();
  });

  it('does not elect listeners or let unjoined peers receive clock data', () => {
    const hub = relay();
    const listener = new Member('listener', hub, 99), unjoined = new Member('unjoined', hub);
    listener.join({eligible: false});
    vi.advanceTimersByTime(400);
    expect(hub.term).toBe(0);
    const candidate = new Member('source', hub, -3);
    candidate.join();
    vi.advanceTimersByTime(150);
    candidate.beat();
    expect(unjoined.sent).toHaveLength(0);
    expect(listener.authority.leaderId).toBe('source');
    expect(listener.packets.at(-1).kind).toBe('beat');
    candidate.close();
    expect(listener.authority).toMatchObject({term: 2, leaderId: null});
    hub.dispose();
  });

  it('does not finish a stale announcement or data broadcast after a reentrant election', () => {
    const hub = relay();
    const a = new Member('a', hub), b = new Member('b', hub);
    const c = new Member('c', hub), d = new Member('d', hub);
    for (const peer of [a, b, c, d]) peer.join();
    b.send = text => {
      b.sent.push(text);
      if (JSON.parse(text).term === 1) a.close();
    };
    vi.advanceTimersByTime(150);
    expect(hub.leaderId).toBe('b');
    expect(d.packets.map(packet => packet.term)).toEqual([0, 2]);
    c.send = text => {
      if (JSON.parse(text).kind === 'beat') b.close();
    };
    b.beat();
    expect(hub.leaderId).toBe('c');
    expect(d.packets.map(packet => packet.term)).toEqual([0, 2, 3]);
    expect(d.packets.at(-1).kind).toBe('authority');
    hub.dispose();
  });

  it('notifies a follower before the elected leader sends its first synchronous probe', () => {
    const hub = relay();
    const a = new Member('a', hub), b = new Member('b', hub);
    a.join(); b.join();
    a.send = text => {
      a.sent.push(text);
      if (JSON.parse(text).kind === 'authority') a.beat({kind: 'ping'});
    };
    vi.advanceTimersByTime(150);
    expect(b.packets.map(p => [p.kind, p.term])).toEqual([['authority', 0], ['authority', 1], ['ping', 1]]);
    hub.dispose();
  });

  it('keeps the newest binding when a change listener replaces a device during attach', () => {
    const hub = relay();
    const a = new Member('a', hub), b = new Member('b', hub);
    a.join(); b.join();
    vi.advanceTimersByTime(150);
    let current!: Member;
    b.send = text => {
      b.sent.push(text);
      current = new Member('a', hub);
      current.join({epoch: 'latest'});
    };
    const interrupted = new Member('a', hub);
    interrupted.join({epoch: 'obsolete'});
    b.beat();
    expect(current.packets.at(-1).kind).toBe('beat');
    expect(interrupted.sent).toHaveLength(0);
    hub.dispose();
  });

  it('preserves the fixed room contract without accepting ambiguous room configurations', () => {
    const fixed = createNetworkBeatRelay({room, leaderId: 'piano'});
    expect(fixed.leaderId).toBe('piano');
    expect(fixed.term).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    // @ts-expect-error An elected room cannot also pin a leader.
    expect(() => createNetworkBeatRelay({room, leaderId: 'piano', election: true})).toThrow();
    fixed.dispose();
  });
});
