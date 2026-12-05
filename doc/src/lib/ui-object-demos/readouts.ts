import {
  mountChipStrip, mountFlowLane, mountNameplate, mountWheel,
  type ChipItem, type ChipStripState, type ChordNameCandidate, type FlowBand, type FlowLaneState,
  type FrameTick, type NameplateState, type WheelState,
} from '@webmusic/ui/harmony';
import {mountFretboard, mountKeyboard, mountStaff, type FretboardState, type KeyboardState, type StaffState} from '@webmusic/ui/pitch';
import {mountSteps} from '@webmusic/ui/signal';
import {mountTimeline, type TimelineState} from '@webmusic/ui/timeline';
import {mountArabesqueMaterial, sourceSpanAt, type ArabesqueMaterial, type DemoSpan} from './arabesque-material';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {objectCards, type UiObjectDemoHandle} from './types';

/** Whether middle C is called C4 is a convention, so the caller supplies it. */
const OCTAVES: ReadonlyMap<number, string> = new Map([[48, 'C3'], [60, 'C4'], [72, 'C5'], [84, 'C6']]);
/** The clefs, as glyph strings: the staff positions them and knows nothing else. */
const CLEFS = {upper: '\u{1D11E}', lower: '\u{1D122}'} as const;
/** The strings low to high, named as `<score-pitch type="fretboard">` names them; a tuning is the caller's. */
const STRINGS: readonly string[] = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
const INLAYS: readonly number[] = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
/** A note's letter, and its sharp or flat, as the fretboard prints it in its dot. */
const markOf = (label: string): string => label.replace(/-?\d+$/, '').replace('♯', '#').replace('♭', 'b');
/** How the canvas spells a key it is asked to name: its own choice, since the kit spells none. */
const KEY_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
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
  const {spans, chords, duration, bars, arrangement} = material;
  // The keyboard spans whole octaves, C to B, around every note the excerpt plays.
  const low = Math.floor(material.low / 12) * 12;
  const high = Math.ceil((material.high + 1) / 12) * 12 - 1;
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
  // The staff is as wide as its clef and chord, as `<score-pitch type="staff">` draws it, centred in its card.
  const staffHost = document.createElement('div');
  staffHost.style.width = 'min(100%, 11rem)';
  body('staff').append(staffHost);
  // The wheel is as tall as it is wide: a narrower box keeps it, and its
  // centre line, inside the card.
  const wheelHost = document.createElement('div');
  wheelHost.style.width = 'min(100%, 6.5rem)';
  body('wheel').append(wheelHost);

  // A region for each bar, the one playing selected: a note per region is too dense to read.
  const timeline = mountTimeline(timelineHost, {
    snapshot: (): TimelineState => ({
      duration,
      playhead: now,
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
    snapshot: (): KeyboardState => ({
      low, high,
      marks: [
        ...tones().filter((tone) => !played.has(tone.midi)).map((tone) => ({midi: tone.midi, role: tone.role, since: span().start})),
        ...[...played].map((midi) => ({midi, role: 'other' as const})),
      ],
      octaveLabels: OCTAVES,
      now,
    }),
    subscribe,
    setNote: (midi, on) => {
      if (on) played.add(midi);
      else played.delete(midi);
      emit(pulses);
    },
  }, {fitToWidth: true, keyName});
  // The notes sounding now, in one column: a chord on a grand staff, as `<score-pitch type="staff">` shows it.
  const staff = mountStaff(staffHost, {
    snapshot: (): StaffState => ({
      marks: tones().map((tone) => ({midi: tone.midi, diatonic: tone.diatonic, label: tone.label, role: tone.role,
        ...(tone.accidental ? {accidental: tone.accidental} : {}), column: 0, since: span().start})),
      system: 'grand', clefs: CLEFS, columns: 1, activeColumn: 0, now,
    }),
    subscribe,
  });
  // The guitarist's hand (DEC-129): the arrangement's shape at the playhead, every note of it held and the
  // ones sounding full, each a letter in its dot, as `<score-pitch type="fretboard">` shows it.
  const fretboard = mountFretboard(fretboardHost, {
    snapshot: (): FretboardState => {
      const at = span().stampStart;
      const shape = arrangement.shapeAt(at);
      return {
        strings: STRINGS.length, firstFret: 'auto', fretCount: 6,
        marks: (shape?.positions ?? []).map((position) => {
          const sounding = position.startQuarters <= at && at < position.endQuarters;
          const label = keyName(position.midi);
          return {stringIndex: position.string, fret: position.fret, midi: position.midi, label, mark: markOf(label), active: true, weight: sounding ? 1 : .35};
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
          {id: entry.id, track: 0, primary: entry.chord.symbol, secondary: entry.chord.description, ...shared},
          {id: `${entry.id}-pitches`, track: 1, primary: entry.chord.pitchNames, secondary: `q${entry.stampStart}`, ...shared},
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
      const next = spans[(index + 1) % spans.length];
      const [primary, ...alternates] = readings();
      return {
        primary, alternates, voicing: span().chord.voicing,
        history: spans.slice(Math.max(0, index - 3), index + 1).map((heard) => heard.chord.symbol),
        next: {symbol: next.chord.symbol, key: next.id},
      };
    },
    selectAlternate: (offset) => {
      reading = (reading + offset + 1) % (span().chord.alternates.length + 1);
      emit(changes);
    },
    subscribe: subscribeChanges,
  }, {popDuration: 0, stableLayout: true});

  const heard = () => spans.slice(0, index + 1);
  const chips = mountChipStrip(chipHost, {
    snapshot: (): ChipStripState => ({
      // A ranking: the six collections heard most so far, most first.
      items: chords.map((chord): ChipItem => {
        const every = spans.filter((entry) => entry.chord === chord);
        const soFar = heard().filter((entry) => entry.chord === chord);
        return {
          id: `${chord.symbol}:${chord.pitchNames}`,
          start: every[0].stampStart, end: every[0].stampEnd,
          primary: chord.symbol, roman: chord.pitchNames,
          spans: soFar.map((entry) => ({start: entry.stampStart, end: entry.stampEnd})),
          occurrences: soFar.map((entry) => entry.stampStart),
          meter: soFar.length / Math.max(1, heard().length),
          meterGhost: every.length / spans.length,
          tone: chord.rootPitchClass,
        };
      }).filter((item) => item.occurrences?.length)
        .sort((a, b) => (b.occurrences?.length ?? 0) - (a.occurrences?.length ?? 0) || a.start - b.start)
        .slice(0, 6),
    }),
    selectItem: (_id, item) => {
      const first = spans.find((entry) => entry.stampStart === item.occurrences?.[0]);
      if (first) seek(first.start);
    },
    subscribe: subscribeChanges,
  });

  const wheel = mountWheel(wheelHost, {
    snapshot: (): WheelState => {
      const {chord} = span();
      const weights = new Map<number, number>();
      for (const entry of heard()) weights.set(entry.chord.fifthsIndex, (weights.get(entry.chord.fifthsIndex) ?? 0) + 1);
      const most = Math.max(1, ...weights.values());
      return {
        outer: FIFTHS.map((label, at) => ({id: label, label, weight: (weights.get(at) ?? 0) / most, active: at === chord.fifthsIndex})),
        centre: {primary: 'Root', secondary: chord.description},
        ...(chord.fifthsIndex < 0 ? {} : {needle: {at: chord.fifthsIndex, spread: 0, label: `Root ${FIFTHS[chord.fifthsIndex]}`}}),
        trail: spans.slice(Math.max(0, index - 3), index).filter((entry) => entry.chord.fifthsIndex >= 0).map((entry) => ({at: entry.chord.fifthsIndex})),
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
