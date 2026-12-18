import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createNetworkBeatSync, type NetworkBeatOptions} from '../../src/analyze/headless';

class Echo extends EventTarget {
  readyState = 1;
  beats: string[] = [];
  silent = false;
  send(text: string) {
    const packet = JSON.parse(text);
    if (packet.kind === 'beat') this.beats.push(text);
    if (!this.silent && packet.kind === 'ping') this.dispatchEvent(new MessageEvent('message', {data: text}));
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

function settings() {
  const context = Object.assign(new EventTarget(), {state: 'running'});
  return {room: 'session', deviceId: 'piano', role: 'leader' as const,
    context: Object.defineProperty(context, 'currentTime', {get: () => Date.now() / 1000}) as AudioContext};
}

const silence = {seconds: 0, status: 'listening' as const, bpm: 0, confidence: 0};

describe('redundant fixed beat links', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('validates the entire list before opening any sockets and snapshots its order', () => {
    const socket = new Echo();
    const create = vi.fn(() => socket);
    for (const endpoint of [[], [create, create], [create, 'https://example.org'], ['ws://HOST:80', 'ws://host/']]) {
      expect(() => createNetworkBeatSync({...settings(), endpoint})).toThrow();
    }
    const targets = [create];
    const sync = createNetworkBeatSync({...settings(), endpoint: targets});
    targets.length = 0;
    expect(create).not.toHaveBeenCalled();
    sync.start();
    expect(sync.stats.relayIndex).toBe(0);
    expect(sync.stats.relaySwitches).toBe(0);
    sync.dispose();
    expect(socket.readyState).toBe(3);
  });

  it('replicates the source even on standby and tolerates a failed socket factory on reconnect', () => {
    const primary = new Echo(), secondary = new Echo();
    const unavailable = new Error('primary isolated');
    const onError = vi.fn();
    const source = createNetworkBeatSync({...settings(), onError, endpoint: [
      () => { if (primary.readyState !== 1) throw unavailable; return primary; }, () => secondary,
    ]});
    source.start();
    source.start();
    expect(source.stats.relayIndex).toBe(0);
    expect(source.publish(silence)).toBe(true);
    expect(primary.beats).toHaveLength(1);
    expect(secondary.beats).toHaveLength(1);
    primary.close();
    expect(source.stats.relayIndex).toBe(1);
    vi.advanceTimersByTime(2000);
    expect(onError).toHaveBeenCalledWith(unavailable);
    expect(source.stats.relaySwitches).toBe(1);
    expect(source.state).toBe('ready');
    expect(source.isLeader).toBe(true);
    expect(source.publish({...silence, seconds: 2})).toBe(true);
    expect(secondary.beats).toHaveLength(2);
    source.dispose();
    source.dispose();
    expect(secondary.readyState).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('requires a fresh echo on a fixed leader and waits for stable recovery before returning', () => {
    const primary = new Echo(), secondary = new Echo();
    primary.silent = true;
    const settingsWithRelays: NetworkBeatOptions = {...settings(), endpoint: [() => primary, () => secondary]};
    const sender = createNetworkBeatSync(settingsWithRelays);
    sender.start();
    vi.advanceTimersByTime(400);
    expect(sender.stats.relayIndex).toBe(1);
    primary.silent = false;
    vi.advanceTimersByTime(1000);
    expect(sender.stats.relayIndex).toBe(1);
    vi.advanceTimersByTime(1800);
    expect(sender.stats.relayIndex).toBe(0);
    primary.silent = true;
    vi.advanceTimersByTime(1950);
    expect(sender.stats.relayIndex).toBe(1);
    expect(sender.publish(silence)).toBe(true);
    expect(primary.beats).toHaveLength(0);
    expect(secondary.beats).toHaveLength(1);
    sender.dispose();
  });

  it('allows reentrant disposal from relay selection without starting the next socket', () => {
    const first = new Echo(), second = vi.fn(() => new Echo());
    const sender = createNetworkBeatSync({...settings(), endpoint: [() => first, second],
      onRelayChange(index) { if (index === 0) sender.dispose(); }});
    sender.start();
    expect(sender.state).toBe('disposed');
    expect(sender.stats.relayIndex).toBeUndefined();
    expect(first.readyState).toBe(3);
    expect(second).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the remaining third site without restarting the publisher or a fresh retry loop', () => {
    const sites = [new Echo(), new Echo(), new Echo()];
    const changes: (number | undefined)[] = [];
    const sender = createNetworkBeatSync({...settings(), endpoint: sites.map(site => () => site),
      onRelayChange: index => changes.push(index)});
    sender.start();
    sites[0].close();
    sites[1].close();
    expect(sender.stats.relaySwitches).toBe(2);
    expect(sender.publish(silence)).toBe(true);
    expect(sites[2].beats).toHaveLength(1);
    sites[2].close();
    expect(sender.isLeader).toBe(false);
    expect(changes).toEqual([0, 1, 2, undefined]);
    sender.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
