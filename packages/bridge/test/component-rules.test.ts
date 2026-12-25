// @vitest-environment jsdom
// Style rules of a component (DEC-101): what a project may ask for, what is
// written, where, and in which order. Acceptance STYLE-A3, A4, A5, A9 and A10
// of .agents/design/STYLING.md.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ProjectPluginRegistry, parseModuleProject, serializeModuleProject, type ModuleProject, type ProjectStyleRule} from '@webmusic/kernel/module';
import {STYLE_CONTRACTS as KIT_CONTRACTS, styleContractsOf as kitContractsOf} from '@webmusic/ui';
import {
  COMPONENT_PLUGIN_VERSION, componentModuleSource, findComponentManifest, isStyleSetting, isStyleValue, CONTROL_KINDS, componentRules, createComponentPlugins, ownRules, styleDeclarations,
  withComponentRules, withOwnRules, withStyleRule,
} from '../src/component';
import {
  COMPONENT_FRAME_CONTRACT, STYLE_CONTRACTS, adoptStyleRules, boxStyleContracts, compileStyleRules, componentStyleContract, componentStyleContracts,
  controlStyleContract, defineComponentElement, defineComponentElements, isRuleDeclaration, mountComponent, styleContract, styleContractsOf, styleRules, styleSkin,
  type ComponentHandle,
} from '../src/component/element';
import {declaredStyle} from '../../../test/declared-style';
import {FakeAudioContext} from '../../../test/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});

const all = () => { defineComponentElements(); return componentStyleContracts(); };
const part = (name: string) => all().flatMap(contract => contract.parts).find(item => item.name === name)!;

/** A component of two dials, a toggle and a meter, each where its presentation puts it. */
function project(extra: Partial<ModuleProject['layout']> = {}, configs: Record<string, Record<string, unknown>> = {}): ModuleProject {
  const meter = findComponentManifest('meter')!;
  const module = (id: string, plugin: string, config: Record<string, unknown>) =>
    ({id, contextId: 'root', label: id, plugin: {id: plugin, version: plugin.startsWith('webmusic.component') ? COMPONENT_PLUGIN_VERSION : '1.0.0'}, config: {...config, ...configs[id]}});
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'ruled', contexts: [{id: 'root'}],
    modules: [
      module('cutoff', 'webmusic.number', {control: 'dial', min: 0, max: 127, value: 64}),
      module('resonance', 'webmusic.number', {control: 'dial', min: 0, max: 127, value: 20}),
      module('bypass', 'webmusic.toggle', {}),
      module('meter', meter.plugin, {}),
    ],
    connections: [],
    layout: {modules: [], presentation: [{moduleId: 'cutoff', x: 0, y: 0}, {moduleId: 'resonance', x: 48, y: 0}, {moduleId: 'bypass', x: 96, y: 0}, {moduleId: 'meter', x: 0, y: 64}], ...extra}});
}

/** Mount in a host that is in the document, as a page does. */
async function mount(input: ModuleProject, options: Parameters<typeof mountComponent>[2] = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountComponent(host, input, {audio: environment(), onError: () => {}, ...options});
  handles.push(handle);
  await handle.ready;
  const css = () => [...host.querySelectorAll<HTMLStyleElement>('style[data-webmusic-rules]')].map(style => style.textContent ?? '').join('\n');
  return {host, handle, css};
}

