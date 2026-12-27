// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {keepNavigationScroll, mountNavigationToggle} from '../src/site/site-client';

const read = (file: string): string => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

let narrow = true;
let resized: (() => void)[] = [];
const resize = (to: boolean): void => { narrow = to; resized.forEach((listener) => listener()); };

beforeEach(() => {
  narrow = true;
  resized = [];
  sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() { return narrow; },
    addEventListener: (_type: string, listener: (event: {matches: boolean}) => void) => resized.push(() => listener({matches: narrow})),
  }));
  document.body.innerHTML = `
    <button data-nav-toggle aria-expanded="false"></button>
    <nav id="doc-nav">
      <details open data-current><summary>Start</summary><a href="#here" aria-current="page">Introduction</a></details>
      <details><summary>Score</summary><a href="#there">Overview</a></details>
    </nav>
    <div data-nav-scrim></div>
    <div class="doc-page"></div>`;
});
afterEach(() => { document.body.removeAttribute('data-nav-open'); vi.unstubAllGlobals(); });

const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const isOpen = (): boolean => {
  const open = document.body.hasAttribute('data-nav-open');
  expect($('[data-nav-toggle]').getAttribute('aria-expanded')).toBe(String(open));
  expect($('.doc-page').hasAttribute('inert')).toBe(open);
  return open;
};

describe('navigation on a narrow screen', () => {
  it('has its button on every page, the start pages too, and lists every section', () => {
    const page = read('site/DocPage.astro');
    const button = page.split('\n').find((line) => line.includes('data-nav-toggle'))!;
    expect(button.trim()).toMatch(/^<button /);
    const nav = page.slice(page.indexOf('<nav id="doc-nav"'), page.indexOf('data-nav-scrim'));
    expect(page.split('\n').find((line) => line.includes('<nav id="doc-nav"'))!.trim()).toMatch(/^<nav /);
    expect(page).not.toMatch(/!centred && \(\s*<nav/);
    expect(nav).toContain('sections.map(');
  });

  it('changes at the width the stylesheet changes at', () => {
    const width = /const NARROW = '(\(max-width: [\d.]+rem\))'/.exec(read('site/site-client.ts'))?.[1];
    expect(read('styles/site.css')).toContain(`@media ${width} {\n  .doc-bar > .doc-bar__menu { display: inline-grid;`);
  });

  it('opens at the current page and closes from the button, the scrim, a link and Escape', () => {
    mountNavigationToggle(document);
    const button = $('[data-nav-toggle]');
    button.click();
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe($('[aria-current="page"]'));
    button.click();
    expect(isOpen()).toBe(false);
    for (const close of [
      () => $('[data-nav-scrim]').click(),
      () => $('a[href="#there"]').click(),
      () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})),
    ]) {
      button.click();
      expect(isOpen()).toBe(true);
      close();
      expect(isOpen()).toBe(false);
    }
  });

  it('stays open while a section is opened', () => {
    mountNavigationToggle(document);
    $('[data-nav-toggle]').click();
    $('details:not([data-current]) summary').click();
    expect(isOpen()).toBe(true);
  });

  it('gives the page back and shows the section when the screen widens', () => {
    mountNavigationToggle(document);
    $('[data-nav-toggle]').click();
    $('[data-current]').removeAttribute('open');
    resize(false);
    expect(isOpen()).toBe(false);
    expect($('[data-current]').hasAttribute('open')).toBe(true);
  });

  it('keeps the offset of the column only', () => {
    const nav = $('#doc-nav');
    Object.defineProperty(nav, 'clientHeight', {value: 600});
    keepNavigationScroll(nav);
    nav.scrollTop = 120;
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.length).toBe(0);
    resize(false);
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem('webmusic:nav-scroll')).toBe('120');
  });
});
