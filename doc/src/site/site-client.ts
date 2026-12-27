/**
 * Page chrome behaviour: the list of all pages and its scroll
 * offset across page loads, copy buttons on code blocks and the current
 * heading in the contents column, and the name of every icon button in an
 * ink box on hover. Each part works without the others.
 */

import {mountTooltips} from '@webmusic/ui/controls';

const SCROLL_KEY = 'webmusic:nav-scroll';

function storage(): Storage | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}

/** Up to this width site.css lays the list of all pages over the page; beyond it is a column. */
const NARROW = '(max-width: 60rem)';
const PAGES_KEY = 'webmusic:pages';

/** Bring the current page to the middle of the navigation unless it is in view. */
function revealCurrentPage(nav: HTMLElement, always = false): void {
  const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!current) return;
  const {top, height} = current.getBoundingClientRect();
  const offset = top - nav.getBoundingClientRect().top;
  if (always || offset < 0 || offset + height > nav.clientHeight) nav.scrollTop += offset - (nav.clientHeight - height) / 2;
}

/** Every click is a full page load, so the long navigation column keeps its offset per tab. */
export function keepNavigationScroll(nav: HTMLElement): void {
  const store = storage();
  const saved = Number(store?.getItem(SCROLL_KEY) ?? Number.NaN);
  const restored = Number.isFinite(saved) && saved > 0;
  if (restored) nav.scrollTop = saved;
  // A first visit has nothing to restore, and an offset from another section
  // can hide the current page: show it then.
  revealCurrentPage(nav, !restored);
  // Only the column keeps it: over the page the list opens at the current page.
  const write = (): void => {
    if (!nav.clientHeight || window.matchMedia(NARROW).matches) return;
    try { store?.setItem(SCROLL_KEY, String(nav.scrollTop)); } catch { /* storage is optional */ }
  };
  nav.addEventListener('click', write, {capture: true});
  window.addEventListener('pagehide', write);
}

/**
 * The last button of the bar shows and hides the pages of the whole site: a
 * column that is there until it is hidden, and stays hidden on the next pages;
 * or, without room for one, a list over the page that starts closed.
 */
export function mountAllPages(document: Document): void {
  const button = document.querySelector<HTMLButtonElement>('[data-pages-toggle]');
  const pages = document.getElementById('doc-pages');
  if (!button || !pages) return;
  const root = document.documentElement;
  const page = document.querySelector<HTMLElement>('.doc-page');
  const narrow = window.matchMedia(NARROW);
  const isOver = (): boolean => document.body.hasAttribute('data-pages-open');
  const isOpen = (): boolean => narrow.matches ? isOver() : !root.hasAttribute('data-pages-closed');
  const announce = (): void => button.setAttribute('aria-expanded', String(isOpen()));

  const setOver = (open: boolean): void => {
    document.body.toggleAttribute('data-pages-open', open);
    // What lies under the scrim is out of reach of the keyboard and a screen reader too.
    page?.toggleAttribute('inert', open);
    announce();
    if (!open) return;
    revealCurrentPage(pages, true);
    (pages.querySelector<HTMLElement>('[aria-current="page"]') ?? pages.querySelector<HTMLElement>('summary'))?.focus({preventScroll: true});
  };
  const setColumn = (open: boolean): void => {
    root.toggleAttribute('data-pages-closed', !open);
    try {
      if (open) window.localStorage.removeItem(PAGES_KEY);
      else window.localStorage.setItem(PAGES_KEY, 'closed');
    } catch { /* storage is optional */ }
    announce();
    if (open) revealCurrentPage(pages);
  };

  announce();
  button.addEventListener('click', () => (narrow.matches ? setOver : setColumn)(!isOpen()));
  // The scrim listens itself: iOS sends no click up from an element without a listener.
  document.querySelector('[data-pages-scrim]')?.addEventListener('click', () => { setOver(false); button.focus(); });
  // A link may lead to a section of this page, and Back may restore this one as it was left.
  pages.addEventListener('click', (event) => {
    if (isOver() && event.target instanceof Element && event.target.closest('a')) setOver(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOver()) { setOver(false); button.focus(); }
  });
  narrow.addEventListener('change', () => setOver(false));
}

/** One delegated listener copies the code of the block whose button was pressed. */
export function mountCodeCopy(document: Document): void {
  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-code-copy]') : null;
    const code = button?.closest('.doc-code')?.querySelector('pre');
    if (!button || !code) return;
    const done = (ok: boolean): void => {
      button.dataset.copied = ok ? 'true' : 'false';
      button.setAttribute('aria-label', ok ? 'Copied' : 'Copy failed');
      window.setTimeout(() => { delete button.dataset.copied; button.setAttribute('aria-label', 'Copy code'); }, 1500);
    };
    void navigator.clipboard?.writeText(code.textContent ?? '').then(() => done(true), () => done(false));
  });
}

/** Mark the contents link of the last heading above the top fifth of the window. */
export function mountContentsTracking(document: Document): void {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.doc-toc a[href^="#"]')];
  if (!links.length) return;
  const targets = links.map((link) => document.getElementById(decodeURIComponent(link.hash.slice(1))));
  let queued = false;
  const update = (): void => {
    queued = false;
    const line = window.innerHeight / 5;
    let index = -1;
    targets.forEach((target, i) => { if (target && target.getBoundingClientRect().top <= line) index = i; });
    links.forEach((link, i) => { if (i === index) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); });
  };
  const schedule = (): void => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener('scroll', schedule, {passive: true});
  window.addEventListener('resize', schedule);
  update();
}

/** On narrow screens the section tabs scroll; start with the current one in view. */
export function revealCurrentTab(document: Document): void {
  const tabs = document.querySelector<HTMLElement>('.doc-tabs');
  const tab = tabs?.querySelector<HTMLElement>('[aria-current]');
  if (!tabs || !tab) return;
  const offset = tab.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
  if (offset < 0 || offset + tab.offsetWidth > tabs.clientWidth) tabs.scrollLeft += offset - (tabs.clientWidth - tab.offsetWidth) / 2;
}

export function mountSite(document: Document): void {
  revealCurrentTab(document);
  const pages = document.getElementById('doc-pages');
  if (pages) keepNavigationScroll(pages);
  mountAllPages(document);
  mountCodeCopy(document);
  mountContentsTracking(document);
  // Every icon button on the page, the demos' included, names itself on hover.
  mountTooltips(document);
}