describe('the contracts a rule may name (DEC-101)', () => {
  it('passes on the UI Kit\'s contracts and adds the frame\'s own', () => {
    expect(STYLE_CONTRACTS).toBe(KIT_CONTRACTS);
    expect(styleContractsOf).toBe(kitContractsOf);
    expect(Object.isFrozen(COMPONENT_FRAME_CONTRACT)).toBe(true);
    expect(COMPONENT_FRAME_CONTRACT.parts.map(item => item.name)).toEqual(['component-root', 'component-stage', 'component-box', 'component-nested', 'component-text', 'component-picture', 'component-video']);
    // No presenter of the kit uses one of the frame's names.
    const kit = new Set(KIT_CONTRACTS.flatMap(contract => contract.parts.map(item => item.name)));
    for (const item of COMPONENT_FRAME_CONTRACT.parts) expect(kit.has(item.name), item.name).toBe(false);
  });

  it('gives every control kind the contract of the kit presenter that draws it', () => {
    for (const kind of CONTROL_KINDS) expect(controlStyleContract(kind)?.parts[0]?.name, kind).toBe(`${kind === 'tab' ? 'tabs' : kind}-root`);
    expect(controlStyleContract('tab')).toBe(styleContract('tabs'));
    expect(controlStyleContract('knob')).toBeUndefined();          // a presenter, not a kind a module shows
    expect(controlStyleContract('nothing')).toBeUndefined();
  });

  it('reads an official component\'s contract from its Element once that is defined', () => {
    defineComponentElements();
    const meter = componentStyleContract(findComponentManifest('meter')!)!;
    expect(meter.name).toBe('audio-meter');
    expect(componentStyleContract({tag: 'no-such-element'})).toBeUndefined();
    const names = componentStyleContracts().map(contract => contract.name);
    expect(names).toEqual(expect.arrayContaining(['component', 'knob', 'dial', 'audio-meter', 'score-grid', 'score-note-input']));
    expect(new Set(names).size).toBe(names.length);
    // A box may name the frame's parts, its own and those of what it is made of; no other presenter's.
    const box = boxStyleContracts(controlStyleContract('dial')).map(contract => contract.name);
    expect(box).toEqual(['component', 'dial', 'knob']);
    expect(boxStyleContracts(undefined).map(contract => contract.name)).toEqual(['component']);
  });
});

describe('a component drawn by the Element that holds it (DEC-103)', () => {
  it('is styled by that Element\'s contract as well as its own', () => {
    defineComponentElements();
    // A part's strip is drawn by the rack it sits in: its own Element renders nothing.
    const part = findComponentManifest('part')!;
    expect(part.container?.tag).toBe('score-rack-control');
    const contract = componentStyleContract(part)!;
    expect(contract.name).toBe('score-rack-part');
    // The rack's desk is built from objects (DEC-117): an upright slider and toggles in each strip.
    expect(contract.uses).toEqual(expect.arrayContaining(['slider', 'toggle']));
    // The same contract each time, so a host may keep what it derives from it.
    expect(componentStyleContract(part)).toBe(contract);
    const reached = boxStyleContracts(contract).flatMap(item => item.parts.map(each => each.name));
    expect(reached).toEqual(expect.arrayContaining(['component-box', 'score-rack-control-desk', 'score-rack-control-strip', 'score-rack-control-label', 'fader-root']));
    // So a rule of the box may take a part of the strip out, or paint it.
    expect(compileStyleRules([{part: 'score-rack-control-label', declarations: {display: 'none', color: 'teal'}}], boxStyleContracts(contract)))
      .toBe(':where([part~="score-rack-control-label"]) { display: none !important; color: teal; }');
    // A component that holds itself is as it was.
    const scope = findComponentManifest('scope')!;
    expect(componentStyleContract(scope)!.name).toBe('audio-oscilloscope');
  });
});

