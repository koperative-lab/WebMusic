import {runInNewContext} from 'node:vm';
import type {SessionTransport} from '@webmusic/kernel/session';
import {vi} from 'vitest';
import type {AudioClipPlayer} from '../../src/play/headless';

type Processor = {process(inputs: never[], outputs: Float32Array[][]): boolean};
type Port = {postMessage(data: unknown, transfer?: Transferable[]): void; close(): void; onmessage: null | ((event: {data: unknown}) => void)};

/**
 * A mono audio context that runs the packaged stretch processor by hand: its
 * own module text, both ends of its message port and absolute frames.
 * Call `vi.unstubAllGlobals()` after the test.
 */
export function stretchContext(sampleRate: number) {
  const node = () => ({gain: {value: 1}, pan: {value: 0}, connect: vi.fn(), disconnect: vi.fn()});
  const nodes: StretchNode[] = [];
  let registered: new () => Processor;
  const scope = {
    sampleRate, currentFrame: 0,
    registerProcessor: (_name: string, processor: new () => Processor) => { registered = processor; },
    AudioWorkletProcessor: class {port = nodes[nodes.length - 1].remote;},
  };
  class StretchNode {
    /** Called after each message from the host has reached the processor. */
    delivered?: () => void;
    port: Port = {postMessage: (data, transfer = []) => {
      this.remote.onmessage?.({data: structuredClone(data, {transfer})});
      this.delivered?.();
    }, close: vi.fn(), onmessage: null};
    remote: Port = {postMessage: data => this.port.onmessage?.({data}), close: vi.fn(), onmessage: null};
    onprocessorerror: (() => void) | null = null;
    connect = vi.fn();
    disconnect = vi.fn();
    readonly processor: Processor;
    constructor() {
      nodes.push(this);
      this.processor = new registered();
    }
    /** Render on from where the context stands, and move its clock with it. */
    render(count: number) {
      const out = new Float32Array(count), start = Math.round(context.currentTime * sampleRate);
      for (let i = 0; i < count; i += 128) {
        scope.currentFrame = start + i;
        context.currentTime = scope.currentFrame / sampleRate;
        this.processor.process([], [[out.subarray(i, i + 128)]]);
      }
      context.currentTime = (start + count) / sampleRate;
      return out;
    }
  }
  const context = {
    sampleRate, currentTime: 0, state: 'running', baseLatency: .01, outputLatency: .02,
    destination: node(), createGain: node, createStereoPanner: node, createAnalyser: node,
    audioWorklet: {addModule: async (url: string) => { runInNewContext(await (await fetch(url)).text(), scope); }},
  };
  vi.stubGlobal('AudioWorkletNode', StretchNode);
  return {context: context as unknown as AudioContext, nodes};
}

/** Make a clip player a member of a Session, on the clip's own seconds. */
export function joinSession(session: SessionTransport, player: AudioClipPlayer) {
  return session.register({
    play: () => player.play(), pause: () => player.pause(), stop: () => player.stop(),
    seek: seconds => player.seek(seconds), setRate: rate => player.setRate(rate),
    get position() { return player.seconds; }, get running() { return player.playing; },
  }, {
    axis: 'clip-seconds', identity: player, durationSeconds: player.duration, endPolicy: 'position',
    prepare: () => player.preload(), activate: () => player.activateScheduling(),
    attachScheduling: binding => player.attachScheduling(binding),
  });
}

/** The largest difference between neighbouring samples. */
export function largestStep(samples: Float32Array, from = 0, to = samples.length) {
  let most = 0;
  for (let i = from + 1; i < to; i++) most = Math.max(most, Math.abs(samples[i] - samples[i - 1]));
  return most;
}
