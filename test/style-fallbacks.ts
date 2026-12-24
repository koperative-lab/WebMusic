// A neutral literal behind a public token names both schemes (DEC-094).
//
// Every presenter and Element resolves its colours through `--wm-` tokens to
// a literal. Text and marks have long ended in a `light-dark()` pair; where a
// surface or a line beside them ended in one grey, a page that opted into a
// dark `color-scheme` got light text on a white card. This finds a fallback
// written as one neutral hex, so each package's tests can refuse it.
//
// A hue (a playhead's red, a loop's green) means the same on both grounds and
// is left alone; so is a literal that is not a fallback of a token.
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';

const FALLBACK = /var\((--(?:wm|wui)-[a-z0-9-]+),\s*(#[0-9a-fA-F]{3,8})\)/g;

/** True for a hex colour whose red, green and blue are one value. */
export function isNeutralHex(hex: string): boolean {
  const digits = hex.slice(1).toLowerCase();
  const channels = digits.length <= 4 ? [digits[0], digits[1], digits[2]] : [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)];
  return channels[0] === channels[1] && channels[1] === channels[2];
}

function sources(directory: string): string[] {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [file] : [];
  });
}

/** Each `var(--wm-…, #grey)` in the sources under `directory`, as `file:line text`. */
export function singleSchemeFallbacks(directory: string): string[] {
  const found: string[] = [];
  for (const file of sources(directory)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      for (const match of line.matchAll(FALLBACK)) {
        if (isNeutralHex(match[2]!)) found.push(`${path.relative(directory, file)}:${index + 1} ${match[0]}`);
      }
    });
  }
  return found;
}

const LINE = /(?<!--wm-line-width, )\b1px (?:solid|dashed)\b/;

/**
 * Each border the sources under `directory` draw one pixel wide without
 * reading `--wm-line-width` (DEC-101), as `file:line text`. A forced-colours
 * rule and an outline keep the system's own line, and a canvas stroke is not
 * a border.
 */
export function literalLineWidths(directory: string): string[] {
  const found: string[] = [];
  for (const file of sources(directory)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      const text = line.trim();
      if (!LINE.test(text) || /CanvasText|outline|^\/\/|^\*/.test(text)) return;
      found.push(`${path.relative(directory, file)}:${index + 1} ${text.slice(0, 80)}`);
    });
  }
  return found;
}

/** How a focus outline begins in each package: with the kit's own builder, or with the chain that writes. */
const FOCUS_OUTLINE = /^(?:'?none\b|«?(?:FOCUS\b|focusRing\()|var\(--wm-focus-ring, 2px solid var\(--wm-focus, )/;

/**
 * Each outline a `:focus` rule in the sources under `directory` draws that a
 * page cannot replace whole with `--wm-focus-ring` and colour with
 * `--wm-focus`, as `file: outline`. A forced-colours rule keeps the system's.
 */
export function fixedFocusOutlines(directory: string): string[] {
  const found: string[] = [];
  for (const file of sources(directory)) {
    // A template's own braces would end the rule they stand in.
    const text = readFileSync(file, 'utf8').replace(/\$\{([^{}]*)\}/g, '«$1»');
    for (const [, body] of text.matchAll(/:focus(?:-visible|-within)?\b[^{};]*\{([^{}]*)\}/g)) {
      const outline = /(?:^|[;\s])outline:\s*([^;}]+)/.exec(body!)?.[1]?.trim();
      if (outline && !/\b(?:Highlight|CanvasText)\b/.test(outline) && !FOCUS_OUTLINE.test(outline)) found.push(`${path.relative(directory, file)}: ${outline}`);
    }
  }
  return found;
}

/**
 * Each `:has()` in the sources under `directory` with nothing before it that
 * names an element, as `file:line text`. A browser asks every element of the
 * page such a one, whatever changes; with a class or an attribute before it,
 * it asks the elements that carry that alone.
 */
export function unboundHas(directory: string): string[] {
  const found: string[] = [];
  for (const file of sources(directory)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/^\s*(?:\*|\/\/)/.test(line)) return;
      for (const match of line.matchAll(/:has\(/g)) {
        // What it is bound to stands before it, or before the function it stands in: `.a:not(:has(…))`. A name may end in a template's braces.
        const before = line.slice(0, match.index).replace(/\$\{[^{}]*\}/g, '«»').replace(/(?::(?:where|is|not)\()+$/, '');
        if (!/[\w\-\])»]$/.test(before)) found.push(`${path.relative(directory, file)}:${index + 1} ${line.slice(match.index, match.index + 60).trim()}`);
      }
    });
  }
  return found;
}
