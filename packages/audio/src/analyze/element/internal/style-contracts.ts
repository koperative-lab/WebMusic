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

/** One entry per Element of this entry, by tag. */
export const AUDIO_ANALYZE_STYLE_CONTRACTS = {
  'audio-level-analyzer': contract({
    name: 'audio-level-analyzer',
    uses: ['level-analyzer'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-analysis-background', kind: 'color', part: 'level-analyzer-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-border', kind: 'border', part: 'level-analyzer-root', via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-foreground', kind: 'color', part: 'level-analyzer-root', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-analysis-padding', kind: 'length', part: 'level-analyzer-root', via: [], fallback: '.6rem'},
      {name: '--wm-analysis-radius', kind: 'length', part: 'level-analyzer-root', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-surface-background', kind: 'color', part: 'level-analyzer-root', via: ['--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-surface-border', kind: 'border', part: 'level-analyzer-root', via: ['--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-surface-padding', kind: 'length', part: 'level-analyzer-root', via: ['--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-analysis-surface-radius', kind: 'length', part: 'level-analyzer-root', via: ['--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-audio-level-analyzer-surface-background', kind: 'color', part: 'level-analyzer-root', via: ['--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-level-analyzer-surface-border', kind: 'border', part: 'level-analyzer-root', via: ['--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-level-analyzer-surface-foreground', kind: 'color', part: 'level-analyzer-root', via: ['--wm-analysis-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-level-analyzer-surface-padding', kind: 'length', part: 'level-analyzer-root', via: ['--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-audio-level-analyzer-surface-radius', kind: 'length', part: 'level-analyzer-root', via: ['--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'level-analyzer-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
  }),
  'audio-transient-analyzer': contract({
    name: 'audio-transient-analyzer',
    uses: ['transient-analyzer'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-analysis-background', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-border', kind: 'border', part: 'transient-analyzer-root', via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-foreground', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-analysis-padding', kind: 'length', part: 'transient-analyzer-root', via: [], fallback: '.6rem'},
      {name: '--wm-analysis-radius', kind: 'length', part: 'transient-analyzer-root', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-surface-background', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-surface-border', kind: 'border', part: 'transient-analyzer-root', via: ['--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-surface-padding', kind: 'length', part: 'transient-analyzer-root', via: ['--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-analysis-surface-radius', kind: 'length', part: 'transient-analyzer-root', via: ['--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-audio-transient-analyzer-surface-background', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-transient-analyzer-surface-border', kind: 'border', part: 'transient-analyzer-root', via: ['--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-transient-analyzer-surface-foreground', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-analysis-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-transient-analyzer-surface-padding', kind: 'length', part: 'transient-analyzer-root', via: ['--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-audio-transient-analyzer-surface-radius', kind: 'length', part: 'transient-analyzer-root', via: ['--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'transient-analyzer-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
  }),
  'audio-oscilloscope': contract({
    name: 'audio-oscilloscope',
    uses: ['oscilloscope'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-analysis-background', kind: 'color', part: 'oscilloscope-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-border', kind: 'border', part: 'oscilloscope-root', via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-foreground', kind: 'color', part: 'oscilloscope-root', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-analysis-padding', kind: 'length', part: 'oscilloscope-root', via: [], fallback: '.6rem'},
      {name: '--wm-analysis-radius', kind: 'length', part: 'oscilloscope-root', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-surface-background', kind: 'color', part: 'oscilloscope-root', via: ['--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-surface-border', kind: 'border', part: 'oscilloscope-root', via: ['--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-surface-padding', kind: 'length', part: 'oscilloscope-root', via: ['--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-analysis-surface-radius', kind: 'length', part: 'oscilloscope-root', via: ['--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-audio-oscilloscope-surface-background', kind: 'color', part: 'oscilloscope-root', via: ['--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-oscilloscope-surface-border', kind: 'border', part: 'oscilloscope-root', via: ['--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-oscilloscope-surface-foreground', kind: 'color', part: 'oscilloscope-root', via: ['--wm-analysis-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-oscilloscope-surface-padding', kind: 'length', part: 'oscilloscope-root', via: ['--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-audio-oscilloscope-surface-radius', kind: 'length', part: 'oscilloscope-root', via: ['--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'oscilloscope-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
  }),
  'audio-spectrum-analyzer': contract({
    name: 'audio-spectrum-analyzer',
    uses: ['spectrum-analyzer'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-analysis-background', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-border', kind: 'border', part: 'spectrum-analyzer-root', via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-foreground', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-analysis-padding', kind: 'length', part: 'spectrum-analyzer-root', via: [], fallback: '.6rem'},
      {name: '--wm-analysis-radius', kind: 'length', part: 'spectrum-analyzer-root', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-surface-background', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-analysis-surface-border', kind: 'border', part: 'spectrum-analyzer-root', via: ['--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-analysis-surface-padding', kind: 'length', part: 'spectrum-analyzer-root', via: ['--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-analysis-surface-radius', kind: 'length', part: 'spectrum-analyzer-root', via: ['--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-audio-spectrum-analyzer-surface-background', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-spectrum-analyzer-surface-border', kind: 'border', part: 'spectrum-analyzer-root', via: ['--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-spectrum-analyzer-surface-foreground', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-analysis-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-spectrum-analyzer-surface-padding', kind: 'length', part: 'spectrum-analyzer-root', via: ['--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-audio-spectrum-analyzer-surface-radius', kind: 'length', part: 'spectrum-analyzer-root', via: ['--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'spectrum-analyzer-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
  }),
} as const satisfies Record<string, StyleContract>;
