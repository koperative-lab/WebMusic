import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {TransportClock} from '@webmusic/kernel/transport';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {createNetworkBeatRelay, createNetworkBeatSync, type MicrophoneTempoTrackerSnapshot,
  type NetworkBeatState} from '../../src/analyze/headless';

class Wire extends EventTarget {
  readyState = 1;
  peer!: Wire;
  delay = 20;
  drop = false;
  sent: string[] = [];
  send(text: string) {
    this.sent.push(text);
    if (!this.drop) setTimeout(() => this.peer.receive(text), this.delay);
  }
  receive(text: string) { this.dispatchEvent(new MessageEvent('message', {data: text})); }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
    this.peer.close();
  }
}

function clock(start: number, skew = 0) {
  return Object.assign(new EventTarget(), {state: 'running', sampleRate: 48000, suspend: vi.fn(),
    getTime: () => start + Date.now() / 1000 * (1 + skew)});
}
function context(source: ReturnType<typeof clock>) {
  return Object.defineProperty(source, 'currentTime', {get: source.getTime}) as unknown as AudioContext;
}

function pulse(now: number, lead = .25): MicrophoneTempoTrackerSnapshot {
  const bpm = 120;
  const grid = new BeatGrid({bpm, beats: [now - 1.25, now - .75, now - .25], downbeats: [now - 1.25]});
  return {
    seconds: now, bpm, confidence: .8, status: 'tracking', grid, nextBeat: now + lead,
    timing: {contextTime: now, capturedAt: now - .01, bpm, contextGrid: grid, driftPpm: 0, reportAgeSeconds: 0,
      inputLatencySeconds: .01, outputLatencySeconds: .18, nextBeatTime: now + lead, scheduleTime: now + lead - .18},
  };
}

const room = 'concert', leaderId = 'stage';
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function setup() {
  const relay = createNetworkBeatRelay({room, leaderId});
  const wires = new Map<string, Wire>();
  const endpoint = (id: string) => () => {
    const client = new Wire(), server = new Wire();
    client.peer = server;
    server.peer = client;
    relay.attach(id, server);
    wires.set(id, client);
    return client;
  };
  const reference = context(clock(100));
  const leader = createNetworkBeatSync({role: 'leader', room, deviceId: leaderId, endpoint: endpoint(leaderId), context: reference});
  function receive(id: string, start = 10, skew = 0) {
    const frames: MicrophoneTempoTrackerSnapshot[] = [];
    const states: NetworkBeatState[] = [];
    const output = clock(start, skew);
    const transport = new TransportClock();
    transport.start(0, 4);
    const sync = createNetworkBeatSync({role: 'follower', room, deviceId: id, leaderId, endpoint: endpoint(id),
      context: context(output), outputLatencySeconds: .03, playbackClock: transport,
      onUpdate: frame => frames.push(frame), onStateChange: state => states.push(state)});
    sync.start();
    return {sync, output, states, frames, wire: () => wires.get(id)!};
  }
  return {relay, leader, reference, receive, endpoint, lead: () => wires.get(leaderId)!,
    send: (lead?: number) => leader.publish(pulse(reference.currentTime, lead))};
}

