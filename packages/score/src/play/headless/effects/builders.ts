// The Score-only effect builders: the analyser tap and the series chain. The
// eleven insert effects are Kernel's recipes (DEC-150), shared with Audio.

import {bitcrushCurve, distortionCurve} from '@webmusic/kernel/effect';
import type {AnalyserOptions, EffectNode, EffectRecipe} from './contracts';

/** The transfer curves Kernel's bit crusher and distortion bend a signal through. */
export {bitcrushCurve as makeBitcrushCurve, distortionCurve as makeDistortionCurve};

export function buildAnalyserEffect(context: BaseAudioContext, options: AnalyserOptions): EffectNode {
  const analyser = context.createAnalyser();
  if (options.fftSize) analyser.fftSize = options.fftSize;
  if (options.smoothing != null) analyser.smoothingTimeConstant = options.smoothing;
  options.onReady?.(analyser);
  return {input: analyser, output: analyser};
}

/** A unity gain stage: what an empty chain passes through. */
function passThrough(context: BaseAudioContext): EffectNode {
  const gain = context.createGain();
  return {input: gain, output: gain, params: {gain: gain.gain}};
}

/** Build and wire several lazy effect recipes in series. */
export function buildEffectChain(context: BaseAudioContext, effects: readonly EffectRecipe[]): EffectNode {
  if (effects.length === 0) return passThrough(context);
  const nodes: EffectNode[] = [];
  const edges: Array<{source: AudioNode; destination: AudioNode}> = [];
  try {
    for (const effect of effects) nodes.push(effect.build(context));
    for (let index = 0; index < nodes.length - 1; index += 1) {
      const edge = {source: nodes[index].output, destination: nodes[index + 1].input};
      // Register the attempted edge first: a custom connect() implementation
      // may commit the route and still throw afterwards.
      edges.push(edge);
      edge.source.connect(edge.destination);
    }
  } catch (error) {
    // Construction is atomic from the caller's perspective. Cleanup failures
    // must not replace the build/connect failure that triggered the rollback.
    rollbackEffectChain(nodes, edges);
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
      let firstError: unknown;

      // Remove chain-owned edges before child disposers can disconnect their
      // whole output nodes. Every step is attempted and the earliest failure
      // remains authoritative.
      for (let index = edges.length - 1; index >= 0; index -= 1) {
        const edge = edges[index];
        try {
          edge.source.disconnect(edge.destination);
        } catch (error) {
          firstError ??= error;
        }
      }
      // Preserve the established first-to-last disposer order, but do not let
      // one broken custom effect prevent every later effect from being freed.
      for (const node of nodes) {
        try {
          node.dispose?.();
        } catch (error) {
          firstError ??= error;
        }
      }

      if (firstError !== undefined) throw firstError;
    },
  };
}

function rollbackEffectChain(
  nodes: readonly EffectNode[],
  edges: ReadonlyArray<{source: AudioNode; destination: AudioNode}>,
): void {
  for (let index = edges.length - 1; index >= 0; index -= 1) {
    const edge = edges[index];
    try {
      edge.source.disconnect(edge.destination);
    } catch {
      // Best-effort rollback; the construction error remains authoritative.
    }
  }
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    try {
      nodes[index].dispose?.();
    } catch {
      // See above.
    }
  }
}
