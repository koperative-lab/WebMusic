import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {TransportClock} from '@webmusic/kernel/transport';
import {createNetworkBeatRelay, createNetworkBeatSync, type MicrophoneTempoTrackerSnapshot} from '../../src/analyze/headless';

const room = 'concert';
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

class Wire extends EventTarget {
  readyState = 1;
  peer!: Wire;
  sent: string[] = [];
  deliver!: (text: string) => void;
  send(text: string) {
    this.sent.push(text);
    this.deliver(text);
  }
  receive(text: string) { this.dispatchEvent(new MessageEvent('message', {data: text})); }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
    this.peer.close();
  }
}

function site(delay: number, fixed = false) {
  const relay = createNetworkBeatRelay(fixed ? {room, leaderId: 'main'} : {room, election: true});
  const clients = new Map<string, Wire>(), blocked = new Set<string>();
  const path = {
    relay, silent: false, dropBeats: false, dropAcks: false,
    client: (id: string) => clients.get(id)!,
    disconnect(...ids: string[]) {
      for (const id of ids) {
        blocked.add(id);
        clients.get(id)!.close();
      }
    },
    restore() { blocked.clear(); },
    endpoint: (id: string) => () => {
      if (blocked.has(id)) throw new Error('Unreachable relay');
      const client = new Wire(), server = new Wire();
      client.peer = server;
      server.peer = client;
      for (const wire of [client, server]) {
        wire.deliver = text => {
          const {kind} = JSON.parse(text);
          if (path.silent || (path.dropBeats && kind === 'beat') || (path.dropAcks && kind === 'ack')) return;
          setTimeout(() => wire.peer.receive(text), delay);
        };
      }
      relay.attach(id, server);
      clients.set(id, client);
      return client;
    },
  };
  return path;
}

function rehearsal(reportMs = 100, bpm = 120) {
  const primary = site(5), standby = site(25);
  function join(deviceId: string, origin: number, priority: number, phase = 0) {
    const context = Object.defineProperty(Object.assign(new EventTarget(), {state: 'running'}), 'currentTime', {
      get: () => origin + Date.now() / 1000,
    }) as unknown as AudioContext;
    const player = new TransportClock();
    player.start(0, 4);
    const changes: (number | undefined)[] = [];
    const events: {frame: MicrophoneTempoTrackerSnapshot; held: boolean; path?: number; time: number}[] = [];
    const canLead = deviceId !== 'listener';
    const sync = createNetworkBeatSync({
      role: 'auto', room, deviceId, context, canLead, priority,
      endpoint: [primary.endpoint(deviceId), standby.endpoint(deviceId)],
      outputLatencySeconds: .03, playbackClock: player,
      onRelayChange(index) { changes.push(index); },
      onUpdate(frame) {
        const {relayIndex, holdover} = sync.stats;
        events.push({frame, held: holdover, path: relayIndex, time: context.currentTime});
      },
    });
    sync.start();
    const timer = canLead ? setInterval(() => {
      const seconds = context.currentTime;
      const period = 60 / bpm;
      const nextBeatTime = origin + phase + Math.ceil((seconds - origin - phase + .2) / period) * period;
      sync.publish({
        status: 'tracking', bpm, confidence: .9, seconds, nextBeat: nextBeatTime,
        timing: {contextTime: seconds, capturedAt: seconds, bpm, inputLatencySeconds: 0,
          outputLatencySeconds: 0, driftPpm: 0, reportAgeSeconds: 0, nextBeatTime},
      });
    }, reportMs) : undefined;
    return {sync, events, changes, context, dispose() { clearInterval(timer); sync.dispose(); }};
  }
  const listener = join('listener', 10, 100);
  const main = join('main', 100, 10);
  const backup = join('backup', 400, 5, .08);
  function stop() {
    for (const device of [listener, main, backup]) device.dispose();
    primary.relay.dispose();
    standby.relay.dispose();
  }
  return {primary, standby, listener, main, backup, stop};
}

// Both routes carry copies of one tracker. Only local forecasts can repeat
// that tracker's sample time while its source remains the same.
function expectSingleStream({events}: ReturnType<typeof rehearsal>['listener']) {
  const reports = events.filter(e => !e.held).map(e => e.frame.seconds);
  expect(reports.length).toBeGreaterThan(25);
  expect(reports.every((t, i) => !i || t > reports[i - 1])).toBe(true);
  expect(events.every(e => e.frame.status === 'tracking' && e.frame.timing!.scheduleTime! > e.time)).toBe(true);
}

