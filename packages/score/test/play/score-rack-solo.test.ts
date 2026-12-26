// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {RackModule} from '@webmusic/kernel/module';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import type {HeadlessSynth} from '../../src/play/headless';
import {defineScorePlayerElement, type ScorePlayerElement} from '../../src/play/element/score-player';
import {defineRackControlElement, type RackControlElement} from '../../src/play/element/score-rack-control';
import {defineRackPartElement, type RackPartElement} from '../../src/play/element/score-rack-part';

defineScorePlayerElement();
defineRackControlElement();
defineRackPartElement();
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
afterEach(async () => { document.body.replaceChildren(); await settle(); });

function score() {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO,
    durationQuarters: new Rational(4), timeSignature: {numerator: 4, denominator: 4}});
  builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole()});
  return builder.build();
}

function audioContext() {
  const context = {} as AudioContext;
  const parameter = () => ({value: 1, defaultValue: 1, minValue: -100, maxValue: 100,
    setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn()});
  const node = () => ({context, gain: parameter(), pan: parameter(),
    connect: vi.fn((to: AudioNode) => to), disconnect: vi.fn()} as unknown as GainNode);
  Object.assign(context, {state: 'suspended', currentTime: 0, sampleRate: 48000, destination: node(),
    createGain: vi.fn(node), createStereoPanner: vi.fn(node), resume: vi.fn(async () => {}), close: vi.fn(async () => {})});
  return context;
}

/** A player with a desk of three parts, which the desk turns into channels of its own Rack. */
async function mount(solo?: string) {
  const root = document.createElement('score-player') as ScorePlayerElement;
  root.audioContext = audioContext();
  const desk = document.createElement('score-rack-control') as RackControlElement;
  if (solo !== undefined) desk.setAttribute('solo', solo);
  for (const id of ['piano', 'organ', 'bass']) {
    const part = document.createElement('score-rack-part') as RackPartElement;
    part.id = id;
    part.score = score();
    part.sound = {connect: vi.fn(() => vi.fn()), noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn()} as unknown as HeadlessSynth;
    desk.append(part);
  }
  root.append(desk);
  const errors = vi.fn();
  document.body.addEventListener('webscore:error', errors);
  document.body.append(root);
  await settle();
  return {desk, errors, rack: () => desk.module as unknown as RackModule};
}
const soloed = (rack: RackModule) => rack.list().map((member) => member.solo);

describe('a desk of declared parts whose solo names one', () => {
  it('solos it with one change of the mix for each channel', async () => {
    const {desk, errors, rack} = await mount();
    expect(soloed(rack())).toEqual([false, false, false]);
    const changed = vi.fn();
    rack().subscribe(changed);
    desk.setAttribute('solo', 'organ');
    expect(soloed(rack())).toEqual([false, true, false]);
    expect(changed.mock.calls.length).toBeLessThanOrEqual(3);
    changed.mockClear();
    desk.setAttribute('solo', 'piano');
    expect(soloed(rack())).toEqual([true, false, false]);
    expect(changed.mock.calls.length).toBeLessThanOrEqual(3);
    changed.mockClear();
    desk.removeAttribute('solo');
    expect(soloed(rack())).toEqual([false, false, false]);
    expect(changed.mock.calls.length).toBeLessThanOrEqual(3);
    expect(errors).not.toHaveBeenCalled();
  });

  it('solos it when the page is written so', async () => {
    const {errors, rack} = await mount('bass');
    expect(soloed(rack())).toEqual([false, false, true]);
    expect(errors).not.toHaveBeenCalled();
  });
});