describe('what a rule may set (DEC-101, STYLE-A3)', () => {
  it('takes a property of the vocabulary that applies to the part\'s kind, and a --wm- token', () => {
    expect(isRuleDeclaration(part('knob-arc'), 'stroke', '#e8b100')).toBe(true);
    expect(isRuleDeclaration(part('knob-arc'), 'background', 'red')).toBe(false);        // a shape takes no background
    expect(isRuleDeclaration(part('timeline-region'), 'background', 'red')).toBe(true);
    expect(isRuleDeclaration(part('level-channel'), '--wm-fader-fill', 'crimson')).toBe(true);
    expect(isRuleDeclaration(part('level-channel'), '--my-token', 'crimson')).toBe(false);
    for (const property of ['position', 'content', 'z-index', 'pointer-events', 'behavior', 'margin']) {
      expect(isRuleDeclaration(part('timeline-region'), property, 'none'), property).toBe(false);
    }
  });

  it('takes display with the one value that takes a part out (DEC-103)', () => {
    for (const name of ['timeline-region', 'knob-arc', 'timeline-lane', 'timeline-ruler']) expect(isRuleDeclaration(part(name), 'display', ' none '), name).toBe(true);
    for (const value of ['block', 'flex', 'contents', 'none !important', 'var(--x)', '']) expect(isRuleDeclaration(part('timeline-region'), 'display', value), value).toBe(false);
    const contracts = all();
    expect(compileStyleRules([{part: 'timeline-ruler', declarations: {display: 'none', opacity: '0.5'}}], contracts))
      .toBe(':where([part~="timeline-ruler"]) { display: none !important; opacity: 0.5; }');
    expect(compileStyleRules([{part: 'timeline-ruler', declarations: {display: 'grid'}}], contracts)).toBe('');
  });

  it('leaves out what the presenter writes from its data', () => {
    expect(part('fader-fill').driven).toEqual(['width', 'height']);
    expect(isRuleDeclaration(part('fader-fill'), 'height', '50%')).toBe(false);
    expect(isRuleDeclaration(part('fader-fill'), 'background', 'red')).toBe(true);
    expect(isRuleDeclaration(part('component-box'), 'width', '10px')).toBe(false);
  });

  it('refuses a value that loads, ends the declaration, escapes a name or outranks a page', () => {
    for (const value of ['url(https://example.com/a.png)', 'URL( x.png )', 'image-set("a.png" 1x)', 'image("a.png")', 'cross-fade(url(a), url(b))', 'element(#a)', 'paint(worklet)',
      'red; background: url(x)', 'red } * { color: blue', '<script>', 'u\\72l(x.png)', 'red !important', '', '   ', 'x'.repeat(257), 3, null, undefined, ['red']]) {
      expect(isRuleDeclaration(part('timeline-region'), 'background', value), String(value)).toBe(false);
    }
    for (const value of ['red', 'linear-gradient(#333, #111)', 'var(--wm-accent)', 'light-dark(#fff, #111)', 'rgb(0 0 0 / 40%)', '0 1px 2px rgb(0 0 0 / 40%)', 'calc(1px + .5rem)']) {
      expect(isRuleDeclaration(part('timeline-region'), 'background', value), value).toBe(true);
    }
    // The same text is refused as a token's value, in a rule and in a setting alike.
    expect(isStyleValue('u\\72l(x.png)')).toBe(false);
    expect(isStyleSetting('--wm-fader-fill', 'u\\72l(x.png)')).toBe(false);
    expect(isStyleSetting('--wm-fader-fill', 'url(x.png)')).toBe(false);
    expect(isStyleSetting('--wm-fader-fill', 'linear-gradient(#333, #111)')).toBe(true);
  });

  it('refuses a value that leaves a string, a comment or a bracket open, which would take in the rules after it', () => {
    for (const value of ['rgb(1, 2, 3', 'red /* and', '"red', 'red)', 'var(--wm-accent', '[full-start', '(red]', "'red\n'"]) {
      expect([isStyleValue(value), isStyleSetting('--wm-fader-fill', value), isRuleDeclaration(part('timeline-region'), 'background', value)], value).toEqual([false, false, false]);
    }
    expect(['"Plate (Bold", serif', 'red /* ( */', "'a \"b'"].map(isStyleValue)).toEqual([true, true, true]);
    // A theme is written as text, and a skin's paint is checked as a rule's value is.
    expect(styleDeclarations({'--wm-surface': 'rgb(1, 2, 3', '--wm-foreground': 'blue'})).toBe('--wm-foreground: blue;');
    expect(styleSkin({width: 32, height: 32, layers: [{kind: 'fill', color: 'rgb(1, 2, 3'}, {kind: 'fill', color: 'red'}]})!.layers.map(layer => (layer as {color?: string}).color)).toEqual(['red']);
  });

  it('keeps the rules whose part and state are declared, with the declarations that may be written', () => {
    const contracts = all();
    const rules = [
      {part: 'knob-arc', declarations: {stroke: 'gold', background: 'red', 'stroke-width': '4'}},
      {part: 'knob-arc', state: 'hover', declarations: {stroke: 'white'}},
      {part: 'knob-arc', state: 'pressed', declarations: {stroke: 'white'}},         // a knob declares no such state
      {part: 'no-such-part', declarations: {color: 'red'}},
      {part: 'timeline-region', declarations: {display: 'block'}},                       // nothing left to set
      {declarations: {color: 'red'}},                                                // names no part
      {part: 'toggle-cell', state: 'pressed', declarations: {background: ' teal '}},
      'not a rule', null,
    ];
    expect(styleRules(rules, contracts)).toEqual([
      {part: 'knob-arc', declarations: {stroke: 'gold', 'stroke-width': '4'}},
      {part: 'knob-arc', state: 'hover', declarations: {stroke: 'white'}},
      {part: 'toggle-cell', state: 'pressed', declarations: {background: 'teal'}},
    ]);
    expect(styleRules(undefined, contracts)).toEqual([]);
    expect(styleRules({part: 'knob-arc'}, contracts)).toEqual([]);
    // A box names only what it shows: a toggle's rule is not a dial's.
    expect(styleRules(rules, boxStyleContracts(controlStyleContract('dial'))).map(rule => rule.part)).toEqual(['knob-arc', 'knob-arc']);
  });
});

