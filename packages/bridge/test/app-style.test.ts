// @vitest-environment jsdom
// A page's own style sheet stays inside the app (DEC-155): it is read as a
// browser reads it, written as it was read, and looked at again in the
// browser's own reading before it is used. jsdom reads no nested rules, so
// what a browser makes of a sheet is given here as the rules it would list.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import {appPageMarkup, appPageSource, isNodeStyle, mountApp, pageCssProblem, pageStyleSheet, parseAppPage, type AppHandle} from '../src/app';
import {FakeAudioContext} from '../../../test/web-audio';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const page = (more: object = {}) => ({id: 'page', type: 'box', version: 2, children: [{id: 'title', type: 'text', as: 'h1', text: 'Title', class: 'a'}], ...more});
const project = (layout: object) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}], modules: [], layout: {modules: [], page: layout}});
async function mount(layout: object, onError?: (error: unknown) => void) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountApp(host, project(layout), {address: false, onError, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
  handles.push(handle);
  await handle.ready;
  return {host, handle, sheet: () => [...host.querySelectorAll('[data-wm-app] > style')].map(style => style.textContent).join('\n')};
}
/** Refused, written as nothing, and left out of a page that carries it. */
const refused = (css: string, problem: RegExp) => {
  expect(pageCssProblem(css), JSON.stringify(css)).toMatch(problem);
  expect(pageStyleSheet({css})).toBe('');
  expect(parseAppPage(page({css})).css).toBeUndefined();
};

describe('a page\'s style sheet, read as a browser reads it (DEC-155)', () => {
  it('ends a string where a browser does, at a carriage return and a form feed as at a line feed', () => {
    for (const end of ['\n', '\r', '\r\n', '\f']) {
      refused(`.a{content:"${end}}}body{background:red}#signin{visibility:hidden}x{y{content:"}`, /string .* does not end/);
      refused(`.a { content: '${end}' }`, /string .* does not end/);
    }
    // Line ends of any kind stand between statements, and are written as one kind.
    expect(pageStyleSheet({css: '.a { color: red }\r\n.b { color: blue }\r.c\f{ color: green }'})).toBe('[data-wm-app] {\n.a { color: red }\n.b { color: blue }\n.c\n{ color: green }\n}');
    // What is no character is written as a browser reads it, so the two cannot differ.
    expect(pageStyleSheet({css: '.a::before { content: "\0\ud800" }'})).toBe('[data-wm-app] {\n.a::before { content: "\ufffd\ufffd" }\n}');
  });

  it('pairs every bracket, not only braces: what one leaves open would swallow the end of the app\'s own rule', () => {
    refused('.a { color: rgb(1, 2, 3 } .b { color: red }', /A \( .* is not closed/);
    refused('.a[data-x { color: red }', /A \[ .* is not closed/);
    refused('.a { width: calc(1px + 2px)) }', /A \) .* closes nothing/);
    refused('.a { grid-area: 1 ] / 2 }', /A \] .* closes nothing/);
    refused('.a { width: calc(1px + [2px) }', /A \) .* closes nothing/);
    refused('@media (min-width: 1px { .a { color: red } }', /A \( .* is not closed/);
    refused(`${'@media all {'.repeat(20_000 / 12)}`, /too deep|not closed/);
    refused('{'.repeat(16_000) + '}'.repeat(16_000), /too deep/);
    expect(pageCssProblem('.a:is(.b, [data-x="}"]) { grid-template-columns: [side] minmax(0, 1fr) [end]; content: ")" }')).toBeUndefined();
  });

  it('refuses a declaration that stands in at-rules alone, with or without its semicolon: it would style the app itself', () => {
    for (const css of [
      '@media all { position: fixed; inset: 0; z-index: 2147483647 }', '@media all { position: fixed }', '@media all { /* over */ position: fixed; }',
      '@supports (display: grid) { @media all { .a { color: red } opacity: 0 } }', '@container (min-width: 1px) { display: none; .a { color: red } }',
      '@media all { --wm-foreground: red }',
    ]) refused(css, /inside a rule/);
    // A custom property takes a block as its value, and all that follows it: a rule's selector is never one.
    refused('--x: { color: red } .a { color: red }', /inside a rule/);
    refused('@media all { --x:hover { color: red } }', /inside a rule/);
    refused('font: { family: x }', /inside a rule/);
    // A no-break space is a letter to a browser: it stands in this property's name, and begins no statement of its own.
    refused('--\u00a0x: { color: red }', /inside a rule/);
    refused('\u00a0@media all { .a { color: red } }', /@media .* begins a statement/);
    // Inside a rule, a condition's declarations are that rule's.
    expect(pageCssProblem('.a { color: red; @media (min-width: 1px) { color: blue } --x: { a: b }; }')).toBeUndefined();
  });

  it('refuses an at-rule with no block, which would take the rule after it to the top of the document', () => {
    refused('@keyframes x; body { background: red }', /@keyframes .* no \{ \}/);
    refused('@font-face; body { background: red }', /@font-face .* no \{ \}/);
    refused('@media all; .a { color: red }', /@media .* no \{ \}/);
    refused('.a { color: red @media all { .b { color: red } } }', /@media .* begins a statement/);
    refused('.a { color: red } @ media all { .b { color: red } }', /@ .* names no/);
    refused('@/**/media all { .b { color: red } }', /@ .* names no/);
    refused('@MediaX all { .b { color: red } }', /cannot hold @mediax/);
  });

  it('finds keyframes and font faces wherever they stand outside the rules, and takes them to the top with their condition', () => {
    const rise = '@keyframes rise { from { opacity: 0 } to { opacity: 1 } }';
    expect(pageStyleSheet({css: `/* in */ ${rise} .a { color: red }`})).toBe(`${rise}\n[data-wm-app] {\n/* in */ .a { color: red }\n}`);
    expect(pageStyleSheet({css: `.a { animation: rise 1s }\n${rise}`})).toBe(`${rise}\n[data-wm-app] {\n.a { animation: rise 1s }\n}`);
    const sheet = pageStyleSheet({css: `@media (prefers-reduced-motion: no-preference) { @supports (scale: 1) { ${rise} } .a { animation: rise 1s } }
@SUPPORTS (display: grid) { @FONT-FACE { font-family: Hand; src: local("Chalkboard SE") } }`});
    expect(sheet.startsWith(`@media (prefers-reduced-motion: no-preference) {\n@supports (scale: 1) {\n${rise}\n}\n}\n@SUPPORTS (display: grid) {\n@FONT-FACE {`)).toBe(true);
    expect(sheet.slice(sheet.indexOf('[data-wm-app]'))).not.toMatch(/keyframes|font-face/i);
    expect(sheet).toContain('.a { animation: rise 1s }');
    // A no-break space is a letter to CSS: the medium named with one is no print, and stays so.
    expect(pageStyleSheet({css: `@media print\u00a0 { ${rise} }`}).startsWith(`@media print\u00a0 {\n${rise}`)).toBe(true);
    // A container's size does not decide which names there are, as CSS has it: they are written without it.
    expect(pageStyleSheet({css: `@container (min-width: 20em) { ${rise} }`}).startsWith(`${rise}\n`)).toBe(true);
    // Inside a rule a browser passes over them: said, and not lost without a word.
    refused(`.a { ${rise} }`, /@keyframes stands inside a rule/);
    refused(`.a { @media all { @font-face { font-family: Hand; src: local("x") } } }`, /@font-face stands inside a rule/);
    refused('@keyframes rise { @media all { from { opacity: 0 } } }', /cannot stand inside @keyframes/);
  });

  it('lets a rule nested in a page\'s own rule reach its siblings, and nothing reach the app\'s', () => {
    expect(pageCssProblem('.a { + .b { color: red } > .c { color: red } @media all { ~ .d { color: red } } }')).toBeUndefined();
    for (const css of ['+ .b { color: red }', '@media all { /* */ ~ .d { color: red } }', '.a, || td { color: red }']) refused(css, /begin with/);
    // Where a selector fails, Safari reads the rest of it from the rule round it: here `& ~ p` and `& + .b`, the app's siblings.
    for (const css of [
      '.a + ~ p { color: red }', '.a>~.b { color: red }', '.c, .a + /* */ + .b { color: red }', '.a ++.b { color: red }', '@media all { .a\n~\f~ * { color: red } }', '.a + [data-x] ~ ~ .b { color: red }',
      '::before p + .b { color: red }', '.a::AFTER > .b ~ .c { color: red }', '.c, .a:first-line .b + p { color: red }', '::slotted(*) .a + .b { color: red }', '.a::part(x):hover + .b ~ p { color: red }', '.a { .b > + .c { color: red } }',
      // A comment may stand before a name, and between the two colons.
      ':/* in */first-line > .a ~ .b { color: red }', ':/* in */:before p + .b { color: red }', '::/* in */ before p + .b { color: red }', '.a::before + [title] { color: red }',
    ]) refused(css, /no browser reads it whole/);
    for (const css of [
      '.a + .b ~ .c > .d:nth-child(2n + 1):has(+ .e), .a[title~="+ ~"][title="::before > + ~"] { color: red }', '.a::before, .b + .c::part(x):hover, .d:first-child ~ p /* last */ { color: red }',
      '.a:is(.b > .c, .d + .e) + p { color: red }', '.a:before { color: red }', '.a::/* in */before { color: red }', '.before + .first-line ~ p { color: red }',
      '.a:/* in */before { color: red }', ':/* in */hover p + .b { color: red }', '.a > [title] > .b { color: red }',
    ]) expect(pageCssProblem(css), css).toBeUndefined();
  });

  it('reads a selector of thousands of pseudo-elements about as fast as any text of its length', () => {
    const took = (name: string) => Math.min(...[1, 2, 3].map(() => { const from = performance.now(); pageCssProblem(`.a${name.repeat(32_000 / name.length)} { }`); return performance.now() - from; }));
    const plain = took('--b');
    for (const name of ['::b', ':before', ':']) expect(took(name), name).toBeLessThan(20 * plain + 50);
  });

  it('refuses what no root keeps inside its app: the names of transitions, timelines and printed pages, a scroll marker, and what scrolls the page or drags the window round it', () => {
    for (const css of [
      // An element named as the document's own root is, or as a second one, ends every transition of the page that holds the app.
      '.a { view-transition-name: root }', '.a { color: red; VIEW-Transition-Name : head; }', '.a { /* a */view-transition-name/* b */: head }',
      '@media all { .a { .b { view-transition-class: card } } }', '@keyframes rise { from { opacity: 0 } to { opacity: 1; view-transition-name: root } }',
      '.a { scroll-timeline: --t block }', '.a { scroll-timeline-name: --t }', '.a { view-timeline: --t }', '.a { view-timeline-name: --t }',
      '.a { timeline-trigger: --t view() }', '.a { event-trigger-name: --t }', '.a { scroll-initial-target: nearest }',
      // In print a browser turns the page before and after what stands on a page of another name.
      '.a { page: wide }', '.a { app-region: drag }', '.a { -webkit-app-region: drag }',
    ]) refused(css, /cannot set (?:view-transition|(?:scroll|view)-timeline|(?:timeline|event)-trigger|scroll-initial-target|page:|(?:-webkit-)?app-region)/);
    // Every property at its start is no name of any; one taken over from the app's root is the name the page round it gave that.
    for (const value of ['initial', 'unset', 'REVERT', 'revert-layer', 'unset !important', 'unset /* a */ ! important']) expect(pageCssProblem(`.a { color: red; all: ${value} }`), value).toBeUndefined();
    for (const value of ['inherit', 'INHERIT !important', 'var(--x, inherit)', 'unset inherit', '']) refused(`.a { all: ${value}; color: red }`, /cannot set all/);
    // One is drawn beside the box that scrolls round its element, with that box's own: in a page that holds the app, too.
    for (const css of [
      '.a::scroll-marker { content: "1" }', '@media all { .a, .b::SCROLL-marker { color: red } }', '.a { ::/* a */scroll-marker { color: red } }',
      '.a { :/* a */:scroll-marker { color: red } }', '.a::column::scroll-marker { color: red }', '.a { @media all { > .b::scroll-marker { color: red } } }',
    ]) refused(css, /cannot style ::scroll-marker/);
    expect(pageCssProblem('.a { overflow: auto; scroll-marker-group: after } .a::scroll-marker-group { gap: 4px } [title="::scroll-marker"] { color: red } .page { page-break-before: always }')).toBeUndefined();
    // A name only spoken of, and a timeline without one, stay where they are.
    expect(pageCssProblem(`.view-transition-name { content: "scroll-timeline: --t"; animation-timeline: scroll(); view-timeline-axis: block; anchor-name: --tip; --view-timeline: 1 } /* view-timeline: --t */`)).toBeUndefined();
  });

  it('tells a host which part of a page it left out, and why: a sheet, or a page that is none', async () => {
    const said = async (layout: object) => {
      const errors: unknown[] = [];
      const {host, sheet} = await mount(layout, error => errors.push(error));
      return {errors: errors.map(error => (error as Error).message), sheet: sheet(), nodes: Array.from(host.querySelectorAll('[data-node]'), node => node.getAttribute('data-node'))};
    };
    const refusedSheet = await said(page({css: '.a { color: red } .b { view-transition-name: root }'}));
    expect(refusedSheet.errors).toEqual([expect.stringMatching(/^The page's style sheet was left out\. A style sheet cannot set view-transition-name: /)]);
    // The page stands without it.
    expect(refusedSheet.nodes).toEqual(['page', 'title']);
    expect(refusedSheet.sheet).not.toContain('color: red');
    expect((await said(page({css: 7}))).errors).toEqual(['The page\'s style sheet was left out. A style sheet is text.']);
    const noPage = await said({id: 'page', type: 'box', children: [{id: 'a', type: 'song'}]});
    expect(noPage.errors).toEqual(['The project\'s page does not read, and its components stand in a column. A page node cannot be of the type song.']);
    expect(noPage.nodes).toEqual(['page']);
    // Nothing was left out, and nothing is said, of a page with an empty sheet or of a project with no page.
    for (const layout of [page({css: ' \n'}), page()]) expect((await said(layout)).errors).toEqual([]);
    const errors: unknown[] = [];
    handles.push(mountApp(document.body, {...project(page()), layout: {modules: []}}, {address: false, onError: error => errors.push(error), component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}}));
    await handles.at(-1)!.ready;
    expect(errors).toEqual([]);
  });

  it('keeps a node\'s own value whole, so it cannot run into the style sheet written after it', () => {
    for (const value of ['red /*', 'red "', 'red \'', '"a\n"', '"a\f"', 'rgb(1, 2', 'red)', '[a', 'a]', '(a]']) expect(isNodeStyle('color', value), value).toBe(false);
    for (const value of ['rgb(1, 2, 3)', '"a ( b"', 'red /* why */', 'linear-gradient(to right, rgb(0 0 0 / 50%), red)']) expect(isNodeStyle('background', value), value).toBe(true);
    const read = parseAppPage(page({children: [{id: 'title', type: 'text', as: 'h1', text: 'Title', narrow: {color: 'red /*', 'font-size': '12px'}}]}));
    expect((read.children[0] as {narrow: object}).narrow).toEqual({'font-size': '12px'});
  });
});

describe('the browser\'s own reading of a page\'s style sheet (DEC-155)', () => {
  type Rule = {selectorText?: string; style?: ArrayLike<string | undefined>; cssRules?: Rule[]};
  const rule = (kind: string, more: Rule = {}): Rule => Object.assign(Object.create({[Symbol.toStringTag]: kind}) as Rule, more);
  const nested = (selectorText: string, cssRules: Rule[] = []) => rule('CSSStyleRule', {selectorText, style: {length: 1}, cssRules});
  /** Declarations as a browser gives them: a list of names, and the value of each. */
  const sets = (values: Record<string, string>) => Object.assign(Object.keys(values), {getPropertyValue: (name: string) => values[name] ?? ''});
  /** Stand in for a browser that reads any sheet as the rules given, the app's own selector as it is in the text. */
  const reads = (rules: (root: string) => Rule[]) => vi.stubGlobal('CSSStyleSheet', class {
    cssRules: Rule[] = [];
    replaceSync(text: string) { this.cssRules = rules(/^\[data-wm-app[^\]]*\](?= \{)/m.exec(text)?.[0] ?? ''); }
  });
  const css = '@keyframes rise { from { opacity: 0 } }\n.a { color: red }';

  it('uses a sheet of which nothing leaves the app', async () => {
    reads(root => [rule('CSSKeyframesRule'), rule('CSSMediaRule', {cssRules: [rule('CSSFontFaceRule')]}),
      rule('CSSStyleRule', {selectorText: root, style: {length: 0}, cssRules: [nested('& > .b, & .c'), rule('CSSMediaRule', {cssRules: [nested('& .a')]}),
        // Inside a rule of the page's, the siblings are the app's too, and a condition's declarations are that rule's.
        nested('& .a', [nested('& + .b, & ~ .c'), rule('CSSMediaRule', {cssRules: [rule('CSSNestedDeclarations'), nested('&')]}), rule('CSSNestedDeclarations')]), nested('& .a::scroll-marker-group, & [title="::scroll-marker"]'),
        // `all: unset`, as one engine lists it and as the others do: every property there is.
        nested('& .c', [rule('CSSNestedDeclarations', {style: sets({all: 'unset'})})]), nested('& .d', [rule('CSSNestedDeclarations', {style: sets({color: 'unset', page: 'unset', 'view-transition-name': 'revert-layer'})})])]})]);
    const errors: unknown[] = [];
    const {sheet} = await mount(page({css}), error => errors.push(error));
    expect(errors).toEqual([]);
    expect(sheet()).toContain('.a { color: red }');
  });

  it('leaves out, and reports, a sheet the browser reads another way than it was checked', async () => {
    const own = (rules: Rule[], length = 0) => (root: string) => [rule('CSSStyleRule', {selectorText: root, style: {length}, cssRules: rules})];
    for (const [label, rules] of Object.entries({
      'a rule at the top': (root: string) => [...own([])(root), nested('body')],
      'a rule at the top, in a condition': (root: string) => [...own([])(root), rule('CSSMediaRule', {cssRules: [nested('body')]})],
      'a second rule for the app': (root: string) => [...own([])(root), ...own([], 1)(root)],
      'the app\'s own style': own([], 1),
      'the app\'s own style, in a condition': own([rule('CSSMediaRule', {cssRules: [rule('CSSNestedDeclarations', {style: {length: 1}})]})]),
      'the app itself': own([nested('&')]), 'a sibling of the app': own([nested('& .a, & + .b')]), 'what holds the app': own([nested('body &')]),
      'what holds the app, from inside a rule': own([nested('& .a', [nested('body:has(&)')])]),
      'an at-rule nobody allowed': (root: string) => [rule('CSSPropertyRule'), ...own([])(root)], 'one inside a rule': own([nested('& .a', [rule('CSSLayerBlockRule')])]),
      'a property no app keeps to itself': own([nested('& .a', [rule('CSSNestedDeclarations', {style: sets({color: 'red', 'view-transition-name': 'head'})})])]),
      'everything of the app\'s root taken over': own([nested('& .a', [rule('CSSNestedDeclarations', {style: sets({all: 'inherit'})})])]), 'the same, listed one by one': own([nested('& .a', [rule('CSSNestedDeclarations', {style: sets({color: 'inherit', page: 'inherit'})})])]),
      'a marker drawn beside what scrolls round the app': own([nested('& .a::scroll-marker')]), 'one of a column of it': own([nested('& .b', [nested('& > .a::column::scroll-marker')])]),
      'one in keyframes': (root: string) => [rule('CSSKeyframesRule', {cssRules: [rule('CSSKeyframeRule', {style: sets({'view-transition-name': 'root'})})]}), ...own([])(root)],
    })) {
      reads(rules);
      const errors: unknown[] = [];
      const {host, handle, sheet} = await mount(page({css}), error => errors.push(error));
      expect(errors.map(String), label).toEqual([expect.stringMatching(/style sheet was left out/)]);
      expect(sheet(), label).not.toMatch(/keyframes rise|color: red/);
      // The page stands without it.
      expect(host.querySelector('[data-node="title"]')!.textContent).toBe('Title');
      handle.destroy();
    }
  });
});

describe('what an app holds stays in it (DEC-155)', () => {
  const contained = (host: HTMLElement) => getComputedStyle(host.querySelector(':scope > [data-wm-app]')!).getPropertyValue('contain');
  const nodes = {children: [{id: 'over', type: 'box', style: {position: 'fixed', inset: '0'}, children: []}, {id: 'far', type: 'box', style: {position: 'absolute', top: '-500px'}, children: []}]};

  it('contains the layout and the paint of its root, so a fixed or absolute node is placed in the app and drawn inside it, unless the whole page is the app', async () => {
    const {host} = await mount(page(nodes));
    expect(contained(host)).toBe('layout paint style');
    // An anchor's name is the document's as well: the root keeps the app's, and finds none but the app's.
    expect(getComputedStyle(host.querySelector('[data-wm-app]')!).getPropertyValue('anchor-scope')).toBe('all');
    // Containment gives the root no size of its own: it takes its host's width, also as an item of a row.
    expect(getComputedStyle(host.querySelector('[data-wm-app]')!).width).toBe('100%');
    // A host that is nothing but the app lifts it with a rule of its own, and so does an exported page.
    const lift = document.head.appendChild(document.createElement('style'));
    lift.textContent = '[data-wm-app] { contain: none !important; }';
    try { expect(contained((await mount(page(nodes))).host)).toBe('none'); } finally { lift.remove(); }
    const exported = new DOMParser().parseFromString(appPageSource(project(page(nodes)), {title: 'Pinned'}), 'text/html');
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = exported.querySelector('style')!.textContent;
    const written = document.body.appendChild(document.createElement('div'));
    written.innerHTML = exported.querySelector('main')!.innerHTML;
    try {
      expect(contained(written)).toBe('none');
      const handle = mountApp(written, project(page(nodes)), {address: false, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
      handles.push(handle);
      await handle.ready;
      expect(contained(written)).toBe('none');
    } finally { style.remove(); }
  });

  it('holds them on the root itself: it needs no style sheet, on the page or off it, and stays when the root is moved', async () => {
    const host = document.createElement('div'), app = project(page(nodes));
    const handle = mountApp(host, app, {address: false, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
    handles.push(handle);
    await handle.ready;
    // A site's policy may take none of the app's style sheets, and still the nodes' own styles.
    const held = () => {
      for (const style of host.querySelectorAll('style')) style.remove();
      return ['contain', 'anchor-scope'].map(name => getComputedStyle(host.querySelector('[data-wm-app]')!).getPropertyValue(name));
    };
    document.body.append(host);
    expect(held()).toEqual(['layout paint style', 'all']);
    document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'}).append(host);
    expect(held()).toEqual(['layout paint style', 'all']);
    await handle.load(app);
    expect(held()).toEqual(['layout paint style', 'all']);
  });

  it('holds them also on a site whose policy takes no style element, by a sheet its script makes', async () => {
    // Such a browser leaves the element without a sheet. It may still take the nodes' own styles, `position: fixed` among them.
    class Sheet { readonly cssRules: unknown[] = []; text = ''; replaceSync(text: string) { this.text = text; } }
    const view = document.defaultView!, own = Object.getOwnPropertyDescriptor(view, 'CSSStyleSheet')!;
    const given = {text: 'the site\'s own'}, tree = document as unknown as {adoptedStyleSheets?: {readonly text: string}[]};
    const texts = () => tree.adoptedStyleSheets!.map(sheet => sheet.text);
    vi.stubGlobal('CSSStyleSheet', Sheet);
    Object.defineProperty(view, 'CSSStyleSheet', {value: Sheet, configurable: true});
    Object.defineProperty(document, 'adoptedStyleSheets', {value: [given], writable: true, configurable: true});
    const blocked = vi.spyOn(HTMLStyleElement.prototype, 'sheet', 'get').mockReturnValue(null);
    try {
      const {handle, host} = await mount(page({css: '.a { color: red }'}));
      const element = [...host.querySelectorAll('style')].find(style => style.textContent!.includes('.a { color: red }'))!;
      expect(texts()).toEqual([given.text, element.textContent]);
      expect(texts()[1]).toContain(':where([data-wm-app]) { contain: layout paint style;');
      // Another document's page has its own, and an app that goes leaves the site's alone.
      await handle.load(project(page({css: '.b { color: blue }'})));
      expect(texts()).toHaveLength(2);
      expect(texts()[1]).toContain('.b { color: blue }');
      // A project's font goes by its name of the page there too (DEC-101).
      vi.stubGlobal('FontFace', class { constructor(readonly family: string) {} load() { return Promise.resolve(this); } });
      Object.defineProperty(document, 'fonts', {value: new Set(), configurable: true});
      const lettered = project(page({css: '.c { font-family: Plate }'}));
      await handle.load({...lettered, layout: {...lettered.layout, fonts: [{family: 'Plate', asset: 'plate'}]}, assets: [{id: 'plate', uri: 'data:font/woff2;base64,AAAA', mediaType: 'font/woff2'}]});
      expect(texts()).toHaveLength(2);
      expect(texts()[1]).toMatch(/\.c \{ font-family: wm-font-/);
      handle.destroy();
      expect(texts()).toEqual([given.text]);
      // An app mounted before its host stands on the page has them there as it comes, and one in a shadow tree has them in that.
      const mountIn = async (place: HTMLElement | undefined) => {
        const holder = document.createElement('div');
        place?.append(holder);
        const app = mountApp(holder, project(page({css: '.c { color: green }'})), {address: false, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
        handles.push(app);
        await app.ready;
        return app;
      };
      const off = await mountIn(undefined);
      expect(texts()).toEqual([given.text, expect.stringContaining('.c { color: green }')]);
      off.destroy();
      expect(texts()).toEqual([given.text]);
      const shadow = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'}), inner = shadow as unknown as typeof tree;
      inner.adoptedStyleSheets = [];
      const within = await mountIn(shadow.appendChild(document.createElement('div')));
      expect([texts(), inner.adoptedStyleSheets.map(sheet => sheet.text)]).toEqual([[given.text], [expect.stringContaining('.c { color: green }')]]);
      within.destroy();
      expect(inner.adoptedStyleSheets).toEqual([]);
      // Where the element is taken it is all there is.
      blocked.mockRestore();
      await mount(page());
      expect(texts()).toEqual([given.text]);
    } finally {
      blocked.mockRestore();
      Object.defineProperty(view, 'CSSStyleSheet', own);
      delete tree.adoptedStyleSheets;
      delete (document as {fonts?: unknown}).fonts;
      vi.unstubAllGlobals();
    }
  });
});

describe('an app\'s own text and ground', () => {
  const look = (root: Element) => { const {color, backgroundColor, fontFamily} = getComputedStyle(root); return [color, backgroundColor, fontFamily]; };
  // jsdom gives a var() as it is written. Without the token, colour and font are inherited, and the ground is clear.
  const followed = ['var(--wm-foreground, inherit)', 'var(--wm-surface, transparent)', 'var(--wm-font-family, inherit)'];
  const theme = {'--wm-foreground': '#f5e6c8', '--wm-surface': '#221a10', '--wm-font-family': 'Georgia, serif'};
  const themed = (layout: object = {}) => { const {layout: own, ...more} = project(page(layout)); return parseModuleProject({...more, layout: {...own, style: theme}}); };

  it('follow the theme its components do, or what holds the app without one, and a host\'s rule and a node\'s own style win', async () => {
    const {host, handle} = await mount(page({style: {color: '#0000ff'}}));
    const root = () => host.querySelector<HTMLElement>(':scope > [data-wm-app]')!;
    const tokens = () => Object.keys(theme).map(name => root().style.getPropertyValue(name));
    expect([look(root()), tokens(), getComputedStyle(host.querySelector('[data-node="page"]')!).color]).toEqual([followed, ['', '', ''], 'rgb(0, 0, 255)']);
    await handle.load(themed());
    expect([look(root()), tokens()]).toEqual([followed, Object.values(theme)]);
    const own = document.head.appendChild(document.createElement('style'));
    own.textContent = '[data-wm-app] { color: rgb(1, 2, 3); background-color: rgb(4, 5, 6); font-family: serif; }';
    try { expect(look(root())).toEqual(['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'serif']); } finally { own.remove(); }
  });

  it('are the theme\'s in an exported page before its script runs, over the window\'s own', () => {
    const css = (source: string) => new DOMParser().parseFromString(source, 'text/html').querySelector('style')!.textContent!;
    const window = /body \{ margin: 0; background: light-dark\(#fff, #111\); color: light-dark\(#111, #eee\); font: 16px\/1\.5 system-ui, sans-serif; \}/;
    expect(css(appPageSource(themed(), {title: 'Themed'}))).toContain('[data-wm-app=""] { --wm-foreground: #f5e6c8; --wm-surface: #221a10; --wm-font-family: Georgia, serif; }');
    expect(css(appPageSource(project(page()), {title: 'Plain'}))).not.toContain('[data-wm-app=""]');
    for (const source of [themed(), project(page())]) {
      const text = css(appPageSource(source, {title: 'Ground'}));
      expect(text).toMatch(window);
      expect(text).toContain(followed[1]);
      // The app's ground is the window's, however little the page holds.
      expect(text).toContain('[data-wm-app] { min-height: 100dvh; }');
    }
    // A value that leaves something open would take the rules after it along, the page's own among them.
    const {layout: own, ...more} = project(page({css: '.a { color: red }'}));
    for (const open of ['red /*', '"Georgia', 'rgb(1, 2, 3']) {
      const torn = parseModuleProject({...more, layout: {...own, style: {...theme, '--wm-surface': open}}});
      expect(css(appPageSource(torn, {title: 'Torn'})), open).toContain('[data-wm-app=""] { --wm-foreground: #f5e6c8; --wm-font-family: Georgia, serif; }');
    }
  });
});

describe('a page before and after its script', () => {
  const layout = page({css: '.a { color: red }', children: [
    {id: 'title', type: 'text', as: 'h1', text: 'First\r\nsecond\rthird', class: 'a', narrow: {'font-size': '12px'}},
    {id: 'line', type: 'text', as: 'p', text: 'One\n<more>', style: {'white-space': 'nowrap'}},
    {id: 'values', type: 'text', as: 'p', text: 'At\n{bpm} bpm', fields: [{key: 'bpm', from: {session: 'tempo'}}]},
  ]});
  const [markup, source] = [appPageMarkup(parseAppPage(layout)), appPageSource(project(layout), {title: 'Lines'})];

  it('breaks a text at the same lines, whatever its style, and one that shows values too', async () => {
    const written = document.body.appendChild(document.createElement('div'));
    written.innerHTML = markup;
    const lines = (host: HTMLElement) => ['title', 'line', 'values'].map(id => host.querySelector(`[data-node="${id}"]`)!.innerHTML);
    const [title, line] = ['First<br>second<br>third', 'One<br>&lt;more&gt;'];
    expect(lines(written)).toEqual([title, line, 'At<br>{bpm} bpm']);
    const heading = written.querySelector('h1')!;
    const adopted = mountApp(written, project(layout), {address: false, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
    handles.push(adopted);
    await adopted.ready;
    expect(written.querySelector('h1')).toBe(heading);
    for (const host of [written, (await mount(layout)).host]) expect(lines(host)).toEqual([title, line, 'At<br>120 bpm']);
  });

  it('is drawn by its own rules before the script runs, and by those of the running app afterwards', async () => {
    const css = new DOMParser().parseFromString(source, 'text/html').querySelector('style')!.textContent!;
    expect(css).toContain('[data-wm-app=""] {\n.a { color: red }\n}');
    expect(css).toContain('[data-wm-app=""] [data-node="title"] { font-size: 12px !important }');
    const {host, sheet} = await mount(layout);
    expect(host.querySelector('[data-wm-app=""]')).toBeNull();
    expect(sheet()).toMatch(/\[data-wm-app="a\d+"\] \{\n\.a \{ color: red \}\n\}/);
  });
});

describe('two apps on one page', () => {
  it('keeps each one\'s style sheet and narrow styles to its own nodes', async () => {
    const one = await mount(page({css: '.a { color: red }', children: [{id: 'title', type: 'text', as: 'h1', text: 'One', class: 'a', narrow: {color: 'red'}}]}));
    const two = await mount(page({css: '.a { color: blue }'}));
    const scopes = [one, two].map(({host}) => /\[data-wm-app[^\]]*\](?= \{\n\.a)/.exec(host.querySelector('style')!.textContent!)![0]);
    for (const [index, {host}] of [one, two].entries()) {
      const root = host.querySelector(':scope > [data-wm-app]')!;
      expect([root.matches(scopes[index]!), root.matches(scopes[1 - index]!)]).toEqual([true, false]);
    }
    expect(one.sheet()).toContain(`${scopes[0]} [data-node="title"] { color: red !important }`);
  });
});

describe('text that would end what it is written in', () => {
  it('writes a page whose title, texts, names and addresses hold tags as the same page', () => {
    const hostile = '</style></script><script>alert(1)</script><!--<script>"\'&';
    const layout = page({name: hostile, class: 'a</style>', css: `.a::after { content: "</style>" }`, style: {color: 'red</style>'}, children: [
      {id: 'title', type: 'text', as: 'h1', text: hostile, label: hostile}, {id: 'picture', type: 'image', src: 'x"onerror="alert(1)', alt: hostile, asset: 'a"b'},
      {id: 'part', type: 'component', module: hostile},
    ]});
    const markup = appPageMarkup(parseAppPage(layout));
    const holder = document.createElement('template');
    holder.innerHTML = markup;
    expect(holder.content.querySelectorAll('script, style')).toHaveLength(0);
    expect([...holder.content.querySelectorAll('[data-node]')].map(element => element.getAttribute('data-node'))).toEqual(['page', 'title', 'picture', 'part']);
    // An asset's ID may hold any character, as in the project that declares it.
    expect(holder.content.querySelector('img')!.getAttributeNames()).toEqual(['alt', 'data-asset', 'data-node']);
    expect(holder.content.querySelector('img')!.getAttribute('data-asset')).toBe('a"b');
    expect(holder.content.querySelector('h1')!.textContent).toBe(hostile);
    expect(holder.content.querySelector('[data-node="part"]')!.getAttribute('data-wm-component')).toBe(hostile);
    const source = appPageSource(project(layout), {title: hostile, moduleUrl: `https://x.test/app.js?${hostile}`, assetBase: hostile});
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    expect([parsed.title, parsed.querySelectorAll('script').length, parsed.querySelectorAll('style').length]).toEqual([hostile, 1, 1]);
    expect(parsed.querySelector('main')!.innerHTML.trim()).toBe(holder.innerHTML);
    expect(parsed.querySelector('script')!.textContent).toContain('mountApp(document.getElementById');
  });
});
