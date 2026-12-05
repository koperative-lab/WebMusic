import {Pitch, Rational, type Score} from '@webmusic/score';
import {inspectScoreChords} from '@webmusic/score/analyze';
import {arrangeForGuitar, type GuitarArrangement, type WrittenStaffNote} from '@webmusic/score/view';
import type {HarmonyVoice} from '@webmusic/ui/harmony';
import {loadArabesqueScore} from '../../components/headless/arabesque-score';
import type {UiObjectDemoHandle} from './types';

export interface DemoTone {
  midi: number;
  diatonic: number;
  label: string;
  /** The written accidental, as a staff draws it beside the note. */
  accidental?: 'sharp' | 'flat' | 'double-sharp' | 'double-flat';
  role?: HarmonyVoice['role'];
}
export interface DemoChord {
  symbol: string;
  full: string;
  pitchNames: string;
  description: string;
  rootPitchClass: number;
  fifthsIndex: number;
  tones: readonly DemoTone[];
  voicing: readonly HarmonyVoice[];
  alternates: readonly {symbol: string; note: string}[];
  group?: string;
}
export interface DemoSpan {
  id: string;
  chord: DemoChord;
  start: number;
  end: number;
  stampStart: number;
  stampEnd: number;
}
/** One written note of the excerpt as its score writes it, with when it sounds in seconds. */
export interface DemoWrittenNote extends WrittenStaffNote {
  start: number;
  end: number;
}
/** One bar of the excerpt, in seconds and in quarters. */
export interface DemoBar {
  number: number;
  start: number;
  end: number;
  stampStart: number;
  stampEnd: number;
}

export interface ArabesqueMaterial {
  spans: readonly DemoSpan[];
  /** The excerpt's bars, as the score measures them. */
  bars: readonly DemoBar[];
  /** Where a guitarist's hand plays each note (DEC-129), as `<score-pitch type="fretboard">` shows it. */
  arrangement: GuitarArrangement;
  /** The excerpt's notes as written, which `<score-pitch type="staff">` engraves while they sound (DEC-139). */
  written: readonly DemoWrittenNote[];
  chords: readonly DemoChord[];
  duration: number;
  quarters: number;
  pitchClasses: readonly number[];
  low: number;
  high: number;
}

/** Exact simultaneous source notes; no invented progression, function or key estimate. */
export function projectArabesqueMaterial(score: Score): ArabesqueMaterial {
  const quarters = Math.min(16, score.durationQuarters.toFloat());
  const source = inspectScoreChords(score, {
    pitchMode: 'written', selection: {fromQuarters: 0, toQuarters: quarters},
  });
  const chords = new Map<string, DemoChord>();
  const sounding = source.spans.map((span): DemoSpan => {
    const primary = span.primary;
    const pitches = span.pitches.map((name) => Pitch.parse(name));
    const root = primary ? Pitch.parse(`${primary.root}4`) : pitches[0];
    const rootPitchClass = ((root.midi % 12) + 12) % 12;
    const tones = pitches.map((pitch): DemoTone => {
      const degree = (7 + 'CDEFGAB'.indexOf(pitch.step) - 'CDEFGAB'.indexOf(root.step)) % 7;
      const role = primary ? ({0: 'root', 2: 'third', 4: 'fifth', 6: 'seventh'} as const)[degree as 0 | 2 | 4 | 6] : undefined;
      const accidental = ({1: 'sharp', [-1]: 'flat', 2: 'double-sharp', [-2]: 'double-flat'} as const)[pitch.alter as 1 | -1 | 2 | -2];
      return {midi: pitch.midi, diatonic: pitch.octave * 7 + 'CDEFGAB'.indexOf(pitch.step), label: pitch.toString(), ...(accidental ? {accidental} : {}), ...(role ? {role} : {})};
    });
    // Keep distinct voicings distinct: every displayed tone belongs to this span.
    const key = JSON.stringify(span.pitches);
    let chord = chords.get(key);
    if (!chord) {
      chord = {
        symbol: span.label,
        full: primary ? `${primary.root} ${primary.quality}` : `Source pitches ${span.label}`,
        pitchNames: span.pitches.join(' · '),
        description: primary ? 'Exact spelled chord' : 'Source pitch collection',
        rootPitchClass,
        fifthsIndex: (rootPitchClass * 7) % 12,
        tones,
        voicing: tones.map(({label, role}) => ({label, ...(role ? {role} : {})})),
        alternates: span.candidates.slice(1).map((entry) => ({symbol: entry.symbol, note: 'Exact spelled candidate'})),
        ...(primary ? {group: 'matched'} : {}),
      };
      chords.set(key, chord);
    }
    return {
      id: span.id, chord,
      start: score.timeMap.quartersToSeconds(Rational.from(span.startQuarters)),
      end: score.timeMap.quartersToSeconds(Rational.from(span.endQuarters)),
      stampStart: span.startQuarters, stampEnd: span.endQuarters,
    };
  });
  if (!sounding.length) throw new Error('The Arabesque excerpt contains no pitched notes.');
  const duration = score.timeMap.quartersToSeconds(Rational.from(quarters));
  const silence: DemoChord = {
    symbol: 'Silence', full: 'No sounding source notes', pitchNames: '', description: 'Source silence',
    rootPitchClass: -1, fifthsIndex: -1, tones: [], voicing: [], alternates: [],
  };
  const spans: DemoSpan[] = [];
  let previousSeconds = 0;
  let previousQuarters = 0;
  for (const span of sounding) {
    if (span.start > previousSeconds) spans.push({
      id: `silence-${previousQuarters}`, chord: silence,
      start: previousSeconds, end: span.start, stampStart: previousQuarters, stampEnd: span.stampStart,
    });
    spans.push(span);
    previousSeconds = span.end;
    previousQuarters = span.stampEnd;
  }
  if (previousSeconds < duration) spans.push({
    id: `silence-${previousQuarters}`, chord: silence,
    start: previousSeconds, end: duration, stampStart: previousQuarters, stampEnd: quarters,
  });
  const midis = spans.flatMap((span) => span.chord.tones.map((tone) => tone.midi));
  const seconds = (at: number) => score.timeMap.quartersToSeconds(Rational.from(at));
  const bars = score.measures
    .map((measure) => ({number: measure.number, stampStart: measure.onsetQuarters.toFloat(), stampEnd: measure.onsetQuarters.add(measure.durationQuarters).toFloat()}))
    .filter((bar) => bar.stampStart < quarters)
    .map((bar): DemoBar => ({...bar, stampEnd: Math.min(bar.stampEnd, quarters), start: seconds(bar.stampStart), end: seconds(Math.min(bar.stampEnd, quarters))}));
  const written = score.parts.flatMap((part) => part.notes.flatMap((note): DemoWrittenNote[] => {
    const onset = note.onsetQuarters.toFloat();
    if (note.rest || !note.pitch || onset >= quarters) return [];
    return [{
      midi: note.pitch.midi, step: note.pitch.step, alter: note.pitch.alter, octave: note.pitch.octave,
      quarters: note.duration.base.toFloat(), dots: note.duration.dots,
      ...(note.staff === undefined ? {} : {staff: note.staff}), voice: `${part.id}/${note.voice}`,
      start: seconds(onset), end: score.timeMap.quartersToSeconds(note.onsetQuarters.add(note.duration.quarters)),
    }];
  }));
  return {
    spans, bars, arrangement: arrangeForGuitar(score), written, chords: [...chords.values()], quarters, duration,
    pitchClasses: [...new Set(midis.map((midi) => ((midi % 12) + 12) % 12))],
    low: Math.min(...midis), high: Math.max(...midis),
  };
}