describe('a rule as a stylesheet (DEC-101)', () => {
  it('is one zero-specificity selector for the part, with its state where the presenter sets it', () => {
    const contracts = all();
    expect(compileStyleRules([{part: 'timeline-region', declarations: {color: 'red', 'font-size': '11px'}}], contracts))
      .toBe(':where([part~="timeline-region"]) { color: red; font-size: 11px; }');
    // A state the part carries itself.
    expect(compileStyleRules([{part: 'toggle-cell', state: 'pressed', declarations: {background: 'teal'}}], contracts))
      .toBe(':where([part~="toggle-cell"][aria-pressed="true"]) { background: teal; }');
    // A state the presenter's root carries: the part under that root, or the root itself.
    expect(compileStyleRules([{part: 'knob-arc', state: 'hover', declarations: {stroke: 'white'}}], contracts))
      .toBe(':where([part~="knob-root"]:hover [part~="knob-arc"]) { stroke: white; }');
    expect(compileStyleRules([{part: 'knob-root', state: 'disabled', declarations: {opacity: '.5'}}], contracts))
      .toBe(':where([part~="knob-root"][aria-disabled="true"]) { opacity: .5; }');
  });

  it('scopes to what the rules belong to, which may be the part itself', () => {
    const contracts = all();
    expect(compileStyleRules([{part: 'component-box', declarations: {'box-shadow': '0 0 0 1px red'}}], contracts, '[data-wmc-box="c1-2"]'))
      .toBe(':where([data-wmc-box="c1-2"][part~="component-box"], [data-wmc-box="c1-2"] [part~="component-box"]) { box-shadow: 0 0 0 1px red; }');
  });

  it('puts a rule with a state after the ones without, whatever order they were written in (STYLE-A4)', () => {
    const css = compileStyleRules([
      {part: 'toggle-cell', state: 'pressed', declarations: {background: 'teal'}},
      {part: 'toggle-cell', declarations: {background: 'white'}},
      {part: 'button-cell', declarations: {background: 'grey'}},
    ], all());
    expect(css.split('\n').map(line => /background: (\w+)/.exec(line)![1])).toEqual(['white', 'grey', 'teal']);
    expect(compileStyleRules([], all())).toBe('');
    expect(compileStyleRules([{part: 'no-such-part', declarations: {color: 'red'}}], all())).toBe('');
  });
});

