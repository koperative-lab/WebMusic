// A 2D context that accepts every call and keeps the text it is given, so a
// test can read what an Analyze display painted (DEC-166). jsdom has no canvas.
import {vi} from 'vitest';

export interface CanvasRecord {
  /** Every string handed to `fillText`, in order. */
  readonly texts: string[];
  /** Every method called, in order. */
  readonly calls: string[];
  reset(): void;
}

export function recordCanvas(): CanvasRecord {
  const texts: string[] = [];
  const calls: string[] = [];
  const context = new Proxy({}, {
    get: (_target, key) => {
      if (key === 'canvas') return document.createElement('canvas');
      if (key === 'measureText') return (text: string) => ({width: String(text).length * 6});
      if (key === 'createLinearGradient') return () => ({addColorStop: () => {}});
      if (key === 'fillText') return (text: unknown) => { texts.push(String(text)); calls.push('fillText'); };
      return typeof key === 'string' ? () => { calls.push(key); } : undefined;
    },
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  return {texts, calls, reset() { texts.length = 0; calls.length = 0; }};
}
