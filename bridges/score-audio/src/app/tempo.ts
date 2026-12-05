// A tempo that follows a score (DEC-143): the score's tempo and meter, with
// every change, as the Session's tempo map — each change at the Session
// position where the score reaches it, which is the score's own seconds when
// a player plays it from the Session's start. An app that chooses to follow
// a player's score keeps this map in its project, so its beats, timers and
// quantized commands land on the music's own beats.
//
// Pure: a score in, a map out.

import type {Score} from '@webmusic/score';
import {TempoMap, createMusicalTempo, type TempoChange} from '@webmusic/kernel/transport';

/** The tempo map of a score: its first tempo and meter, then each change at the score time it is reached. */
export function scoreTempoMap(score: Score): TempoMap {
  const seconds = (tick: number) => score.timeMap.tickToSeconds(tick);
  const tempos = [...score.tempos].filter(item => Number.isFinite(item.bpm) && item.bpm > 0).sort((a, b) => a.tick - b.tick);
  const meters = [...score.timeSignatures].filter(item => item.numerator > 0 && item.denominator > 0).sort((a, b) => a.tick - b.tick);
  const first = tempos.find(item => item.tick <= 0) ?? tempos[0];
  const meter = meters.find(item => item.tick <= 0) ?? meters[0];
  const tempo = createMusicalTempo({bpm: first?.bpm ?? 120, beatsPerBar: meter?.numerator ?? 4, beatUnit: [1, 2, 4, 8, 16, 32].includes(meter?.denominator ?? 4) ? meter!.denominator : 4});
  const changes = new Map<number, {at: number; bpm?: number; beatsPerBar?: number; beatUnit?: number}>();
  const at = (tick: number) => { const time = seconds(tick); let item = changes.get(tick); if (!item) { item = {at: time}; changes.set(tick, item); } return item; };
  let bpm = tempo.bpm;
  for (const item of tempos) if (item.tick > 0 && Math.abs(item.bpm - bpm) > 1e-9) { at(item.tick).bpm = item.bpm; bpm = item.bpm; }
  let numerator = tempo.beatsPerBar, denominator = tempo.beatUnit;
  for (const item of meters) {
    if (item.tick <= 0 || (item.numerator === numerator && item.denominator === denominator)) continue;
    const change = at(item.tick);
    change.beatsPerBar = item.numerator;
    if ([1, 2, 4, 8, 16, 32].includes(item.denominator)) change.beatUnit = item.denominator;
    numerator = item.numerator; denominator = item.denominator;
  }
  const list: TempoChange[] = [...changes.entries()].sort((a, b) => a[0] - b[0]).map(([, change]) => Object.freeze(change));
  return new TempoMap(tempo, {changes: list});
}
