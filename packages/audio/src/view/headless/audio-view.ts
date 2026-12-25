// ============================================================================
// createAudioView — the code-only view behind <audio-view> (DEC-172), as
// createScoreView is behind <score-view>.
//
// It holds what one recording drawn along time needs: the drawing type, the
// clip, the data each type draws — the clip's peaks, a spectrogram handed to
// it, and the pitch contour it tracks itself — and a timeline over the clip's
// duration for viewport, zoom, playhead and regions. It owns no element,
// canvas or clock and never decodes; a renderer, a framework or <audio-view>
// draws its snapshots.
// ============================================================================

import type {AudioClip, AudioPeaks} from '../../core';
import {computeClipPeaks, peaksDuration} from '../core/peaks';
import {computePitchContour, fitPitchRange, type PitchRange} from '../core/pitch';
import type {PitchContourData, SpectrogramData} from '../core/types';
import {AudioTimeline, type AudioTimelineOptions} from './timeline';

/** The three drawings of one recording along time. */
export type AudioViewType = 'waveform' | 'spectrogram' | 'pitch';

/** Where the pitch contour stands: given, being tracked, tracked, failed, or none to draw. */
export type AudioViewPitchStatus = 'none' | 'tracking' | 'ready' | 'error';

export interface AudioViewOptions extends Omit<AudioTimelineOptions, 'durationSeconds'> {
  /** The drawing; default `waveform`. */
  type?: AudioViewType;
  /** Peaks to draw instead of the clip's own, such as a file's precomputed pyramid. */
  peaks?: AudioPeaks;
  /** The spectrogram to draw; the view computes none itself. */
  spectrogram?: SpectrogramData;
  /** A pitch contour to draw instead of tracking the clip's. */
  pitch?: PitchContourData;
}

/** Immutable state published by {@link AudioView}. */
export interface AudioViewState {
  readonly type: AudioViewType;
  readonly clip?: AudioClip;
  /** Seconds: the clip's, else the peaks', else 0. */
  readonly duration: number;
  readonly spectrogram?: SpectrogramData;
  readonly pitch: {
    readonly status: AudioViewPitchStatus;
    readonly data?: PitchContourData;
    /** The range fitted to the contour, when it has pitched frames. */
    readonly range?: PitchRange;
    readonly error?: Error;
  };
}

/** Called with the new state after an audio view changes. */
export type AudioViewListener = (state: AudioViewState) => void;

/** A code-only view of one recording along time. */
export interface AudioView {
  /** Viewport, zoom, playhead and regions over the view's duration. */
  readonly timeline: AudioTimeline;
  readonly state: AudioViewState;
  /** The peaks a waveform draws: those given, else the clip's, computed once per clip. */
  peaks(): AudioPeaks | undefined;
  setType(type: AudioViewType): AudioViewState;
  /** Replace the clip; its peaks and pitch are derived again, and a pitch still tracked for the old one is aborted. */
  setClip(clip: AudioClip | undefined): AudioViewState;
  setPeaks(peaks: AudioPeaks | undefined): AudioViewState;
  setSpectrogram(data: SpectrogramData | undefined): AudioViewState;
  /** Give a contour to draw; `undefined` returns to tracking the clip's. */
  setPitch(data: PitchContourData | undefined): AudioViewState;
  /** Observe later states; read `state` for the current one. */
  subscribe(listener: AudioViewListener): () => void;
  /** Abort tracking and drop listeners. Idempotent. */
  dispose(): void;
}

const TYPES: ReadonlySet<string> = new Set<AudioViewType>(['waveform', 'spectrogram', 'pitch']);

/**
 * Create a code-only view of `clip`. Pitch is tracked — off the caller's
 * stack, aborted when the clip changes — once the type is `pitch` and no
 * contour was given; listeners hear when it is ready or failed.
 */
