// One set of FFT bins, normalization, smoothing and onset history for live
// and decoded audio. Polling owns the clock on a live source. For a clip
// each window is centered at i / fps, regardless of playback or seek order.
import {nextTask} from '@webmusic/kernel/tick';
import {isSample} from '../../core/dsp/analysis-input';
import {copyClipPcmRange, type AudioClip} from '../../core/model/AudioClip';
import {chromaFromSpectrum} from '../core/chroma';
import {stereoCorrelation} from '../core/meter-math';
import {createFftJsBackend, hannWindow} from '../core/spectrogram';
import {audioTimeline, type AudioFrameOptions, type AudioTimeline, type AudioTimelineOptions} from '../core/timeline';
import {acquireReading, readingPool, type AudioAnalysisLease} from './shared';

const DEFAULT_RANGES = [[25, 180], [180, 2000], [2000, 16000]] as const;
const unit = (n: number) => Math.max(0, Math.min(1, n));

function settings(options: AudioFrameOptions) {
  const {bands = 24, ranges = DEFAULT_RANGES, smoothing = 0, fftSize = 4096} = options;
  if (!Number.isInteger(fftSize) || fftSize < 64 || fftSize > 32768 || (fftSize & (fftSize - 1)) !== 0) throw new RangeError('Expected a power-of-two fftSize from 64 to 32768.');
  if (!Number.isInteger(bands) || bands < 1 || bands > 128) throw new RangeError('Expected 1 to 128 log bands.');
  if (!Number.isFinite(smoothing) || smoothing < 0 || smoothing >= 1) throw new RangeError('Expected a smoothing weight in [0, 1).');
  if (!Array.isArray(ranges) || ranges.length < 1 || ranges.length > 64) throw new RangeError('Expected 1 to 64 ranges.');
  const pairs = Array.from(ranges, pair => {
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) || pair[0] < 0 || pair[1] <= pair[0]) {
      throw new RangeError('Each range needs two increasing nonnegative edges in Hz.');
    }
    return [pair[0], pair[1]] as const;
  });
  return {bands, ranges: pairs, smoothing, fftSize};
}

/** Reads the live features of one window at a time, keeping the history that smoothing and onsets need. `createAudioFrameReader` returns it. */
export interface AudioFrameReader {
  /** One complete window per channel, each exactly fftSize samples. A sample that is NaN or infinite counts as silence. */
  read(channels: readonly Float32Array[]): Record<string, number>;
  /** Discard smoothing and onset history, for example after a seek. */
  reset(): void;
}

