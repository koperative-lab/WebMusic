import type {AudioClip} from '@webmusic/audio';
import {computeSpectrogram} from '@webmusic/audio/analyze';
import {mountHistory, mountLevel, mountSpectroscope, mountTrace, type SignalHandle} from '@webmusic/ui/signal';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {loadArabesqueAudioExcerpt} from '../../components/headless/arabesque-audio';
import {mountLoaded} from './arabesque-material';
import {objectCards, type UiObjectDemoHandle} from './types';

/** The opening of the recording the canvas reads, in seconds. */
const EXCERPT_SECONDS = 12;
/** How much of the signal one reading spans. */
const WINDOW = 2048;
/** The trace's window, from a rising zero crossing so the wave stands still. */
const TRACE = 1024;
/** One column of the history per block. */
const BLOCK_SECONDS = .05;
const HISTORY_COLUMNS = 48;
/** The decibel range a level and a magnitude are read on, to 0…1. */
const FLOOR_DB = -60;
const SPECTRUM_RANGE_DB = 80;

const toUnit = (db: number, floor: number, top = 0): number => Math.max(0, Math.min(1, (db - floor) / (top - floor)));
const decibels = (value: number): number => 20 * Math.log10(Math.max(1e-9, value));

/**
 * Every signal object reading the opening of Arabesque No. 1's recording on
 * one visual clock that plays no sound: the level of each channel, the wave
 * where the clock is, its spectrum from the public `computeSpectrogram`, and
 * the level of each recent block as a history.
 */
export function mountSignalsFamily(host: HTMLElement): UiObjectDemoHandle {
  return mountLoaded(host, () => loadArabesqueAudioExcerpt(EXCERPT_SECONDS), mountSignals);
}

function mountSignals(host: HTMLElement, clip: AudioClip): UiObjectDemoHandle {
  const view = host.ownerDocument.defaultView;
  const channels = clip.channels() ?? [];
  const {sampleRate} = clip;
  const length = channels[0]?.length ?? 0;
  const duration = length / sampleRate;
  const mono = channels[0] ?? new Float32Array(0);

  // The spectrum is computed once, through the package's own analysis API.
  const spectrogram = computeSpectrogram(mono, sampleRate, {fftSize: WINDOW, maxFrames: 1200});
  const bins = spectrogram.binsPerFrame;
  let loudest = 0;
  for (const value of spectrogram.magnitudes) if (value > loudest) loudest = value;
  const topDb = decibels(loudest);
  const unitSpectrum = new Float32Array(spectrogram.magnitudes.length);
  spectrogram.magnitudes.forEach((value, index) => { unitSpectrum[index] = toUnit(decibels(value), topDb - SPECTRUM_RANGE_DB, topDb); });

  // The history's blocks: one level for each 50 ms of the recording.
  const blockSize = Math.round(BLOCK_SECONDS * sampleRate);
  const blocks = Array.from({length: Math.floor(length / blockSize)}, (_, block) => {
    let sum = 0;
    for (let index = block * blockSize; index < (block + 1) * blockSize; index += 1) sum += mono[index]! * mono[index]!;
    return toUnit(decibels(Math.sqrt(sum / blockSize)), FLOOR_DB);
  });

  const started = view?.performance?.now?.() ?? Date.now();
  const seconds = (): number => (((view?.performance?.now?.() ?? Date.now()) - started) / 1000) % duration;
  const sampleAt = (): number => Math.min(length - WINDOW, Math.floor(seconds() * sampleRate));

  const holds = channels.map(() => 0);
  let heldAt = 0;
  const {grid, body} = objectCards(host, uiObjectFamily('signals'));
  const fill = {fill: true};
  // A meter is tall and slim: it takes the card's height and not its width.
  const meter = host.ownerDocument.createElement('div');
  meter.style.cssText = 'width:6rem;height:100%';
  body('level').append(meter);
  const handles: SignalHandle[] = [
    mountLevel(meter, {
      read: () => {
        const at = sampleAt();
        const now = seconds();
        // A held peak falls back by a tenth of the scale a second.
        const fall = Math.max(0, now - heldAt) * .1;
        heldAt = now;
        return {channels: channels.map((channel, index) => {
          let sum = 0;
          for (let sample = at; sample < at + WINDOW; sample += 1) sum += channel[sample]! * channel[sample]!;
          const level = toUnit(decibels(Math.sqrt(sum / WINDOW)), FLOOR_DB);
          holds[index] = Math.max(level, holds[index]! - fall);
          return {level, peak: holds[index]!};
        })};
      },
    }, {...fill, label: 'Level, left and right'}),
    mountTrace(body('trace'), {
      read: () => {
        const at = sampleAt();
        let start = at;
        for (let sample = at + 1; sample < at + WINDOW - TRACE; sample += 1) {
          if (mono[sample - 1]! < 0 && mono[sample]! >= 0) { start = sample; break; }
        }
        // Drawn twice as tall: a piano at a listening level rarely reaches half the scale.
        return {samples: Array.from(mono.subarray(start, start + TRACE), (value) => value * 2)};
      },
    }, fill),
    mountSpectroscope(body('spectroscope'), {
      read: () => {
        const frame = Math.min(spectrogram.times.length - 1, Math.max(0, Math.round(seconds() / duration * (spectrogram.times.length - 1))));
        return {magnitudes: unitSpectrum.subarray(frame * bins, (frame + 1) * bins), sampleRate};
      },
    }, {...fill, minFrequency: 30, maxFrequency: 16000}),
    mountHistory(body('history'), {
      read: () => {
        const block = Math.floor(seconds() / BLOCK_SECONDS);
        const values = Array.from({length: HISTORY_COLUMNS}, (_, index) => blocks[(block - HISTORY_COLUMNS + 1 + index + blocks.length) % blocks.length] ?? 0);
        return {values, threshold: .5};
      },
    }, {...fill, label: 'Level history'}),
  ];
  let destroyed = false;
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const handle of handles) handle.destroy();
      grid.remove();
    },
  };
}
