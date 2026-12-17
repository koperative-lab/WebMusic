import {prepareProcessor, processorName, ProcessorUnavailableError} from '@webmusic/kernel/processor';
import {tempoDefinition} from '../core/tempo-worklet';

export type {TempoWorkletReport} from '../core/tempo-worklet';

declare const __WM_TEMPO_WORKLET__: string;

async function register(context: BaseAudioContext) {
  if (!context.audioWorklet?.addModule || typeof AudioWorkletNode === 'undefined') throw new ProcessorUnavailableError();
  const url = URL.createObjectURL(new Blob([__WM_TEMPO_WORKLET__], {type: 'text/javascript'}));
  try { await context.audioWorklet.addModule(url); }
  finally { URL.revokeObjectURL(url); }
}

/** The caller owns the node and its port. The worklet registry belongs to the context. */
export async function createTempoNode(context: AudioContext): Promise<AudioWorkletNode> {
  await prepareProcessor(context, tempoDefinition, {register});
  // Avoid a speaker downmix before per-channel flux measurement.
  return new AudioWorkletNode(context, processorName(tempoDefinition), {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    channelCount: 2, channelCountMode: 'clamped-max', channelInterpretation: 'discrete',
  });
}
