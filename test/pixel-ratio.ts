// The device's pixel ratio, which changes when a window is taken to another
// screen or its page is zoomed. A page hears of it only through a media query
// for the ratio it had.
import {vi} from 'vitest';

export interface PixelRatio {
  /** Give the window another ratio, and say so to what asked about the last one. */
  change(ratio: number): void;
  /** How many listen now. */
  readonly listeners: number;
}

/** Stand in for `devicePixelRatio` and `matchMedia`, which jsdom has not. `vi.unstubAllGlobals()` takes both back. */
export function stubPixelRatio(ratio = 1): PixelRatio {
  const listeners = new Map<() => void, string>();
  vi.stubGlobal('devicePixelRatio', ratio);
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media === `(resolution: ${window.devicePixelRatio}dppx)`, media,
    addEventListener: (_type: string, listener: () => void) => { if (media.includes('resolution')) listeners.set(listener, media); },
    removeEventListener: (_type: string, listener: () => void) => { if (listeners.get(listener) === media) listeners.delete(listener); },
  }));
  return {
    change(next) {
      const left = `(resolution: ${window.devicePixelRatio}dppx)`;
      vi.stubGlobal('devicePixelRatio', next);
      for (const [listener, media] of [...listeners]) if (media === left) listener();
    },
    get listeners() { return listeners.size; },
  };
}