describe('where rules are kept (DEC-101, STYLE-A10)', () => {
  it('keeps a theme\'s in layout.rules and a box\'s in its config, and drops an empty list', () => {
    const base = project();
    expect(componentRules(base)).toEqual([]);
    const rules: ProjectStyleRule[] = [{part: 'knob-arc', declarations: {stroke: 'gold'}}];
    const themed = withComponentRules(base, rules);
    expect(componentRules(themed)).toEqual(rules);
    expect(parseModuleProject(serializeModuleProject(themed))).toEqual(themed);
    expect('rules' in withComponentRules(themed, []).layout).toBe(false);
    expect(withComponentRules(themed, []).layout).toEqual(base.layout);

    const config = withOwnRules({control: 'dial'}, rules);
    expect(config).toEqual({control: 'dial', rules});
    expect(ownRules(config)).toEqual(rules);
    expect(withOwnRules(config, [])).toEqual({control: 'dial'});
    expect(ownRules({rules: 'nonsense'})).toEqual([]);
  });

  it('sets one declaration of one part in one state, making and dropping its rule', () => {
    let rules = withStyleRule([], 'knob-arc', undefined, 'stroke', 'gold');
    rules = withStyleRule(rules, 'knob-arc', 'hover', 'stroke', 'white');
    rules = withStyleRule(rules, 'knob-arc', undefined, 'stroke-width', '4');
    expect(rules).toEqual([
      {part: 'knob-arc', declarations: {stroke: 'gold', 'stroke-width': '4'}},
      {part: 'knob-arc', state: 'hover', declarations: {stroke: 'white'}},
    ]);
    rules = withStyleRule(rules, 'knob-arc', undefined, 'stroke', undefined);
    expect(rules[0]).toEqual({part: 'knob-arc', declarations: {'stroke-width': '4'}});
    rules = withStyleRule(rules, 'knob-arc', undefined, 'stroke-width', undefined);
    expect(rules).toEqual([{part: 'knob-arc', state: 'hover', declarations: {stroke: 'white'}}]);
    // Removing what is not there changes nothing; two rules for one part and state become one.
    expect(withStyleRule(rules, 'knob-arc', 'disabled', 'stroke', undefined)).toEqual(rules);
    expect(withStyleRule([{part: 'a', declarations: {x: '1'}}, {part: 'a', declarations: {y: '2'}}], 'a', undefined, 'z', '3')).toEqual([{part: 'a', declarations: {x: '1', z: '3'}}]);
  });

  it('sets a box\'s own rules aside while it inherits its style, and keeps them (STYLE-A5)', () => {
    const rules: ProjectStyleRule[] = [{part: 'knob-arc', declarations: {stroke: 'gold'}}];
    expect(ownRules({rules, styling: 'inherit'})).toEqual([]);
    expect(ownRules({rules})).toEqual(rules);
  });
});