/** Read successive PCM windows without creating a player, a clock or a timer. */
export function createAudioFrameReader(sampleRate: number, options: AudioFrameOptions = {}): AudioFrameReader {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Expected a positive sample rate.');
  const {fftSize, bands, ranges, smoothing} = settings(options);
  const binHz = sampleRate / fftSize, nyquist = sampleRate / 2;
  const fft = createFftJsBackend(fftSize), window = hannWindow(fftSize);
  const scratch = new Float32Array(fftSize), magnitude = new Float32Array(fftSize / 2 + 1);
  const power = new Float64Array(magnitude.length);
  // Parseval, relative to a full-scale sine. Average power across channels
  // so anti-phase recordings retain their music even at correlation -1.
  const scale = 2 / (fftSize * window.reduce((sum, w) => sum + w * w, 0));
  const high = Math.min(nyquist, 16000), low = Math.min(high / 2, 40);
  const edge = (i: number) => low * (high / low) ** (i / bands);
  const limits = [...ranges, ...Array.from({length: bands}, (_, i) => [edge(i), edge(i + 1)])].map(([from, to]) => {
    const first = Math.ceil(from / binHz);
    const end = to >= nyquist ? power.length : Math.ceil(to / binHz);
    if (from >= nyquist) return [0, 0];
    if (first < end) return [first, end];
    const nearest = Math.round((from + to) / (2 * binHz));
    return [nearest, nearest + 1];
  });
  let history: Record<string, number> | undefined;
  const preceding = new Float64Array(ranges.length);
  return {
    reset() { history = undefined; preceding.fill(0); },
    read(channels) {
      if (!channels.length || channels.some(data => data.length !== fftSize)) throw new RangeError('Expected one complete FFT window per channel.');
      let squares = 0, peak = 0;
      power.fill(0);
      for (const channel of channels) {
        for (let i = 0; i < fftSize; i++) {
          const sample = isSample(channel[i]) ? channel[i] : 0;
          squares += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
          scratch[i] = sample * window[i];
        }
        const spectrum = fft.forward(scratch);
        for (let k = 0; k < spectrum.length; k++) power[k] += spectrum[k] * spectrum[k];
      }
      let strongest = 0;
      for (let i = 0; i < power.length; i++) {
        power[i] *= scale * (i === 0 || i === power.length - 1 ? 1 : 2) / channels.length;
        magnitude[i] = Math.sqrt(power[i]);
        if (i * binHz >= 20 && (!strongest || power[i] > power[strongest])) strongest = i;
      }
      const frequency = (k: number) => {
        if (!k || power[k] < 1e-7) return 0;
        const a = magnitude[k - 1], b = magnitude[k], c = magnitude[k + 1] ?? 0;
        const shift = a + c === 2 * b ? 0 : Math.max(-.5, Math.min(.5, .5 * (a - c) / (a + c - 2 * b)));
        return (k + shift) * binHz;
      };
      const frame: Record<string, number> = {
        rms: Math.sqrt(squares / (fftSize * channels.length)), peak,
        stereo: stereoCorrelation(channels[0], channels[1] ?? channels[0]), pitch: frequency(strongest),
      };
      const chroma = chromaFromSpectrum(magnitude, sampleRate);
      const maximum = Math.max(1e-6, ...chroma);
      for (let i = 0; i < 12; i++) frame['chroma' + i] = chroma[i] / maximum;
      for (let i = 0; i < limits.length; i++) {
        const [first, end] = limits[i];
        let sum = 0, best = first;
        for (let k = first; k < end; k++) {
          sum += power[k];
          if (power[k] > power[best]) best = k;
        }
        const db = 10 * Math.log10(Math.max(1e-12, sum));
        const key = i < ranges.length ? 'energy' + i : 'band' + (i - ranges.length);
        const value = unit(1 + db / 80);
        frame[key] = history ? smoothing * history[key] + (1 - smoothing) * value : value;
        if (i < ranges.length) {
          const hz = sum > 1e-6 ? frequency(best) : 0;
          frame['db' + i] = db;
          frame['midi' + i] = hz > 0 ? Math.max(1, Math.min(127, Math.round(69 + 12 * Math.log2(hz / 440)))) : 0;
          frame['onset' + i] = unit((value - preceding[i]) * 4);
          preceding[i] = value;
        }
      }
      history = {...frame};
      return frame;
    },
  };
}

const pool = readingPool<AudioTimeline>();

/** Borrow one compact timeline shared across readers of this clip and settings. */
export function acquireAudioTimeline(clip: AudioClip, options: AudioTimelineOptions = {}): AudioAnalysisLease<AudioTimeline> {
  const {fps = 20, signal} = options;
  if (!Number.isFinite(fps) || fps < 1 || fps > 120) throw new RangeError('Expected 1 to 120 frames per second.');
  const config = settings(options);
  const {fftSize} = config;
  return acquireReading(pool(clip), JSON.stringify({fps, ...config}), async stop => {
    if (!clip.hasSamples || !clip.length) throw new Error('Audio timeline requires a nonempty decoded clip.');
    const frames = Math.ceil(clip.duration * fps);
    const reader = createAudioFrameReader(clip.sampleRate, config);
    const channels = Array.from({length: clip.numberOfChannels}, () => new Float32Array(fftSize));
    const columns: Record<string, Float32Array> = {};
    let deadline = Date.now() + 10;
    for (let i = 0; i < frames; i++) {
      if (Date.now() >= deadline) {
        await nextTask();
        if (stop.aborted) throw new Error('Audio timeline released.');
        deadline = Date.now() + 10;
      }
      const first = Math.round(i * clip.sampleRate / fps) - fftSize / 2;
      const start = Math.max(0, first), end = Math.min(clip.length, first + fftSize);
      for (let c = 0; c < channels.length; c++) {
        const block = channels[c];
        if (end - start !== fftSize) block.fill(0);
        copyClipPcmRange(clip, c, start, block.subarray(start - first, end - first));
      }
      const row = reader.read(channels);
      if (i === 0) {
        if (frames * Object.keys(row).length > 32 * 1024 * 1024) throw new RangeError('Audio timeline exceeds 128 MiB. Reduce fps or bands.');
        for (const key of Object.keys(row)) columns[key] = new Float32Array(frames);
      }
      for (const key in row) columns[key][i] = row[key];
    }
    return audioTimeline({duration: clip.duration, frames, fps, columns});
  }, signal);
}
