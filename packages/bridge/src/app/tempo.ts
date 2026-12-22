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
import {createSequence, type Sequence} from '@webmusic/kernel/sequence';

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

/**
 * A beat analysis as the Session's tempo (DEC-144): its tempo, with bar 1
 * at the first downbeat — the first beat when it found none — so the
 * Session's beats fall on the recording's. Beats that drift from a steady
 * tempo by more than `tolerance` (a fraction of a beat) start a change at
 * that beat; the beat that crosses the downbeat sets the tempo the map
 * begins with.
 */
export function tempoFromBeats(result: {readonly bpm: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}, options: {beatsPerBar?: number; tolerance?: number} = {}): TempoMap {
  const beats = [...result.beats].filter(Number.isFinite).sort((a, b) => a - b);
  const anchor = result.downbeats?.[0] ?? beats[0] ?? 0;
  let tempo = createMusicalTempo({bpm: result.bpm > 0 ? result.bpm : 120, beatsPerBar: options.beatsPerBar ?? 4, beatUnit: 4});
  const changes: TempoChange[] = [];
  const tolerance = options.tolerance ?? 0.1;
  let bpm = tempo.bpm;
  for (let index = 1; index < beats.length; index++) {
    if (beats[index]! <= anchor) continue;
    const local = 60 / (beats[index]! - beats[index - 1]!);
    if (Number.isFinite(local) && Math.abs(local - bpm) / bpm > tolerance && local >= 20 && local <= 300) {
      const rounded = Math.round(local * 10) / 10;
      // The beat that crosses the downbeat sets the tempo the map begins with: a change cannot stand on the downbeat itself.
      if (beats[index - 1]! <= anchor) tempo = createMusicalTempo({...tempo, bpm: rounded});
      else changes.push({at: beats[index - 1]!, bpm: rounded});
      bpm = local;
    }
  }
  return new TempoMap(tempo, {anchor, changes});
}

/**
 * Onsets as a note track (DEC-144): a note at each, in seconds, for a `seq`
 * to play into a judge's expected inlet — a chart made from a recording.
 * With `lanes`, the notes go round the lanes from `pitch`.
 */
export function onsetsSequence(onsets: readonly number[], options: {pitch?: number; lanes?: number; duration?: number} = {}): Sequence {
  const pitch = Math.max(0, Math.min(127, Math.round(options.pitch ?? 60)));
  const lanes = Math.max(1, Math.min(16, Math.round(options.lanes ?? 1)));
  const duration = options.duration ?? 0.1;
  const events = [...onsets].filter(time => Number.isFinite(time) && time >= 0).sort((a, b) => a - b)
    .map((time, index) => ({time, duration, value: {pitch: Math.min(127, pitch + index % lanes), velocity: 0.8}}));
  return createSequence({unit: 'seconds', tracks: [{id: 'onsets', kind: 'note', events}]});
}