describe('a mounted component\'s rules (DEC-101)', () => {
  const theme: ProjectStyleRule[] = [
    {part: 'knob-arc', declarations: {stroke: 'gold'}},
    {part: 'toggle-cell', state: 'pressed', declarations: {background: 'teal'}},
    {part: 'canvas-stage-root', declarations: {'border-radius': '6px'}},
    {part: 'component-box', declarations: {'box-shadow': '0 0 0 1px silver'}},
    {part: 'knob-arc', declarations: {display: 'grid'}},
  ];
  const own: Record<string, {rules: ProjectStyleRule[]}> = {cutoff: {rules: [{part: 'knob-arc', declarations: {stroke: 'crimson'}}, {part: 'toggle-cell', declarations: {background: 'red'}}]}};

  it('outlines a stage too large for its place while it has the focus itself, round what is placed on it', async () => {
    const {host} = await mount(project());
    const stage = host.querySelector<HTMLElement>('[part~="component-stage"]')!;
    expect(declaredStyle(stage, 'outline')).toBeUndefined();
    // Some browsers let the keyboard reach whatever scrolls. This one has to be told.
    stage.tabIndex = 0;
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab'}));
    stage.focus();
    expect(declaredStyle(stage, 'outline')).toMatch(/^var\(--wm-focus-ring, 2px solid var\(--wm-focus, .+\)\)$/);
    expect(declaredStyle(stage, 'outline-offset')).toBeUndefined();
  });

  it('names the frame, its stage and each box as parts and gives them the component\'s scope', async () => {
    const {host} = await mount(project());
    const root = host.querySelector<HTMLElement>('.wmc')!;
    expect(root.getAttribute('part')).toBe('component-root');
    expect(host.querySelector('.wmc__stage')!.getAttribute('part')).toBe('component-stage');
    const boxes = [...host.querySelectorAll<HTMLElement>('.wmc__item')];
    expect(boxes.map(box => box.getAttribute('part'))).toEqual(['component-box', 'component-box', 'component-box', 'component-box']);
    expect(new Set(boxes.map(box => box.dataset.wmc))).toEqual(new Set([root.dataset.wmc]));
    expect(new Set(boxes.map(box => box.dataset.wmcBox)).size).toBe(4);
    // With no rules, no stylesheet of rules is made.
    expect(host.querySelector('style[data-webmusic-rules]')).toBeNull();
  });

  it('writes the theme\'s rules for the whole component and each box\'s own after them, for that box alone (STYLE-A4)', async () => {
    const {host, css} = await mount(project({rules: theme}, own));
    const scope = host.querySelector<HTMLElement>('.wmc')!.dataset.wmc!;
    const cutoff = host.querySelector<HTMLElement>('.wmc__item')!.dataset.wmcBox!;
    const lines = css().split('\n');
    expect(lines).toEqual([
      `:where([data-wmc="${scope}"][part~="knob-arc"], [data-wmc="${scope}"] [part~="knob-arc"]) { stroke: gold; }`,
      `:where([data-wmc="${scope}"][part~="canvas-stage-root"], [data-wmc="${scope}"] [part~="canvas-stage-root"]) { border-radius: 6px; }`,
      `:where([data-wmc="${scope}"][part~="component-box"], [data-wmc="${scope}"] [part~="component-box"]) { box-shadow: 0 0 0 1px silver; }`,
      `:where([data-wmc="${scope}"][part~="toggle-cell"][aria-pressed="true"], [data-wmc="${scope}"] [part~="toggle-cell"][aria-pressed="true"]) { background: teal; }`,
      // The box's own: only what a dial is made of, so its rule for a toggle is left out.
      `:where([data-wmc-box="${cutoff}"][part~="knob-arc"], [data-wmc-box="${cutoff}"] [part~="knob-arc"]) { stroke: crimson; }`,
    ]);
    // The stylesheet follows everything the component holds, so at zero specificity its rules are the later ones.
    const sheet = host.querySelector('style[data-webmusic-rules]')!;
    expect(host.lastElementChild).toBe(sheet);
    for (const style of host.querySelectorAll('style:not([data-webmusic-rules])')) {
      expect(style.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING, 'rules follow the presenters\' stylesheets').toBeTruthy();
    }
    // The rule selects the dial's arc in the box it belongs to.
    const arcs = [...host.querySelectorAll('[part~="knob-arc"]')];
    expect(arcs).toHaveLength(2);
    expect(arcs.filter(arc => arc.matches(`[data-wmc-box="${cutoff}"] [part~="knob-arc"]`))).toHaveLength(1);
    expect(arcs.every(arc => arc.matches(`[data-wmc="${scope}"] [part~="knob-arc"]`))).toBe(true);
  });

  it('adopts them inside the shadow root of an Element that has one (STYLE-A3)', async () => {
    const {host} = await mount(project({rules: theme}, {meter: {rules: [{part: 'audio-meter-frame', declarations: {background: 'black'}}]}}));
    const meter = host.querySelector('audio-meter')!;
    expect(meter.shadowRoot).not.toBeNull();
    const inside = [...meter.shadowRoot!.querySelectorAll<HTMLStyleElement>('style[data-webmusic-rules]')];
    expect(inside).toHaveLength(1);
    // Inside its own root a rule needs no scope: the theme's, then the box's.
    expect(inside[0]!.textContent!.split('\n')).toEqual(expect.arrayContaining([
      ':where([part~="canvas-stage-root"]) { border-radius: 6px; }',
      ':where([part~="audio-meter-frame"]) { background: black; }',
    ]));
    expect(inside[0]!.textContent).not.toContain('data-wmc');
    expect(meter.shadowRoot!.lastElementChild).toBe(inside[0]);
    expect(meter.shadowRoot!.querySelector('[part~="audio-meter-frame"]')!.matches('[part~="audio-meter-frame"]')).toBe(true);
  });

  it('writes none for a component that inherits its style, and brings them back in place (STYLE-A5)', async () => {
    const {host, handle, css} = await mount(project({rules: theme}, own), {styling: 'inherit'});
    expect(css()).toBe('');
    expect(host.querySelector('audio-meter')!.shadowRoot!.querySelector('style[data-webmusic-rules]')).toBeNull();
    const dial = host.querySelector('[part~="dial-root"]');
    handle.setStyling('own');
    expect(css()).toContain('stroke: gold;');
    expect(css()).toContain('stroke: crimson;');
    expect(host.querySelector('audio-meter')!.shadowRoot!.querySelector('style[data-webmusic-rules]')!.textContent).toContain('border-radius: 6px;');
    handle.setStyling('inherit');
    expect(css()).toBe('');
    expect(host.querySelector('audio-meter')!.shadowRoot!.querySelector('style[data-webmusic-rules]')!.textContent).toBe('');
    expect(host.querySelector('[part~="dial-root"]')).toBe(dial);
    // Inheriting changes what is shown, not what is saved.
    const saved = await handle.save();
    expect(saved.layout.rules).toEqual(theme);
    expect(saved.modules.find(record => record.id === 'cutoff')!.config.rules).toEqual(own.cutoff.rules);
  });

  it('leaves out the rules of one box that inherits, and keeps the theme\'s there', async () => {
    const {css} = await mount(project({rules: theme}, {cutoff: {...own.cutoff, styling: 'inherit'}}));
    expect(css()).toContain('stroke: gold;');
    expect(css()).not.toContain('stroke: crimson;');
  });

  it('shows another project\'s style in place: tokens, rules and each box\'s own', async () => {
    const {host, handle, css} = await mount(project());
    const dial = host.querySelector('[part~="dial-root"]');
    expect(css()).toBe('');
    handle.restyle(project({rules: theme, style: {'--wm-accent': 'gold'}}, {...own, bypass: {style: {'--wm-control-radius': '4px'}}}));
    expect(css()).toContain('stroke: gold;');
    expect(css()).toContain('stroke: crimson;');
    expect(host.querySelector<HTMLElement>('.wmc')!.style.getPropertyValue('--wm-accent')).toBe('gold');
    expect([...host.querySelectorAll<HTMLElement>('.wmc__item')][2]!.style.getPropertyValue('--wm-control-radius')).toBe('4px');
    handle.restyle(project());
    expect(css()).toBe('');
    expect(host.querySelector<HTMLElement>('.wmc')!.style.getPropertyValue('--wm-accent')).toBe('');
    expect(host.querySelector('[part~="dial-root"]')).toBe(dial);
  });

  it('takes its stylesheets back when it is destroyed', async () => {
    const {host, handle} = await mount(project({rules: theme}));
    const meter = host.querySelector('audio-meter')!;
    expect(host.querySelector('style[data-webmusic-rules]')).not.toBeNull();
    handle.destroy();
    expect(host.querySelector('style[data-webmusic-rules]')).toBeNull();
    expect(meter.shadowRoot!.querySelector('style[data-webmusic-rules]')).toBeNull();
  });

  it('leaves nothing in its host when it cannot be placed, and says why', async () => {
    const host = document.body.appendChild(document.createElement('div')), place = document.body.appendChild(document.createElement('div'));
    const heard = vi.spyOn(host, 'addEventListener'), unheard = vi.spyOn(host, 'removeEventListener'), released = vi.fn();
    const plugins = createComponentPlugins();
    const register = vi.spyOn(ProjectPluginRegistry.prototype, 'register').mockReturnValue({release: released} as never);
    let count = 0;
    const mounting = () => mountComponent(host, project({rules: theme}, own), {audio: environment(), plugins, place: () => { if (count++) throw new Error('No place for it.'); return place; }});
    expect(mounting).toThrow('No place for it.');
    expect([host.childNodes.length, place.childNodes.length]).toEqual([0, 0]);
    expect(heard).toHaveBeenCalled();
    const calls = (spy: {mock: {calls: unknown[][]}}) => spy.mock.calls.map(([type, listener]) => [type, listener]);
    expect(calls(unheard)).toEqual(expect.arrayContaining(calls(heard)));
    expect(released).toHaveBeenCalledTimes(plugins.length);
    register.mockRestore();
  });

  it('has a scope no other copy of this package gives on the page', async () => {
    const scopes: (string | undefined)[] = [];
    for (let copies = 0; copies < 2; copies++) {
      vi.resetModules();
      const copy = await import('../src/component/element');
      const host = document.body.appendChild(document.createElement('div'));
      const handle = copy.mountComponent(host, project({rules: theme}, own), {audio: environment()});
      await handle.ready;
      scopes.push(host.querySelector<HTMLElement>('.wmc')!.dataset.wmc);
      handle.destroy();
    }
    expect(scopes[0]).toBeTruthy();
    expect(scopes[1]).not.toBe(scopes[0]);
  });

  it('scopes the rules of a component placed by its host to the boxes it placed', async () => {
    const places = new Map<string, HTMLElement>();
    const page = document.createElement('main');
    document.body.append(page);
    for (const id of ['cutoff', 'bypass']) { const place = document.createElement('div'); page.append(place); places.set(id, place); }
    const {host, css} = await mount(project({rules: theme}), {place: record => places.get(record.id)});
    const cell = places.get('cutoff')!.querySelector<HTMLElement>('.wmc__placed')!;
    expect(cell.getAttribute('part')).toBe('component-box');
    expect(css()).toContain(`[data-wmc="${cell.dataset.wmc}"] [part~="knob-arc"]`);
    expect(places.get('cutoff')!.querySelector('[part~="knob-arc"]')!.matches(`[data-wmc="${cell.dataset.wmc}"] [part~="knob-arc"]`)).toBe(true);
    expect(host.querySelector('.wmc')).toBeNull();
  });
});

