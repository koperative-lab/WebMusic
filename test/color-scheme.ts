// What listens to the system's light and dark and to its forced colours. A page keeps every listener of
// a media query until it is taken away, with all that hangs on it, so one an
// Element forgets when it leaves the page keeps the Element, its player and
// its audio in memory for as long as the page is open.
import {vi} from 'vitest';

/** Stand in for `matchMedia`, which jsdom has not, and give what listens to the system's colours. `vi.unstubAllGlobals()` takes it back. */
export function colorSchemeListeners(): ReadonlySet<() => void> {
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query,
    addEventListener: (_type: string, listener: () => void) => { if (/prefers-color-scheme|forced-colors/.test(query)) listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
  }));
  return listeners;
}
