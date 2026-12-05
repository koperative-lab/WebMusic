// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {EFFECT_TYPES, InsertChain} from '@webmusic/kernel/effect';
import {ModuleAudioEnvironment, ModuleContext, type ModuleHandle} from '@webmusic/kernel/module';
import {provideModuleContext} from '@webmusic/kernel/element';
import {AUDIO_EFFECT_TYPES, defineAudioEffectElement} from '@webmusic/audio/play/element';
import {SCORE_EFFECT_TYPES, defineScoreEffectElement} from '@webmusic/score/play/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

defineAudioEffectElement();
defineScoreEffectElement();
const cleanups: Array<() => void> = [];
afterEach(() => {
  document.body.replaceChildren();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** One declaration in its own scope; what its insert exposes, as a panel reads it. */
function realize(tag: 'score-effect' | 'audio-effect', attributes: Record<string, string>) {
  const context = new FakeAudioContext().native;
  const chain = new InsertChain(context);
  const target: ModuleHandle = {id: `${tag}-owner`, inserts: chain};
  const scope = new ModuleContext({id: `${tag}-scope`, audio: new ModuleAudioEnvironment({context}), target});
  const host = document.createElement('effect-parity-provider');
  cleanups.push(provideModuleContext(host, () => scope), () => chain.dispose());
  document.body.append(host);
  const declaration = document.createElement(tag) as HTMLElement & {module?: ModuleHandle & {label?: string}};
  for (const [name, value] of Object.entries(attributes)) declaration.setAttribute(name, value);
  host.append(declaration);
  const instance = chain.instances[0]!;
  return {
    label: declaration.module?.label,
    parameters: [...instance.params].map((handle) => {
      const {id, label, unit, range, displayRange, step, defaultValue} = handle.descriptor;
      return {id, label, unit, range, displayRange, step, defaultValue, value: handle.snapshot.baseValue};
    }),
  };
}

describe('<score-effect> and <audio-effect> are one effect (DEC-150)', () => {
  it('offer the same types', () => {
    expect([...SCORE_EFFECT_TYPES]).toEqual([...EFFECT_TYPES]);
    expect([...AUDIO_EFFECT_TYPES]).toEqual([...EFFECT_TYPES]);
  });

  it.each([...EFFECT_TYPES])('build the same %s: its title, its parameters, their units, ranges and values', (type) => {
    const attributes = {type, wet: '0.6', frequency: '900', time: '0.4', threshold: '-18', drive: '2'};
    expect(realize('score-effect', attributes)).toEqual(realize('audio-effect', attributes));
  });
});
