import {prepareProcessor, processorName} from '@webmusic/kernel/processor';
import {loadWorklet} from '../../core/utils/worklet';
import {tempoDefinition} from '../core/tempo-worklet';

export type {TempoWorkletReport} from '../core/tempo-worklet';

declare const __WM_TEMPO_WORKLET__: string;

/** The caller owns the node and its port. The worklet registry belongs to the context. */
export async function createTempoNode(context: AudioContext): Promise<AudioWorkletNode> {
  await prepareProcessor(context, tempoDefinition, {register: () => loadWorklet(context, 'tempo', __WM_TEMPO_WORKLET__)});
  // Avoid a speaker downmix before per-channel flux measurement.
  return new AudioWorkletNode(context, processorName(tempoDefinition), {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    channelCount: 2, channelCountMode: 'clamped-max', channelInterpretation: 'discrete',
  });
}
