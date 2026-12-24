// The notes of a sequence, and of a timer's messages, in a hosted plug-in while
// commands move the Session. A Web Audio Module keeps what it is told ahead and
// acts on it at its time: it does not let go at a command to the Session, as the
// packages' instruments do, so a key goes down once for a note and comes up once
// after that, or it sounds on, or twice.
import {afterEach, describe, expect, it} from 'vitest';
import {wamPlugin} from '../src/module';
import type {SequenceTrackInit} from '../src/sequence';
import {FakeNode, type FakeContext} from './processor-fakes';
import {endRigs, sessionRig} from './session-rig';

afterEach(endRigs);

interface Scheduled { readonly time: number; readonly data: {readonly bytes: readonly [number, number, number]} }
const box = (id: string, plugin: string, config: object) => ({id, contextId: 'root', plugin: {id: `webmusic.${plugin}`, version: '1.0.0'}, config});
const cord = (kind: string) => ([from, out, to, into]: readonly string[], index: number) => ({id: `${kind}${index}`, kind, from: {moduleId: from, port: out}, to: {moduleId: to, port: into}});
/** Half notes of 0.2 s, one on each half of a bar. */
const halves: SequenceTrackInit = {id: 'lead', kind: 'note', events: Array.from({length: 4}, (_, index) => ({time: index * 960, duration: 192, value: {pitch: 60, velocity: 0.8}}))};

describe.each([['a sequence', false], ['a note maker', true]])('a hosted plug-in played by %s', (_, made) => {
  /** `text` is what the message of bar 2, at 2 s, says to the Session. */
  const played = async (text?: string) => {
    const scheduled: Scheduled[] = [];
    const node = (context: BaseAudioContext) => Object.assign(new FakeNode(context as unknown as FakeContext, 'wam'), {
      getParameterInfo: async () => ({}), getParameterValues: async () => ({}), scheduleEvents: (...events: Scheduled[]) => { scheduled.push(...events); },
    });
    const it = await sessionRig({
      tracks: made ? [] : [halves], metro: {interval: '2n', running: made},
      plugins: [wamPlugin({hostGroup: () => 'group', load: async () => ({createInstance: async (_group, context) => ({audioNode: node(context) as never, descriptor: {hasAudioInput: false, hasMidiInput: true}})})})],
      modules: [box('wam', 'wam', {url: '/synth.js'}), box('key', 'message-box', {text: '60 102 200'}), box('maker', 'note-maker', {}),
        ...(text === undefined ? [] : [box('second', 'select', {matches: [2]}), box('say', 'message-box', {text})])],
      connections: [[made ? 'maker' : 'seq', 'notes', 'wam', 'notes']].map(cord('note')).concat([['metro', 'ticks', 'key', 'trigger'], ['key', 'message', 'maker', 'pitch'],
        ...(text === undefined ? [] : [['session', 'bar', 'second', 'in0'], ['second', 'out0', 'say', 'trigger'], ['say', 'message', 'session', 'command']])].map(cord('message'))),
    });
    await it.play();
    return {...it, /** What the plug-in has acted on by now, in the order of time: `on` or `off`, and when. */
      acted: () => scheduled.map(({time, data: {bytes}}) => ({time: time - it.started(), on: bytes[0] === 0x90})).filter(({time}) => time <= it.now()).sort((a, b) => a.time - b.time)
        .map(({time, on}) => `${on ? 'on' : 'off'}@${Math.round(time * 1000) / 1000}`)};
  };
  const before = ['on@0', 'off@0.2', 'on@1', 'off@1.2'];

  it('has no key down after the bar whose message pauses the Session, and plays its note when playback goes on', async () => {
    const it = await played('pause');
    await it.run(5);
    const acted = it.acted();
    // One that it was told of goes down and up again at once.
    expect([acted.slice(0, 4), acted.slice(4)]).toEqual([before, ['on@2', 'off@2']]);
    await it.session.play();
    const start = it.session.scheduling.snapshot.originTime - it.started();
    await it.run(start + 0.5);
    expect(it.acted().slice(6)).toEqual([`on@${Math.round(start * 1000) / 1000}`, `off@${Math.round((start + 0.2) * 1000) / 1000}`]);
    expect(it.errors).toEqual([]);
  });

  it.each([['rate 1.25'], ['loop 0 8'], ['tempo 121']])('strikes the note on a bar once whose message says %s', async text => {
    const it = await played(text);
    await it.run(2.5);
    expect(it.acted().slice(0, 5)).toEqual([...before, 'on@2']);
    expect(it.acted().slice(5)).toEqual([expect.stringMatching(/^off@2\.(1|2)/)]);
    expect(it.errors).toEqual([]);
  });

  it.each([['loop 0 8', 2.015], ['rate 1.01', 2.015], ['tempo 119', 2.015], ['loop 0 8', 1.97], ['rate 1.01', 1.97], ['tempo 119', 1.97]])('strikes a note once when somebody says %s at %f s, just after it or just before', async (text, at) => {
    const it = await played();
    await it.run(at);
    await it.send('session', text);
    await it.run(2.5);
    expect(it.acted().slice(0, 5)).toEqual([...before, 'on@2']);
    expect(it.acted().slice(5)).toEqual([expect.stringMatching(/^off@2\.(19|2)/)]);
  });

  it.each([['tempo 119'], ['rate 1.01'], ['rate 0.99']])('strikes the first note of a loop\'s pass once where somebody says %s just before the jump, and again', async text => {
    const it = await played();
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    for (const at of [1.955, 1.97, 1.985]) { await it.run(at); await it.send('session', text); }
    await it.run(2.5);
    expect(it.acted().slice(0, 5)).toEqual([...before, expect.stringMatching(/^on@(1\.99|2)/)]);
    expect(it.acted().slice(5)).toEqual([expect.stringMatching(/^off@2\.(19|2)/)]);
  });
});
