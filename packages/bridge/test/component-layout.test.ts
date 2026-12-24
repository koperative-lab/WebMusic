// What a component shows and where is data (DEC-175): the data entry says
// which control each module shows and how large it is, what a level of a
// component shows, the frame round it and the stage its author sized, here
// in Node with no DOM, as `mountComponent` draws them on a page.
import {describe, expect, it} from 'vitest';
import {parseModuleProject} from '@webmusic/kernel/module';
import {moduleRecord} from '../../../test/module-text';
import {
  COMPONENT_FRAME, CONTROL_KINDS, componentContents, componentFrame, componentRules, componentStage, controlCaption, controlKindOf, controlSize,
  keepComponentSessionPreloaded, ownRules, withComponentRules, withComponentStage, withOwnRules, withStyleRule,
} from '../src/component';

const object = (id: string, text: string, extra: Record<string, unknown> = {}) => ({label: text, ...moduleRecord(id, text, undefined, extra)});
const project = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-layout', contexts: [{id: 'root'}],
  assets: [{id: 'midi', uri: 'midi/Arabesque%20No.1.mid', mediaType: 'audio/midi'}],
  modules: [object('tempo', 'dial 40 208', {caption: 'Tempo'}), object('on', 'toggle'), object('log', 'print')],
  connections: [],
  layout: {modules: [{moduleId: 'tempo', x: 40, y: 40}, {moduleId: 'on', x: 120, y: 40}, {moduleId: 'log', x: 40, y: 160}],
    presentation: [{moduleId: 'tempo', x: 16, y: 24}, {moduleId: 'on', x: 80, y: 24}]}});

describe('a component laid out as data (DEC-175)', () => {
  it('runs where there is no page', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof keepComponentSessionPreloaded).toBe('function');
  });

  it('says which control a module shows, its natural size and its caption', () => {
    const [tempo, on, log] = project().modules;
    expect([controlKindOf(tempo), controlKindOf(on), controlKindOf(log)]).toEqual(['dial', 'toggle', undefined]);
    // A file may name any type, one that is a word of every object among them.
    expect(['constructor', 'toString', '__proto__'].map(id => controlKindOf({plugin: {id}, config: {control: 'dial'}}))).toEqual([undefined, undefined, undefined]);
    expect(CONTROL_KINDS).toContain('dial');
    // A dial with a caption is taller by the line the caption takes.
    expect(controlCaption(tempo.config)).toBe('Tempo');
    expect(controlSize('dial', tempo.config)).toEqual({width: 48, height: 78});
    expect(controlSize('dial')).toEqual({width: 48, height: 64});
    expect(controlSize('toggle')).toEqual({width: COMPONENT_FRAME.controlSize, height: COMPONENT_FRAME.controlSize});
  });

  it('shows what the presentation places, where it places it, and frames it', () => {
    const shown = componentContents(project());
    expect(shown.map(item => `${item.kind} ${item.record.id} ${item.x},${item.y}`)).toEqual(['control tempo 16,24', 'control on 80,24']);
    const boxes = shown.map(item => ({x: item.x, y: item.y, ...controlSize(controlKindOf(item.record)!, item.record.config)}));
    const {stage, frame} = componentFrame(boxes);
    expect(stage).toEqual({x: 16, y: 24, width: 96, height: 78});
    expect(frame).toEqual({x: 15, y: 23, width: 98, height: 80});
  });

  it('keeps the stage its author sized in the project', () => {
    const sized = withComponentStage(project(), {width: 320, height: 160});
    expect(componentStage(sized)).toEqual({width: 320, height: 160});
    expect(componentFrame([], componentStage(sized)).stage).toEqual({x: 0, y: 0, width: 320, height: 160});
    expect(componentStage(withComponentStage(sized, undefined))).toBeUndefined();
  });

  it('keeps a theme\'s rules and a box\'s own as the project holds them', () => {
    const rules = withStyleRule([], 'dial-caption', undefined, 'color', '#111');
    expect(componentRules(withComponentRules(project(), rules))).toEqual([{part: 'dial-caption', declarations: {color: '#111'}}]);
    expect(ownRules(withOwnRules({}, rules))).toEqual(rules);
    // A box that inherits its style keeps none of its own.
    expect(ownRules({...withOwnRules({}, rules), styling: 'inherit'})).toEqual([]);
    expect(withStyleRule(rules, 'dial-caption', undefined, 'color', undefined)).toEqual([]);
  });
});
