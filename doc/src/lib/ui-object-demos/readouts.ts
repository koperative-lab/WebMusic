import {
  mountChipStrip, mountFlowLane, mountNameplate, mountWheel,
  type ChipItem, type ChipStripState, type ChordNameCandidate, type FlowBand, type FlowLaneState,
  type FrameTick, type NameplateState, type WheelState,
} from '@webmusic/ui/harmony';
import {mountFretboard, mountKeyboard, mountStaff, type FretboardState, type KeyboardState, type StaffState} from '@webmusic/ui/pitch';
import {mountSteps} from '@webmusic/ui/signal';
import {mountTimeline, type TimelineState} from '@webmusic/ui/timeline';
import {writtenStaffMarks} from '@webmusic/score/view';
import {mountArabesqueMaterial, sourceSpanAt, type ArabesqueMaterial, type DemoSpan, type DemoWrittenNote} from './arabesque-material';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {objectCards, type UiObjectDemoHandle} from './types';

/** The one octave the keyboard draws, C to B: a note of any octave is shown on its key here. */
const OCTAVE = 60;
const inOctave = (midi: number): number => OCTAVE + (((midi % 12) + 12) % 12);
/** The strings low to high, named as `<score-pitch type="fretboard">` names them; a tuning is the caller's. */
const STRINGS: readonly string[] = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
const INLAYS: readonly number[] = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
/** A note's letter, and its sharp or flat, as the fretboard prints it in its dot. */
const markOf = (label: string): string => label.replace(/-?\d+$/, '').replace('♯', '#').replace('♭', 'b');
/** How the canvas spells a key it is asked to name, in the piece's E major: its own choice, since the kit spells none. */
const KEY_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const keyName = (midi: number): string => `${KEY_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
/** The wheel's reference ring: twelve labels in the order it draws them clockwise. */
const FIFTHS: readonly string[] = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
/** How often the canvas re-reads its own clock. The flow lane's frame loop is its own. */
const POLL_MS = 100;

/**
 * Every read-out following the opening of Arabesque No. 1 on one visual clock
 * that plays no sound. The timeline and the flow lane seek it; everything else
 * reads it.
 */
export function mountReadoutsFamily(host: HTMLElement): UiObjectDemoHandle {
  return mountArabesqueMaterial(host, mountReadouts);
}

function mountReadouts(host: HTMLElement, material: ArabesqueMaterial): UiObjectDemoHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const {spans, duration, bars, arrangement} = material;
  // Two cadences: the pitch read-outs and the timeline age and move with
  // every poll; the harmony read-outs are rebuilt only when the span changes,
  // since their own frame loops place them between snapshots.
  const pulses = new Set<() => void>();
  const changes = new Set<() => void>();
  const listen = (set: Set<() => void>) => (listener: () => void) => { set.add(listener); return () => { set.delete(listener); }; };
  const subscribe = listen(pulses);
  const subscribeChanges = listen(changes);
  const emit = (set: Set<() => void>) => { for (const listener of [...set]) listener(); };
  const notify = () => { emit(pulses); emit(changes); };

  // The clock: a position is a pure function of the instant, so a frame, a
  // poll and a seek all read the same number.
  const clockNow = (): number => view?.performance?.now?.() ?? Date.now();
  let origin = clockNow();
  let held = 0;
  const positionAt = (atMs: number): number => (((held + (atMs - origin) / 1000) % duration) + duration) % duration;
  const spanAt = (position: number): number => Math.max(0, sourceSpanAt(spans, Math.min(position, duration - 1e-9)));
  let now = 0;
  let index = 0;
  let reading = 0;
  const span = (): DemoSpan => spans[index];
  const seek = (position: number): void => {
    held = Math.max(0, Math.min(duration, position));
    origin = clockNow();
    now = held;
    const landed = spanAt(held);
    if (landed !== index) { index = landed; reading = 0; }
    notify();
  };

  const {grid, body} = objectCards(host, uiObjectFamily('readouts'));
  const timelineHost = body('timeline');
  const keyboardHost = body('keyboard');
  const fretboardHost = body('fretboard');
  const laneHost = body('flow-lane');
  const plateHost = body('nameplate');
  const chipHost = body('chip-strip');
  for (const host of [timelineHost, keyboardHost, fretboardHost, laneHost, plateHost, chipHost]) host.dataset.stretch = '';
  // The staff fills its card and draws itself only as wide as its clef and chord, centred, as `<score-pitch type="staff">` does.
  const staffHost = body('staff');
  staffHost.dataset.stretch = '';
  // The wheel is as tall as it is wide: a square box keeps it inside the card.
  const wheelHost = document.createElement('div');
  wheelHost.style.width = 'min(100%, 11rem)';
  body('wheel').append(wheelHost);

  // A region for each bar, the one playing selected: a note per region is too dense to read.
  const timeline = mountTimeline(timelineHost, {
    snapshot: (): TimelineState => ({
      duration,
      playhead: now,
      // The ruler names the second each bar starts at; the beats between are short ticks.
      ticks: bars.flatMap((bar) => Array.from({length: Math.round(bar.stampEnd - bar.stampStart)}, (_, beat) => ({
        id: `beat-${bar.number}-${beat}`, level: beat === 0 ? 'major' as const : 'minor' as const,
        position: bar.start + (bar.end - bar.start) * beat / Math.round(bar.stampEnd - bar.stampStart),
        label: beat === 0 ? `${Number(bar.start.toFixed(1))}s` : '',
      }))),
      regions: bars.map((bar) => ({
        id: `bar-${bar.number}`, label: `Bar ${bar.number}`, start: bar.start, end: bar.end, selected: bar.start <= now && now < bar.end,
      })),
    }),
    seek,
    selectRegion: (id) => { const found = bars.find((bar) => `bar-${bar.number}` === id); if (found) seek(found.start); },
    subscribe,
  }, {formatPosition: (position) => `${position.toFixed(1)} s`});

  // The beats of the bar playing, the one now inverted and the first shaded: the steps of a cycle (DEC-131).
  const stepsHost = body('steps');
  stepsHost.dataset.stretch = '';
  const steps = mountSteps(stepsHost, {
    read: () => {
      const bar = bars.find((each) => each.start <= now && now < each.end);
      if (!bar) return {count: 4, current: -1, accents: [0]};
      const count = Math.max(1, Math.round(bar.stampEnd - bar.stampStart));
      const quarter = (now - bar.start) / Math.max(1e-9, bar.end - bar.start) * (bar.stampEnd - bar.stampStart);
      return {count, current: Math.min(count - 1, Math.floor(quarter)), accents: [0]};
    },
  }, {animate: false, label: 'Beat'});
  const unsubscribeSteps = subscribe(() => steps.redraw());

  const tones = () => span().chord.tones;
  // The keyboard is also played (DEC-114): a held key joins the marks, and plays no sound here.
  const played = new Set<number>();
  const keyboard = mountKeyboard(keyboardHost, {
    snapshot: (): KeyboardState => {
      // Two notes an octave apart fall on one key, which is drawn once.
      const sounding = new Map(tones().map((tone) => [inOctave(tone.midi), tone]));
      return {
        low: OCTAVE, high: OCTAVE + 11,
        marks: [
          ...[...sounding].filter(([midi]) => !played.has(midi)).map(([midi, tone]) => ({midi, role: tone.role, mark: '', label: markOf(tone.label), since: span().start})),
          ...[...played].map((midi) => ({midi, role: 'other' as const})),
        ],
        now,
      };
    },
    subscribe,
    setNote: (midi, on) => {
      if (on) played.add(midi);
      else played.delete(midi);
      emit(pulses);
    },
  }, {fitToWidth: true, keyName});
  // The notes sounding now as the score writes them, on a grand staff: what `<score-pitch type="staff">` engraves (DEC-157).
  const staff = mountStaff(staffHost, {
    snapshot: (): StaffState => ({
      marks: writtenStaffMarks(material.written.filter((note) => note.start <= now && now < note.end), 'grand'),
      system: 'grand',
    }),
    subscribe,
  }, {fit: 'content'});
  // The guitarist's hand (DEC-129): the arrangement's shape at the playhead, every note of it held and the
  // ones sounding full, each a letter in its dot, as `<score-pitch type="fretboard">` shows it.
  const fretboard = mountFretboard(fretboardHost, {
    snapshot: (): FretboardState => {
      const at = span().stampStart;
      const sounding = arrangement.soundingAt(at);
      const resting = (arrangement.shapeAt(at)?.positions ?? []).filter((position, index, all) =>
        all.findIndex((other) => other.string === position.string) === index && !sounding.some((other) => other.string === position.string));
      return {
        strings: STRINGS.length, firstFret: 'auto', fretCount: 5,
        marks: [...sounding, ...resting].map((position) => {
          const label = keyName(position.midi);
          return {stringIndex: position.string, fret: position.fret, midi: position.midi, label, mark: markOf(label), active: true, weight: sounding.includes(position) ? 1 : .35};
        }),
        stringLabels: STRINGS, inlays: INLAYS, now,
      };
    },
    subscribe,
  }, {density: 'compact', release: 0});

  const flow = mountFlowLane(laneHost, {
    snapshot: (): FlowLaneState => ({
      bands: spans.flatMap((entry): FlowBand[] => {
        const shared = {start: entry.start, end: entry.end, stampStart: entry.stampStart, stampEnd: entry.stampEnd, tone: entry.chord.rootPitchClass, ...(entry.chord.group ? {group: entry.chord.group} : {})};
        return [
          {id: entry.id, track: 0, primary: entry.chord.symbol, ...shared},
          {id: `${entry.id}-pitches`, track: 1, primary: entry.chord.pitchNames, ...shared},
        ];
      }),
      tracks: [{id: 'chords', label: 'Chords'}, {id: 'pitches', label: 'Pitches'}],
      ruler: Array.from({length: Math.ceil(duration) + 1}, (_, at) => ({at, label: `${at}s`, major: true})),
      span: {start: 0, end: duration},
      now,
      playing: true,
    }),
    position: (tick: FrameTick) => positionAt(tick.at),
    seek: (position) => seek(position),
    selectBand: (_id, band) => seek(band.start),
    subscribe: subscribeChanges,
  }, {formatPosition: (position) => `${position.toFixed(1)} seconds`});

  const readings = (): ChordNameCandidate[] => {
    const {chord} = span();
    const all: ChordNameCandidate[] = [{symbol: chord.symbol, full: chord.full}, ...chord.alternates.map((entry) => ({symbol: entry.symbol, note: entry.note}))];
    // The key is the reading's identity: the same symbol one pass later is a new reading.
    return [...all.slice(reading), ...all.slice(0, reading)].map((candidate, at) => ({...candidate, key: `${span().id}:${reading}:${at}`}));
  };
  // The plate names the notes sounding now, as the keyboard, staff and fretboard show them: it changes when they
  // do. An arpeggio's spans are shorter than the plate's pop, so it is given no approach and no pop, and keeps
  // its rows in place while the note sets change.
  const plate = mountNameplate(plateHost, {
    snapshot: (): NameplateState => {
      const [primary, ...alternates] = readings();
      // A chord's notes stand under its name; notes that spell no chord are their own name.
      const {group, voicing} = span().chord;
      return {primary, alternates, voicing: group ? voicing : []};
    },
    selectAlternate: (offset) => {
      reading = (reading + offset + 1) % (span().chord.alternates.length + 1);
      emit(changes);
    },
    subscribe: subscribeChanges,
  }, {popDuration: 0, stableLayout: true});

  // The six notes the excerpt strikes most, by name, in one order throughout: what grows is how often each has
  // been heard, over how often it comes.
  const struck = new Map<string, DemoWrittenNote[]>();
  for (const note of material.written) {
    const name = `${note.step}${note.alter > 0 ? '#' : note.alter < 0 ? 'b' : ''}`;
    struck.set(name, [...(struck.get(name) ?? []), note]);
  }
  const ranked = [...struck].sort((a, b) => b[1].length - a[1].length || a[1][0].start - b[1][0].start).slice(0, 6);
  const most = Math.max(1, ranked[0]?.[1].length ?? 1);
  const chips = mountChipStrip(chipHost, {
    snapshot: (): ChipStripState => ({
      items: ranked.map(([name, notes]): ChipItem => {
        const heard = notes.filter((note) => note.start <= now).length;
        return {
          id: name, start: notes[0].start, end: notes[0].end, primary: name, trailing: String(heard),
          occurrences: notes.map((note) => note.start),
          meter: heard / most, meterGhost: notes.length / most,
        };
      }),
    }),
    selectItem: (_id, item) => {
      seek(item.start);
    },
    subscribe: subscribeChanges,
  });

  // The wheel turns once a beat, to the root of the chord on it or its lowest note: a needle that followed every note of an arpeggio
  // would never come to rest.
  const beats = Array.from({length: Math.floor(material.quarters)}, (_, at) =>
    (spans.find((entry) => entry.stampStart <= at && at < entry.stampEnd) ?? spans[0]).chord.fifthsIndex);
  const wheel = mountWheel(wheelHost, {
    snapshot: (): WheelState => {
      const beat = Math.max(0, Math.min(beats.length - 1, Math.floor(span().stampStart)));
      const weights = new Map<number, number>();
      for (const at of beats.slice(0, beat + 1)) weights.set(at, (weights.get(at) ?? 0) + 1);
      const most = Math.max(1, ...weights.values());
      const at = beats[beat];
      return {
        outer: FIFTHS.map((label, index) => ({id: label, label, weight: (weights.get(index) ?? 0) / most, active: index === at})),
        ...(at < 0 ? {} : {needle: {at, spread: 0, label: `Root ${FIFTHS[at]}`}}),
        trail: beats.slice(Math.max(0, beat - 3), beat).filter((each) => each >= 0).map((each) => ({at: each})),
      };
    },
    subscribe: subscribeChanges,
  });

  let destroyed = false;
  const poll = (): void => {
    if (destroyed) return;
    now = positionAt(clockNow());
    flow.tick();
    plate.tick();
    const landed = spanAt(now);
    emit(pulses);
    if (landed === index) return;
    index = landed;
    reading = 0;
    emit(changes);
  };
  const timer = view?.setInterval(poll, POLL_MS);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (timer !== undefined) view?.clearInterval(timer);
      unsubscribeSteps();
      for (const handle of [timeline, steps, keyboard, staff, fretboard, flow, plate, chips, wheel]) handle.destroy();
      pulses.clear();
      changes.clear();
      grid.remove();
    },
  };
}
