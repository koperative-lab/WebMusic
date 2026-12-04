import {
  mountChipStrip, mountFlowLane, mountNameplate, mountWheel,
  type ChipItem, type ChipStripState, type ChordNameCandidate, type FlowBand, type FlowLaneState,
  type FrameTick, type NameplateState, type WheelState,
} from '@webmusic/ui/harmony';
import {mountFretboard, mountKeyboard, mountStaff, type FretboardState, type KeyboardState, type StaffState} from '@webmusic/ui/pitch';
import {mountTimeline, type TimelineState} from '@webmusic/ui/timeline';
import {mountArabesqueMaterial, sourceSpanAt, type ArabesqueMaterial, type DemoSpan} from './arabesque-material';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {objectCards, type UiObjectDemoHandle} from './types';

/** Whether middle C is called C4 is a convention, so the caller supplies it. */
const OCTAVES: ReadonlyMap<number, string> = new Map([[48, 'C3'], [60, 'C4'], [72, 'C5'], [84, 'C6']]);
/** The clefs, as glyph strings: the staff positions them and knows nothing else. */
const CLEFS = {upper: '\u{1D11E}', lower: '\u{1D122}'} as const;
const STRINGS: readonly string[] = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
/** The open pitch of each string; a tuning is the caller's. */
const TUNING: readonly number[] = [64, 59, 55, 50, 45, 40];
const INLAYS: readonly number[] = [3, 5, 7, 9, 12, 15, 17, 19, 21];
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
  const {spans, chords, duration} = material;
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
  const staffHost = body('staff');
  const fretboardHost = body('fretboard');
  const laneHost = body('flow-lane');
  const plateHost = body('nameplate');
  const chipHost = body('chip-strip');
  for (const host of [timelineHost, keyboardHost, staffHost, fretboardHost, laneHost, plateHost, chipHost]) host.dataset.stretch = '';
  // The wheel is as tall as it is wide: a narrower box keeps it, and its
  // centre line, inside the card.
  const wheelHost = document.createElement('div');
  wheelHost.style.width = 'min(100%, 6.5rem)';
  body('wheel').append(wheelHost);

  const timeline = mountTimeline(timelineHost, {
    snapshot: (): TimelineState => ({
      duration,
      playhead: now,
      regions: spans.filter((entry) => entry.chord.tones.length).map((entry) => ({
        id: entry.id, label: entry.chord.symbol, start: entry.start, end: entry.end, selected: entry === span(),
      })),
    }),
    seek,
    selectRegion: (id) => { const found = spans.find((entry) => entry.id === id); if (found) seek(found.start); },
    subscribe,
  }, {formatPosition: (position) => `${position.toFixed(1)} s`});

  const tones = () => span().chord.tones;
  // The keyboard is also played (DEC-114): a held key joins the marks, and plays no sound here.
  const played = new Set<number>();
  const keyboard = mountKeyboard(keyboardHost, {
    snapshot: (): KeyboardState => ({
      low: material.low, high: material.high,
      marks: [
        ...tones().filter((tone) => !played.has(tone.midi)).map((tone) => ({midi: tone.midi, label: tone.label, role: tone.role, since: span().start})),
        ...[...played].map((midi) => ({midi, role: 'other' as const})),
      ],
      ghostPitchClasses: material.pitchClasses,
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
  // Every column is drawn at once and the sounding one is the anchor, so the
  // music moves past a fixed line.
  const staff = mountStaff(staffHost, {
    snapshot: (): StaffState => ({
      marks: spans.flatMap((entry, column) => entry.chord.tones.map((tone) => ({
        midi: tone.midi, diatonic: tone.diatonic, label: tone.label, role: tone.role, column,
        ...(column === index ? {since: entry.start} : {}),
      }))),
      system: 'grand', clefs: CLEFS, columns: spans.length, activeColumn: index, follow: 'anchor', now,
    }),
    subscribe,
  });
  const fretboard = mountFretboard(fretboardHost, {
    snapshot: (): FretboardState => ({
      strings: STRINGS.length, firstFret: 'auto', fretCount: 5,
      marks: tones().flatMap((tone) => TUNING.flatMap((open, stringIndex) => {
        const fret = tone.midi - open;
        return fret >= 0 && fret <= 21 ? [{stringIndex, fret, midi: tone.midi, label: tone.label, role: tone.role, since: span().start}] : [];
      })),
      stringLabels: STRINGS, inlays: INLAYS, now,
    }),
    subscribe,
  }, {density: 'compact'});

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
    approach: (tick: FrameTick) => {
      const at = positionAt(tick.at);
      const current = spans[spanAt(at)];
      return (at - current.start) / (current.end - current.start);
    },
    selectAlternate: (offset) => {
      reading = (reading + offset + 1) % (span().chord.alternates.length + 1);
      emit(changes);
    },
    subscribe: subscribeChanges,
  });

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
      for (const handle of [timeline, keyboard, staff, fretboard, flow, plate, chips, wheel]) handle.destroy();
      pulses.clear();
      changes.clear();
      grid.remove();
    },
  };
}
