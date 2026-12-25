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

import {nextTask} from '@webmusic/kernel/tick';
import {GraphModule, message, modulePlugin, moduleBaseOptions, symbolAtom, type GraphModuleOptions, type Message, type ModuleEnvironment, type ModuleOptionsJson, type ProjectPluginFactory} from '@webmusic/kernel/module';
import {silenceBroken} from '../../core/dsp/analysis-input';
import {createAudioClipFromOwnedChannels} from '../../core/model/AudioClip';
import {analysisFrame} from '../core/analysis-messages';
import {isFound} from '../core/found';
import {acquireAudioAnalysis} from './shared';
import {sharedBuffersFor} from '../../play/headless/buffers';
import {ANALYSIS_KINDS, analysisItems, analysisMessage, detectAudioKey, detectOnsetEvents, detectTempo, measureLoudness, noteOnsetSteps, type AnalysisKind, type AnalysisResult} from '../core';

/** The analysis an `AnalysisJob` runs and the buffer it reads. */
export interface AnalysisJobOptions extends GraphModuleOptions {
  readonly kind?: AnalysisKind;
  /** The name of the buffer it reads. */
  readonly buffer?: string;
}


/** The channels' mean, sample by sample: one pass a channel, which a long recording needs on the page's thread. */
function mixDown(channels: readonly Float32Array[]): Float32Array {
  const mono = new Float32Array(channels[0]!.length);
  for (const channel of channels) for (let index = 0; index < mono.length; index++) mono[index]! += channel[index] ?? 0;
  for (let index = 0; index < mono.length; index++) mono[index]! /= channels.length;
  return mono;
}

/**
 * Analyze a named buffer (DEC-144): `run` (or a bang) analyzes it, `run
 * <name>` another, `kind <kind>` changes what is found, `cancel` abandons a
 * run. Each event goes to `found` in time order ({@link analysisItems}).
 * One message from `result` closes the list ({@link analysisMessage}) or
 * reports `failed <reason>`. For dense reports, `at <seconds>` then sends
 * the chosen frame to `found`.
 */
