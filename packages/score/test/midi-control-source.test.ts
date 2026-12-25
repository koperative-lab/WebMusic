import {describe, expect, it, vi} from 'vitest';
import {MessageInputPort, createMusicalTimeSource, formatMessage, type ControlEvent} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {TempoMap, createMusicalTempo, type MusicalTempo, type TempoMapInit} from '@webmusic/kernel/transport';
import {MidiControlSource} from '../src/play/headless';

describe('MidiControlSource', () => {
  it('turns control change, pitch bend and program change into events and messages', () => {
    const previous = () => {};
    const input = {onmidimessage: previous as ((event: {data: Uint8Array | number[]}) => void) | null};
    const source = new MidiControlSource(input);
    const events: ControlEvent[] = [];
    const messages: string[] = [];
    source.onControl(event => events.push(event));
    new MessageInputPort(value => messages.push(formatMessage(value))).connect(source.controls);
    input.onmidimessage!({data: [0xb1, 74, 100]});
    input.onmidimessage!({data: [0xe0, 0, 64]});
    input.onmidimessage!({data: [0xc2, 5]});
    input.onmidimessage!({data: [0x90, 60, 100]});
    expect(events).toEqual([
      {kind: 'cc', controller: 74, value: 100, channel: 1},
      {kind: 'pitchbend', value: 0, channel: 0},
      {kind: 'program', value: 5, channel: 2},
    ]);
    expect(messages).toEqual(['cc 74 100 1', 'bend 0 0', 'program 5 2']);
    expect(source.ports().map(port => port.family)).toEqual(['message']);
    source.dispose();
    expect(input.onmidimessage).toBe(previous);
  });

  it('filters by channel', () => {
    const input = {onmidimessage: null as ((event: {data: Uint8Array | number[]}) => void) | null};
    const source = new MidiControlSource(input, {channel: 3});
    const events: ControlEvent[] = [];
    source.onControl(event => events.push(event));
    input.onmidimessage!({data: [0xb0, 1, 1]});
    input.onmidimessage!({data: [0xb3, 1, 2]});
    expect(events).toEqual([{kind: 'cc', controller: 1, value: 2, channel: 3}]);
    expect(() => new MidiControlSource(input, {channel: 16})).toThrow();
  });
});

import {MidiClockSink, MidiClockSource, MidiMessageSink, MidiNoteSource} from '../src/play/headless';
import {midiBytes, sendSysex} from '../src/play';
import {parseMessage} from '@webmusic/kernel/module';

