import React, {useEffect, useRef, useState} from 'react';
import type {ReactElement} from 'react';
import type {AudioClip} from '../core';
import type {AudioAnalysisResult, AudioAnalysisTask} from '../analyze/api';
import {hasBeat, isFound} from '../analyze/core/found';
import {createAudioAnalysisSession, type AudioAnalysisSessionOptions} from '../analyze/headless';
import {useOptionalAudioClip} from './context';
import {componentSurfaceStyle} from './surface';

/** The analyses `useAudioAnalysis` runs, and their settings. */
export interface UseAudioAnalysisOptions extends Omit<AudioAnalysisSessionOptions, 'tasks'> {
  /** The analyses to run; the session's own default when omitted. */
  tasks?: readonly AudioAnalysisTask[];
}

export interface UseAudioAnalysisResult {
  /**
   * The analysis of the most recently analyzed clip, or `null` until the first
   * one lands (and always `null` during SSR — analysis runs in effects).
   */
  result: AudioAnalysisResult | null;
  /** True while the current clip's analysis has not landed yet. */
  pending: boolean;
  /** Failure of the current request, or `null`; a new request clears it and keeps the latest `result`. */
  error: Error | null;
}

/**
 * Analyze a clip, as `useScoreAnalysisAsync` analyzes a score (DEC-173). By
 * default the clip comes from the enclosing AudioProvider; pass one to analyze
 * outside a provider, or `null` for none. `result` keeps the latest finished
 * analysis while a newer clip is `pending`; a superseded request never
 * publishes. `options` are read when a request starts; change `tasks` (or the
 * clip) to analyze again.
 */
export function useAudioAnalysis(options: UseAudioAnalysisOptions = {}, clip?: AudioClip | null): UseAudioAnalysisResult {
  const provided = useOptionalAudioClip();
  const analyzed = clip === undefined ? provided : clip;
  const [state, setState] = useState<UseAudioAnalysisResult>({result: null, pending: analyzed != null, error: null});
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const tasksKey = options.tasks ? options.tasks.join(',') : '';

  useEffect(() => {
    if (!analyzed) {
      setState({result: null, pending: false, error: null});
      return;
    }
    let cancelled = false;
    setState((current) => ({result: current.result, pending: true, error: null}));
    const {tasks, ...sessionOptions} = optionsRef.current;
    const session = createAudioAnalysisSession(analyzed, {...sessionOptions, ...(tasks ? {tasks: [...tasks]} : {})});
    session.analyze().then(
      (result) => { if (!cancelled) setState({result, pending: false, error: null}); },
      (cause: unknown) => {
        if (cancelled) return;
        setState((current) => ({result: current.result, pending: false, error: cause instanceof Error ? cause : new Error(String(cause))}));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [analyzed, tasksKey]);

  return state;
}

/** The props of `AudioAnalysisSummary`. */
export interface AudioAnalysisSummaryProps extends Omit<UseAudioAnalysisOptions, 'key'> {
  /** React reserves `key` for element identity. */
  keyOptions?: UseAudioAnalysisOptions['key'];
  /** The clip to summarise; defaults to the AudioProvider's. */
  clip?: AudioClip;
  className?: string;
}

const SUMMARY_TASKS: readonly AudioAnalysisTask[] = ['loudness', 'tempo', 'key'];

/**
 * The handful of facts a reader wants before any single analysis — length,
 * tempo, key, loudness and peak — as `ScoreAnalysisSummary` reads a score's.
 * What the clip does not hold, such as the key of silence, is a dash.
 */
export function AudioAnalysisSummary({clip, className, keyOptions, tasks = SUMMARY_TASKS, ...options}: AudioAnalysisSummaryProps): ReactElement {
  const provided = useOptionalAudioClip();
  const summarised = clip ?? provided;
  const {result, pending, error} = useAudioAnalysis({...options, key: keyOptions, tasks}, summarised ?? null);
  // The hook retains its last result. Hide it on the replacement render,
  // before the effect has set pending for the new clip.
  const [requestedClip, setRequestedClip] = useState(summarised);
  useEffect(() => { setRequestedClip(summarised); }, [summarised]);
  if (!summarised) throw new Error('AudioAnalysisSummary needs a clip: pass one or render it inside AudioProvider');
  const busy = pending || requestedClip !== summarised;
  const waiting = busy ? '…' : error ? '—' : undefined;
  const {tempo, key, loudness} = result ?? {};
  const level = (value: number | undefined, unit: string) => value !== undefined && Number.isFinite(value) ? `${value.toFixed(1)} ${unit}` : '—';
  const rows: Array<[string, string]> = [
    ['Length', formatClock(summarised.duration)],
    ['Tempo', waiting ?? (tempo && hasBeat(tempo.confidence) ? `${Math.round(tempo.bpm)} BPM` : '—')],
    ['Key', waiting ?? (key && isFound(key.confidence) ? `${key.tonic} ${key.mode}` : '—')],
    ['Loudness', waiting ?? level(loudness?.integratedLufs, 'LUFS')],
    ['Peak', waiting ?? level(loudness?.truePeakDb, 'dBTP')],
  ];
  return (
    <dl className={className} style={{...componentSurfaceStyle('analysis'), margin: 0}} aria-busy={busy || undefined}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
