import {InsertChain} from '../effect-chain';
import {createConnectionLease, type ConnectionLease} from '../module/lease';
import type {ParamHandle} from '../module/parameter';
import {Block, LARGEST, blockParameter, connectAudio, constant, option, runAll, wire, type AudioBlock} from './block';

const LEVEL = {label: 'Gain', unit: 'linear-gain', range: {min: -LARGEST, max: LARGEST}, displayRange: {min: 0, max: 2}} as const;

/** A level: a block with a gain. */
export interface GainBlock extends AudioBlock {
  /** 1 leaves the sound as it is, 0 is silence. */
  readonly gain: ParamHandle;
}

/** Options of a level: its gain. */
export interface GainOptions {
  /** Linear. Default 1. */
  readonly gain?: number;
}

/** @internal */
export const gainParameter = (context: BaseAudioContext, value: number, target: AudioParam): ParamHandle => blockParameter(context, 'gain', value, LEVEL, target);

/** A level. Connect a signal to its `gain` for a tremolo or a ring modulation. */
export class Gain extends Block implements GainBlock {
  readonly gain: ParamHandle;

  constructor(context: BaseAudioContext, options: GainOptions = {}) {
    const value = option('gain', options.gain, 1), node = context.createGain(), gain = gainParameter(context, value, node.gain);
    super(context, {input: node, output: node, params: [gain]});
    this.gain = gain;
  }
}

/** A place between left and right: a block with a pan. */
export interface PannerBlock extends AudioBlock {
  /** -1 is left, 0 the middle, 1 right. */
  readonly pan: ParamHandle;
}

/** Options of a panner: its place. */
export interface PannerOptions {
  /** -1 to 1. Default 0. */
  readonly pan?: number;
}

/** @internal */
export const panParameter = (context: BaseAudioContext, value: number, target: AudioParam): ParamHandle =>
  blockParameter(context, 'pan', value, {label: 'Pan', unit: 'pan', range: {min: -1, max: 1}}, target);

/** A place between left and right, at the same loudness everywhere. */
export class Panner extends Block implements PannerBlock {
  readonly pan: ParamHandle;

  constructor(context: BaseAudioContext, options: PannerOptions = {}) {
    const value = option('pan', options.pan, 0, -1, 1), node = context.createStereoPanner(), pan = panParameter(context, value, node.pan);
    super(context, {input: node, output: node, params: [pan]});
    this.pan = pan;
  }
}

/** A blend of two sounds: a block with two inputs. */
export interface CrossFadeBlock extends AudioBlock {
  /** The first sound, heard alone at a fade of 0. It is also the block's `input`. */
  readonly a: AudioNode;
  /** The second sound, heard alone at a fade of 1. */
  readonly b: AudioNode;
  /** 0 to 1. */
  readonly fade: ParamHandle;
}

/** Options of a cross fade: how far it is from the first sound to the second. */
export interface CrossFadeOptions {
  /** 0 to 1. Default 0.5. */
  readonly fade?: number;
}

/** @internal */
export const fadeParameter = (context: BaseAudioContext, value: number, target: AudioParam): ParamHandle =>
  blockParameter(context, 'fade', value, {label: 'Fade', unit: 'ratio', range: {min: 0, max: 1}}, target);

/** Goes from one sound to another at the same loudness: in the middle both are 3 dB down. */
export class CrossFade extends Block implements CrossFadeBlock {
  readonly a: AudioNode;
  readonly b: AudioNode;
  readonly fade: ParamHandle;

  constructor(context: BaseAudioContext, options: CrossFadeOptions = {}) {
    const value = option('fade', options.fade, 0.5, 0, 1), a = context.createGain(), b = context.createGain(), output = context.createGain();
    a.gain.value = 0;
    b.gain.value = 0;
    // The curves are read from -1 to 1, and the fade goes from 0 to 1: only their right half is used.
    const curve = (level: (fade: number) => number) => {
      const shaper = context.createWaveShaper(), points = new Float32Array(2049);
      for (let index = 0; index < points.length; index++) points[index] = level(Math.max(0, index / 1024 - 1) * Math.PI / 2);
      shaper.curve = points;
      return shaper;
    };
    const source = constant(context, value), first = curve(Math.cos), second = curve(Math.sin);
    const cut = wire([source.node, first], [first, a.gain], [source.node, second], [second, b.gain], [a, output], [b, output]);
    const fade = fadeParameter(context, value, source.node.offset);
    super(context, {input: a, output, params: [fade], release: () => runAll([cut, source.stop])});
    this.a = a;
    this.b = b;
    this.fade = fade;
  }
}

