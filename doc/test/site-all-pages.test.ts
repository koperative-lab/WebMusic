// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {keepNavigationScroll, mountAllPages} from '../src/site/site-client';

const read = (file: string): string => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

let narrow = true;
let listeners: (() => void)[] = [];
let onDocument: Parameters<Document['addEventListener']>[] = [];
const resize = (to: boolean): void => { narrow = to; listeners.forEach((listener) => listener()); };

beforeEach(() => {
  narrow = true;
  listeners = [];
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() { return narrow; },
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
  }));
  // A page mounts once; here every test shares one document, so each takes its listeners off.
  onDocument = [];
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((...args: Parameters<Document['addEventListener']>) => { onDocument.push(args); add(...args); });
  document.documentElement.removeAttribute('data-pages-closed');
  document.body.removeAttribute('data-pages-open');
  document.body.innerHTML = `
    <button data-pages-toggle aria-expanded="false"></button>
    <nav id="doc-pages">
      <details open><summary>Start</summary><a href="#here" aria-current="page">Introduction</a></details>
      <details><summary>Score</summary><a href="#there">Player</a></details>
    </nav>
    <div data-pages-scrim></div>
    <div class="doc-page"></div>`;
});
afterEach(() => {
  for (const [type, listener] of onDocument) document.removeEventListener(type, listener);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const button = (): HTMLElement => $('[data-pages-toggle]');
const expanded = (): string | null => button().getAttribute('aria-expanded');
/** Whether the list lies over the page, which is then out of reach. */
const isOver = (): boolean => {
  const open = document.body.hasAttribute('data-pages-open');
  expect($('.doc-page').hasAttribute('inert')).toBe(open);
  return open;
};

describe('the pages of the whole site', () => {
  it('have their button after the search on every page, and list every section', () => {
    const page = read('site/DocPage.astro');
    const bar = page.slice(page.indexOf('<header class="doc-bar">'), page.indexOf('</header>'));
    // Straight after the search and unconditional: no page or section leaves it out.
    expect(bar).toMatch(/<Search \/>\s*<button [^>]*data-pages-toggle[^>]*>.*<\/button>\s*$/);
    expect(page).toMatch(/<div class="doc-body">\s*<nav id="doc-pages"[^>]*>\s*<NavTree entries=\{allPages\}/);
    expect(page).toContain('const allPages = sections.map(');
    // The one navigation of the page's body: there is no column of the section beside it.
    expect(page.match(/<NavTree /g)).toHaveLength(1);
  });

  it('change between column and list at the width the stylesheet does', () => {
    const width = /const NARROW = '(\(max-width: [\d.]+rem\))'/.exec(read('site/site-client.ts'))?.[1];
    const css = read('styles/site.css');
    expect(css).toContain(`@media ${width} {\n  .doc-body { grid-template-columns: minmax(0, 1fr); }`);
    expect(css).not.toMatch(/\[data-pages-toggle\][^{]*\{[^}]*display:\s*none/);
  });

  it('are hidden before the first paint for who hid the column', () => {
    const head = read('site/DocPage.astro').split('</head>')[0]!;
    const script = /<script is:inline>([\s\S]*?)<\/script>/.exec(head)![1]!;
    const run = (): boolean => { new Function(script)(); return document.documentElement.hasAttribute('data-pages-closed'); };
    expect(run()).toBe(false);
    narrow = false;
    mountAllPages(document);
    button().click();
    document.documentElement.removeAttribute('data-pages-closed');
    expect(run()).toBe(true);
  });
});

describe('all pages as a column', () => {
  beforeEach(() => { narrow = false; });

  it('are open until the button hides them, without covering the page', () => {
    mountAllPages(document);
    expect(expanded()).toBe('true');
    button().click();
    expect(expanded()).toBe('false');
    expect(document.documentElement.hasAttribute('data-pages-closed')).toBe(true);
    button().click();
    expect(expanded()).toBe('true');
    expect(document.documentElement.hasAttribute('data-pages-closed')).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(isOver()).toBe(false);
  });

  it('stay when a link or Escape is pressed', () => {
    mountAllPages(document);
    $('a[href="#there"]').click();
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
    expect(expanded()).toBe('true');
  });

  it('keep their offset, which the list over the page leaves alone', () => {
    const nav = $('#doc-pages');
    Object.defineProperty(nav, 'clientHeight', {value: 600});
    keepNavigationScroll(nav);
    nav.scrollTop = 120;
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem('webmusic:nav-scroll')).toBe('120');
    narrow = true;
    nav.scrollTop = 40;
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem('webmusic:nav-scroll')).toBe('120');
  });
});

describe('all pages over the page', () => {
  it('open at the current page and close from the button, the scrim, a link and Escape', () => {
    mountAllPages(document);
    expect(expanded()).toBe('false');
    button().click();
    expect(isOver()).toBe(true);
    expect(expanded()).toBe('true');
    expect(document.activeElement).toBe($('[aria-current="page"]'));
    button().click();
    expect(isOver()).toBe(false);
    for (const close of [
      () => $('[data-pages-scrim]').click(),
      () => $('a[href="#there"]').click(),
      () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})),
    ]) {
      button().click();
      expect(isOver()).toBe(true);
      close();
      expect(isOver()).toBe(false);
      expect(expanded()).toBe('false');
    }
    expect(localStorage.length).toBe(0);
  });

  it('stay open while a section is opened', () => {
    mountAllPages(document);
    button().click();
    $('details:not([open]) summary').click();
    expect(isOver()).toBe(true);
  });

  it('give the page back and become the column when the window widens', () => {
    mountAllPages(document);
    button().click();
    resize(false);
    expect(isOver()).toBe(false);
    expect(expanded()).toBe('true');
    resize(true);
    expect(expanded()).toBe('false');
  });
});
