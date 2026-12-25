// ============================================================================
// Effect — composable post-processing inserted between a player's output bus and
// the destination. The contract lives in the shared Kernel peer, so a Score
// effect can be passed straight to an Audio player (and vice versa) by shape.
// Builtins are lazy recipes — they touch no
// AudioContext until the player wires its graph.
// ============================================================================

import type {Effect, EffectNodes} from '../core';
import {
  bitcrusherEffect,
  chorusEffect,
  compressorEffect,
  delayEffect,
  distortionEffect,
  filterEffect,
  gainEffect,
  limiterEffect,
  pannerEffect,
  reverbEffect,
  tremoloEffect,
  type BitcrusherEffectOptions,
  type ChorusEffectOptions,
  type CompressorEffectOptions,
  type DelayEffectOptions,
  type DistortionEffectOptions,
  type FilterEffectOptions,
  type LimiterEffectOptions,
  type ReverbEffectOptions,
  type TremoloEffectOptions,
} from '@webmusic/kernel/effect';

export {insertEffect, type Effect, type EffectNodes} from '../core';

type EffectFactory = (context: BaseAudioContext) => EffectNodes;

export interface GainOptions {
  value?: number;
}
/** The options of the insert effects, which are Kernel's recipes (DEC-158), under their Audio names. */
export type FilterOptions = FilterEffectOptions;
export type DelayOptions = DelayEffectOptions;
export type CompressorOptions = CompressorEffectOptions;
/** The options of `reverb`. */
export type ReverbOptions = ReverbEffectOptions;
/** The options of `limiter`. */
export type LimiterOptions = LimiterEffectOptions;
/** The options of `tremolo`. */
export type TremoloOptions = TremoloEffectOptions;
/** The options of `chorus`. */
export type ChorusOptions = ChorusEffectOptions;
/** The options of `distortion`. */
export type DistortionOptions = DistortionEffectOptions;
/** The options of `bitcrusher`. */
export type BitcrusherOptions = BitcrusherEffectOptions;

/** Wrap a factory function as an Effect. The escape hatch / shared internal ctor. */
function makeEffect(factory: EffectFactory, label?: string, parameterDescriptors?: Effect['parameterDescriptors']): Effect {
  return {
    ...(label !== undefined ? {label} : {}),
    ...(parameterDescriptors !== undefined ? {parameterDescriptors} : {}),
    createAudioNodes(context: BaseAudioContext): EffectNodes {
      return factory(context);
    },
  };
}

/** Bring your own sub-graph (or a factory). */
export function customEffect(impl: EffectFactory | EffectNodes, label?: string): Effect {
  return makeEffect(typeof impl === 'function' ? impl : () => impl, label);
}

// The insert effects are Kernel's recipes (DEC-158), the ones Score's `Effect.*` are: one set of types,
// parameters and sounds on both sides. Each is lazy, carries its label and the parameters a panel turns.

/** A simple gain stage. */
export function gain(options: GainOptions | number = {}): Effect {
  return gainEffect(typeof options === 'number' ? options : options.value ?? 1);
}

/** A stereo panner, -1 left to 1 right. */
export function panner(pan = 0): Effect {
  return pannerEffect(pan);
}

/** A biquad filter (lowpass by default). */
export function filter(options: FilterOptions = {}): Effect {
  return filterEffect(options);
}

/** A feedback delay with wet/dry mix. */
export function delay(options: DelayOptions = {}): Effect {
  return delayEffect(options);
}

/** A convolution reverb with wet/dry mix. */
export function reverb(options: ReverbOptions = {}): Effect {
  return reverbEffect(options);
}

/** A dynamics compressor. */
export function compressor(options: CompressorOptions = {}): Effect {
  return compressorEffect(options);
}

/** A brick-wall limiter. */
export function limiter(options: LimiterOptions = {}): Effect {
  return limiterEffect(options);
}

/** A tremolo: the level rises and falls. */
export function tremolo(options: TremoloOptions = {}): Effect {
  return tremoloEffect(options);
}

/** A chorus: a short swept delay over the untouched signal. */
export function chorus(options: ChorusOptions = {}): Effect {
  return chorusEffect(options);
}

/** A wave-shaping distortion with drive and wet/dry mix. */
export function distortion(options: DistortionOptions = {}): Effect {
  return distortionEffect(options);
}

/** A bit crusher with wet/dry mix. */
export function bitcrusher(options: BitcrusherOptions = {}): Effect {
  return bitcrusherEffect(options);
}

/** Compose several effects in series; nullish entries are skipped. */
export function chainEffects(...effects: Array<Effect | null | undefined>): Effect {
  const list = effects.filter((e): e is Effect => !!e);
  return makeEffect((ctx) => {
    if (list.length === 0) {
      const g = ctx.createGain();
      return {input: g, output: g};
    }
    const nodes: EffectNodes[] = [];
    let disconnect: (() => void) | undefined;
    try {
      for (const effect of list) nodes.push(effect.createAudioNodes(ctx));
      disconnect = connectOwnedEdges(nodes.slice(0, -1).map((node, index) => [node.output, nodes[index + 1].input]));
    } catch (error) {
      for (const node of [...nodes].reverse()) {
        try { node.dispose?.(); } catch { /* Preserve the construction failure. */ }
      }
      throw error;
    }
    let disposed = false;
    return {
      input: nodes[0].input,
      output: nodes[nodes.length - 1].output,
      params: Object.fromEntries(nodes.flatMap((node, index) =>
        Object.entries(node.params ?? {}).map(([id, parameter]) => [`${index}.${id}`, parameter]),
      )),
      dispose: () => {
        if (disposed) return;
        disposed = true;
        let failure: unknown;
        try { disconnect?.(); } catch (error) { failure = error; }
        for (const node of nodes) {
          try { node.dispose?.(); } catch (error) { failure ??= error; }
        }
        if (failure !== undefined) throw failure;
      },
    };
  }, 'Chain', Object.fromEntries(list.flatMap((effect, index) =>
    Object.entries(effect.parameterDescriptors ?? {}).map(([id, descriptor]) => [`${index}.${id}`, descriptor]),
  )));
}

type EffectEdge = readonly [AudioNode, AudioNode];

/** Own only declared internal edges; preserve unrelated borrowed branches. */
function connectOwnedEdges(edges: readonly EffectEdge[]): () => void {
  const attempted: EffectEdge[] = [];
  try {
    for (const edge of edges) {
      attempted.push(edge);
      edge[0].connect(edge[1]);
    }
  } catch (error) {
    for (const [source, destination] of attempted.reverse()) {
      try { source.disconnect(destination); } catch { /* Preserve the connect failure. */ }
    }
    throw error;
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    let failure: unknown;
    for (const [source, destination] of [...attempted].reverse()) {
      try { source.disconnect(destination); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  };
}
