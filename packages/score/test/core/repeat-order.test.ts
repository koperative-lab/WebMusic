import {describe, expect, it} from 'vitest';
import {readMusic} from '../../../../test/music';
import {MeasureId, Rational, ScoreBuilder, expandRepeats, type MeasureData, type Score} from '../../src/core';
import {loadScore} from '../../src/io';

type Bar = Pick<MeasureData, 'repeat' | 'volta'>;

function scoreOf(bars: readonly Bar[]): Score {
  const builder = new ScoreBuilder();
  bars.forEach((bar, index) => builder.addMeasure({
    id: MeasureId(`m${index}`), number: index + 1, onsetQuarters: new Rational(index), durationQuarters: Rational.ONE, ...bar,
  }));
  return builder.build();
}

/** The bars that sound, by their place in the score from 0. */
function played(score: Score): number[] {
  const places = new Map(score.measures.map((measure, index) => [String(measure.id), index]));
  return expandRepeats(score).measures.map((measure) => places.get(measure.id.split('@')[0]!)!);
}

/** `|:0 | [1,3]1:| | [2]2:|`: a bar for each word, its number only for the reader. */
function bars(text: string): Bar[] {
  return text.split(/ \| /).map((word) => {
    const [, start, volta, end, times] = /^(\|:)?(?:\[([\d,]+)\])?\d*(:\|)?(\d+)?$/.exec(word)!;
    return {
      ...(start || end ? {repeat: {...(start ? {start: true} : {}), ...(end ? {end: true} : {}), ...(times ? {times: Number(times)} : {})}} : {}),
      ...(volta ? {volta: volta.split(',').map(Number)} : {}),
    };
  });
}

/** Tunes made of plain bars, repeats and repeats with endings, and the order a player reads them in. */
function tunes(seed: number) {
  let state = seed;
  const random = (from: number, to: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return from + Math.floor((state / 0x80000000) * (to - from + 1));
  };
  return () => {
    const tune: Bar[] = [];
    const order: number[] = [];
    const add = (count: number, volta?: number[]) => Array.from({length: count}, () => tune.push(volta ? {volta} : {}) - 1);
    const mark = (index: number, repeat: Bar['repeat']) => { tune[index] = {...tune[index], repeat: {...tune[index]!.repeat, ...repeat}}; };
    for (let sections = random(1, 3); sections > 0; sections -= 1) {
      const kind = random(0, 2);
      if (kind === 0) { order.push(...add(random(1, 2))); continue; }
      const body = add(random(1, 3));
      mark(body[0]!, {start: true});
      if (kind === 1) {
        const times = random(1, 4);
        mark(body.at(-1)!, {end: true, ...(times === 2 ? {} : {times})});
        for (let pass = 0; pass < times; pass += 1) order.push(...body);
        continue;
      }
      // Every pass has one ending, and an ending one or more passes; they are written in the order of their first.
      const passes = random(2, 5);
      const endings: number[][] = [];
      for (let pass = 1; pass <= passes; pass += 1) {
        const known = endings.length ? random(0, endings.length) : 0;
        (endings[known] ??= []).push(pass);
      }
      const places = endings.map((numbers, index) => {
        const own = add(random(1, 2), numbers);
        // The last ending in time needs no sign when it is the last written one.
        const goesOn = index === endings.length - 1 && numbers.length === 1 && numbers[0] === passes && random(0, 1) === 0;
        if (!goesOn) mark(own.at(-1)!, {end: true});
        return own;
      });
      for (let pass = 1; pass <= passes; pass += 1) order.push(...body, ...places[endings.findIndex((numbers) => numbers.includes(pass))]!);
    }
    return {tune, order};
  };
}

describe('the order repeats are played in', () => {
  it('is that of a reader of the notes', () => {
    const next = tunes(20_261_226);
    for (let count = 0; count < 3000; count += 1) {
      const {tune, order} = next();
      expect(played(scoreOf(tune)), JSON.stringify(tune)).toEqual(order);
    }
  });

  it.each([
    ['|:0 | [1,3]1:| | [2]2:| | 3', '0 1 0 2 0 1 3'],
    ['|:0 | [1,3]1:| | [2,4]2:| | 3', '0 1 0 2 0 1 0 2 3'],
    ['|:0 | [2]1:| | [1]2:| | 3', '0 2 0 1 3'],
    // The third time ends after bar 4: what follows was the way on of the passes before.
    ['|:0 | [1]1 | [2]2 | [3]3 | 4 | [1]5:| | [2]6:|', '0 1 4 5 0 2 4 6 0 3 4'],
    ['|:0 | [1]1:| | [1]2', '0 1 0 2'],
    ['|:0:|0 | 1', '0 1'],
  ])('is right for %s', (text, order) => {
    expect(played(scoreOf(bars(text))).join(' ')).toBe(order);
  });

  it('ends the third time of a waltz where its third ending leads', async () => {
    const score = await loadScore(readMusic('mxl/satie-je-te-veux.mxl'));
    const numbers = played(score).map((index) => index + 1);
    // Bars 1–37 and 41–78, again with 38 and 39 and on to 110, and to the end after 40.
    expect(numbers.slice(-7)).toEqual([40, 41, 42, 43, 44, 45, 46]);
    expect(numbers.filter((number) => number === 110)).toHaveLength(1);
  });

  it('refuses a passage that is asked for without end', () => {
    expect(() => expandRepeats(scoreOf(bars('|:0:|2000000000')))).toThrow(RangeError);
  });
});
