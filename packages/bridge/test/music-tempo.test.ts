import {describe, expect, it} from 'vitest';
import {musicFiles, readMusic} from '../../../test/music';
import {Rational} from '@webmusic/score';
import {loadScore} from '@webmusic/score/io';
import {scoreTempoMap} from '../src/app/tempo';
import {beatGridFromTimeMap, timeMapFromBeatGrid} from '../src/mapping';

describe('the tempo of real music', () => {
  it.each(['midi', 'musicxml', 'mxl'].flatMap(musicFiles))('puts its bars and beats where the score has them: %s', async (file) => {
    const score = await loadScore(readMusic(file));
    const {timeMap, measures} = score;
    const map = scoreTempoMap(score);
    const quarters = score.durationQuarters.toFloat();
    // Every bar behind a pickup begins on a line of the Session's grid.
    const off = measures.slice(1).filter(({onsetQuarters}) => {
      const seconds = timeMap.quartersToSeconds(onsetQuarters);
      return Math.abs(map.nextLine(seconds - 1e-4, 'bar') - seconds) > 1e-6;
    });
    expect(off.map(({number}) => number)).toEqual([]);
    const grid = beatGridFromTimeMap(timeMap, {durationQuarters: quarters});
    const back = timeMapFromBeatGrid(grid);
    const anchor = timeMap.secondsToQuarters(map.anchor).toFloat();
    for (let quarter = 0; quarter < quarters; quarter++) {
      const seconds = timeMap.quartersToSeconds(new Rational(quarter));
      if (seconds >= map.anchor) expect(map.quarterAt(seconds)).toBeCloseTo(quarter - anchor, 2);
      expect(grid.beats[quarter]).toBeCloseTo(seconds, 9);
      expect(back.quartersToSeconds(new Rational(quarter))).toBeCloseTo(seconds, 6);
    }
  });
});