/** Options of a bus: its level. */
export type BusOptions = GainOptions;

/** Where several sounds meet: everything connected to it is added up, goes through its inserts, and leaves at one level. */
export class Bus extends Block implements GainBlock {
  readonly gain: ParamHandle;
  /** Effects in the order the sound goes through them; empty at first. */
  readonly inserts: InsertChain;

  constructor(context: BaseAudioContext, options: BusOptions = {}) {
    const value = option('gain', options.gain, 1), inserts = new InsertChain(context), level = context.createGain();
    const cut = wire([inserts.output, level]), gain = gainParameter(context, value, level.gain);
    super(context, {input: inserts.input, output: level, params: [gain], release: () => runAll([cut, () => inserts.dispose()])});
    this.gain = gain;
    this.inserts = inserts;
  }
}

/** Options of a channel: its level, its place, and whether it is silent. */
export interface ChannelStripOptions extends GainOptions, PannerOptions {
  /** Default false. */
  readonly muted?: boolean;
}

/** Options of a send: how much is sent, and from where. */
export interface ChannelSendOptions {
  /** Linear. Default 1. */
  readonly level?: number;
  /** `post`, the default, sends what leaves the channel; `pre` sends what comes from its inserts, whatever its gain, pan and mute. */
  readonly tap?: 'pre' | 'post';
}

/** A sound sent from a channel to another place as well. */
export interface ChannelSend extends ConnectionLease {
  /** How much is sent. */
  readonly level: ParamHandle;
}

/** One strip of a mixer: inserts, then a level, a mute and a place, with sends to other blocks. */
export class Channel extends Block implements GainBlock, PannerBlock {
  readonly gain: ParamHandle;
  readonly pan: ParamHandle;
  /** Effects in the order the sound goes through them; empty at first. */
  readonly inserts: InsertChain;
  readonly #mute: GainNode;
  readonly #sends: Set<ChannelSend>;
  #muted: boolean;

  constructor(context: BaseAudioContext, options: ChannelStripOptions = {}) {
    const level = option('gain', options.gain, 1), place = option('pan', options.pan, 0, -1, 1), sends = new Set<ChannelSend>();
    const inserts = new InsertChain(context), fader = context.createGain(), mute = context.createGain(), panner = context.createStereoPanner();
    mute.gain.value = options.muted ? 0 : 1;
    const cut = wire([inserts.output, fader], [fader, mute], [mute, panner]);
    const gain = gainParameter(context, level, fader.gain), pan = panParameter(context, place, panner.pan);
    super(context, {input: inserts.input, output: panner, params: [gain, pan],
      release: () => runAll([...[...sends].map(send => () => send.release()), cut, () => inserts.dispose()])});
    this.gain = gain;
    this.pan = pan;
    this.inserts = inserts;
    this.#mute = mute;
    this.#sends = sends;
    this.#muted = options.muted === true;
  }

  get muted(): boolean { return this.#muted; }

  /** Silence the channel, or let it be heard again, over some 10 ms so that nothing clicks. */
  setMuted(muted: boolean): void {
    this.assertLive();
    if (muted === this.#muted) return;
    this.#muted = muted;
    const {gain} = this.#mute, now = this.context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(muted ? 0 : 1, now, 0.003);
  }

  /** Send the sound to another block as well, until the send is released: to a `Bus` with a reverb, for example. */
  send(destination: AudioBlock | AudioNode, options: ChannelSendOptions = {}): ChannelSend {
    this.assertLive();
    const value = option('level', options.level, 1), {tap = 'post'} = options;
    if (tap !== 'pre' && tap !== 'post') throw new TypeError('A send taps the channel pre or post its fader.');
    const node = this.context.createGain(), edges: ConnectionLease[] = [];
    const level = blockParameter(this.context, 'level', value, {...LEVEL, label: 'Level'}, node.gain);
    const release = () => runAll([...edges.reverse().map(edge => () => edge.release()), () => level.dispose()]);
    try {
      edges.push(connectAudio(node, destination), connectAudio(tap === 'pre' ? this.inserts.output : this.output, node));
    } catch (error) { try { release(); } catch { /* The failed connection is the error to report. */ } throw error; }
    const lease = createConnectionLease(() => { this.#sends.delete(send); release(); });
    const send: ChannelSend = Object.freeze({level, get active() { return lease.active; }, release: () => lease.release()});
    this.#sends.add(send);
    return send;
  }
}