export class AnalysisJob extends GraphModule {
  static readonly type = 'webmusic.analyze';
  readonly inputs = {
    run: this.input('run', 'run or bang analyzes the buffer; run <name> another; kind <analysis task>; at <seconds> reads a frame; cancel', value => this.#command(value)),
  };
  readonly outputs = {
    result: this.output('result', 'the analysis and its counts, once a run finishes; failed <reason>'),
    found: this.output('found', 'each event before the result, or one requested frame after it'),
  };
  #kind: AnalysisKind;
  #buffer: string;
  #run = 0;
  #release?: () => void;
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

  /** Analyze `name` (the job's buffer by default); resolves to the result, or undefined when it failed or was abandoned. */
  async run(name = this.#buffer): Promise<AnalysisResult | undefined> {
    this.cancel();
    const run = this.#run;
    const kind = this.#kind;
    const taken = this.#take(name);
    if (!taken) return undefined;
    const {buffer, channels} = taken;
    // Every run answers later than it is asked, so a cancel or a new run always reaches it first; a run its own result starts leaves the page a turn.
    await nextTask();
    if (run !== this.#run || this.disposed) return undefined;
    let result: AnalysisResult;
    try {
      if (kind === 'tempo') {
        const found = await detectTempo(channels, buffer.sampleRate);
        result = !isFound(found.confidence) ? {kind, bpm: 0, confidence: 0, beats: []} : {kind, bpm: found.bpm, confidence: found.confidence, beats: [...found.grid.beats], ...(found.grid.downbeats ? {downbeats: [...found.grid.downbeats]} : {})};
      } else if (kind === 'onsets') {
        const events = detectOnsetEvents(channels, buffer.sampleRate);
        result = {kind, onsets: events.map(event => event.seconds), strengths: events.map(event => event.strength)};
      } else if (kind === 'notes') {
        // A long recording takes a second or so: a slice at a time, the page drawing between them, and a cancel stops it there.
        const steps = noteOnsetSteps(channels.length === 1 ? channels[0]! : mixDown(channels), buffer.sampleRate);
        let step = steps.next();
        while (!step.done) {
          await nextTask();
          if (run !== this.#run || this.disposed) return undefined;
          step = steps.next();
        }
        result = {kind, notes: step.value};
      } else if (kind === 'key') {
        const found = detectAudioKey(channels, buffer.sampleRate);
        result = {kind, tonic: found.tonic, mode: found.mode, confidence: found.confidence};
      } else if (kind === 'loudness') {
        const found = measureLoudness(channels, buffer.sampleRate);
        result = {kind, integratedLufs: found.integratedLufs, truePeakDb: found.truePeakDb, rms: found.rms};
      } else {
        const clip = createAudioClipFromOwnedChannels({sampleRate: buffer.sampleRate, channelData: channels});
        const lease = acquireAudioAnalysis(clip, [kind]);
        this.#release = lease.release;
        try {
          result = {kind, report: await lease.ready};
        } finally {
          lease.release();
          if (this.#release === lease.release) this.#release = undefined;
        }
      }
    } catch (error) {
      if (run === this.#run && !this.disposed) this.#fail(error);
      return undefined;
    }
    // A run superseded, cancelled or outlived by its module reports nothing.
    if (run !== this.#run || this.disposed) return undefined;
    this.#result = Object.freeze(result);
    this.changed();
    const time = this.clock.now();
    // What it found goes first, so the result says the list is complete; a run a receiver starts stops the list.
    for (const item of analysisItems(result, time)) {
      if (run !== this.#run || this.disposed) return result;
      this.outputs.found.send(item);
    }
    if (run !== this.#run || this.disposed) return result;
    this.outputs.result.send(analysisMessage(result, time));
    return result;
  }

  /** Abandon the run under way. */
  cancel(): void { this.#run++; this.#release?.(); this.#release = undefined; }

  /** The buffer and a copy of its samples as they stand; without them the run has failed and says so. */
  #take(name: string): {buffer: AudioBuffer; channels: Float32Array<ArrayBuffer>[]} | undefined {
    try {
      const buffer = name ? sharedBuffersFor(this.audio()).get(name) : undefined;
      if (!buffer) throw new Error(name ? `no buffer ${name}` : 'no buffer named');
      return {buffer, channels: Array.from({length: buffer.numberOfChannels}, (_, index) => silenceBroken(buffer.getChannelData(index).slice()))};
    } catch (error) {
      this.#fail(error);
      return undefined;
    }
  }

  #fail(error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    this.outputs.result.send(message('failed', reason.split(/\s+/).filter(Boolean).slice(0, 12).map(word => symbolAtom(word))));
  }

  #command(value: Message): void | false {
    const word = value.atoms[0]?.type === 'symbol' ? value.atoms[0].value : undefined;
    if (value.selector === 'at') {
      const seconds = value.atoms[0]?.value;
      if (typeof seconds === 'number' && this.#result) {
        const frame = analysisFrame(this.#result, seconds, this.clock.now());
        if (frame) this.outputs.found.send(frame);
      }
      return;
    }
    if (value.selector === 'cancel') { this.cancel(); return; }
    if (value.selector === 'kind' && ANALYSIS_KINDS.includes(word as AnalysisKind)) { this.#kind = word as AnalysisKind; this.changed(); return; }
    if (value.selector !== 'run' && value.selector !== 'bang') return false;
    void this.run(value.selector === 'run' && word ? word : this.#buffer);
  }

  protected override onDispose(): void { this.cancel(); }
}

/** The project plugin that restores `AnalysisJob` (`webmusic.analyze`). */
export function createAnalysisPlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  return Object.freeze([modulePlugin<AnalysisJobOptions>(AnalysisJob.type, (options, request) => new AnalysisJob({...moduleBaseOptions(request, environment), ...options}), environment)]);
}