describe('network beat synchronization', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('waits for fresh exchanges and aligns two outputs with independent origins and skew', async () => {
    const {relay, leader, send, receive} = setup();
    const a = receive('a'), b = receive('b', 40, .00015);
    expect(send()).toBe(false);
    leader.start();
    leader.start();
    send();
    await tick(100);
    expect(a.frames).toHaveLength(0);
    await tick(16000);
    expect(a.sync.state).toBe('ready');
    expect(b.sync.stats.estimate?.driftPpm).toBeCloseTo(150, 0);
    expect(a.sync.stats.roundTripSeconds).toBeCloseTo(.08);
    const at = a.output.getTime(), later = b.output.getTime();
    expect(send()).toBe(true);
    await tick(50);
    const one = a.frames.at(-1)!.timing!;
    expect(one.reportAgeSeconds).toBeCloseTo(.04);
    expect(one.scheduleTime).toBeCloseTo(at + .25 - .03, 5);
    expect(one.nextBeatPosition).toBeCloseTo(at + .25 - .03 + 4, 5);
    expect(one.contextGrid?.downbeats?.[0]).toBeCloseTo(at - 1.25);
    expect(b.frames.at(-1)!.timing!.scheduleTime).toBeCloseTo(later + .25 * 1.00015 - .03, 4);
    a.sync.dispose(); b.sync.dispose(); leader.dispose(); relay.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('measures arrival jitter, advances late predictions on the beat and drops reordered frames', async () => {
    const {leader, lead, send, receive} = setup();
    const {frames, wire, sync} = receive('out');
    leader.start();
    await tick(1400);
    send();
    await tick(100);
    const normal = sync.stats.lookaheadSeconds;
    wire().peer.delay = 70;
    send(.1);
    await tick(95);
    expect(sync.stats.jitterSeconds).toBeGreaterThan(0);
    expect(sync.stats.lookaheadSeconds).toBeGreaterThan(normal);
    const late = frames.at(-1)!.timing!;
    expect(late.nextBeatTime).toBeCloseTo(11.5 + .1 + .5, 5);
    expect(late.scheduleTime! - late.contextTime).toBeGreaterThan(sync.stats.lookaheadSeconds);
    const packet = lead().sent.find(text => text.includes('"tracking"'))!;
    expect(packet).toBeTruthy();
    wire().receive(packet);
    wire().receive('malformed');
    wire().receive(JSON.stringify({...JSON.parse(packet), seq: 200, room: 'other'}));
    expect(frames).toHaveLength(2);
    await tick(1400);
    expect(frames.at(-1)?.status).toBe('lost');
    expect(frames.at(-1)?.timing).toBeUndefined();
    expect(sync.state).toBe('ready');
    sync.dispose(); leader.dispose();
  });

  it('withdraws stale timing on disconnect and rejects replayed traffic from a previous connection', async () => {
    const {leader, lead, send, receive} = setup();
    const {states, frames, wire, sync} = receive('out');
    leader.start();
    await tick(1500);
    send();
    await tick(100);
    const old = wire(), replay = [...old.peer.sent];
    old.close();
    expect(sync.state).toBe('reconnecting');
    expect(sync.stats.estimate).toBeUndefined();
    expect(frames.at(-1)?.timing).toBeUndefined();
    expect(send()).toBe(true);
    await tick(300);
    expect(wire()).not.toBe(old);
    replay.forEach(text => { old.receive(text); wire().receive(text); });
    expect(sync.state).toBe('syncing');
    await tick(1700);
    expect(sync.state).toBe('ready');
    expect(sync.stats.reconnects).toBe(1);
    expect(states.filter(s => s === 'ready')).toHaveLength(2);
    const count = frames.length;
    replay.forEach(text => wire().receive(text));
    expect(frames).toHaveLength(count);
    send();
    await tick(100);
    expect(frames.at(-1)?.timing?.scheduleTime).toBeDefined();
    lead().close();
    await tick(1800);
    expect(sync.state).toBe('ready');
    send();
    await tick(100);
    expect(frames.at(-1)?.timing?.scheduleTime).toBeDefined();
    sync.dispose(); leader.dispose();
  });

  it('handles two missed fast pulses without inventing markers or backdating a deadline', async () => {
    const {leader, receive, reference} = setup();
    const {wire, sync, frames} = receive('out');
    leader.start();
    await tick(1400);
    wire().peer.delay = 120;
    const now = reference.currentTime;
    const grid = new BeatGrid({bpm: 300, beats: [now - .39, now - .19]});
    const frame = pulse(now, .01);
    leader.publish({...frame, bpm: 300, grid, timing: {...frame.timing!, bpm: 300, contextGrid: grid}});
    await tick(150);
    const timing = frames.at(-1)!.timing!;
    expect(timing.nextBeatTime).toBeCloseTo(11.81, 4);
    expect(timing.contextGrid?.beats).toHaveLength(2);
    expect(timing.scheduleTime! - timing.contextTime).toBeGreaterThan(sync.stats.lookaheadSeconds);
    sync.dispose(); leader.dispose();
  });

  it('retires an expired forecast and resists a high-delay burst without moving clock phase', async () => {
    const {leader, receive, send} = setup();
    const {wire, sync, frames} = receive('out');
    leader.start();
    await tick(1400);
    wire().peer.delay = 550;
    send();
    await tick(710);
    expect(frames).toHaveLength(0);
    expect(sync.stats.roundTripSeconds).toBeCloseTo(.08, 6);
    wire().peer.delay = 20;
    send();
    await tick(50);
    expect(frames[0].timing!.nextBeatTime).toBeCloseTo(12.36, 4);
    expect(sync.stats.reconnects).toBe(0);
    sync.dispose(); leader.dispose();
  });

  it('recovers from a silent socket and a suspended audio clock, then cancels all pending retries', async () => {
    const {leader, receive} = setup();
    const {output, sync, wire} = receive('out');
    leader.start();
    await tick(1300);
    const silent = wire();
    silent.peer.drop = true;
    await tick(5500);
    expect(wire()).not.toBe(silent);
    expect(sync.state).toBe('ready');
    output.state = 'suspended';
    output.dispatchEvent(new Event('statechange'));
    expect(sync.stats.estimate).toBeUndefined();
    await tick(4000);
    expect(sync.stats.reconnects).toBe(1);
    output.state = 'running';
    output.dispatchEvent(new Event('statechange'));
    await tick(1700);
    expect(sync.state).toBe('ready');
    wire().close();
    sync.dispose(); sync.dispose(); leader.dispose();
    await tick(16000);
    expect(sync.state).toBe('disposed');
    expect(wire().readyState).toBe(3);
    expect(output.suspend).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recognizes a silent leader connection independently of the number of followers', async () => {
    const {leader, lead} = setup();
    leader.start();
    await tick(4400);
    expect(leader.stats.reconnects).toBe(0);
    const silent = lead();
    silent.drop = true;
    await tick(4200);
    expect(lead()).not.toBe(silent);
    expect(leader.stats.reconnects).toBe(1);
    leader.dispose();
  });

  it('ignores a previous leader session even if a delayed probe and its reply arrive together', async () => {
    const {leader, lead, receive, send} = setup();
    const {wire, sync, frames} = receive('out');
    leader.start();
    await tick(1600);
    send();
    await tick(80);
    const packets = [...wire().peer.sent];
    lead().close();
    await tick(1700);
    expect(sync.state).toBe('ready');
    const offset = sync.stats.estimate!.offsetSeconds;
    packets.forEach(packet => wire().receive(packet));
    expect(sync.state).toBe('ready');
    expect(sync.stats.estimate?.offsetSeconds).toBe(offset);
    send();
    await tick(100);
    expect(frames.at(-1)?.timing?.scheduleTime).toBeDefined();
    sync.dispose(); leader.dispose();
  });

  it('binds message direction and room to the assigned socket, including on replacement', () => {
    const {relay, leader, lead, endpoint} = setup();
    const first = endpoint('A')(), second = endpoint('B')();
    leader.start();
    const sample = lead().sent[0];
    const forged = {...JSON.parse(sample), from: 'A'};
    first.peer.receive(sample);
    first.peer.receive(JSON.stringify(forged));
    lead().peer.receive(JSON.stringify({...JSON.parse(sample), room: 'elsewhere'}));
    expect(second.peer.sent).toHaveLength(0);
    const replaced = endpoint('A')();
    first.close();
    lead().peer.receive(sample);
    expect(first.peer.sent).toHaveLength(0);
    expect(replaced.peer.sent).toEqual([sample]);
    expect(second.peer.sent).toEqual([sample]);
    relay.dispose(); relay.dispose();
    lead().peer.receive(sample);
    expect(second.peer.sent).toHaveLength(1);
    expect(second.readyState).toBe(1);
    expect(() => relay.attach('x', new Wire())).toThrow();
    leader.dispose();
  });

  it('accepts only one role per device and permits disposal from a state callback', () => {
    const endpoint = vi.fn(() => new Wire());
    const options = {room, context: context(clock(0)), endpoint, deviceId: leaderId};
    expect(() => createNetworkBeatSync({...options, role: 'follower', leaderId, onUpdate: vi.fn()})).toThrow();
    expect(() => createNetworkBeatSync({...options, role: 'leader', lookaheadSeconds: -1})).toThrow();
    expect(() => createNetworkBeatRelay({room: '', leaderId})).toThrow();
    const sync = createNetworkBeatSync({...options, role: 'leader',
      onStateChange: state => { if (state === 'connecting') sync.dispose(); }});
    sync.start();
    expect(sync.state).toBe('disposed');
    expect(endpoint).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports a temporarily unavailable playback clock and follows its replacement without reconnecting', async () => {
    const {leader, endpoint, send} = setup();
    const onError = vi.fn(), onUpdate = vi.fn();
    const clockReader = new TransportClock();
    clockReader.start(0, 0);
    const playbackClock = vi.fn(() => clockReader).mockImplementationOnce(() => { throw new Error('Replacing player'); });
    const sync = createNetworkBeatSync({role: 'follower', leaderId, room, deviceId: 'out', context: context(clock(10)),
      endpoint: endpoint('out'), playbackClock, outputLatencySeconds: 0, onUpdate, onError});
    sync.start();
    leader.start();
    await tick(1300);
    send();
    await tick(100);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({message: 'Replacing player'}));
    expect(onUpdate).not.toHaveBeenCalled();
    send();
    await tick(100);
    expect(onUpdate.mock.calls[0][0].timing.nextBeatPosition).toBeCloseTo(11.65);
    expect(sync.stats.reconnects).toBe(0);
    sync.dispose(); leader.dispose();
  });
});

