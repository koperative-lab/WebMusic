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

/** One string a painter wrote and the box its ink takes. */
export interface PaintedWord {
  text: string;
  px: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What a painter left on its frame: the words, and the boxes it filled. */
export interface PaintedFrame {
  words: PaintedWord[];
  fills: {x: number; y: number; width: number; height: number}[];
}

/** How much of an em stands over the point a text is written at. */
const ABOVE: Record<string, number> = {top: -0.1, middle: 0.4, bottom: 0.9, alphabetic: 0.75};

/** Paint into a context that keeps the place of what is drawn, in a mono font as browsers have it: 0.6 em across, four fifths of an em high. */
export function paintedFrame(paint: (context: CanvasRenderingContext2D) => void): PaintedFrame {
  const painted: PaintedFrame = {words: [], fills: []};
  const state: Record<string, unknown> = {font: '10px mono', textAlign: 'start', textBaseline: 'alphabetic'};
  const px = (): number => Number(/([\d.]+)px/.exec(String(state.font))![1]);
  paint(new Proxy(state, {
    get(target, key) {
      if (key === 'measureText') return (text: string) => ({width: text.length * px() * 0.6});
      if (key === 'createLinearGradient') return () => ({addColorStop: () => {}});
      if (key === 'fillRect') return (x: number, y: number, width: number, height: number) => { painted.fills.push({x, y, width, height}); };
      if (key === 'fillText') {
        return (text: string, x: number, y: number) => {
          const width = text.length * px() * 0.6;
          const left = target.textAlign === 'center' ? x - width / 2 : target.textAlign === 'right' ? x - width : x;
          const top = y - px() * ABOVE[String(target.textBaseline)]!;
          painted.words.push({text, px: px(), left, right: left + width, top, bottom: top + px() * 0.8});
        };
      }
      return target[key as string] ?? (() => {});
    },
    set(target, key, value) { target[key as string] = value; return true; },
  }) as unknown as CanvasRenderingContext2D);
  return painted;
}

/** Every word and mark that the frame cuts, and every two words that run into each other, to a pixel. */
export function cutBy({words, fills}: PaintedFrame, width: number, height: number): string[] {
  const outside = (left: number, top: number, right: number, bottom: number): boolean => left < -1 || right > width + 1 || top < -1 || bottom > height + 1;
  return [
    ...new Set(fills.filter((box) => outside(box.x, box.y, box.x + box.width, box.y + box.height)).map((box) => `a mark at ${Math.round(box.x)}, ${Math.round(box.y)} is cut`)),
    ...words.flatMap((word, index) => [
      ...(outside(word.left, word.top, word.right, word.bottom) ? [`"${word.text}" is cut`] : []),
      ...words.slice(index + 1)
        .filter((other) => Math.min(word.right, other.right) - Math.max(word.left, other.left) > 1 && Math.min(word.bottom, other.bottom) - Math.max(word.top, other.top) > 1)
        .map((other) => `"${word.text}" and "${other.text}" meet`),
    ]),
  ];
}
