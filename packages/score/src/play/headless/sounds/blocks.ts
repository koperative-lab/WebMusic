import type {AudioBlock} from '@webmusic/kernel/block';
import type {SourceBlock} from '@webmusic/kernel/source';
import type {EnvelopeBlock} from '@webmusic/kernel/modulation';
import type {HeadlessSynth} from '../audio-contracts';
import {midiToFrequency} from '../audio-utils';
import type {SoundOptions} from './contracts';

// Sound.blocks (DEC-234): a timbre built of Kernel's building blocks, one set
// of them for each note. Who makes the blocks is the application's choice.

/** The note a voice of `Sound.blocks()` is built for. */
export interface BlockNote<S = undefined> {
  readonly context: AudioContext;
  readonly midi: number;
  /** Hertz, in equal temperament. */
  readonly frequency: number;
  /** 0 to 1. Every envelope of the voice is triggered with it. */
  readonly velocity: number;
  /** When it begins, in seconds of the AudioContext's clock. */
  readonly time: number;
  /** What `options.shared` made for all notes of this connection. */
  readonly shared: S;
}

/** Builds and connects the blocks of one note and returns them all, the one that is heard last. */
export type BlockVoice<S = undefined> = (note: BlockNote<S>) => readonly AudioBlock[];

/** Options of `Sound.blocks()`: its gain, and what its notes share. */
export interface BlockSoundOptions<S = undefined> extends SoundOptions {
  /** Makes the blocks that live as long as the connection, such as one LFO or one `ConstantSignal` for the cutoff of every note. They are disposed with it. In TypeScript write `(context: AudioContext) =>`: without the type, `note.shared` has none. */
  readonly shared?: (context: AudioContext) => S;
}

interface Voice {
  readonly midi: number;
  readonly start: number;
  readonly blocks: readonly AudioBlock[];
  readonly sources: readonly SourceBlock[];
  readonly envelopes: readonly EnvelopeBlock[];
  /** Silent, and ends with the voice, which tells when its blocks can go. */
  readonly end: ConstantSourceNode;
  released: number;
}

const isSource = (block: AudioBlock): block is SourceBlock =>
  typeof (block as Partial<SourceBlock>).start === 'function' && typeof (block as Partial<SourceBlock>).stop === 'function';
const isEnvelope = (block: AudioBlock): block is EnvelopeBlock =>
  typeof (block as Partial<EnvelopeBlock>).trigger === 'function' && typeof (block as Partial<EnvelopeBlock>).release === 'function';

function runAll(steps: Iterable<() => void>): void {
  let failure: {error: unknown} | undefined;
  for (const step of steps) try { step(); } catch (error) { failure ??= {error}; }
  if (failure) throw failure.error;
}

/** Plays the notes of one connection. */
export class BlockSoundBackend<S> implements HeadlessSynth {
  readonly supportsNoteOccurrences = true;
  readonly supportsScheduledCancellation = true;
  private readonly output: GainNode;
  private readonly shared: S;
  private readonly voices = new Set<Voice>();

  constructor(private readonly context: AudioContext, private readonly build: BlockVoice<S>, options: BlockSoundOptions<S>) {
    this.shared = options.shared?.(context) as S;
    this.output = context.createGain();
  }

  connect(destination: AudioNode): () => void {
    this.output.connect(destination);
    return () => { try { this.output.disconnect(destination); } catch { /* The application has already removed this edge. */ } };
  }

  noteOn(midi: number, velocity: number, time: number): Voice {
    const {context} = this, start = Math.max(time, context.currentTime), level = Math.min(1, Math.max(0, velocity / 127));
    const blocks = this.build({context, midi, frequency: midiToFrequency(midi), velocity: level, time: start, shared: this.shared});
    const end = context.createConstantSource();
    end.offset.value = 0;
    const list = Array.isArray(blocks) ? blocks as readonly AudioBlock[] : [];
    const voice: Voice = {midi, start, blocks: list, sources: list.filter(isSource), envelopes: list.filter(isEnvelope), end, released: Infinity};
    this.voices.add(voice);
    try {
      if (!list.length) throw new TypeError('Sound.blocks: the function returns the blocks of the note, the one that is heard last.');
      list[list.length - 1]!.output.connect(this.output);
      end.connect(this.output);
      end.start(start);
      end.onended = () => { try { this.end(voice); } catch { /* A block the application has taken down itself. */ } };
      for (const envelope of voice.envelopes) envelope.trigger(start, level);
      for (const source of voice.sources) source.start(start);
    } catch (error) {
      try { this.end(voice); } catch { /* The failed attack is the error to report. */ }
      throw error;
    }
    return voice;
  }

  noteOff(midi: number, time: number): void {
    runAll([...this.voices].filter(voice => voice.midi === midi).map(voice => () => this.noteOffById(voice, time)));
  }

  /** The earliest of several ends counts, and a note let go before it begins never sounds. */
  noteOffById(handle: unknown, time: number): void {
    const voice = handle as Voice;
    if (!this.voices.has(voice) || !(time < voice.released)) return;
    if (time <= voice.start && this.context.currentTime < voice.start) { this.end(voice); return; }
    const at = Math.max(time, voice.start, this.context.currentTime);
    if (at >= voice.released) return;
    voice.released = at;
    // A source sounds until the last envelope has faded.
    const silent = at + voice.envelopes.reduce((longest, envelope) => Math.max(longest, envelope.stages.release), 0);
    runAll([
      ...voice.envelopes.map(envelope => () => envelope.release(at)),
      ...voice.sources.map(source => () => source.stop(silent)),
      () => voice.end.stop(silent),
    ]);
  }

  cancelScheduledNote(handle: unknown, time: number): void { this.noteOffById(handle, time); }

  dispose(): void {
    const shared: unknown = this.shared;
    const kept = shared && typeof shared === 'object' ? [shared, ...Object.values(shared)] : [];
    runAll([
      ...[...this.voices].map(voice => () => this.end(voice)),
      ...kept.filter((value): value is {dispose(): void} => typeof (value as {dispose?: unknown} | undefined)?.dispose === 'function').map(value => () => value.dispose()),
      () => this.output.disconnect(),
    ]);
  }

  private end(voice: Voice): void {
    if (!this.voices.delete(voice)) return;
    voice.end.onended = null;
    runAll([
      () => { try { voice.end.stop(); } catch { /* It was never started. */ } },
      () => voice.end.disconnect(),
      () => { try { voice.blocks[voice.blocks.length - 1]?.output.disconnect(this.output); } catch { /* It was never connected. */ } },
      ...voice.blocks.map(block => () => block.dispose()),
    ]);
  }
}
