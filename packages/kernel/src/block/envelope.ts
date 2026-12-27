import {ControlEnvelope, type ControlEnvelopeOptions} from '../module/control';
import {Block, wire, type AudioBlock} from './block';

/** An envelope on a level: a block that is silent until it is triggered, and falls silent once it is released. */
export interface EnvelopeBlock extends AudioBlock {
  /** Its four stages, as they were given or by default. */
  readonly stages: Readonly<Required<ControlEnvelopeOptions>>;
  /** Rise, at `time` in seconds of the AudioContext's clock or now, to `velocity` from 0 to 1, and go on to the sustain level. */
  trigger(time?: number, velocity?: number): void;
  /** Fall to silence from `time` on, or from now. */
  release(time?: number): void;
}

/** @internal The defaults of `ControlEnvelope`, written out. */
export function envelopeStages(options: ControlEnvelopeOptions): Readonly<Required<ControlEnvelopeOptions>> {
  const {attack = 0.01, decay = 0.1, sustain = 0.7, release = 0.2} = options;
  for (const [name, value] of Object.entries({attack, decay, sustain, release})) {
    if (!Number.isFinite(value) || value < 0 || (name === 'sustain' && value > 1)) throw new RangeError(`The ${name} of an envelope is ${name === 'sustain' ? 'a level from 0 to 1' : 'zero or more seconds'}.`);
  }
  return Object.freeze({attack, decay, sustain, release});
}

/** The sound that goes through it, shaped by an attack, a decay, a sustain level and a release, each a straight line. */
export class AmplitudeEnvelope extends Block implements EnvelopeBlock {
  readonly stages: Readonly<Required<ControlEnvelopeOptions>>;
  readonly #envelope: ControlEnvelope;

  constructor(context: BaseAudioContext, options: ControlEnvelopeOptions = {}) {
    const stages = envelopeStages(options), level = context.createGain();
    level.gain.value = 0;
    const envelope = new ControlEnvelope(context, stages);
    const cut = wire([envelope.signal.output, level.gain]);
    super(context, {input: level, output: level, release: () => { try { cut(); } finally { envelope.dispose(); } }});
    this.stages = stages;
    this.#envelope = envelope;
  }

  trigger(time?: number, velocity = 1): void {
    this.assertLive();
    this.#envelope.trigger(this.#at(time), velocity);
  }

  release(time?: number): void {
    this.assertLive();
    this.#envelope.release(this.#at(time));
  }

  /** A time that has just passed is now: whoever counted it was a moment late. */
  #at(time: number | undefined): number | undefined {
    return time === undefined ? undefined : Math.max(time, this.context.currentTime);
  }
}