let material: Promise<ArabesqueMaterial> | undefined;
export function loadArabesqueMaterial(): Promise<ArabesqueMaterial> {
  return material ??= loadArabesqueScore('mxl').then(projectArabesqueMaterial).catch((error: unknown) => {
    material = undefined;
    throw error;
  });
}

/** Find an exact active source span; a negative index represents source silence. */
export function sourceSpanAt(spans: readonly DemoSpan[], seconds: number): number {
  return spans.findIndex((span) => span.start <= seconds && seconds < span.end);
}

/**
 * Mount `mount` once `load` has what it needs. A shared load is cached by the
 * caller; disposing this borrower prevents its late UI installation. A failed
 * load, or a mount that throws, shows one line with a Retry button in the
 * host — the one line a canvas may carry (DEC-071).
 */
export function mountLoaded<T>(
  host: HTMLElement,
  load: () => Promise<T>,
  mount: (host: HTMLElement, data: T) => UiObjectDemoHandle,
): UiObjectDemoHandle {
  let destroyed = false;
  let pending = false;
  let inner: UiObjectDemoHandle | undefined;
  const status = host.ownerDocument.createElement('p');
  status.setAttribute('role', 'status');
  host.append(status);
  const attempt = async () => {
    if (destroyed || pending || inner) return;
    pending = true;
    status.textContent = 'Loading Arabesque No. 1…';
    delete host.dataset.objectDemoError;
    try {
      const data = await load();
      if (destroyed) return;
      inner = mount(host, data);
      status.remove();
    } catch (error) {
      if (destroyed) return;
      inner?.destroy(); inner = undefined;
      host.dataset.objectDemoError = error instanceof Error ? error.message : String(error);
      status.textContent = `Could not load Arabesque No. 1: ${host.dataset.objectDemoError}. `;
      const retry = host.ownerDocument.createElement('button');
      retry.type = 'button'; retry.textContent = 'Retry'; retry.onclick = () => { void attempt(); };
      status.append(retry);
      if (!status.isConnected) host.append(status);
    } finally { pending = false; }
  };
  void attempt();
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true; inner?.destroy(); inner = undefined; status.remove();
      delete host.dataset.objectDemoError;
    },
  };
}

/** The score material of Arabesque No. 1's opening, loaded once and shared. */
export function mountArabesqueMaterial(
  host: HTMLElement,
  mount: (host: HTMLElement, data: ArabesqueMaterial) => UiObjectDemoHandle,
): UiObjectDemoHandle {
  return mountLoaded(host, loadArabesqueMaterial, mount);
}
