import React from 'react';
import type {ReactElement} from 'react';
import type {AudioClip} from '../core';
import type {AudioPlayerOptions} from '../play/headless';
import {AudioProvider} from './context';
import {AudioAnalysisSummary, type AudioAnalysisSummaryProps} from './analysis';
import {
  AudioPlayerControls,
  PitchView,
  SpectrogramView,
  WaveformView,
  type PitchViewProps,
  type SpectrogramViewProps,
  type WaveformViewProps,
} from './views';

type ProvidedViewProps<T> = Omit<T, 'clip' | 'player'>;

/** The props of `SimpleAudioPlayer`. */
export interface SimpleAudioPlayerProps {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
  className?: string;
  controlsClassName?: string;
}

/** A clip with a play toggle and a seek slider, as `SimpleScorePlayer` plays a score. */
export function SimpleAudioPlayer({clip, playerOptions, className, controlsClassName}: SimpleAudioPlayerProps): ReactElement {
  return (
    <AudioProvider clip={clip} playerOptions={playerOptions}>
      <div className={className}>
        <AudioPlayerControls className={controlsClassName} />
      </div>
    </AudioProvider>
  );
}

/** The props of `SimpleWaveform`. */
export interface SimpleWaveformProps extends ProvidedViewProps<WaveformViewProps> {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
}

/** A clip’s waveform with a player of its own. */
export function SimpleWaveform({clip, playerOptions, ...viewProps}: SimpleWaveformProps): ReactElement {
  return (
    <AudioProvider clip={clip} playerOptions={playerOptions}>
      <WaveformView {...viewProps} />
    </AudioProvider>
  );
}

/** The props of `SimpleSpectrogram`. */
export interface SimpleSpectrogramProps extends ProvidedViewProps<SpectrogramViewProps> {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
}

/** A clip’s spectrogram with a player of its own. */
export function SimpleSpectrogram({clip, playerOptions, ...viewProps}: SimpleSpectrogramProps): ReactElement {
  return (
    <AudioProvider clip={clip} playerOptions={playerOptions}>
      <SpectrogramView {...viewProps} />
    </AudioProvider>
  );
}

/** The props of `SimplePitch`. */
export interface SimplePitchProps extends ProvidedViewProps<PitchViewProps> {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
}

/** A clip’s pitch contour with a player of its own. */
export function SimplePitch({clip, playerOptions, ...viewProps}: SimplePitchProps): ReactElement {
  return (
    <AudioProvider clip={clip} playerOptions={playerOptions}>
      <PitchView {...viewProps} />
    </AudioProvider>
  );
}

/** The props of `SimpleAudioWorkspace`; `false` leaves a view out. */
export interface SimpleAudioWorkspaceProps {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
  className?: string;
  controlsClassName?: string;
  waveform?: ProvidedViewProps<WaveformViewProps> | false;
  spectrogram?: ProvidedViewProps<SpectrogramViewProps> | false;
  pitch?: ProvidedViewProps<PitchViewProps> | false;
  analysis?: Omit<AudioAnalysisSummaryProps, 'clip'> | boolean;
}

/** Controls, an optional summary and the chosen views over one player, as `SimpleScoreWorkspace` composes a score's. */
export function SimpleAudioWorkspace({
  clip,
  playerOptions,
  className,
  controlsClassName,
  waveform = {},
  spectrogram = false,
  pitch = false,
  analysis = false,
}: SimpleAudioWorkspaceProps): ReactElement {
  const analysisProps = analysis === true ? {} : analysis === false ? undefined : analysis;
  return (
    <AudioProvider clip={clip} playerOptions={playerOptions}>
      <section className={className}>
        <AudioPlayerControls className={controlsClassName} />
        {analysisProps ? <AudioAnalysisSummary {...analysisProps} /> : null}
        {waveform !== false ? <WaveformView {...waveform} /> : null}
        {spectrogram !== false ? <SpectrogramView {...spectrogram} /> : null}
        {pitch !== false ? <PitchView {...pitch} /> : null}
      </section>
    </AudioProvider>
  );
}