export function createAudioView(clip?: AudioClip, options: AudioViewOptions = {}): AudioView {
  const {type: initialType, peaks: initialPeaks, spectrogram: initialSpectrogram, pitch: initialPitch, ...timelineOptions} = options;
  const listeners = new Set<AudioViewListener>();
  let type: AudioViewType = initialType !== undefined && TYPES.has(initialType) ? initialType : 'waveform';
  let currentClip = clip;
  let givenPeaks = initialPeaks;
  let derivedPeaks: {clip: AudioClip; peaks: AudioPeaks | undefined} | undefined;
  let spectrogram = initialSpectrogram;
  let givenPitch = initialPitch;
  let tracked: {clip: AudioClip; abort: AbortController; data?: PitchContourData; error?: Error} | undefined;
  let disposed = false;

  const durationOf = (): number => currentClip?.duration ?? (givenPeaks ? peaksDuration(givenPeaks) : 0);
  const timeline = new AudioTimeline({...timelineOptions, durationSeconds: durationOf()});

  function pitchState(): AudioViewState['pitch'] {
    const data = givenPitch ?? tracked?.data;
    if (data) {
      const range = fitPitchRange(data);
      return Object.freeze({status: 'ready', data, ...(range ? {range} : {})});
    }
    if (tracked?.error) return Object.freeze({status: 'error', error: tracked.error});
    if (tracked) return Object.freeze({status: 'tracking'});
    return Object.freeze({status: 'none'});
  }

  function snapshot(): AudioViewState {
    return Object.freeze({
      type,
      ...(currentClip ? {clip: currentClip} : {}),
      duration: durationOf(),
      ...(spectrogram ? {spectrogram} : {}),
      pitch: pitchState(),
    });
  }

  let state = snapshot();

  function publish(): AudioViewState {
    const published = state = snapshot();
    for (const listener of [...listeners]) {
      if (disposed || state !== published) break;
      if (listeners.has(listener)) listener(published);
    }
    return state;
  }

  function cancelTracking(): void {
    const held = tracked;
    tracked = undefined;
    held?.abort.abort();
  }

  /** Track the clip's pitch when a pitch drawing needs it and none was given. */
  function track(): void {
    if (disposed || type !== 'pitch' || givenPitch || !currentClip?.hasSamples || tracked?.clip === currentClip) return;
    cancelTracking();
    const abort = new AbortController();
    const tracking: NonNullable<typeof tracked> = {clip: currentClip, abort};
    tracked = tracking;
    void computePitchContour(currentClip, {signal: abort.signal}).then((data) => {
      if (tracked !== tracking) return;
      tracking.data = data;
      publish();
    }, (cause: unknown) => {
      if (tracked !== tracking || abort.signal.aborted) return;
      tracking.error = cause instanceof Error ? cause : new Error(String(cause));
      publish();
    });
  }

  const assertActive = (): void => {
    if (disposed) throw new Error('AudioView has been disposed.');
  };

  const view: AudioView = {
    timeline,
    get state() { return state; },
    peaks() {
      if (givenPeaks) return givenPeaks;
      if (!currentClip) return undefined;
      if (derivedPeaks?.clip !== currentClip) derivedPeaks = {clip: currentClip, peaks: computeClipPeaks(currentClip)};
      return derivedPeaks.peaks;
    },
    setType(next) {
      assertActive();
      if (!TYPES.has(next)) throw new RangeError(`Unknown audio view type: ${String(next)}`);
      if (next === type) return state;
      type = next;
      track();
      return publish();
    },
    setClip(next) {
      assertActive();
      if (next === currentClip) return state;
      currentClip = next;
      derivedPeaks = undefined;
      if (tracked && tracked.clip !== next) cancelTracking();
      timeline.setDuration(durationOf());
      track();
      return publish();
    },
    setPeaks(next) {
      assertActive();
      if (next === givenPeaks) return state;
      givenPeaks = next;
      timeline.setDuration(durationOf());
      return publish();
    },
    setSpectrogram(next) {
      assertActive();
      if (next === spectrogram) return state;
      spectrogram = next;
      return publish();
    },
    setPitch(next) {
      assertActive();
      if (next === givenPitch) return state;
      givenPitch = next;
      if (next) cancelTracking();
      else track();
      return publish();
    },
    subscribe(listener) {
      assertActive();
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelTracking();
      listeners.clear();
    },
  };
  track();
  state = snapshot();
  return view;
}

