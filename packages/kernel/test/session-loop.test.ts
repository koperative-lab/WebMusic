// What follows the Session through a loop: a sequence, a timer on a note value
// and the Session's own beats, each played on a real Session and checked in
// every pass, from the first to the tenth, for its exact time.
import {afterEach, describe, expect, it} from 'vitest';
import {NoteInputPort, parseMessage, type Message, type NoteOutputPort} from '../src/module';
import {endRigs, quarters, sessionRig} from './session-rig';

afterEach(endRigs);

const round = (value: number) => Math.round(value * 1000) / 1000;
/** `text@time` for each `[text, place]` of a pass, in the passes from `first` to `last`. */
const passes = (places: readonly (readonly [string, number])[], start: number, period: number, first: number, last: number) =>
  Array.from({length: last - first + 1}, (_, index) => index + first)
    .flatMap(pass => places.map(([text, place]) => `${text}@${round(start + pass * period + place)}`));
const bangs = (...times: number[]) => times.map(time => `bang@${time}`);

describe.each(['ahead', 'due'] as const)('a Session that loops, on a clock that calls %s', clock => {
  it('plays a sequence, a timer and the beats once in each pass, from the first to the tenth', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(19.9);
    // The four quarters inside the loop, and none of the four after its end.
    expect(it.log('fx')).toEqual(passes([['q0', 0], ['q1', 0.5], ['q2', 1], ['q3', 1.5]], 0, 2, 0, 9));
    expect(it.log('ticks')).toEqual(passes([['bang', 0], ['bang', 0.5], ['bang', 1], ['bang', 1.5]], 0, 2, 0, 9));
    expect(it.log('beat')).toEqual(passes([['1', 0], ['2', 0.5], ['3', 1], ['4', 1.5]], 0, 2, 0, 9));
    expect(it.log('bar')).toEqual(passes([['1', 0]], 0, 2, 0, 9));
    expect(it.log('loop')).toEqual(passes([['bang', 2]], 0, 2, 0, 8));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('starts a sequence and a timer in the third pass, on the lines still ahead in it', async () => {
    const it = await sessionRig({clock, sequence: {running: false}, metro: {running: false}});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(5.2);
    await it.send('seq', 'start');
    await it.send('metro', 'bang');
    await it.run(9.9);
    const places = [['q0', 0], ['q1', 0.5], ['q2', 1], ['q3', 1.5]] as const;
    expect(it.log('fx')).toEqual(['q3@5.5', ...passes(places, 6, 2, 0, 1)]);
    expect(it.log('ticks')).toEqual(bangs(5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('starts and stops a sequence at the time of the message that asks for it, which comes a moment ahead', async () => {
    const it = await sessionRig({clock, sequence: {running: false}, tracks: [
      {id: 'fx', kind: 'message', events: [{time: 1890, value: 'long before'}, {time: 1911, value: 'just before'}, {time: 1920, value: 'on'}, {time: 2400, value: 'after'}]},
      {id: 'lead', kind: 'note', events: [{time: 2880, duration: 960, value: {pitch: 60, velocity: 0.8}}]},
    ]});
    await it.play();
    // On from the bar at 2 s, and not from 1.96 s: what comes 31 ms or 9 ms before it is not played.
    await it.run(1.96);
    await it.send('seq', 'start', 2);
    await it.run(3.46);
    expect([it.log('fx'), it.log('notes')]).toEqual([['on@2', 'after@2.5'], ['on 60@3']]);
    // Off at 3.5 s, where the note that sounds is released, and not before.
    await it.send('seq', 'stop', 3.5);
    await it.run(4.5);
    expect(it.log('notes')).toEqual(['off 60@3.5']);
    // Put beyond its end by then, a sequence says so at that time as well.
    await it.send('seq', 'length 2400');
    await it.send('seq', 'start', 4.54);
    await it.run(5);
    expect([it.log('done'), it.work.spun, it.errors]).toEqual([bangs(4.54), false, []]);
  });

  it('goes on from its last tick when a timer is started again, or given another interval, a moment before or after it', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    // 30 ms before the quarter at 1 s in the third pass, which may have been sent ahead, and right on the one after it.
    await it.run(4.97);
    await it.send('metro', 'bang');
    await it.run(5.5);
    await it.send('metro', 'bang');
    await it.run(5.97);
    expect(it.times('ticks').slice(9)).toEqual(clock === 'ahead' ? [4.5, 5, 5.5, 6] : [4.5, 5, 5.5]);
    (it.runtime.getModule('metro')!.ports!().find(port => port.id === 'interval') as unknown as {receive(value: Message): void}).receive(parseMessage('8n'));
    await it.run(6.7);
    expect(it.times('ticks')).toEqual(clock === 'ahead' ? [6.25, 6.5] : [6, 6.25, 6.5]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('ticks on the line that came since the time a late message starts it for', async () => {
    const it = await sessionRig({clock, metro: {running: false}});
    await it.play();
    await it.run(1.96);
    // The page is held over the quarter at 2 s, and over the message that starts the timer before it.
    it.audio.currentTime += 0.06;
    await it.send('metro', 'bang', 1.97);
    await it.run(2.7);
    expect(it.times('ticks')).toEqual([2, 2.5]);
    // Long after it, it goes on from now.
    await it.send('metro', 'stop');
    await it.run(2.9);
    it.audio.currentTime += 0.3;
    await it.send('metro', 'bang', 2.95);
    await it.run(3.7);
    expect([it.times('ticks'), it.errors]).toEqual([[3.5], []]);
  });

  it('follows a loop that is set, moved and cleared while it plays', async () => {
    const it = await sessionRig({clock});
    await it.play();
    await it.run(1.2);
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.run(5.2);
    // In the third pass, at 1.2: from here on the second half of it.
    await it.session.setLoop({startSeconds: 1, endSeconds: 2});
    await it.run(8.2);
    await it.session.setLoop(null);
    await it.run(9.9);
    expect(it.log('fx')).toEqual(['q0@0', 'q1@0.5', 'q2@1', 'q3@1.5', 'q0@2', 'q1@2.5', 'q2@3', 'q3@3.5', 'q0@4', 'q1@4.5', 'q2@5', 'q3@5.5',
      'q2@6', 'q3@6.5', 'q2@7', 'q3@7.5', 'q2@8', 'q3@8.5', 'q4@9', 'q5@9.5']);
    expect(it.times('ticks')).toEqual(Array.from({length: 20}, (_, index) => index / 2));
    expect(it.log('loop')).toEqual(bangs(2, 4, 6, 7, 8));
    expect(it.log('bar')).toEqual(['1@0', '1@2', '1@4', '2@9']);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('goes on through a pause in a later pass, and repeats nothing when it was paused on a line', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(5.2);
    await it.session.pause();
    await it.step(3);
    await it.play();
    // It stood at 1.2 in the third pass: half a second later comes the next jump.
    await it.run(1.05);
    expect(it.log('fx').slice(11)).toEqual(['q3@0.3', 'q0@0.8']);
    expect(it.times('ticks').slice(11)).toEqual([0.3, 0.8]);
    // Again on the line of q1, at the moment it is due.
    await it.run(1.3);
    await it.session.pause();
    expect(it.session.position).toBeCloseTo(0.5, 9);
    await it.step(1);
    await it.play();
    await it.run(0.6);
    expect(it.log('fx').map(text => text.split('@')[0])).toEqual(['q1', 'q2']);
    expect(it.log('ticks')).toHaveLength(2);
    expect(it.log('beat').slice(-2).map(text => text.split('@')[0])).toEqual(['2', '3']);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it.each([2.92, 2.98, 3])('begins a pass when it plays on, where it was paused right at the start of one, told at %f s for 3 s', async now => {
    // One event, one tick and one beat in each pass, all at its start, so that what was sent last lies there as well.
    const it = await sessionRig({clock, tracks: [quarters(1)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 0.5});
    await it.play();
    await it.run(now - 0.005);
    // At 3 s itself, a hair before a clock that calls when due calls for the jump.
    await it.step(0.005 - 1e-9);
    const sent = clock === 'ahead' && now > 2.95;
    await it.session.pause(it.started() + 3);
    expect(it.session.position).toBeCloseTo(0, 6);
    for (const name of ['fx', 'ticks', 'beat']) expect(it.log(name), name).toHaveLength(sent ? 7 : 6);
    await it.step(1);
    await it.play();
    await it.run(0.7);
    expect([it.times('fx'), it.times('ticks'), it.times('beat')]).toEqual([1, 2, 3].map(() => sent ? [0.5] : [0, 0.5]));
  });

  it('begins again with what lies at the place a seek goes to, before, inside and beyond the loop', async () => {
    const it = await sessionRig({clock, tracks: [quarters(12)]});
    await it.session.setLoop({startSeconds: 2, endSeconds: 4});
    await it.play();
    // The way into the loop, then the loop.
    await it.run(6.7);
    expect(it.log('fx')).toEqual(['q0@0', 'q1@0.5', 'q2@1', 'q3@1.5', 'q4@2', 'q5@2.5', 'q6@3', 'q7@3.5', 'q4@4', 'q5@4.5', 'q6@5', 'q7@5.5', 'q4@6', 'q5@6.5']);
    const seek = async (position: number) => { await it.session.seek(position); return round(it.session.scheduling.snapshot.originTime - it.audio.currentTime + it.now()); };
    // Inside it, onto a quarter: that quarter plays again.
    let start = await seek(3);
    await it.run(start + 1.2);
    expect(it.log('fx')).toEqual([`q6@${start}`, `q7@${round(start + 0.5)}`, `q4@${round(start + 1)}`]);
    // Before it.
    start = await seek(1);
    await it.run(start + 3.2);
    expect(it.log('fx')).toEqual([`q2@${start}`, `q3@${round(start + 0.5)}`, `q4@${round(start + 1)}`, `q5@${round(start + 1.5)}`, `q6@${round(start + 2)}`, `q7@${round(start + 2.5)}`, `q4@${round(start + 3)}`]);
    // Beyond its end the Session folds the place into the loop: 5 s is 3 s.
    start = await seek(5);
    expect(it.session.position).toBeCloseTo(3, 9);
    await it.run(start + 0.7);
    expect(it.log('fx')).toEqual([`q6@${start}`, `q7@${round(start + 0.5)}`]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('changes tempo and rate in a later pass', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(5.2);
    // The position stays: at 60 to the quarter the loop holds two of them, and it stands between them.
    await it.send('session', 'tempo 60');
    await it.run(8.2);
    expect(it.log('fx').slice(11)).toEqual(['q0@6', 'q1@7', 'q0@8']);
    expect(it.times('ticks').slice(11)).toEqual([6, 7, 8]);
    expect(it.log('beat').slice(11)).toEqual(['1@6', '2@7', '1@8']);
    // At twice the rate a pass takes a second: from 0.2 in this one it has 0.9 s left.
    await it.session.setRate(2);
    await it.run(11);
    expect(it.log('fx')).toEqual(['q1@8.6', 'q0@9.1', 'q1@9.6', 'q0@10.1', 'q1@10.6']);
    expect(it.times('ticks')).toEqual([8.6, 9.1, 9.6, 10.1, 10.6]);
    expect(it.log('loop').slice(-3)).toEqual(bangs(8, 9.1, 10.1));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('follows a tempo map with a change inside the loop, in every pass', async () => {
    // 120 to 60 at 2 s, two beats a bar, looping from 1 s to 3 s: beats at 1, 1.5 and 2.
    const it = await sessionRig({clock, tempo: {beatsPerBar: 2, changes: [{at: 2, bpm: 60}]}});
    await it.session.setLoop({startSeconds: 1, endSeconds: 3});
    await it.play();
    await it.run(8.9);
    const times = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 5, 5.5, 6, 7, 7.5, 8];
    expect(it.times('ticks')).toEqual(times);
    expect(it.log('fx')).toEqual(['q0@0', 'q1@0.5', ...passes([['q2', 1], ['q3', 1.5], ['q4', 2]], 0, 2, 0, 3)]);
    expect(it.log('beat')).toEqual(times.map((time, index) => `${index < 2 ? index + 1 : (index - 2) % 3 === 1 ? 2 : 1}@${time}`));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it.each([
    // Off the lines at both ends; three quarters of a beat; and one beat.
    ['1.75 s', 0, 1.75, [0, 0.5, 1, 1.5]], ['from 0.3 s to 1.4 s', 0.3, 1.4, [0.5, 1]], ['three quarters of a beat', 0, 0.375, [0]], ['one beat', 0.5, 1, [0.5]],
  ])('keeps its lines where the loop is %s', async (_, start, end, places) => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: start, endSeconds: end});
    await it.session.seek(start);
    await it.play();
    const period = end - start, last = 9;
    await it.run((last + 1) * period - 0.06);
    const inPass = places.map(place => [`q${place * 2}`, place - start] as const);
    expect(it.log('fx')).toEqual(passes(inPass, 0, period, 0, last));
    expect(it.log('ticks')).toEqual(passes(inPass.map(([, place]) => ['bang', place] as const), 0, period, 0, last));
    expect(it.log('loop')).toEqual(passes([['bang', period]], 0, period, 0, last - 1));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it.each([0.02, 0.005, 0.001])('does the work of a loop of %f s, and no more', async period => {
    const it = await sessionRig({clock, cap: 1500});
    await it.session.setLoop({startSeconds: 0, endSeconds: period});
    await it.play();
    await it.run(0.4, 0.02);
    const times = it.exact('fx');
    expect(it.work.spun).toBe(false);
    // Once in each pass, at its exact time: what is on its way is at most the clock's own 50 ms.
    expect(times.length).toBeGreaterThanOrEqual(Math.floor(0.38 / period));
    expect(times.length).toBeLessThanOrEqual(Math.ceil(0.46 / period) + 1);
    times.forEach((time, index) => expect(time).toBeCloseTo(index * period, 6));
    expect(it.exact('ticks')).toHaveLength(times.length);
    expect(it.errors).toEqual([]);
  });

  it('neither freezes nor floods on a loop too short to follow', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 0.0002});
    await it.play();
    await it.run(1, 0.02);
    expect([it.work.spun, it.work.most < 20, it.errors]).toEqual([false, true, []]);
    expect(it.log('fx').length).toBeLessThan(100);
    // And goes on where it can be followed again.
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.session.seek(0);
    const start = it.session.scheduling.snapshot.originTime - it.audio.currentTime + it.now();
    it.log('fx');
    await it.run(start + 2.2);
    expect(it.log('fx')).toEqual(['q0', 'q1', 'q2', 'q3', 'q0'].map((text, index) => `${text}@${round(start + index / 2)}`));
  });

  it.each([1.97, 2.02])('begins each pass of the Session\'s loop with its first event, though its own loop gave that a moment before and the tempo changes, at %f s', async now => {
    // One event on every beat of its own, and a loop that ends 50 ms after a beat.
    const it = await sessionRig({clock, tracks: [quarters(1)], length: 480, sequence: {loop: true}});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2.05});
    await it.play();
    await it.run(now);
    await it.send('session', 'tempo 121');
    await it.run(2.4);
    expect(it.log('fx')).toEqual(['q0@0', 'q0@0.5', 'q0@1', 'q0@1.5', now === 1.97 && clock === 'due' ? 'q0@1.983' : 'q0@2', 'q0@2.05']);
  });

  it('begins the own loop of a sequence anew in each pass of the Session\'s', async () => {
    // Three quarters round and round; the Session loops after four.
    const it = await sessionRig({clock, tracks: [quarters(3)], length: 3 * 480, sequence: {loop: true}});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(7.9);
    expect(it.log('fx')).toEqual(passes([['q0', 0], ['q1', 0.5], ['q2', 1], ['q0', 1.5]], 0, 2, 0, 3));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('plays every turn of a roll, a loop of its own shorter than a twentieth of a second, through another rate and tempo', async () => {
    const it = await sessionRig({clock, tracks: [quarters(1)], length: 36, sequence: {loop: true}});
    await it.play();
    await it.run(1);
    await it.send('session', 'rate 1.01');
    await it.run(1.5);
    await it.send('session', 'tempo 119');
    await it.run(2);
    const times = it.times('fx'), gaps = times.slice(1).map((time, index) => time - times[index]!);
    // 37.5 ms from one to the next, and nowhere twice as long. The slower tempo itself puts the fortieth turn 13 ms later.
    expect([Math.max(...gaps) < 0.06, Math.min(...gaps) > 0.02]).toEqual([true, true]);
  });

  it('ends with the turn that plays when the own loop of a sequence is switched off, at the end of that turn', async () => {
    // A second long, with two quarters; and one with nothing before its second quarter.
    for (const [tracks, off, before, after] of [[[quarters(2)], 2.3, ['q0@0', 'q1@0.5', 'q0@1', 'q1@1.5', 'q0@2'], ['q1@2.5']],
      [[{id: 'fx', kind: 'message', events: [{time: 480, value: 'late'}]}], 2.1, ['late@0.5', 'late@1.5'], ['late@2.5']]] as const) {
      const it = await sessionRig({clock, tracks, length: 960, sequence: {loop: true}});
      await it.play();
      await it.run(off);
      expect(it.log('fx')).toEqual(before);
      await it.send('seq', 'loop 0');
      await it.run(5);
      expect([it.log('fx'), it.log('done')]).toEqual([after, bangs(3)]);
      // On again it goes round where playback is, and off again it ends with that turn.
      await it.send('seq', 'loop 1');
      await it.run(6.1);
      await it.send('seq', 'loop 0');
      await it.run(9);
      expect(it.log('done')).toEqual(bangs(7));
      // Played again from the start, it is there once.
      await it.session.seek(0);
      const start = round(it.session.scheduling.snapshot.originTime - it.audio.currentTime + it.now());
      await it.run(start + 3);
      expect(it.log('done')).toEqual(bangs(round(start + 1)));
      expect([it.work.spun, it.errors]).toEqual([false, []]);
    }
  });

  it('takes the time of the message that switches its own loop: off by a bar, the turn that begins with that bar is the last', async () => {
    const it = await sessionRig({clock, tracks: [quarters(2)], length: 960, sequence: {loop: true}});
    it.port<{subscribe(listener: (value: Message) => void): void}>('session', 'bar').subscribe(({atoms, time}) => { if (atoms[0]!.value === 3) void it.send('seq', 'loop 0', time! - it.started()); });
    await it.play();
    await it.run(1.96);
    // Off and on again for one time, it stays on.
    await it.send('seq', 'loop 0', 1.98);
    await it.send('seq', 'loop 1', 1.98);
    await it.run(3.9);
    expect([it.log('fx').at(-1), it.log('done')]).toEqual(['q1@3.5', []]);
    // Bar 3 begins at 4 s, with the fifth turn.
    await it.run(7);
    expect([it.log('fx'), it.log('done')]).toEqual([['q0@4', 'q1@4.5'], bangs(5)]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('goes on to the end of its last turn after a pause, at another rate or tempo, and with other events', async () => {
    const it = await sessionRig({clock, tracks: [quarters(4)], length: 1920, sequence: {loop: true}});
    await it.play();
    // In the third turn, from 4 to 6: off at 4.2, and paused at 4.7.
    await it.run(4.2);
    await it.send('seq', 'loop 0');
    await it.run(4.7);
    await it.session.pause();
    await it.step(1);
    await it.play();
    // Counted from here on, and twice as fast from 4.9 to 5.02.
    it.log('fx');
    await it.run(0.2);
    await it.session.setRate(2);
    await it.run(0.26);
    expect(it.log('fx')).toEqual(['q2@0.25']);
    await it.session.setRate(1);
    // At half the tempo a turn takes four seconds: at 5.06 it is in the second one, which is the last now.
    await it.run(0.3);
    expect(round(it.session.position)).toBe(5.06);
    await it.send('session', 'tempo 60');
    await it.run(1);
    expect(it.log('fx')).toEqual([]);
    await it.send('seq', 'event fx 1680 more');
    await it.run(9);
    expect([it.log('fx'), it.log('done')]).toEqual([['q2@1.24', 'q3@2.24', 'more@2.74'], bangs(3.24)]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('ends its last turn once in a loop of the Session, also when it is woken late in it, and is not there in the passes after it', async () => {
    for (const late of [false, true]) {
      const it = await sessionRig({clock, tracks: [quarters(4)], length: 1920, sequence: {loop: true}});
      await it.session.setLoop({startSeconds: 2.5, endSeconds: 6});
      await it.play();
      // In the second pass, which begins at 6 in the second turn; the third would go on to 9.5.
      await it.run(6.3);
      it.log('fx');
      await it.send('seq', 'loop 0');
      // Asleep past the third quarter of it, and awake again 0.3 s before the last.
      if (late) { await it.run(6.4); await it.step(0.3); }
      await it.run(14.9);
      expect([it.log('fx'), it.log('done')]).toEqual([late ? ['q3@7'] : ['q2@6.5', 'q3@7'], bangs(7.5)]);
      expect([it.work.spun, it.errors]).toEqual([false, []]);
    }
  });

  it('sends the last event of a turn and the first of the next where a pass begins between them', async () => {
    // Without a length of its own the sequence ends with its last event, where the next turn begins.
    const it = await sessionRig({clock, tracks: [quarters(3)], sequence: {loop: true}});
    await it.session.setLoop({startSeconds: 1, endSeconds: 2.5});
    await it.play();
    await it.run(6.9);
    expect(it.log('fx')).toEqual(['q0@0', 'q1@0.5', ...passes([['q2', 0], ['q0', 0], ['q1', 0.5], ['q2', 1], ['q0', 1]], 1, 1.5, 0, 3)]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('ends a held note at the jump, and says the end of the sequence in each pass that reaches it', async () => {
    const it = await sessionRig({clock, tracks: [{id: 'lead', kind: 'note', events: [
      {time: 0, duration: 240, value: {pitch: 60, velocity: 0.8}}, {time: 1440, duration: 960, value: {pitch: 67, velocity: 0.8}},
    ]}], length: 1680});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(5.9);
    // The second note would sound from 1.5 to 2.5: the jump at 2 releases it.
    expect(it.log('notes')).toEqual(passes([['on 60', 0], ['off 60', 0.25], ['on 67', 1.5], ['off 67', 2]], 0, 2, 0, 2).slice(0, -1));
    expect(it.log('done')).toEqual(bangs(1.75, 3.75, 5.75));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('says the end that an edit puts into the next pass, also a moment before the jump into it', async () => {
    // It ends before the loop begins, and once it is longer, half a second into it.
    const it = await sessionRig({clock, tracks: [quarters(4)], length: 480});
    await it.session.setLoop({startSeconds: 1, endSeconds: 2});
    await it.play();
    await it.run(2.97);
    expect(it.log('done')).toEqual(bangs(0.5));
    await it.send('seq', 'length 1440');
    await it.run(4.9);
    expect([it.log('fx'), it.log('done')]).toEqual([['q0@0', 'q2@3', 'q2@4'], bangs(3.5, 4.5)]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('says the end of a sequence once, through a change of tempo that finds it still ahead', async () => {
    const it = await sessionRig({clock, tracks: [quarters(3)], length: 1680});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    // The end at 1.75 s is 30 ms away in the second pass; at 121 to the quarter it is 16 ms away.
    await it.run(3.72);
    expect(it.log('done')).toEqual(clock === 'ahead' ? bangs(1.75, 3.75) : bangs(1.75));
    await it.send('session', 'tempo 121');
    await it.run(3.9);
    expect(it.log('done')).toEqual(clock === 'ahead' ? [] : bangs(round(2 + 1.75 * 120 / 121)));
    // At 60 it is past the loop's end, and does not come; back at 120 it does.
    await it.send('session', 'tempo 60');
    await it.run(8);
    expect(it.log('done')).toEqual([]);
    await it.send('session', 'tempo 120');
    await it.run(11.9);
    expect(it.log('done')).toEqual(bangs(9.75, 11.75));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('says the end once, however the tempo or the rate changes on the way to it', async () => {
    const it = await sessionRig({clock, tracks: [quarters(3)], length: 1680});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    // 30 ms before the end at 1.75 s, in the second pass, twice as fast: that puts it far behind. And back again at once.
    await it.run(3.72);
    await it.send('session', 'tempo 240');
    await it.run(3.73);
    await it.send('session', 'tempo 120');
    await it.run(3.95);
    expect(it.log('done')).toEqual(bangs(1.75, clock === 'ahead' ? 3.75 : 3.72));
    // Beyond the end it is said where playback begins, 60 ms after the seek, though the rate is dragged on the way there:
    // without a loop, in a short one behind the end, and in one that comes round to it.
    for (const [loop, place, later] of [[null, 6, []], [{startSeconds: 2, endSeconds: 2.06}, 2.03, []], [{startSeconds: 1.7, endSeconds: 1.8}, 1.78, [0.07, 0.17]]] as const) {
      await it.session.setLoop(loop);
      await it.session.seek(place);
      const start = it.now() + 0.06;
      it.log('done');
      for (let step = 1; step <= 10; step++) { await it.session.setRate(1.5 - step / 20); await it.step(0.005); }
      await it.run(start + 0.2);
      expect(it.log('done')).toEqual(bangs(...[0, ...later].map(time => round(start + time))));
    }
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('sends each event, tick and beat once while the tempo is dragged down and up again', async () => {
    const it = await sessionRig({clock, tracks: [quarters(16)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 4});
    await it.play();
    await it.run(4.4);
    // From 120 to 90 in half a second, as a finger moves a slider, and back: every step moves the quarters that are to come.
    for (const step of [-1, 1]) for (let bpm = 105 - 15 * step + step; bpm !== 105 + 15 * step + step; bpm += step) {
      await it.send('session', `tempo ${bpm}`);
      await it.run(it.now() + 0.016);
    }
    await it.run(8.9);
    const events = it.log('fx');
    expect(events.map(event => event.split('@')[0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7, 0, 1].map(index => `q${index}`));
    // All three read the same quarters at the same times.
    const times = events.map(event => Number(event.split('@')[1]));
    expect(it.times('ticks')).toEqual(times);
    expect(it.times('beat')).toEqual(times);
    expect(it.log('beat')).toEqual([]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('plays the notes of a strum again together or not at all when the tempo slows down among them', async () => {
    const strum = ['s0', 's1', 's2', 's3', 's4', 's5'], events = [...strum.map((value, index) => ({time: 960 + index * 10, value})), {time: 1440, value: 'next'}];
    for (const [bpm, again] of [[117, false], [100, true]] as const) {
      const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events}]});
      await it.play();
      // Four of the six have sounded, 10 ms apart. A little slower they lie a few hundredths of a second later, and at 100 a fifth.
      await it.run(1.035);
      await it.send('session', `tempo ${bpm}`);
      await it.run(2);
      const names = it.log('fx').map(event => event.split('@')[0]), sent = clock === 'ahead' ? strum : strum.slice(0, 4);
      expect(names).toEqual(again ? [...sent, ...strum, 'next'] : [...strum, 'next']);
      endRigs();
    }
  });

  it('plays late what a faster tempo passes over by a moment, and not what it leaves far behind', async () => {
    const it = await sessionRig({clock: 'due', tracks: [quarters(16)]});
    await it.play();
    // At 1.96 s the quarter at 2 s is 40 ms away. At 125 it lies at 1.92 s.
    await it.run(1.96);
    await it.send('session', 'tempo 125');
    await it.run(2.3);
    expect(it.log('fx').slice(3)).toEqual(['q3@1.5', 'q4@1.92']);
    // At 180 playback is past the seventh quarter: what lies between was never near.
    await it.send('session', 'tempo 180');
    await it.run(2.4);
    expect(it.log('fx')).toEqual(['q7@2.333']);
    expect(it.times('ticks').slice(3)).toEqual([1.5, 1.92, 2.333]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('sends an event once though the rate, the tempo and the loop change a moment before it', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    // In the third pass, 30 ms before the quarter at 1 s, at half the pace, and then at its own again.
    await it.run(4.97);
    await it.session.setRate(0.5);
    await it.run(4.99);
    await it.session.setRate(1);
    await it.run(5.2);
    const ticks = it.times('ticks');
    expect(it.log('fx').slice(8).map(text => text.split('@')[0])).toEqual(['q0', 'q1', 'q2']);
    expect(ticks).toHaveLength(11);
    // 10 ms before the next, another loop that has it too.
    await it.run(5.5);
    await it.session.setLoop({startSeconds: 0.5, endSeconds: 2});
    await it.run(5.7);
    expect(it.log('fx').map(text => text.split('@')[0])).toEqual(['q3']);
    expect(it.times('ticks')).toHaveLength(1);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it.each([[2, ['1@2'], ['2@2', '1@2'], ['1@2']], [1, ['1@1'], ['1@1'], ['3@1', '1@1']]] as const)('says which bar begins and which beat it is where a loop is set a moment before its end, at %f s', async (end, due, bars, beats) => {
    const it = await sessionRig({clock});
    await it.play();
    // On a clock that calls ahead, the beat that was to come there has been sent.
    await it.run(end - 0.03);
    await it.session.setLoop({startSeconds: 0, endSeconds: end});
    await it.run(end + 0.2);
    const at = (name: string) => it.log(name).filter(text => text.endsWith(`@${end}`));
    expect([at('bar'), at('beat'), at('loop'), it.times('ticks').filter(time => time === end)]).toEqual([clock === 'ahead' ? bars : due, clock === 'ahead' ? beats : due, [`bang@${end}`], [end]]);
    await it.run(end * 2 + 0.2);
    expect([it.log('bar'), it.errors]).toEqual([[`1@${end * 2}`], []]);
  });

  it('plays what lies before a place that the loop there was and the one there is reach at the same time', async () => {
    // Quarters, and one event a hair before the loop's start at 0.75 s.
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: [{time: 0, value: 'first'}, {time: 708, value: 'near'}, {time: 960, value: 'after'}]}]});
    await it.session.setLoop({startSeconds: 0.75, endSeconds: 1.75});
    await it.play();
    await it.run(1.72);
    expect(it.log('fx')).toEqual(['first@0', 'near@0.738', 'after@1']);
    // The jump at 1.75 is on its way. This loop is as long and half a second earlier: playback is at 0.72 s in it,
    // and comes to 0.75 s when the jump would have.
    await it.session.setLoop({startSeconds: 0.25, endSeconds: 1.25});
    await it.run(2.9);
    expect(it.log('fx')).toEqual(['near@1.738', 'after@2', 'near@2.738']);
    // Half a loop as long, from the same start: its end comes when the old one's would have, with 'near' before it once more.
    const half = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: [{time: 0, value: 'first'}, {time: 945, value: 'near'}]}]});
    await half.session.setLoop({startSeconds: 0, endSeconds: 2});
    await half.play();
    await half.run(1.97);
    await half.session.setLoop({startSeconds: 0, endSeconds: 1});
    await half.run(3.2);
    // In the order of their times: 'first' at 2 may have been sent ahead of it already.
    expect(half.log('fx').sort((a, b) => Number(a.split('@')[1]) - Number(b.split('@')[1]))).toEqual(['first@0', 'near@0.984', 'near@1.984', 'first@2', 'near@2.984', 'first@3']);
    expect([it.work.spun, it.errors, half.work.spun, half.errors]).toEqual([false, [], false, []]);
  });

  it('begins where a loop puts playback, though the same loop was there before', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(1.9);
    await it.session.setLoop(null);
    // Past what was its end, the loop is set again: playback is 60 ms into it, and its first quarter has not just begun.
    await it.run(2.06);
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    expect(it.session.position).toBeCloseTo(0.06, 6);
    await it.run(3.1);
    expect(it.log('fx')).toEqual(['q0@0', 'q1@0.5', 'q2@1', 'q3@1.5', 'q4@2', 'q1@2.5', 'q2@3']);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('goes on in a loop of an eighth when it is played again, or paused and resumed, in it', async () => {
    const it = await sessionRig({clock, tracks: [quarters(8)], metro: {interval: '16n'}});
    await it.session.setLoop({startSeconds: 0, endSeconds: 0.25});
    await it.play();
    await it.run(1.31);
    // Played while it plays, it holds its place and goes on 60 ms later.
    await it.session.play();
    await it.run(1.87);
    expect(it.log('fx')).toEqual(['q0@0', 'q0@0.25', 'q0@0.5', 'q0@0.75', 'q0@1', 'q0@1.25', 'q0@1.56', 'q0@1.81']);
    expect(it.times('ticks')).toEqual([0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.125, 1.25, 1.435, 1.56, 1.685, 1.81]);
    await it.session.pause();
    await it.step(1);
    await it.play();
    // It stood 60 ms into the pass.
    await it.run(0.5);
    expect(it.log('fx')).toEqual(['q0@0.19', 'q0@0.44']);
    expect(it.times('ticks')).toEqual([0.065, 0.19, 0.315, 0.44]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('reads the place and the tempo a message is for, though it comes ahead of its time and past the jump', async () => {
    // Two beats a bar, 120 to 60 at 1 s, looping from 0 to 2 s: beats at 0, 0.5 and 1.
    const it = await sessionRig({clock, tempo: {beatsPerBar: 2, changes: [{at: 1, bpm: 60}]},
      modules: [{id: 'readout', contextId: 'root', plugin: {id: 'webmusic.transport-readout', version: '1.0.0'}, config: {}}],
      connections: [{id: 'c', kind: 'message', from: {moduleId: 'metro', port: 'ticks'}, to: {moduleId: 'readout', port: 'trigger'}}]});
    const places: string[] = [], tempos: number[] = [];
    it.port<{subscribe(listener: (value: Message) => void): void}>('readout', 'position').subscribe(value => places.push(value.atoms.map(atom => atom.value).join('.')));
    it.port<{subscribe(listener: (value: Message) => void): void}>('readout', 'tempo').subscribe(value => tempos.push(value.atoms[0]!.value as number));
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(5.4);
    expect(places).toEqual(['1.1.0', '1.2.0', '2.1.0', '1.1.0', '1.2.0', '2.1.0', '1.1.0', '1.2.0', '2.1.0']);
    expect(tempos).toEqual([120, 120, 60, 120, 120, 60, 120, 120, 60]);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('gives a note its length at the tempo where it plays, though its message comes ahead of a change or the jump', async () => {
    // The same two bars: a quarter lasts half a second on the first two beats, and a whole one on the third.
    const it = await sessionRig({clock, tempo: {beatsPerBar: 2, changes: [{at: 1, bpm: 60}]},
      modules: [{id: 'count', contextId: 'root', plugin: {id: 'webmusic.counter', version: '1.0.0'}, config: {minimum: 60, maximum: 62}},
        {id: 'maker', contextId: 'root', plugin: {id: 'webmusic.note-maker', version: '1.0.0'}, config: {duration: '4n'}}],
      connections: [{id: 'a', kind: 'message', from: {moduleId: 'metro', port: 'ticks'}, to: {moduleId: 'count', port: 'trigger'}},
        {id: 'b', kind: 'message', from: {moduleId: 'count', port: 'count'}, to: {moduleId: 'maker', port: 'pitch'}}]});
    const began = new Map<number, number>(), lengths: string[] = [];
    new NoteInputPort({accept(note) {
      if (note.gate === 'on') began.set(note.pitch.midi, note.time); else lengths.push(`${note.pitch.midi}: ${round(note.time - began.get(note.pitch.midi)!)}`);
    }}).connect(it.port<NoteOutputPort>('maker', 'notes'));
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(4.2);
    expect(lengths).toEqual(['60: 0.5', '61: 0.5', '62: 1', '60: 0.5', '61: 0.5', '62: 1']);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it.each(['rate 1', 'rate 1.1', 'tempo 121', 'loop 0 2', 'loop 0 3', 'loop 0', 'play'])('gives all that playback came to while the page was held, though somebody says %s before the clock calls', async text => {
    // Held past the beat at 3.5, past the jump at 4, and up to a hair after that jump.
    for (const [from, until] of [[3.5, 3.51], [4, 4.01], [4, 4.000003]] as const) {
      const it = await sessionRig({clock});
      await it.session.setLoop({startSeconds: 0, endSeconds: 2});
      await it.play();
      await it.run(from - (clock === 'ahead' ? 0.06 : 0.01));
      for (const name of ['fx', 'ticks', 'beat', 'bar', 'loop']) it.log(name);
      it.audio.currentTime = it.started() + until;
      await it.send('session', text);
      await it.run(from + 0.3);
      const [place, beat] = from === 4 ? ['q0', '1'] : ['q3', '4'];
      expect([it.log('fx'), it.log('ticks'), it.log('beat')], `held until ${until}`).toEqual([[`${place}@${from}`], bangs(from), [`${beat}@${from}`]]);
      expect([it.log('bar'), it.log('loop')], `held until ${until}`).toEqual(from === 4 ? [['1@4'], bangs(4)] : [[], []]);
      expect([it.work.spun, it.errors]).toEqual([false, []]);
    }
  });

  it.each([
    // At 200 the first beat of bar 2 is at 1.2, and the next at 1.5.
    [1.25, 200, ['q5@0.25', 'bang@0.25', '2@0.25']],
    // The third beat was a moment ahead of the start, and is a moment behind it at 125, at 0.96.
    [0.98, 125, ['q3@0.46', 'bang@0.46', '4@0.46']],
  ])('gives nothing from before a start at %f s that is still to come when the tempo changes to %i first', async (from, tempo, first) => {
    const it = await sessionRig({clock, tracks: [quarters(16)]});
    await it.session.setLoop({startSeconds: 0, endSeconds: 4});
    await it.session.seek(from);
    await it.session.play();
    const starts = it.session.scheduling.snapshot.originTime;
    await it.send('session', `tempo ${tempo}`);
    await it.run(starts + 0.47);
    expect(['fx', 'ticks', 'beat'].flatMap(name => it.raw(name).map(({text, time}) => `${text}@${round(time - starts)}`))).toEqual(first);
  });

  it('jumps, and begins the pass, where the first event of the pass is what changes the tempo', async () => {
    const it = await sessionRig({clock, tracks: [{id: 'fx', kind: 'message', events: [{time: 0, value: 100}, {time: 720, value: 120}]}]});
    it.port<{subscribe(listener: (value: Message) => void): void}>('seq', 'events').subscribe(({atoms, time}) => { void it.send('session', `tempo ${atoms.at(-1)!.value}`, time! - it.started()); });
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(6.3);
    expect([it.log('loop'), it.log('bar')]).toEqual([bangs(2, 4, 6), ['1@0', '1@2', '1@4', '1@6']]);
    expect(it.log('fx').map(text => text.split('@')[0])).toEqual(['100', '120', '100', '120', '100', '120', '100']);
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });

  it('says an end that another tempo puts behind playback, and jumps, though the page is held past the jump first', async () => {
    const it = await sessionRig({clock, length: 1901});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(1.92);
    it.audio.currentTime = it.started() + 2.01;
    // The end was to come at 1.98, and lies at 1.19 from 1.97 on: it is said then, and the pass goes on to its jump.
    await it.send('session', 'tempo 200', 1.97);
    await it.run(2.25);
    expect([it.log('done'), it.log('loop'), it.log('fx').at(-1)]).toEqual([bangs(1.97), bangs(2), 'q0@2']);
  });

  it('passes over what it missed when it is woken a second late, and goes on in the pass now playing', async () => {
    const it = await sessionRig({clock});
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.play();
    await it.run(2.2);
    for (const name of ['fx', 'ticks', 'beat', 'loop']) it.log(name);
    // Woken at 3.2, 4.2, 5.2 and 6.2 only: the lines at 2.5, 3 and so on are long past each time, and none is sent.
    await it.run(6.2, 1);
    expect([it.log('fx'), it.log('ticks'), it.log('beat'), it.log('loop')]).toEqual([[], [], [], []]);
    // On time again: the next line, and each one after it.
    await it.run(8.2);
    expect(it.log('fx')).toEqual(['q1@6.5', 'q2@7', 'q3@7.5', 'q0@8']);
    expect(it.times('ticks')).toEqual([6.5, 7, 7.5, 8]);
    expect(it.log('beat')).toEqual(['2@6.5', '3@7', '4@7.5', '1@8']);
    expect(it.log('loop')).toEqual(bangs(8));
    expect([it.work.spun, it.errors]).toEqual([false, []]);
  });
});