describe('MIDI completion', () => {
  const input = () => ({onmidimessage: null as ((event: {data: Uint8Array | number[]; timeStamp?: number}) => void) | null});

  it('reports pressure, polyphonic pressure and system exclusive', () => {
    const port = input();
    const source = new MidiControlSource(port);
    const events: ControlEvent[] = [];
    const messages: string[] = [];
    source.onControl(event => events.push(event));
    new MessageInputPort(value => messages.push(formatMessage(value))).connect(source.controls);
    port.onmidimessage!({data: [0xd2, 90]});
    port.onmidimessage!({data: [0xa0, 60, 30]});
    port.onmidimessage!({data: [0xf0, 0x7e, 0x01, 0xf7]});
    expect(events).toEqual([{kind: 'pressure', value: 90, channel: 2}]);
    expect(messages).toEqual(['pressure 90 2', 'polypressure 60 30 0', 'sysex 240 126 1 247']);
  });

  it('detunes MPE notes by their channel bend', () => {
    const port = input();
    const source = new MidiNoteSource(port, {mpe: {bendRange: 48}});
    const heard: unknown[] = [];
    source.notes.subscribe(event => heard.push(event.pitch));
    port.onmidimessage!({data: [0xe3, 0, 80]}); // +2048 of 8192
    port.onmidimessage!({data: [0x93, 60, 100]});
    port.onmidimessage!({data: [0x94, 64, 100]});
    expect(heard).toEqual([{midi: 60, cents: 1200}, {midi: 64}]);
  });

  it('reads clock pulses as a tempo and transport messages', () => {
    const port = input();
    const clock = new MidiClockSource(port, {smoothing: 4});
    const messages: string[] = [];
    new MessageInputPort(value => messages.push(formatMessage(value))).connect(clock.clock);
    port.onmidimessage!({data: [0xfa]});
    // 120 bpm: 24 pulses per 500 ms.
    for (let pulse = 0; pulse < 6; pulse++) port.onmidimessage!({data: [0xf8], timeStamp: pulse * 500 / 24});
    port.onmidimessage!({data: [0xf2, 16, 0]});
    port.onmidimessage!({data: [0xfc]});
    expect(clock.bpm).toBeCloseTo(120, 3);
    expect(messages).toEqual(['start', 'beat 1', 'tempo 120.', 'position 16', 'stop']);
  });

  it('counts no stop between two pulses as a tempo', () => {
    const port = input(), clock = new MidiClockSource(port), beat = 500 / 24;
    const tempos: string[] = [];
    new MessageInputPort(value => { if (value.selector === 'tempo') tempos.push(formatMessage(value)); }).connect(clock.clock);
    /** Pulses from a time on; `length` between them. Gives the time after the last. */
    const pulses = (from: number, count: number, length = beat) => { for (let pulse = 0; pulse < count; pulse++) port.onmidimessage!({data: [0xf8], timeStamp: from + pulse * length}); return from + count * length; };
    let time = pulses(0, 48);
    port.onmidimessage!({data: [0xfc]});
    // Two seconds later it goes on, from there and then from the start: at the tempo it had, from the first beat.
    port.onmidimessage!({data: [0xfb]});
    time = pulses(time + 2000, 48);
    port.onmidimessage!({data: [0xfa]});
    time = pulses(time + 150, 48);
    expect(clock.bpm).toBeCloseTo(120, 3);
    // A cable out for a second, with no word of it.
    time = pulses(time + 1000, 48);
    expect(tempos).toEqual(['tempo 120.']);
    // Another tempo is one, though it is a third of the one before.
    pulses(time, 96, beat * 3);
    expect(clock.bpm).toBeCloseTo(40, 3);
  });

  it.each([
    {name: 'over Stop and Continue', before: [0xfc], after: [0xfb]}, {name: 'over Stop and Start', before: [0xfc], after: [0xfa]},
    {name: 'without a word', before: undefined, after: undefined},
  ])('forgets the pulses before a clock stood still, $name', ({before, after}) => {
    const port = input();
    const clock = new MidiClockSource(port);
    const tempos: string[] = [];
    new MessageInputPort(value => { if (value.selector === 'tempo') tempos.push(formatMessage(value)); }).connect(clock.clock);
    let time = 0;
    const beat = () => { for (let pulse = 0; pulse < 24; pulse++) port.onmidimessage!({data: [0xf8], timeStamp: time += 500 / 24}); };
    port.onmidimessage!({data: [0xfa]});
    beat();
    if (before) port.onmidimessage!({data: before});
    time += 10_000;
    if (after) port.onmidimessage!({data: after});
    beat();
    // 120 bpm all along, and never the ten seconds taken for a beat.
    expect(clock.bpm).toBeCloseTo(120, 3);
    expect(tempos).toEqual(['tempo 120.']);
  });

  it('drives a clock output from a transport', () => {
    vi.useFakeTimers();
    try {
      const sent: number[][] = [];
      let position = 0, playing = false;
      const listeners = new Set<() => void>();
      const sink = new MidiClockSink({send: data => sent.push([...data])}, {tempo: () => ({bpm: 120}), playing: () => playing, position: () => position,
        subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }}, {interval: 5});
      playing = true; listeners.forEach(listener => listener());
      // The start may be a moment ahead: its own pulse is the first, and goes out with it.
      vi.advanceTimersByTime(10);
      expect(sent).toEqual([[0xf2, 0, 0], [0xfa]]);
      position = 0.499; vi.advanceTimersByTime(10);
      expect(sent.filter(bytes => bytes[0] === 0xf8)).toHaveLength(24);
      playing = false; listeners.forEach(listener => listener());
      expect(sent.at(-1)).toEqual([0xfc]);
      sink.dispose();
    } finally { vi.useRealTimers(); }
  });

  /** A clock output on a real Session with a tempo map, looked at every 5 ms; what it sent, as `position`, `start`, `continue`, `stop` and a count of pulses. */
  function clocked(options: TempoMapInit = {}, tempo: Partial<MusicalTempo> = {}) {
    vi.useFakeTimers();
    let now = 0;
    const sent: string[] = [], pulses: number[] = [];
    const session = new SessionTransport(() => now, {driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    const state = {map: new TempoMap(createMusicalTempo({bpm: 120, ...tempo}), options)};
    const source = createMusicalTimeSource(session, () => state.map.tempo, undefined, () => state.map);
    const sink = new MidiClockSink({send: ([status, low = 0, high = 0]) => {
      if (status !== 0xf8) sent.push(status === 0xf2 ? `position ${high << 7 | low}` : ({0xfa: 'start', 0xfb: 'continue', 0xfc: 'stop'} as Record<number, string>)[status!]!);
      else { pulses.push(now); if (Number(sent[sent.length - 1]) >= 0) sent.push(String(Number(sent.pop()) + 1)); else sent.push('1'); }
    }}, source);
    const run = async (seconds: number, by = 0.005) => { for (let step = Math.round(seconds / by); step > 0; step--) { now += by; vi.advanceTimersByTime(by * 1000); await Promise.resolve(); } };
    return {session, source, state, sent, pulses, run, end() { sink.dispose(); session.dispose(); vi.useRealTimers(); }};
  }

  it('sends the clock through every pass of a loop, and says where each begins', async () => {
    const it = clocked();
    // Four quarters: 96 pulses a pass, and none lost or late at the seam.
    await it.session.setLoop({startSeconds: 2, endSeconds: 4});
    await it.session.seek(2);
    await it.session.play();
    await it.run(5.06);
    expect(it.sent).toEqual(['position 16', 'continue', '96', 'stop', 'position 16', 'continue', '96', 'stop', 'position 16', 'continue', expect.stringMatching(/^(48|49)$/)]);
    const gaps = it.pulses.slice(1).map((time, index) => time - it.pulses[index]!);
    expect(Math.min(...gaps)).toBeGreaterThan(0.014);
    expect(Math.max(...gaps)).toBeLessThan(0.027);
    it.end();
  });

  it('goes on in a loop that is shorter than a beat, and begins beside a sixteenth', async () => {
    const it = clocked();
    // From 0.55 s, pulse 26.4, to 0.8 s, pulse 38.4: the device is told sixteenth 4, pulse 24, and brought on from there.
    await it.session.setLoop({startSeconds: 0.55, endSeconds: 0.8});
    await it.session.seek(0.55);
    await it.session.play();
    await it.run(0.06 + 0.7);
    expect(it.sent).toEqual(['position 4', 'continue', '15', 'stop', 'position 4', 'continue', '15', 'stop', 'position 4', 'continue', expect.stringMatching(/^1[23]$/)]);
    it.end();
  });

  it('counts through a tempo map, from the downbeat of bar 1 on', async () => {
    // The downbeat is at 1 s; 120 until 2 s, then 60: two quarters, and one more.
    const it = clocked({anchor: 1, changes: [{at: 2, bpm: 60}]});
    await it.session.play();
    await it.run(1.05);
    expect(it.sent).toEqual(['position 0', 'start']);
    await it.run(2);
    expect(it.sent).toEqual(['position 0', 'start', '72']);
    // A seek to where the device already is says nothing; 3 s is quarter 3. One that goes elsewhere is told, and a pause.
    await it.session.seek(3);
    await it.run(0.05);
    expect(it.sent.slice(3)).toEqual([]);
    await it.session.seek(1.5);
    expect(it.sent.slice(3)).toEqual(['stop', 'position 4', 'continue']);
    await it.session.pause();
    expect(it.sent[it.sent.length - 1]).toBe('stop');
    it.end();
  });

  it('tells the device where the song is when the page has slept', async () => {
    const it = clocked();
    await it.session.play();
    await it.run(0.3);
    await it.run(1.5, 1.5);
    // 1.74 s is pulse 83, in sixteenth 13.
    expect(it.sent.slice(3)).toEqual(['stop', 'position 13', 'continue', '6']);
    it.end();
  });

  it('sends messages as MIDI bytes and checks system exclusive', () => {
    expect(midiBytes(parseMessage('cc 7 100 1'))).toEqual([0xb1, 7, 100]);
    expect(midiBytes(parseMessage('bend 0'))).toEqual([0xe0, 0, 64]);
    expect(midiBytes(parseMessage('program 5 2'))).toEqual([0xc2, 5]);
    expect(midiBytes(parseMessage('note 60'))).toBeUndefined();
    const sent: number[][] = [];
    const sink = new MidiMessageSink({send: data => sent.push([...data])});
    sink.midi.receive(parseMessage('sysex 240 1 2 247'));
    sink.midi.receive(parseMessage('144 60 100'));
    expect(sent).toEqual([[240, 1, 2, 247], [144, 60, 100]]);
    expect(() => sendSysex({send: () => {}}, [240, 200, 247])).toThrow();
  });
});
