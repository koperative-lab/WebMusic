import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createBeatPeers} from '../../src/analyze/headless/beat-peers';

const voters = ['a', 'b', 'c'];

class Wire extends EventTarget {
  readyState = 1;
  bufferedAmount = 0;
  messages: string[] = [];
  peer?: Wire;
  send(text: string) {
    this.messages.push(text);
    this.peer?.deliver(text);
  }
  deliver(data: unknown) { this.dispatchEvent(new MessageEvent('message', {data})); }
  close = vi.fn();
}

function pair() {
  const a = new Wire(), b = new Wire();
  const observe = vi.fn(), forget = vi.fn(), snapshot = vi.fn(() => ({term: 3}));
  const first = createBeatPeers('stage', 'a', voters, 'abc', () => null, observe, forget);
  const second = createBeatPeers('stage', 'b', voters, 'abc', snapshot, vi.fn(), vi.fn());
  const detach = first.attachRelay('b', a);
  second.attachRelay('a', b);
  function reply() {
    first.poll();
    b.deliver(a.messages.at(-1));
    return b.messages.at(-1)!;
  }
  return {a, b, first, second, detach, reply, observe, forget, snapshot};
}

describe('relay peer observations', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1000); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('matches synchronous replies exactly once using both local send clocks', () => {
    const {a, b, first, observe} = pair();
    a.peer = b;
    b.peer = a;
    vi.advanceTimersByTime(80);
    first.poll();
    a.deliver(b.messages[0]);
    expect(observe.mock.calls).toEqual([['b', {term: 3}, {time: 80, wall: 1080}]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows overlap but rejects out-of-order, replayed and evicted polls', () => {
    const {a, reply, observe} = pair();
    const old = reply();
    for (let i = 0; i < 20; i++) reply();
    a.deliver(old);
    expect(observe).not.toHaveBeenCalled();
    const first = reply(), second = reply(), third = reply();
    a.deliver(second);
    a.deliver(first);
    a.deliver(second);
    a.deliver(third);
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it('rejects stale or retrograde readings on either clock, even after a wall clock correction', () => {
    const {a, reply, observe} = pair();
    const time = vi.spyOn(performance, 'now').mockReturnValue(100);
    for (const [mono, wall] of [[700, 1100], [200, 1600], [99, 1001], [101, 999]]) {
      const packet = reply();
      time.mockReturnValue(mono);
      vi.setSystemTime(wall);
      a.deliver(packet);
      time.mockReturnValue(100);
      vi.setSystemTime(1000);
      a.deliver(packet);
    }
    expect(observe).not.toHaveBeenCalled();
  });

  it('checks both directions against the attached peer, room, roster and protocol', () => {
    const {a, b, first, snapshot, observe} = pair();
    first.poll();
    const invalid = [{v: 'webmusic.beat.1'}, {room: 'unknown'}, {roster: 'acb'}, {from: 'c'},
      {to: 'c'}, {kind: 'beat'}, {nonce: ''}, {nonce: 2}];
    for (const changes of invalid) b.deliver(JSON.stringify({...JSON.parse(a.messages[0]), ...changes}));
    expect(snapshot).not.toHaveBeenCalled();
    b.deliver(a.messages[0]);
    const packet = JSON.parse(b.messages[0]);
    for (const changes of [...invalid, {nonce: 'invented'}, {data: '音'.repeat(6000)}]) {
      a.deliver(JSON.stringify({...packet, ...changes}));
    }
    for (const malformed of [null, 'null', '{', {}, new Uint8Array(3)]) a.deliver(malformed);
    expect(observe).not.toHaveBeenCalled();
    a.deliver(b.messages[0]);
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it('fences packets from old bindings and boots, and never closes borrowed sockets', () => {
    const {a, b, reply, first, second, observe, forget, detach} = pair();
    const stale = reply();
    const next = new Wire();
    first.attachRelay('b', next);
    detach();
    first.poll();
    a.deliver(stale);
    next.deliver(stale);
    const freshBoot = pair();
    freshBoot.first.poll();
    freshBoot.a.deliver(stale);
    expect(freshBoot.observe).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
    b.deliver(next.messages[0]);
    next.deliver(b.messages.at(-1));
    expect(observe).toHaveBeenCalledTimes(1);
    first.dispose();
    first.dispose();
    second.dispose();
    first.poll();
    expect(next.messages).toHaveLength(1);
    expect(forget.mock.calls).toEqual([['b'], ['b']]);
    for (const socket of [a, b, next]) expect(socket.close).not.toHaveBeenCalled();
    expect(() => first.attachRelay('b', a)).toThrow();
  });

  it('refuses nonvoters, skips congestion and forgets each failed or closed binding once', () => {
    const {first, a, forget} = pair();
    for (const id of ['a', 'd']) expect(() => first.attachRelay(id, new Wire())).toThrow();
    const c = new Wire();
    c.readyState = 0;
    expect(() => first.attachRelay('c', c)).toThrow();
    c.readyState = 1;
    first.attachRelay('c', c);
    a.bufferedAmount = 20_000;
    first.poll();
    expect(a.messages).toHaveLength(0);
    expect(c.messages).toHaveLength(1);
    c.dispatchEvent(new Event('error'));
    c.dispatchEvent(new Event('close'));
    a.dispatchEvent(new Event('close'));
    first.dispose();
    expect(forget.mock.calls).toEqual([['c'], ['b']]);
  });
});
