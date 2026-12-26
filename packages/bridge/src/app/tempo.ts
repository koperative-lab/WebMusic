// A tempo that follows a score (DEC-143): the score's tempo and meter, with
// every change, as the Session's tempo map — each change at the Session
// position where the score reaches it, which is the score's own seconds when
// a player plays it from the Session's start. An app that chooses to follow
// a player's score keeps this map in its project, so its beats, timers and
// quantized commands land on the music's own beats.
//
// Pure: a score in, a map out.

import {Rational, type Score} from '@webmusic/score';
import {TempoMap, createMusicalTempo, type TempoChange} from '@webmusic/kernel/transport';
import {createSequence, type Sequence} from '@webmusic/kernel/sequence';

/** The note values a Session's meter counts in. */
const BEAT_UNITS = [1, 2, 4, 8, 16, 32];

/**
 * The tempo map of a score: its first tempo and meter, then each change at the
 * score time it is reached. Bar 1 is the first whole bar, so a pickup lies
 * before it, and a bar begins again where the score's own does after one that
 * is shorter or longer than the meter says.
 */
export function scoreTempoMap(score: Score): TempoMap {
  const {timeMap, measures} = score;
  const paces = timeMap.tempi.map(({atQuarters, bpm, unit}) => ({at: atQuarters, bpm: bpm * (unit ?? 1)}))
    .filter(({bpm}) => Number.isFinite(bpm) && bpm > 0);
  const meters = timeMap.meters.map(({atQuarters, timeSignature: {numerator, denominator}}) =>
    ({at: atQuarters, beatsPerBar: numerator, beatUnit: BEAT_UNITS.includes(denominator) ? denominator : 4})).filter(({beatsPerBar}) => beatsPerBar > 0);
  let meter: {beatsPerBar: number; beatUnit: number} = inForce(meters, Rational.ZERO) ?? {beatsPerBar: 4, beatUnit: 4};
  const barQuarters = () => meter.beatsPerBar * 4 / meter.beatUnit;
  const [first, second] = measures;
  const anchor = second && first!.durationQuarters.toFloat() < barQuarters() ? second.onsetQuarters : Rational.ZERO;
  meter = inForce(meters, anchor) ?? meter;
  const tempo = createMusicalTempo({bpm: inForce(paces, anchor)?.bpm ?? 120, beatsPerBar: meter.beatsPerBar, beatUnit: meter.beatUnit});

  const changes = new Map<string, {at: number; bpm?: number; beatsPerBar?: number; beatUnit?: number}>();
  const change = (place: Rational) => {
    let item = changes.get(String(place));
    if (!item) changes.set(String(place), item = {at: timeMap.quartersToSeconds(place)});
    return item;
  };
  let {bpm} = tempo;
  for (const pace of paces) if (pace.at.gt(anchor) && Math.abs(pace.bpm - bpm) > 1e-9) { change(pace.at).bpm = pace.bpm; bpm = pace.bpm; }
  let start = anchor;
  for (const place of [...meters.map(({at}) => at), ...measures.map(({onsetQuarters}) => onsetQuarters)].sort((a, b) => a.cmp(b))) {
    if (!place.gt(start)) continue;
    const next = inForce(meters, place) ?? meter;
    const bars = (place.toFloat() - start.toFloat()) / barQuarters();
    if (next.beatsPerBar === meter.beatsPerBar && next.beatUnit === meter.beatUnit && Math.abs(bars - Math.round(bars)) < 1e-6) continue;
    change(place).beatsPerBar = next.beatsPerBar;
    change(place).beatUnit = next.beatUnit;
    meter = next;
    start = place;
  }
  return new TempoMap(tempo, {anchor: timeMap.quartersToSeconds(anchor), changes: [...changes.values()].sort((a, b) => a.at - b.at)});
}

/** The last item at or before a place, or the first of all. */
function inForce<T extends {readonly at: Rational}>(items: readonly T[], place: Rational): T | undefined {
  let found = items[0];
  for (const item of items) if (item.at.lte(place)) found = item;
  return found;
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
