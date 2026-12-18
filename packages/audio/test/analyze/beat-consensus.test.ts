import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createNetworkBeatRelay, createNetworkBeatSync,
  type MicrophoneTempoTrackerSnapshot, type NetworkBeatSync} from '../../src/analyze/headless';

const voters = ['east', 'north', 'west'] as const;
const room = 'ensemble';

class Socket extends EventTarget {
  readyState = 1;
  peer!: Socket;
  constructor(private connected: () => boolean, private delivered: () => void) { super(); }
  send(data: string) {
    if (!this.connected()) return;
    setTimeout(() => {
      if (this.peer.readyState !== 1 || !this.connected()) return;
      this.peer.dispatchEvent(new MessageEvent('message', {data}));
      this.delivered();
    }, 5);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.peer.close();
    this.dispatchEvent(new Event('close'));
  }
}

function ensemble(equalPriority = false) {
  let partition: 'healthy' | 'minority' | 'replacement' | 'isolated' = 'healthy';
  const durable = voters.map(() => 0);
  const relays = voters.map((id, i) => createNetworkBeatRelay({
    room, election: true, consensus: {id, voters, store: {
      load: () => durable[i],
      save(term) { durable[i] = term; },
    }},
  }));
  const devices: {deviceId: string; sync: NetworkBeatSync}[] = [];
  const peerSockets: Socket[] = [];
  const updates: MicrophoneTempoTrackerSnapshot[] = [];
  const conflicts: {at: number; leaders: string[]; publishers: string[]; holders: number}[] = [];

  // Check transient overlaps after every packet as well as on the source
  // ticks. Record failures outside the EventTarget listener's call stack.
  function checkAuthority(publishers: string[] = []) {
    const leaders = new Set(publishers);
    for (const relay of relays) if (relay.leaderId) leaders.add(relay.leaderId);
    let holders = 0;
    for (const {deviceId, sync} of devices) {
      if (!sync.isLeader) continue;
      holders++;
      leaders.add(deviceId);
    }
    if ((leaders.size > 1 || holders > 1 || publishers.length > 1) && !conflicts.length) {
      conflicts.push({at: Date.now(), leaders: [...leaders], publishers, holders});
    }
  }

  function pair(connected: () => boolean) {
    const a = new Socket(connected, checkAuthority), b = new Socket(connected, checkAuthority);
    a.peer = b;
    b.peer = a;
    return [a, b];
  }

  // The links stay open across partitions. No socket close tells a voter
  // when to relinquish authority or a client when to stop publishing.
  for (let i = 0; i < relays.length; i++) {
    for (let j = i + 1; j < relays.length; j++) {
      const [a, b] = pair(() => partition === 'healthy' || (partition !== 'isolated' && i !== 0));
      relays[i].attachRelay(voters[j], a);
      relays[j].attachRelay(voters[i], b);
      peerSockets.push(a, b);
    }
  }

  function join(deviceId: string, priority: number, origin: number, replacement = false) {
    const canLead = deviceId !== 'speaker';
    const context = Object.defineProperty(Object.assign(new EventTarget(), {state: 'running'}), 'currentTime', {
      get: () => origin + Date.now() / 1000,
    }) as unknown as AudioContext;
    const sync = createNetworkBeatSync({
      role: 'auto', room, deviceId, priority, canLead, context, consensus: voters,
      endpoint: relays.map((relay, i) => () => {
        // During a 1:2 split, each side hears a different candidate. The
        // listener can reach both sides and must follow only the majority.
        const reachable = () => {
          if (!canLead) return true;
          if (partition === 'minority') return (deviceId === 'stage') === (i === 0);
          if (partition === 'replacement') return replacement === (i !== 0);
          return true;
        };
        if (!reachable()) throw new Error('Unreachable relay');
        const [client, server] = pair(reachable);
        relay.attach(deviceId, server);
        return client;
      }),
      outputLatencySeconds: 0,
      onUpdate(frame) { if (!canLead) updates.push(frame); },
    });
    devices.push({deviceId, sync});
    sync.start();
    function publish() {
      const seconds = context.currentTime;
      const nextBeatTime = Math.ceil((seconds + .2) * 2) / 2;
      return sync.publish({seconds, bpm: 120, status: 'tracking', confidence: .9,
        timing: {contextTime: seconds, capturedAt: seconds, bpm: 120, driftPpm: 0,
          inputLatencySeconds: 0, outputLatencySeconds: 0, reportAgeSeconds: 0, nextBeatTime}});
    }
    return {deviceId, sync, publish};
  }

  const stage = join('stage', 20, 100);
  const backup = join('backup', equalPriority ? 20 : 10, 400);
  const speaker = join('speaker', 100, 10);
  const candidates = [stage, backup];
  let publishers: string[] = [];
  const timer = setInterval(() => {
    publishers = candidates.filter(device => device.publish()).map(device => device.deviceId);
    checkAuthority(publishers);
  }, 100);

  function advance(ms: number) {
    vi.advanceTimersByTime(ms);
    checkAuthority();
    expect(conflicts).toEqual([]);
  }

  function expectUnified() {
    const {leaderId, term} = relays[0];
    expect(leaderId).toBeDefined();
    expect(term).toBeGreaterThan(0);
    for (const relay of relays) expect(relay).toMatchObject({leaderId, term});
    for (const {sync} of devices) expect(sync.stats).toMatchObject({leaderId, term});
    expect(publishers).toEqual([leaderId]);
    expect(speaker.sync.isLeader).toBe(false);
    expect(updates.at(-1)?.status).toBe('tracking');
    expect(speaker.sync.stats.holdover).toBe(false);
    return {leaderId, term};
  }

  function stop() {
    clearInterval(timer);
    const count = updates.length;
    for (const {sync} of devices) sync.dispose();
    for (const relay of relays) relay.dispose();
    advance(3000);
    expect(updates).toHaveLength(count);
    expect(peerSockets.every(socket => socket.readyState === 1)).toBe(true);
    for (const socket of peerSockets) socket.close();
    expect(vi.getTimerCount()).toBe(0);
  }

  return {relays, stage, backup, speaker, updates, advance, stop, expectUnified,
    split() { partition = 'minority'; },
    replaceStage() {
      partition = 'replacement';
      const next = join('stage', 20, 700, true);
      candidates.push(next);
      return next;
    },
    isolateAll() { partition = 'isolated'; },
    heal() { partition = 'healthy'; },
  };
}

