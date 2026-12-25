import type {BeatGrid} from '../../core/time/BeatGrid';
import {StreamingBeats} from '../core/streaming-beats';
import {tempoLimits} from '../core/tempo';
import {StreamingTempoOnsets} from '../core/tempo-onsets';

/** The input rate, bounds and history of `createTempoTracker`. */
export interface TempoTrackerOptions {
  /** Sample clock of all input channels in Hz. */
  sampleRate: number;
  /** Optional constraints in BPM. With neither set, infer candidate intervals from the attacks. */
  minBpm?: number;
  maxBpm?: number;
  /** Constrain bar detection to 2–12 beats. By default compare 2, 3 and 4. */
  beatsPerBar?: number;
  /** Maximum number of published beat markers, 8–4096. Default 128. */
  historySize?: number;
}

/** The tempo and the beats known up to the last sample. */
export interface TempoTrackerSnapshot {
  /** Time immediately after the most recent sample, including the reset offset. */
  readonly seconds: number;
  readonly status: 'listening' | 'tracking' | 'lost';
  /** Current local tempo, zero without a lock. */
  readonly bpm: number;
  /** Pulse reliability from 0 to 1, decaying after missed beats. */
  readonly confidence: number;
  /** Recent markers on the input time axis. Previously returned grids never change. */
  readonly grid?: BeatGrid;
  /** Only reported when the accent pattern supports a bar phase. */
  readonly beatsPerBar?: number;
  /** Fraction of the fitted pulse in [0, 1). */
  readonly phase?: number;
  /** Predicted next beat in input seconds. Predictions are excluded from the grid. */
  readonly nextBeat?: number;
}

/** Follows the beat of audio as it is pushed in. `createTempoTracker` returns it. */
export interface TempoTracker {
  readonly snapshot: TempoTrackerSnapshot;
  /** Append contiguous PCM once per sample, with a fixed channel count. A broken sample counts as silence. */
  push(input: Float32Array | readonly Float32Array[]): TempoTrackerSnapshot;
  /** Finish the partial analysis window and close this stream until reset. */
  flush(): TempoTrackerSnapshot;
  /** Forget all history and optionally set the next block's start time in seconds. */
  reset(startSeconds?: number): void;
}

/** Shared settings for direct PCM and the microphone's worklet reports. */
export function beatFollowerFactory(options: TempoTrackerOptions) {
  const {sampleRate, beatsPerBar, historySize = 128} = options;
  if (!Number.isFinite(sampleRate) || sampleRate < 1000 || sampleRate > 384000) {
    throw new RangeError('Tempo tracker sample rate must be between 1000 and 384000 Hz.');
  }
  const {minBpm, maxBpm} = tempoLimits(options);
  if (!Number.isInteger(historySize) || historySize < 8 || historySize > 4096) {
    throw new RangeError('Tempo tracker historySize must be an integer from 8 to 4096.');
  }

  return () => new StreamingBeats(minBpm, maxBpm, historySize, beatsPerBar);
}

/** A bounded, synchronous PCM tracker. No timer, browser context or audio node is owned. */
export function createTempoTracker(options: TempoTrackerOptions): TempoTracker {
  const {sampleRate} = options;
  const createFollower = beatFollowerFactory(options);
  let follower = createFollower();
  let onsets: StreamingTempoOnsets | undefined;
  let channelCount = 0, frames = 0, origin = 0;
  let ended = false;
  const read = () => Object.freeze(follower.read(origin + frames / sampleRate));
  let snapshot = read();

  return {
    get snapshot() { return snapshot; },
    push(input) {
      if (ended) throw new Error('Reset the tempo tracker before pushing more audio after flush().');
      const channels = input instanceof Float32Array ? [input] : input;
      // Reject the entire block before advancing any channel or analysis window.
      if (!Array.isArray(channels) || channels.some(data => !(data instanceof Float32Array))) {
        throw new TypeError('Expected Float32Array PCM.');
      }
      if (!channels.length || (channelCount && channelCount !== channels.length)) {
        throw new RangeError('Expected one or more channels with the same layout until reset().');
      }
      for (const data of channels) {
        if (data.length !== channels[0].length) throw new RangeError('All channels must be the same length.');
      }
      if (!channels[0].length) return snapshot;
      if (!onsets) {
        channelCount = channels.length;
        onsets = new StreamingTempoOnsets(sampleRate, channelCount, pulse => {
          follower.accept({...pulse, time: origin + pulse.time});
        });
      }
      onsets.push(channels);
      frames += channels[0].length;
      snapshot = read();
      return snapshot;
    },
    flush() {
      if (ended) return snapshot;
      onsets?.flush();
      onsets = undefined;
      ended = true;
      snapshot = read();
      return snapshot;
    },
    reset(startSeconds = 0) {
      if (startSeconds < 0 || !Number.isFinite(startSeconds) || !Number.isSafeInteger(Math.floor(startSeconds * sampleRate))) {
        throw new RangeError('Tempo tracker start time must be a nonnegative, sample-addressable time in seconds.');
      }
      origin = startSeconds;
      frames = channelCount = 0;
      ended = false;
      onsets = undefined;
      follower = createFollower();
      snapshot = read();
    },
  };
}