describe('automatic network clock handover', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  function trio() {
    const relay = createNetworkBeatRelay({room, election: true});
    function join(deviceId: string, priority: number, origin: number, phase: number, canLead = true) {
      const source = clock(origin);
      const audio = context(source);
      const playback = new TransportClock();
      playback.start(0, 4);
      const events: {time: number; frame: MicrophoneTempoTrackerSnapshot; held: boolean}[] = [];
      const leaders: (string | undefined)[] = [];
      let wire!: Wire;
      const sync = createNetworkBeatSync({
        role: 'auto', room, deviceId, context: audio, canLead, priority, outputLatencySeconds: .03,
        playbackClock: playback,
        endpoint() {
          const server = new Wire();
          wire = new Wire();
          wire.peer = server;
          server.peer = wire;
          relay.attach(deviceId, server);
          return wire;
        },
        onLeaderChange(id) { leaders.push(id); },
        onUpdate(frame) { events.push({time: audio.currentTime, frame, held: sync.stats.holdover}); },
      });
      sync.start();
      const publish = () => {
        const now = audio.currentTime;
        const ahead = .5 - ((now - origin - phase + .5) % .5);
        return sync.publish(pulse(now, ahead < .08 ? ahead + .5 : ahead));
      };
      const timer = canLead ? setInterval(publish, 100) : undefined;
      function dispose() { clearInterval(timer); sync.dispose(); }
      return {sync, events, leaders, source, wire: () => wire, publish, dispose};
    }
    const audience = join('audience', 100, 10, 0, false);
    const backup = join('backup', 10, 400, .08);
    const main = join('main', 20, 100, 0);
    const stop = () => { audience.dispose(); main.dispose(); backup.dispose(); relay.dispose(); };
    return {relay, main, backup, audience, stop};
  }

  it('keeps local deadlines through a leader loss, converges gradually and ignores a returning former leader', async () => {
    const {relay, main, backup, audience, stop} = trio();
    await tick(2100);
    expect(relay.leaderId).toBe('main');
    expect(main.sync.isLeader).toBe(true);
    expect(backup.sync.isLeader).toBe(false);
    expect(audience.sync.stats.leaderId).toBe('main');
    expect(audience.events.at(-1)?.frame.timing?.nextBeatTime).toBeCloseTo(12.5);
    expect(audience.publish()).toBe(false);
    const past = audience.wire().peer.sent.slice();
    const cut = audience.events.length;
    main.wire().close();
    await tick(300);
    expect(backup.sync.isLeader).toBe(true);
    expect(audience.sync.stats.holdover).toBe(true);
    expect(audience.sync.stats.term).toBe(2);
    expect(audience.events.at(-1)?.frame.timing?.nextBeatTime).toBeCloseTo(12.5);
    await tick(1200);
    const renewed = audience.events.slice(cut).find(event => !event.held)!;
    expect(renewed.frame.timing!.nextBeatTime! * 2).toBeCloseTo(Math.round(renewed.frame.timing!.nextBeatTime! * 2), 4);
    const count = audience.events.length;
    for (const packet of past) audience.wire().receive(packet);
    expect(audience.events).toHaveLength(count);
    await tick(3200);
    expect(main.sync.stats.reconnects).toBe(1);
    expect(relay.leaderId).toBe('backup');
    expect(main.sync.isLeader).toBe(false);
    expect(main.sync.state).toBe('ready');
    expect(audience.leaders).toEqual(['main', 'backup']);
    const frames = audience.events.slice(cut);
    expect(frames.some(e => e.held)).toBe(true);
    expect(frames.every(e => e.frame.status === 'tracking')).toBe(true);
    for (const {time, frame} of frames) {
      const t = frame.timing!;
      expect(t.scheduleTime!).toBeGreaterThan(time);
      expect(t.nextBeatPosition).toBeCloseTo(t.scheduleTime! + 4, 6);
    }
    const last = frames.at(-1)!;
    expect(last.held).toBe(false);
    expect(last.frame.timing!.nextBeatTime! % .5).toBeCloseTo(.08, 4);
    stop();
    await tick(3000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('expires a silent leader lease and stops predicting after all eligible sources disappear', async () => {
    const {relay, main, backup, audience, stop} = trio();
    await tick(2000);
    main.wire().drop = true;
    await tick(1750);
    expect(relay.leaderId).toBe('backup');
    expect(audience.sync.stats.holdover).toBe(true);
    await tick(1600);
    expect(audience.sync.state).toBe('ready');
    expect(audience.events.some(e => e.frame.status === 'lost')).toBe(false);
    main.dispose();
    backup.dispose();
    await tick(5000);
    expect(relay.leaderId).toBeUndefined();
    expect(audience.sync.stats.holdover).toBe(false);
    expect(audience.events.at(-1)?.frame.status).toBe('lost');
    expect(audience.events.at(-1)?.frame.timing).toBeUndefined();
    expect(audience.events.filter(e => e.frame.status === 'lost')).toHaveLength(1);
    expect(audience.sync.stats.reconnects).toBe(0);
    stop();
  });

  it('gives up leadership on suspension and invalidates the local output on a sink change', async () => {
    const {main, audience, backup, stop} = trio();
    await tick(2300);
    main.source.state = 'suspended';
    main.source.dispatchEvent(new Event('statechange'));
    await tick(100);
    expect(backup.sync.isLeader).toBe(true);
    expect(main.sync.isLeader).toBe(false);
    audience.source.dispatchEvent(new Event('sinkchange'));
    expect(audience.sync.stats.holdover).toBe(false);
    expect(audience.events.at(-1)?.frame.timing).toBeUndefined();
    main.source.state = 'running';
    main.source.dispatchEvent(new Event('statechange'));
    await tick(2200);
    expect(main.sync.stats.leaderId).toBe('backup');
    expect(audience.sync.state).toBe('ready');
    expect(audience.events.at(-1)?.frame.timing?.scheduleTime).toBeDefined();
    stop();
  });
});
