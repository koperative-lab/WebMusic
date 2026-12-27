// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {beforeEach, describe, expect, it} from 'vitest';
import {keepNavigationScroll, mountAllPages} from '../src/site/site-client';

const read = (file: string): string => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

beforeEach(() => {
  sessionStorage.clear();
  document.body.removeAttribute('data-pages-open');
  document.body.innerHTML = `
    <button data-pages-toggle aria-expanded="false"></button>
    <nav id="doc-pages">
      <details open><summary>Start</summary><a href="#here" aria-current="page">Introduction</a></details>
      <details><summary>Score</summary><a href="#there">Overview</a></details>
    </nav>
    <div data-pages-scrim></div>
    <div class="doc-body"></div>`;
});

const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const isOpen = (): boolean => {
  const open = document.body.hasAttribute('data-pages-open');
  expect($('[data-pages-toggle]').getAttribute('aria-expanded')).toBe(String(open));
  expect($('.doc-body').hasAttribute('inert')).toBe(open);
  return open;
};

describe('the pages of the whole site', () => {
  it('have their button after the search on every page, and list every section', () => {
    const page = read('site/DocPage.astro');
    const bar = page.slice(page.indexOf('<header class="doc-bar">'), page.indexOf('</header>'));
    // Straight after the search and unconditional: no page or section leaves it out.
    expect(bar).toMatch(/<Search \/>\s*<button [^>]*data-pages-toggle[^>]*>.*<\/button>\s*$/);
    const pages = page.slice(page.indexOf('<nav id="doc-pages"'), page.indexOf('data-pages-scrim'));
    expect(page).toMatch(/<\/header>\s*<nav id="doc-pages"/);
    expect(pages).toContain('sections.map(');
  });

  it('are offered at every width', () => {
    const css = read('styles/site.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const hidden = [...css.matchAll(/([^{}]+)\{[^{}]*display:\s*none/g)].map((match) => match[1]!.trim());
    expect(hidden).toContain('.doc-pages');
    expect(hidden.filter((selector) => /doc-(?:icon|bar)|pages-toggle/.test(selector))).toEqual([]);
  });

  it('open at the current page and close from the button, the scrim, a link and Escape', () => {
    mountAllPages(document);
    const button = $('[data-pages-toggle]');
    button.click();
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe($('[aria-current="page"]'));
    button.click();
    expect(isOpen()).toBe(false);
    for (const close of [
      () => $('[data-pages-scrim]').click(),
      () => $('a[href="#there"]').click(),
      () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})),
    ]) {
      button.click();
      expect(isOpen()).toBe(true);
      close();
      expect(isOpen()).toBe(false);
    }
  });

  it('stay open while a section is opened', () => {
    mountAllPages(document);
    $('[data-pages-toggle]').click();
    $('details:not([open]) summary').click();
    expect(isOpen()).toBe(true);
  });
});

describe('the navigation column', () => {
  it('keeps its offset, and leaves the kept one alone where it is hidden', () => {
    const nav = $('#doc-pages');
    let height = 600;
    Object.defineProperty(nav, 'clientHeight', {get: () => height});
    keepNavigationScroll(nav);
    nav.scrollTop = 120;
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem('webmusic:nav-scroll')).toBe('120');
    height = 0;
    nav.scrollTop = 0;
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem('webmusic:nav-scroll')).toBe('120');
  });
});
