// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {EFFECT_TYPES, InsertChain} from '@webmusic/kernel/effect';
import {ModuleAudioEnvironment, ModuleContext, type ModuleHandle} from '@webmusic/kernel/module';
import {provideModuleContext} from '@webmusic/kernel/element';
import {AUDIO_EFFECT_TYPES, defineAudioEffectElement, defineAudioPanelElement} from '@webmusic/audio/play/element';
import {SCORE_EFFECT_TYPES, defineScoreEffectElement, defineSynthPanelElement} from '@webmusic/score/play/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

defineAudioEffectElement();
defineScoreEffectElement();
defineAudioPanelElement();
defineSynthPanelElement();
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
    declaration,
    label: declaration.module?.label,
    parameters: [...instance.params].map((handle) => {
      const {id, label, unit, range, displayRange, step, defaultValue} = handle.descriptor;
      return {id, label, unit, range, displayRange, step, defaultValue, value: handle.snapshot.baseValue};
    }),
  };
}

describe('<score-effect> and <audio-effect> are one effect (DEC-158)', () => {
  it('offer the same types', () => {
    expect([...SCORE_EFFECT_TYPES]).toEqual([...EFFECT_TYPES]);
    expect([...AUDIO_EFFECT_TYPES]).toEqual([...EFFECT_TYPES]);
  });

  it.each([...EFFECT_TYPES])('build the same %s: its title, its parameters, their units, ranges and values', (type) => {
    const attributes = {type, wet: '0.6', frequency: '900', time: '0.4', threshold: '-18', drive: '2'};
    const {declaration: _score, ...score} = realize('score-effect', attributes);
    const {declaration: _audio, ...audio} = realize('audio-effect', attributes);
    expect(score).toEqual(audio);
  });
});

/** The dials a panel draws: each one's group caption, name, value, sweep and the value it speaks. */
function dialsOf(panel: HTMLElement) {
  const root: ParentNode = panel.shadowRoot ?? panel;
  return [...root.querySelectorAll('[role="slider"]')].map((dial) => [
    dial.getAttribute('aria-label'), dial.getAttribute('aria-valuenow'), dial.getAttribute('aria-valuemin'),
    dial.getAttribute('aria-valuemax'), dial.getAttribute('aria-valuetext'),
  ]);
}

describe('<score-synth-panel>\'s effects section and <audio-panel> draw one effect alike (DEC-160)', () => {
  it.each([...EFFECT_TYPES])('draw the same dials for a %s', (type) => {
    const attributes = {type, wet: '0.6', time: '0.4', threshold: '-18', drive: '2'};
    const score = document.createElement('score-synth-panel') as HTMLElement & {moduleTarget?: unknown};
    score.setAttribute('sections', 'effects');
    score.moduleTarget = realize('score-effect', attributes).declaration.module;
    const audio = document.createElement('audio-panel') as HTMLElement & {moduleTarget?: unknown; groups: unknown};
    audio.moduleTarget = realize('audio-effect', attributes).declaration.module;
    document.body.append(score, audio);
    const drawn = dialsOf(audio);
    expect(drawn.length).toBeGreaterThan(0);
    expect(dialsOf(score)).toEqual(drawn);
    expect(audio.groups).toEqual([{label: type, parameters: drawn.map(([label]) => label)}]);
  });
});
