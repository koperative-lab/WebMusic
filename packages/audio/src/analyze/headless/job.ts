// An offline analysis is a job with a result (DEC-144): a named buffer and a
// kind in, one message out. `run` reads the buffer as it stands — a
// recording, Arabesque No. 1 loaded into it, what a microphone took — runs
// the Analyze API on it (DEC-140) and sends what it found as one message,
// keeping the whole result for a host that converts it: a beat analysis
// into the Session's tempo, onsets into a note track (Bridge).
//
// Ownership: the job borrows the context's shared buffers; it owns its
// ports and the run under way, which a new run, `cancel` or dispose
// abandons — a result that arrives after is dropped.

import {GraphModule, floatAtom, intAtom, message, modulePlugin, moduleBaseOptions, symbolAtom, type GraphModuleOptions, type Message, type ModuleEnvironment, type ModuleOptionsJson, type ProjectPluginFactory} from '@webmusic/kernel/module';
import {sharedBuffersFor} from '../../play/headless/buffers';
import {detectAudioKey, detectOnsets, detectTempo, measureLoudness} from '../core';

/** What a job analyzes. */
export type AnalysisKind = 'tempo' | 'onsets' | 'key' | 'loudness';
export const ANALYSIS_KINDS: readonly AnalysisKind[] = Object.freeze(['tempo', 'onsets', 'key', 'loudness']);

/** A job's whole result, by kind. */
export type AnalysisResult =
  | {readonly kind: 'tempo'; readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}
  | {readonly kind: 'onsets'; readonly onsets: readonly number[]}
  | {readonly kind: 'key'; readonly tonic: string; readonly mode: 'major' | 'minor'; readonly confidence: number}
  | {readonly kind: 'loudness'; readonly integratedLufs: number; readonly truePeakDb: number; readonly rms: number};

export interface AnalysisJobOptions extends GraphModuleOptions {
  readonly kind?: AnalysisKind;
  /** The name of the buffer it reads. */
  readonly buffer?: string;
}

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The message a result is sent as. */
export function analysisMessage(result: AnalysisResult, time?: number): Message {
  switch (result.kind) {
    case 'tempo': return message('tempo', [floatAtom(round(result.bpm)), floatAtom(round(result.confidence)), intAtom(result.beats.length)], time);
    case 'onsets': return message('onsets', [intAtom(result.onsets.length)], time);
    case 'key': return message('key', [symbolAtom(result.tonic), symbolAtom(result.mode), floatAtom(round(result.confidence))], time);
    case 'loudness': return message('loudness', [floatAtom(round(result.integratedLufs, 1)), floatAtom(round(result.truePeakDb, 1))], time);
  }
}

/**
 * Analyze a named buffer (DEC-144): `run` (or a bang) analyzes it, `run
 * <name>` another, `kind <kind>` changes what is found, `cancel` abandons a
 * run. Out of `result`: one message — `tempo <bpm> <confidence> <beats>`,
 * `onsets <count>`, `key <tonic> <mode> <confidence>` or
 * `loudness <lufs> <peak dB>` — or `failed <reason>`.
 */
export class AnalysisJob extends GraphModule {
  static readonly type = 'webmusic.analyze';
  readonly inputs = {
    run: this.input('run', 'run or bang analyzes the buffer; run <name> another; kind <tempo | onsets | key | loudness>; cancel', value => this.#command(value)),
  };
  readonly outputs = {result: this.output('result', 'tempo, onsets, key or loudness, once a run finishes; failed <reason>')};
  #kind: AnalysisKind;
  #buffer: string;
  #run = 0;
  #result?: AnalysisResult;

  constructor(options: AnalysisJobOptions = {}) {
    super(AnalysisJob.type, options);
    this.#kind = ANALYSIS_KINDS.includes(options.kind as AnalysisKind) ? options.kind as AnalysisKind : 'tempo';
    this.#buffer = typeof options.buffer === 'string' ? options.buffer.trim() : '';
  }

  get kind(): AnalysisKind { return this.#kind; }
  get buffer(): string { return this.#buffer; }
  /** The last run's whole result. */
  get result(): AnalysisResult | undefined { return this.#result; }
  exportOptions(): ModuleOptionsJson { return {kind: this.#kind, ...(this.#buffer ? {buffer: this.#buffer} : {})}; }

  /** Analyze `name` (the job's buffer by default); resolves to the result, or undefined when abandoned. */
  async run(name = this.#buffer): Promise<AnalysisResult | undefined> {
    const run = ++this.#run;
    const kind = this.#kind;
    const buffer = name ? sharedBuffersFor(this.audio()).get(name) : undefined;
    if (!buffer) { this.#fail(name ? `no buffer ${name}` : 'no buffer named'); return undefined; }
    const channels = Array.from({length: buffer.numberOfChannels}, (_, index) => buffer.getChannelData(index).slice());
    // Every run answers later than it is asked, so a cancel or a new run always reaches it first.
    await Promise.resolve();
    if (run !== this.#run || this.disposed) return undefined;
    let result: AnalysisResult;
    try {
      if (kind === 'tempo') {
        const found = await detectTempo(channels, buffer.sampleRate);
        result = {kind, bpm: found.bpm, confidence: found.confidence, beats: [...found.grid.beats], ...(found.grid.downbeats ? {downbeats: [...found.grid.downbeats]} : {})};
      } else if (kind === 'onsets') {
        const mono = channels.length === 1 ? channels[0]! : channels[0]!.map((sample, index) => channels.reduce((sum, channel) => sum + channel[index]!, 0) / channels.length);
        result = {kind, onsets: detectOnsets(mono, buffer.sampleRate)};
      } else if (kind === 'key') {
        const found = detectAudioKey(channels, buffer.sampleRate);
        result = {kind, tonic: found.tonic, mode: found.mode, confidence: found.confidence};
      } else {
        const found = measureLoudness(channels, buffer.sampleRate);
        result = {kind, integratedLufs: found.integratedLufs, truePeakDb: found.truePeakDb, rms: found.rms};
      }
    } catch (error) {
      if (run === this.#run && !this.disposed) this.#fail(error instanceof Error ? error.message : String(error));
      return undefined;
    }
    // A run superseded, cancelled or outlived by its module reports nothing.
    if (run !== this.#run || this.disposed) return undefined;
    this.#result = Object.freeze(result);
    this.changed();
    this.outputs.result.send(analysisMessage(result, this.clock.now()));
    return result;
  }

  /** Abandon the run under way. */
  cancel(): void { this.#run++; }

  #fail(reason: string): void {
    this.outputs.result.send(message('failed', reason.split(/\s+/).filter(Boolean).slice(0, 12).map(word => symbolAtom(word))));
  }

  #command(value: Message): void {
    const word = value.atoms[0]?.type === 'symbol' ? value.atoms[0].value : undefined;
    if (value.selector === 'cancel') { this.cancel(); return; }
    if (value.selector === 'kind' && ANALYSIS_KINDS.includes(word as AnalysisKind)) { this.#kind = word as AnalysisKind; this.changed(); return; }
    if (value.selector === 'run' || value.selector === 'bang') void this.run(value.selector === 'run' && word ? word : this.#buffer);
  }

  protected override onDispose(): void { this.#run++; }
}

/** The project plugin that restores `AnalysisJob` (`webmusic.analyze`). */
export function createAnalysisPlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  return Object.freeze([modulePlugin<AnalysisJobOptions>(AnalysisJob.type, (options, request) => new AnalysisJob({...moduleBaseOptions(request, environment), ...options}), environment)]);
}
