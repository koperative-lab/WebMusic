/**
 * Page chrome behaviour: the narrow-screen navigation toggle, the navigation's
 * scroll offset across page loads, copy buttons on code blocks and the current
 * heading in the contents column, and the name of every icon button in an
 * ink box on hover. Each part works without the others.
 */

import {mountTooltips} from '@webmusic/ui/controls';

const SCROLL_KEY = 'webmusic:nav-scroll';

function storage(): Storage | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}

/** The width below which site.css puts the navigation over the page. */
const NARROW = '(max-width: 60rem)';

/** Bring the current page to the middle of the navigation unless it is in view. */
function revealCurrentPage(nav: HTMLElement, always = false): void {
  const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!current) return;
  const top = current.offsetTop - nav.scrollTop;
  if (always || top < 0 || top + current.offsetHeight > nav.clientHeight) {
    nav.scrollTop = current.offsetTop - nav.clientHeight / 2 + current.offsetHeight / 2;
  }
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
  // The narrow navigation is another list, and a hidden one has no offset.
  const write = (): void => {
    if (!nav.clientHeight || window.matchMedia(NARROW).matches) return;
    try { store?.setItem(SCROLL_KEY, String(nav.scrollTop)); } catch { /* storage is optional */ }
  };
  nav.addEventListener('click', write, {capture: true});
  window.addEventListener('pagehide', write);
}

/** Below the two-column width the navigation opens over the page from the menu button. */
export function mountNavigationToggle(document: Document): void {
  const button = document.querySelector<HTMLButtonElement>('[data-nav-toggle]');
  const nav = document.getElementById('doc-nav');
  if (!button || !nav) return;
  const page = document.querySelector<HTMLElement>('.doc-page');
  const isOpen = (): boolean => document.body.hasAttribute('data-nav-open');
  const set = (open: boolean): void => {
    button.setAttribute('aria-expanded', String(open));
    document.body.toggleAttribute('data-nav-open', open);
    // What lies under the scrim is out of reach of the keyboard and a screen reader too.
    page?.toggleAttribute('inert', open);
    if (!open) return;
    revealCurrentPage(nav, true);
    (nav.querySelector<HTMLElement>('[aria-current="page"]') ?? nav.querySelector<HTMLElement>('summary'))?.focus({preventScroll: true});
  };
  button.addEventListener('click', () => set(!isOpen()));
  // The scrim listens itself: iOS sends no click up from an element without a listener.
  document.querySelector('[data-nav-scrim]')?.addEventListener('click', () => { set(false); button.focus(); });
  // A link may lead to a section of this page, and Back may restore this one as it was left.
  nav.addEventListener('click', (event) => {
    if (isOpen() && event.target instanceof Element && event.target.closest('a')) set(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) { set(false); button.focus(); }
  });
  // The column has no button to open a section that was closed in the narrow navigation.
  window.matchMedia(NARROW).addEventListener('change', ({matches}) => {
    if (matches) return;
    if (isOpen()) set(false);
    nav.querySelector('[data-current]')?.setAttribute('open', '');
  });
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
  const nav = document.getElementById('doc-nav');
  if (nav) keepNavigationScroll(nav);
  mountNavigationToggle(document);
  mountCodeCopy(document);
  mountContentsTracking(document);
  // Every icon button on the page, the demos' included, names itself on hover.
  mountTooltips(document);
}
