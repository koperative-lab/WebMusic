/**
 * The style contracts of these Elements (DEC-101): the presenters each
 * mounts, the parts it renders itself, its own tokens with the chain each
 * falls back through, and the attributes that give it a look. Each Element
 * exposes its entry as the static `styleContract` of its class, and the
 * package's tests hold it to what the Element renders and reads.
 */

import type {StyleContract} from '@webmusic/ui';

/** A contract and everything in it, frozen. */
function contract(value: StyleContract): StyleContract {
  const freeze = <T>(item: T): T => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) { Object.freeze(item); for (const each of Object.values(item)) freeze(each); }
    return item;
  };
  return freeze(value);
}

/**
 * The parts and tokens the shared display frame gives each tag (DEC-113): a
 * frame round one canvas stage, and a probe the canvas reads its colours from.
 */
function display(tag: string): StyleContract {
  const frame = `${tag}-frame`;
  const palette = `${tag}-palette`;
  return contract({
    name: tag,
    uses: ['canvas-stage'],
    parts: [
      {name: frame, kind: 'box', role: 'The display\'s frame, round the canvas it paints'},
      {name: palette, kind: 'box', role: 'The probe the canvas takes its colours from; it is not shown'},
      {name: `${tag}-stage`, kind: 'box', role: 'The canvas stage the display paints, named with the reading'},
    ],
    states: [],
    tokens: [
      {name: `--wm-${tag}-height`, kind: 'length', part: frame, via: ['--wm-surface-lg'], fallback: '216px'},
      {name: `--wm-${tag}-min-height`, kind: 'length', part: frame, via: [], fallback: '4rem'},
      {name: `--wm-${tag}-background`, kind: 'color', part: frame, via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: `--wm-${tag}-border`, kind: 'border', part: frame, via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: `--wm-${tag}-padding`, kind: 'length', part: frame, via: ['--wm-component-padding'], fallback: '.6rem'},
      {name: `--wm-${tag}-radius`, kind: 'length', part: frame, via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: `--wm-${tag}-foreground`, kind: 'color', part: palette, via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: `--wm-${tag}-active`, kind: 'color', part: palette, via: ['--wm-accent', '--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: `--wm-${tag}-muted`, kind: 'color', part: palette, via: ['--wm-foreground-muted'], fallback: 'light-dark(#777, #aaa)'},
      {name: `--wm-${tag}-line`, kind: 'color', part: palette, via: ['--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
      {name: `--wm-${tag}-raised`, kind: 'color', part: palette, via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3, #1c1c1c)'},
      {name: `--wm-${tag}-playhead`, kind: 'color', part: palette, via: ['--wm-playhead'], fallback: '#c0392b'},
      {name: '--wm-surface-lg', kind: 'length', part: frame, via: [], fallback: '216px'},
    ],
    attributes: ['theme', 'height'],
  });
}

/** One entry per Element of this entry, by tag. */
export const SCORE_ANALYZE_STYLE_CONTRACTS = {
  'score-chord': display('score-chord'),
  'score-interval': display('score-interval'),
  'score-scale': display('score-scale'),
  'score-rhythm': display('score-rhythm'),
} as const satisfies Record<string, StyleContract>;
