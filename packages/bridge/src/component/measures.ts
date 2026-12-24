// Measurements leave their analyzers (DEC-144): what an analysis component
// measures is sent out of a message outlet, timed on the audio clock, at a
// bounded rate — so a level moves a picture, an onset fires an action and a
// pitch sets a parameter, in a graph or an app, with no code.
//
// Audio analyzers measure their own analyser: `level` (RMS and peak in dB),
// `pitch` (MIDI number, frequency and clarity, sent only while a pitch is
// clear and within the piano's range), `bands` (low, middle and high
// energy, 0–1) and `onset` (a strength at each attack). Score's chord is sent
// by its Element when it changes.
//
// The rate is the contract: at most twenty messages a second on an outlet,
// and a value that did not move is not sent again.
//
// Ownership: a measurer borrows its analyser and owns its polling, released
// by its stop function.

import {createAudioFrameReader, createRealtimeAnalyzer, createTransientDetector, type AudioFrameOptions} from '@webmusic/audio/analyze/headless';
import {floatAtom, intAtom, message, type Message, type ProjectJsonObject} from '@webmusic/kernel/module';

/** What an analysis outlet sends. */
export type MeasureKind = 'level' | 'pitch' | 'bands' | 'onset' | 'chord';
/** The poll interval of a measuring analyser, in ms: twenty frames a second. */
export const MEASURE_INTERVAL_MS = 50;
/** The pitches a `pitch` outlet sends, in Hz: the piano's range, A0 to C8. */
export const LOWEST_HZ = 27.5;
export const HIGHEST_HZ = 4186.01;

const db = (linear: number) => linear > 1e-6 ? Math.round(20 * Math.log10(linear) * 10) / 10 : -120;
const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The settings of a `bands` outlet in a box's config, each with the option of Audio's frame reader it sets. */
const BAND_SETTINGS = [['bandRanges', 'ranges'], ['bandSmoothing', 'smoothing']] as const;

/**
 * The band settings `config` asks for that Audio accepts. Each is judged on its own: one that is refused is reported by
 * name and keeps its default, and costs neither the other nor anything else that is measured.
 */
function bandOptions(config: ProjectJsonObject, id: string, onError: (error: unknown) => void): Pick<AudioFrameOptions, 'ranges' | 'smoothing'> {
  const accepted: Record<string, unknown> = {};
  for (const [setting, option] of BAND_SETTINGS) {
    const value = config[setting];
    if (value === undefined) continue;
    try {
      createAudioFrameReader(48_000, {fftSize: 64, [option]: value});
      accepted[option] = value;
    } catch (error) {
      onError(new RangeError(`The setting ${setting} of ${id} cannot be used and keeps its default: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return accepted;
}

/** Options of {@link startMeasuring}: the measured box's ID and config, and where its failures go. */
export interface MeasureOptions {
  readonly id?: string;
  readonly config?: ProjectJsonObject;
  readonly onError?: (error: unknown) => void;
}

/**
 * Measure `analyser` and send what `outlets` ask for, each frame, timed at
 * the context's current time. Returns the function that stops it; nothing
 * starts on an analyser that cannot be read (a test's stand-in).
 */
export function startMeasuring(analyser: AnalyserNode, outlets: ReadonlyMap<MeasureKind, (value: Message) => void>, {id = 'the analyzer', config = {}, onError = () => {}}: MeasureOptions = {}): () => void {
  if (typeof analyser.getFloatTimeDomainData !== 'function' || typeof analyser.getByteFrequencyData !== 'function') return () => {};
  const wants = (kind: MeasureKind) => outlets.has(kind);
  const live = createRealtimeAnalyzer(analyser, {intervalMs: MEASURE_INTERVAL_MS, pitch: wants('pitch'), includeSpectrum: wants('onset'), includeTimeDomain: wants('bands')});
  const transients = wants('onset') ? createTransientDetector() : undefined;
  const last = new Map<MeasureKind, string>();
  const send = (kind: MeasureKind, value: Message) => {
    const key = value.atoms.map(atom => String(atom.value)).join(' ');
    if (kind !== 'onset' && last.get(kind) === key) return;
    last.set(kind, key);
    try { outlets.get(kind)!(value); } catch (error) { onError(error); }
  };
  try {
    // Use the same Hann window, edges, level reference and smoothing as acquireAudioTimeline.
    const bands = wants('bands') ? bandOptions(config, id, onError) : undefined;
    const makeReader = (fftSize: number) => createAudioFrameReader(analyser.context.sampleRate, {...bands, fftSize});
    let size = analyser.fftSize;
    let reader = bands && makeReader(size);
    live.start(frame => {
      const time = analyser.context.currentTime;
      if (wants('level')) send('level', message('level', [floatAtom(db(frame.rms)), floatAtom(db(frame.peak))], time));
      // A pitch outside the piano's range, A0 to C8, is a sound's period, not its note: a chord's common one, a rumble.
      if (wants('pitch') && frame.pitch && frame.pitch >= LOWEST_HZ && frame.pitch <= HIGHEST_HZ && (frame.clarity ?? 0) >= 0.8) {
        const midi = 69 + 12 * Math.log2(frame.pitch / 440);
        send('pitch', message('pitch', [floatAtom(round(midi, 2)), floatAtom(round(frame.pitch, 1)), floatAtom(round(frame.clarity ?? 0, 2))], time));
      }
      if (frame.timeDomainData && reader) {
        if (frame.timeDomainData.length !== size) reader = makeReader(size = frame.timeDomainData.length);
        const reading = reader.read([frame.timeDomainData]);
        send('bands', message('bands', Array.from({length: bands?.ranges?.length ?? 3}, (_, i) => floatAtom(round(reading['energy' + i]))), time));
      }
      if (frame.frequencyData && transients) {
        const seen = transients.observe({time: frame.time, rms: frame.rms, frequencyData: frame.frequencyData});
        if (seen.hit) send('onset', message('onset', [floatAtom(round(seen.strength, 2))], time));
      }
    });
  } catch (error) { onError(error); return () => {}; }
  return () => { try { live.stop(); } catch (error) { onError(error); } };
}

/** A chord as a message: `chord C maj 60 64 67`, or `chord none` between chords. */
export function chordMessage(chord: string | undefined, midis: readonly number[], time?: number): Message {
  if (!chord) return message('chord', [{type: 'symbol', value: 'none'}], time);
  return message('chord', [{type: 'symbol', value: chord}, ...midis.map(midi => intAtom(midi))], time);
}