describe('global beat authority across three relays', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('resolves a priority tie by device ID independently of connection order', () => {
    const band = ensemble(true);
    band.advance(7000);
    expect(band.expectUnified().leaderId).toBe('backup');
    band.stop();
  });

  it('fences the incumbent on the minority side before the majority elects a replacement', () => {
    const band = ensemble();
    band.advance(7000);
    const first = band.expectUnified();
    expect(first.leaderId).toBe('stage');
    band.split();
    band.advance(8000);
    const [minority, a, b] = band.relays;
    expect(minority.leaderId).toBeUndefined();
    expect(band.stage.sync.isLeader).toBe(false);
    band.advance(75);
    expect(band.stage.publish()).toBe(false);
    expect(a.term).toBeGreaterThan(first.term);
    expect(a.leaderId).toBe('backup');
    expect(b).toMatchObject({leaderId: 'backup', term: a.term});
    expect(band.backup.sync.isLeader).toBe(true);
    expect(band.speaker.sync.stats).toMatchObject({leaderId: 'backup', term: a.term, holdover: false});
    // The receiving clock starts at 10 s and the new source at 400 s.
    expect(band.speaker.sync.stats.estimate?.offsetSeconds).toBeCloseTo(-390);
    expect(band.updates.at(-1)?.seconds).toBeGreaterThan(400);
    band.heal();
    band.advance(12000);
    expect(band.expectUnified().term).toBeGreaterThan(first.term);
    band.stop();
  });

  it('stops all publishers without a quorum even with live device sockets and resumes after healing', () => {
    const band = ensemble();
    band.advance(7000);
    band.expectUnified();
    band.isolateAll();
    band.advance(8075);
    for (const relay of band.relays) expect(relay.leaderId).toBeUndefined();
    for (const candidate of [band.stage, band.backup]) {
      expect(candidate.sync.isLeader).toBe(false);
      expect(candidate.publish()).toBe(false);
    }
    expect(band.speaker.sync.stats.holdover).toBe(false);
    expect(band.updates.at(-1)?.status).toBe('lost');
    const count = band.updates.length;
    band.advance(2000);
    expect(band.updates).toHaveLength(count);
    band.heal();
    band.advance(8000);
    band.expectUnified();
    expect(band.updates.length).toBeGreaterThan(count);
    band.stop();
  });

  it('fences a prior clock instance when a reloaded device reuses its ID on the majority', () => {
    const band = ensemble();
    band.advance(7000);
    const first = band.expectUnified();
    expect(first.leaderId).toBe('stage');
    const replacement = band.replaceStage();
    band.advance(8075);
    expect(band.relays[0].leaderId).toBeUndefined();
    expect(band.stage.sync.isLeader).toBe(false);
    expect(band.stage.publish()).toBe(false);
    expect(replacement.sync.isLeader).toBe(true);
    expect(replacement.publish()).toBe(true);
    const {term} = replacement.sync.stats;
    expect(term).toBeGreaterThan(first.term);
    expect(band.speaker.sync.stats).toMatchObject({leaderId: 'stage', term, holdover: false});
    expect(band.speaker.sync.stats.estimate?.offsetSeconds).toBeCloseTo(-690);
    expect(band.updates.at(-1)?.seconds).toBeGreaterThan(700);
    band.stop();
  });
});
