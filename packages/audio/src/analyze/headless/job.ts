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
import {detectAudioKey, detectOnsetEvents, detectTempo, measureLoudness, noteOnsetSteps, type NoteOnset} from '../core';

/** What a job analyzes. */
export type AnalysisKind = 'tempo' | 'onsets' | 'notes' | 'key' | 'loudness';
export const ANALYSIS_KINDS: readonly AnalysisKind[] = Object.freeze(['tempo', 'onsets', 'notes', 'key', 'loudness']);

/** A job's whole result, by kind. */
export type AnalysisResult =
  | {readonly kind: 'tempo'; readonly bpm: number; readonly confidence: number; readonly beats: readonly number[]; readonly downbeats?: readonly number[]}
  /** Each onset's time in seconds and, in the same order, its strength: the height of its rise against the largest, 0 to 1. */
  | {readonly kind: 'onsets'; readonly onsets: readonly number[]; readonly strengths: readonly number[]}
  /** The onsets of a pitched recording's notes, each with its strength and the note most likely beginning (`detectNoteOnsets`). */
  | {readonly kind: 'notes'; readonly notes: readonly NoteOnset[]}
  | {readonly kind: 'key'; readonly tonic: string; readonly mode: 'major' | 'minor'; readonly confidence: number}
  | {readonly kind: 'loudness'; readonly integratedLufs: number; readonly truePeakDb: number; readonly rms: number};

export interface AnalysisJobOptions extends GraphModuleOptions {
  readonly kind?: AnalysisKind;
  /** The name of the buffer it reads. */
  readonly buffer?: string;
}

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The channels' mean, sample by sample: one pass a channel, which a long recording needs on the page's thread. */
function mixDown(channels: readonly Float32Array[]): Float32Array {
  const mono = new Float32Array(channels[0]!.length);
  for (const channel of channels) for (let index = 0; index < mono.length; index++) mono[index]! += channel[index] ?? 0;
  for (let index = 0; index < mono.length; index++) mono[index]! /= channels.length;
  return mono;
}

/** The message a result is sent as. */
export function analysisMessage(result: AnalysisResult, time?: number): Message {
  switch (result.kind) {
    case 'tempo': return message('tempo', [floatAtom(round(result.bpm)), floatAtom(round(result.confidence)), intAtom(result.beats.length)], time);
    case 'onsets': return message('onsets', [intAtom(result.onsets.length)], time);
    case 'notes': return message('notes', [intAtom(result.notes.length)], time);
    case 'key': return message('key', [symbolAtom(result.tonic), symbolAtom(result.mode), floatAtom(round(result.confidence))], time);
    case 'loudness': return message('loudness', [floatAtom(round(result.integratedLufs, 1)), floatAtom(round(result.truePeakDb, 1))], time);
  }
}

/**
 * What a result found, one message an item, in time order: `beat <seconds>`
 * for each beat of a tempo, `onset <seconds> <strength>` for each onset,
 * `note <seconds> <midi> <strength>` for each note's onset. A key or a
 * loudness is one finding, said by its result alone.
 */
export function analysisItems(result: AnalysisResult, time?: number): Message[] {
  if (result.kind === 'tempo') return result.beats.map(beat => message('beat', [floatAtom(round(beat, 3))], time));
  if (result.kind === 'onsets') return result.onsets.map((onset, index) => message('onset', [floatAtom(round(onset, 3)), floatAtom(round(result.strengths[index] ?? 1))], time));
  if (result.kind === 'notes') return result.notes.map(note => message('note', [floatAtom(round(note.seconds, 3)), intAtom(note.midi), floatAtom(round(note.strength))], time));
  return [];
}

/**
 * Analyze a named buffer (DEC-144): `run` (or a bang) analyzes it, `run
 * <name>` another, `kind <kind>` changes what is found, `cancel` abandons a
 * run. Out of `found`, first, each thing it found as a message of its own
 * ({@link analysisItems}): every beat or every onset with its time in the
 * buffer, which a drawing, a script or a sequencer can place. Then out of
 * `result`: one message — `tempo <bpm> <confidence> <beats>`,
 * `onsets <count>`, `notes <count>`, `key <tonic> <mode> <confidence>` or
 * `loudness <lufs> <peak dB>` — or `failed <reason>`.
 */
export class AnalysisJob extends GraphModule {
  static readonly type = 'webmusic.analyze';
  readonly inputs = {
    run: this.input('run', 'run or bang analyzes the buffer; run <name> another; kind <tempo | onsets | notes | key | loudness>; cancel', value => this.#command(value)),
  };
  readonly outputs = {
    result: this.output('result', 'tempo, onsets, notes, key or loudness, once a run finishes; failed <reason>'),
    found: this.output('found', 'each thing found, before the result: beat <seconds>, onset <seconds> <strength> or note <seconds> <midi> <strength>'),
  };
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
        const mono = channels.length === 1 ? channels[0]! : mixDown(channels);
        const events = detectOnsetEvents(mono, buffer.sampleRate);
        result = {kind, onsets: events.map(event => event.seconds), strengths: events.map(event => event.strength)};
      } else if (kind === 'notes') {
        // A long recording takes a second or so: a slice at a time, the page drawing between them, and a cancel stops it there.
        const steps = noteOnsetSteps(channels.length === 1 ? channels[0]! : mixDown(channels), buffer.sampleRate);
        let step = steps.next();
        while (!step.done) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (run !== this.#run || this.disposed) return undefined;
          step = steps.next();
        }
        result = {kind, notes: step.value};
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