describe('where a stylesheet of rules goes (DEC-101)', () => {
  it('is appended after what it styles where the root takes no constructed stylesheet', () => {
    const host = document.createElement('div');
    host.append(document.createElement('span'));
    const adopted = adoptStyleRules(host, host, ':where([part~="a"]) { color: red; }');
    const style = host.querySelector<HTMLStyleElement>('style[data-webmusic-rules]')!;
    expect(host.lastElementChild).toBe(style);
    expect(style.textContent).toContain('color: red;');
    adopted.update(':where([part~="a"]) { color: blue; }');
    expect(style.textContent).toContain('color: blue;');
    adopted.remove();
    expect(host.querySelector('style[data-webmusic-rules]')).toBeNull();
  });

  it('is a constructed stylesheet, after every other, where the root takes one', () => {
    class Sheet { text = ''; replaceSync(css: string) { this.text = css; } }
    const earlier = {text: 'earlier'};
    // A root as the function reads one: a shadow root that takes constructed stylesheets and holds one already.
    const root = {nodeType: 11, adoptedStyleSheets: [earlier] as {text: string}[], ownerDocument: {defaultView: {CSSStyleSheet: Sheet}}};
    const adopted = adoptStyleRules(root as unknown as Node, document.createElement('div'), 'a');
    expect(root.adoptedStyleSheets.map(sheet => sheet.text)).toEqual(['earlier', 'a']);
    adopted.update('b');
    expect(root.adoptedStyleSheets[1]!.text).toBe('b');
    adopted.remove();
    expect(root.adoptedStyleSheets).toEqual([earlier]);
  });
});