describe('redundant network beat relays', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('keeps the fixed reference when a follower loses its preferred relay', async () => {
    const primary = site(5, true), standby = site(20, true);
    const endpoints = (id: string) => [primary.endpoint(id), standby.endpoint(id)];
    const context = Object.defineProperty(Object.assign(new EventTarget(), {state: 'running'}), 'currentTime', {
      get: () => Date.now() / 1000,
    }) as unknown as AudioContext;
    const leader = createNetworkBeatSync({context, room, deviceId: 'main', role: 'leader', endpoint: endpoints('main')});
    const updates: MicrophoneTempoTrackerSnapshot[] = [];
    const listener = createNetworkBeatSync({context, room, deviceId: 'speaker', leaderId: 'main', role: 'follower',
      endpoint: endpoints('speaker'), outputLatencySeconds: 0, onUpdate(frame) { updates.push(frame); }});
    leader.start();
    listener.start();
    const publish = () => {
      const seconds = context.currentTime;
      expect(leader.publish({seconds, status: 'tracking', bpm: 120, confidence: .9,
        timing: {bpm: 120, inputLatencySeconds: 0, outputLatencySeconds: 0, driftPpm: 0,
          contextTime: seconds, capturedAt: seconds, reportAgeSeconds: 0, nextBeatTime: seconds + .5}})).toBe(true);
    };
    await tick(1500);
    publish();
    await tick(25);
    primary.disconnect('speaker');
    await tick(475);
    publish();
    await tick(100);
    expect(listener.stats).toMatchObject({relayIndex: 1, leaderId: 'main', term: 0, holdover: false});
    expect(updates.every(frame => frame.status === 'tracking')).toBe(true);
    expect(updates.at(-1)?.timing?.scheduleTime).toBeCloseTo(2.5);
    listener.dispose();
    leader.dispose();
    primary.relay.dispose();
    standby.relay.dispose();
  });

  it('switches to an already measured path without replaying its in-flight copy of the same observation', async () => {
    const {primary, standby, listener, main, stop} = rehearsal();
    const {sync, events, changes} = listener;
    // Cut between the copies arriving at +10 ms and +50 ms.
    await tick(3215);
    expect(sync.stats.relayIndex).toBe(0);
    expect(sync.stats.roundTripSeconds).toBeCloseTo(.02);
    expect(events.at(-1)?.frame.seconds).toBeCloseTo(103.2);
    primary.disconnect('listener', 'backup', 'main');
    expect(sync.stats.relayIndex).toBe(1);
    expect(sync.stats.roundTripSeconds).toBeCloseTo(.1);
    await tick(1000);
    expect(main.sync.isLeader).toBe(true);
    expect(sync.stats.relaySwitches).toBe(1);
    expect(changes).toEqual([0, 1]);
    expectSingleStream(listener);
    const count = events.length;
    stop();
    sync.dispose();
    await tick(10000);
    expect(standby.client('listener').readyState).toBe(3);
    expect(events).toHaveLength(count);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues on a standby when the primary silently stops forwarding traffic', async () => {
    const {primary, listener, stop} = rehearsal();
    await tick(3000);
    primary.silent = true;
    await tick(2100);
    expect(listener.sync.stats.relayIndex).toBe(1);
    expect(listener.sync.state).toBe('ready');
    expect(listener.sync.stats.holdover).toBe(false);
    expect(listener.events.some(e => e.held)).toBe(true);
    expectSingleStream(listener);
    stop();
  });

  it('requires current beat data to trust the preferred path even when its probes still work', async () => {
    const {primary, listener, stop} = rehearsal();
    await tick(3000);
    primary.dropBeats = true;
    await tick(4000);
    expect(listener.sync.stats.relayIndex).toBe(1);
    expect(listener.events.at(-1)?.held).toBe(false);
    primary.dropBeats = false;
    await tick(600);
    expect(listener.sync.stats.relayIndex).toBe(1);
    await tick(3500);
    expect(listener.sync.stats.relayIndex).toBe(0);
    expect(listener.sync.stats.relaySwitches).toBe(2);
    expectSingleStream(listener);
    stop();
  });

  it('returns to a restored primary with a slow source publishing once per beat', async () => {
    const {primary, listener, stop} = rehearsal(1500, 40);
    await tick(3600);
    primary.dropBeats = true;
    await tick(5100);
    expect(listener.sync.stats.relayIndex).toBe(1);
    primary.dropBeats = false;
    await tick(600);
    expect(listener.sync.stats.relayIndex).toBe(1);
    await tick(5200);
    expect(listener.changes).toEqual([0, 1, 0]);
    stop();
  });

  it('converges on the preferred relay even before the first tracker report', async () => {
    const {primary, listener, stop} = rehearsal(60_000);
    await tick(2000);
    primary.disconnect('listener');
    expect(listener.sync.stats.relayIndex).toBe(1);
    primary.restore();
    await tick(3500);
    expect(listener.changes).toEqual([0, 1, 0]);
    expect(listener.events).toHaveLength(0);
    stop();
  });

  it('discards all path fits together when the listener changes its output', async () => {
    const {listener, stop} = rehearsal();
    await tick(3000);
    listener.context.dispatchEvent(new Event('sinkchange'));
    expect(listener.sync.stats.relayIndex).toBeUndefined();
    expect(listener.sync.stats.holdover).toBe(false);
    expect(listener.events.at(-1)?.frame.status).toBe('lost');
    await tick(250);
    expect(listener.sync.stats.estimate).toBeUndefined();
    await tick(1500);
    expect(listener.changes).toEqual([0, undefined, 0]);
    expect(listener.events.at(-1)?.frame.status).toBe('tracking');
    stop();
  });

  it('requires two fresh clock exchanges after an ACK outage despite uninterrupted membership and beat traffic', async () => {
    const {primary, standby, listener, stop} = rehearsal();
    const {sync, events} = listener;
    await tick(3300);
    expect(sync.stats.estimate!.samples).toBeGreaterThan(2);
    primary.dropAcks = standby.dropAcks = true;
    await tick(1700);
    expect(sync.stats.relayIndex).toBeUndefined();
    expect(sync.stats.holdover).toBe(true);
    const count = events.length;
    primary.dropAcks = standby.dropAcks = false;
    // The next probes start at 5.4 and 6.0 seconds. Neither relay may
    // combine its first new measurement with a pre-partition estimate.
    await tick(800);
    expect(sync.stats.relayIndex).toBeUndefined();
    expect(events.length).toBeGreaterThan(count);
    expect(events.slice(count).every(event => event.held)).toBe(true);
    await tick(500);
    expect(sync.state).toBe('ready');
    expect(sync.stats.relayIndex).toBe(0);
    expect(sync.stats.estimate?.samples).toBe(2);
    expect(sync.stats.holdover).toBe(false);
    expect(sync.stats.reconnects).toBe(0);
    expect(events.some(event => event.frame.status === 'lost')).toBe(false);
    stop();
  });

  it('reunifies different leaders and term numbers on the preferred clock after a network partition', async () => {
    const {primary, standby, main, backup, listener, stop} = rehearsal();
    const {sync, events} = listener;
    await tick(3000);
    standby.disconnect('main');
    primary.disconnect('listener', 'backup');
    await tick(3200);
    expect(primary.relay.leaderId).toBe('main');
    expect(standby.relay.leaderId).toBe('backup');
    expect(standby.relay.term).toBeGreaterThan(primary.relay.term);
    expect(backup.sync.isLeader).toBe(true);
    expect(sync.stats.leaderId).toBe('backup');
    expect(sync.stats.estimate?.offsetSeconds).toBeCloseTo(-390);
    expect(events.at(-1)!.frame.timing!.nextBeatTime! % .5).toBeCloseTo(.08);

    const cut = events.length;
    primary.restore();
    standby.restore();
    await tick(1500);
    expect(sync.stats.relayIndex).toBe(1);
    await tick(4500);
    for (const device of [main, backup, listener]) {
      expect(device.sync.stats.relayIndex).toBe(0);
      expect(device.sync.stats.leaderId).toBe('main');
      expect(device.sync.stats.term).toBe(primary.relay.term);
    }
    expect(backup.sync.isLeader).toBe(false);
    expect(sync.stats.estimate?.offsetSeconds).toBeCloseTo(-90);
    expect(sync.stats.reconnects).toBeGreaterThan(0);
    const renewed = events.slice(cut).filter(e => e.path === 0 && !e.held);
    expect(renewed[0].frame.timing!.nextBeatTime! % .5).toBeCloseTo(.08);
    const settled = renewed.at(-1)!.frame.timing!.nextBeatTime!;
    expect(settled * 2).toBeCloseTo(Math.round(settled * 2), 5);
    expect(events.some(e => e.frame.status === 'lost')).toBe(false);
    for (const {frame} of renewed) expect(frame.timing!.nextBeatPosition).toBeCloseTo(frame.timing!.scheduleTime! + 4);
    stop();
  });

  it('withdraws once during total isolation and resumes only from fresh exchanges', async () => {
    const {primary, standby, listener, stop} = rehearsal();
    const {sync, events} = listener;
    await tick(3000);
    const old = primary.client('listener'), replay = [...old.peer.sent];
    primary.disconnect('listener');
    standby.disconnect('listener');
    await tick(2000);
    expect(sync.stats.holdover).toBe(true);
    await tick(3500);
    expect(events.at(-1)?.frame.status).toBe('lost');
    expect(events.filter(e => e.frame.status === 'lost')).toHaveLength(1);
    expect(sync.stats.estimate).toBeUndefined();
    const count = events.length;
    primary.restore();
    await tick(5000);
    const current = primary.client('listener');
    expect(current).not.toBe(old);
    expect(sync.state).toBe('ready');
    expect(sync.stats.relayIndex).toBe(0);
    expect(sync.stats.estimate!.samples).toBeGreaterThanOrEqual(2);
    expect(events.slice(count).every(e => !e.held && e.frame.seconds > 108.5)).toBe(true);
    expect(events.length).toBeGreaterThan(count);
    const delivered = events.length;
    for (const packet of replay) { old.receive(packet); current.receive(packet); }
    expect(events).toHaveLength(delivered);
    expect(sync.state).toBe('ready');
    stop();
  });
});