describe('an exported component (DEC-101, STYLE-A9)', () => {
  it('carries its theme\'s rules and its boxes\' own in the project it runs', () => {
    const rules: ProjectStyleRule[] = [{part: 'knob-arc', declarations: {stroke: 'gold'}}];
    const source = componentModuleSource(project({rules}, {cutoff: {rules: [{part: 'knob-arc', declarations: {stroke: 'crimson'}}]}}), {tag: 'ruled-synth'});
    expect(source).toContain('"rules"');
    expect(source).toContain('"stroke": "gold"');
    expect(source).toContain('"stroke": "crimson"');
  });

  it('shows them from inside its own shadow root, where its parts are parts of the element', async () => {
    const rules: ProjectStyleRule[] = [{part: 'knob-arc', declarations: {stroke: 'gold'}}];
    defineComponentElement('ruled-component', project({rules}), {audio: environment(), onError: () => {}});
    const element = document.createElement('ruled-component') as HTMLElement & {component?: ComponentHandle};
    document.body.append(element);
    await element.component!.ready;
    const root = element.shadowRoot!;
    expect(root.querySelector('[part~="component-root"]')).not.toBeNull();
    const style = root.querySelector<HTMLStyleElement>('style[data-webmusic-rules]')!;
    expect(style.textContent).toContain('[part~="knob-arc"]');
    expect(style.textContent).toContain('stroke: gold;');
    expect(root.lastElementChild).toBe(style);
    element.remove();
    expect(root.querySelector('style[data-webmusic-rules]')).toBeNull();
  });
});
