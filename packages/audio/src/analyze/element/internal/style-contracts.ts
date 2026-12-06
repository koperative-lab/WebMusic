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

type Token = StyleContract['tokens'][number];

/**
 * The parts and tokens the shared display frame gives each live tool
 * (DEC-158): a frame round one canvas stage, a probe the canvas reads its
 * colours from, the surface tokens the tools read before, and the tool's own
 * colour tokens, `own`, read by the probe.
 */
function display(tag: string, legacyHeight: string, own: readonly Omit<Token, 'part'>[], extra: Partial<Pick<StyleContract, 'states'>> & {frameStates?: readonly string[]} = {}): StyleContract {
  const frame = `${tag}-frame`;
  const palette = `${tag}-palette`;
  return contract({
    name: tag,
    uses: ['canvas-stage'],
    parts: [
      {name: frame, kind: 'box', role: 'The tool\'s frame, round the canvas it paints', ...(extra.frameStates ? {states: [...extra.frameStates]} : {})},
      {name: palette, kind: 'box', role: 'The probe the canvas takes its colours from; it is not shown'},
      {name: `${tag}-stage`, kind: 'box', role: 'The canvas stage the display paints, named with the reading'},
    ],
    states: [...(extra.states ?? [])],
    tokens: [
      {name: `--wm-${tag}-height`, kind: 'length', part: frame, via: [legacyHeight], fallback: 'auto'},
      {name: legacyHeight, kind: 'length', part: frame, via: [], fallback: 'auto'},
      {name: `--wm-${tag}-min-height`, kind: 'length', part: frame, via: [], fallback: '3rem'},
      {name: `--wm-${tag}-surface-background`, kind: 'color', part: frame, via: ['--wm-analysis-surface-background', '--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: `--wm-${tag}-surface-border`, kind: 'border', part: frame, via: ['--wm-analysis-surface-border', '--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: `--wm-${tag}-surface-foreground`, kind: 'color', part: frame, via: ['--wm-analysis-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444,#ccc)'},
      {name: `--wm-${tag}-surface-padding`, kind: 'length', part: frame, via: ['--wm-analysis-surface-padding', '--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: `--wm-${tag}-surface-radius`, kind: 'length', part: frame, via: ['--wm-analysis-surface-radius', '--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-background', kind: 'color', part: frame, via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-analysis-border', kind: 'border', part: frame, via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-analysis-foreground', kind: 'color', part: frame, via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444,#ccc)'},
      {name: '--wm-analysis-padding', kind: 'length', part: frame, via: [], fallback: '.6rem'},
      {name: '--wm-analysis-radius', kind: 'length', part: frame, via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-analysis-surface-background', kind: 'color', part: frame, via: ['--wm-component-background', '--wm-analysis-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-analysis-surface-border', kind: 'border', part: frame, via: ['--wm-component-border', '--wm-analysis-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-analysis-surface-padding', kind: 'length', part: frame, via: ['--wm-component-padding', '--wm-analysis-padding'], fallback: '.6rem'},
      {name: '--wm-analysis-surface-radius', kind: 'length', part: frame, via: ['--wm-component-radius', '--wm-analysis-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: frame, via: ['--wm-foreground'], fallback: 'light-dark(#444,#ccc)'},
      {name: '--wm-surface-lg', kind: 'length', via: [], fallback: '216px'},
      {name: '--wm-surface-md', kind: 'length', part: frame, via: [], fallback: '144px'},
      {name: '--wm-surface-sm', kind: 'length', via: [], fallback: '72px'},
      {name: '--wm-warning', kind: 'color', part: palette, via: [], fallback: '#dea028'},
      ...own.map((token) => ({...token, part: palette})),
    ],
    attributes: ['theme', 'size', 'width', 'height'],
  });
}

/** One entry per Element of this entry, by tag. */
export const AUDIO_ANALYZE_STYLE_CONTRACTS = {
  'audio-level': display('audio-level', '--wm-level-analyzer-height', [
    {name: '--wm-level-analyzer-peak', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-level-analyzer-rms', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#999,#666)'},
    {name: '--wm-level-analyzer-threshold', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
    {name: '--wm-level-analyzer-border', kind: 'color', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
    {name: '--wm-muted', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
  ], {
    // While the latest sample peak is at or over the threshold.
    states: [{name: 'over', selector: '[data-over="true"]', on: 'part'}],
    frameStates: ['over'],
  }),
  'audio-transient': display('audio-transient', '--wm-transient-analyzer-height', [
    {name: '--wm-transient-analyzer-hit', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-transient-analyzer-strength', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#999,#666)'},
    {name: '--wm-transient-analyzer-threshold', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
    {name: '--wm-transient-analyzer-border', kind: 'color', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
    {name: '--wm-muted', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
  ]),
  'audio-oscilloscope': display('audio-oscilloscope', '--wm-oscilloscope-height', [
    {name: '--wm-oscilloscope-trace', kind: 'color', via: ['--wm-oscilloscope-foreground', '--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-oscilloscope-foreground', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-oscilloscope-axis', kind: 'color', via: ['--wm-oscilloscope-muted', '--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
    {name: '--wm-oscilloscope-grid', kind: 'color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
    {name: '--wm-oscilloscope-muted', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
  ]),
  'audio-spectrum': display('audio-spectrum', '--wm-spectrum-height', [
    {name: '--wm-spectrum-trace', kind: 'color', via: ['--wm-spectrum-foreground', '--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-spectrum-foreground', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    {name: '--wm-spectrum-peak', kind: 'color', via: ['--wm-spectrum-muted', '--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
    {name: '--wm-spectrum-grid', kind: 'color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
    {name: '--wm-spectrum-muted', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
  ]),
  // The meter's frame came with it from View (DEC-159); its tokens keep the
  // chains they had there.
  'audio-meter': contract({
    name: 'audio-meter',
    uses: ['canvas-stage'],
    parts: [
      {name: 'audio-meter-frame', kind: 'box', role: 'The meter\'s frame'},
      {name: 'audio-meter-palette', kind: 'box', role: 'The probe the canvas takes its colours from; it is not shown'},
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-meter-height', kind: 'length', part: 'audio-meter-frame', via: ['--wm-meter-height'], fallback: 'auto'},
      {name: '--wm-audio-meter-min-height', kind: 'length', part: 'audio-meter-frame', via: ['--wm-meter-min-height'], fallback: '3rem'},
      {name: '--wm-audio-meter-surface-background', kind: 'color', part: 'audio-meter-frame', via: ['--wm-meter-surface-background', '--wm-component-background', '--wm-meter-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-meter-surface-border', kind: 'border', part: 'audio-meter-frame', via: ['--wm-meter-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-meter-surface-padding', kind: 'length', part: 'audio-meter-frame', via: ['--wm-meter-surface-padding', '--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-audio-meter-surface-radius', kind: 'length', part: 'audio-meter-frame', via: ['--wm-meter-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-meter-background', kind: 'color', part: 'audio-meter-frame', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-meter-fill', kind: 'color', part: 'audio-meter-palette', via: ['--wm-accent', '--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-meter-height', kind: 'length', part: 'audio-meter-frame', via: [], fallback: 'auto'},
      {name: '--wm-meter-min-height', kind: 'length', part: 'audio-meter-frame', via: [], fallback: '3rem'},
      {name: '--wm-meter-muted', kind: 'color', part: 'audio-meter-palette', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777, #aaa)'},
      {name: '--wm-meter-peak', kind: 'color', part: 'audio-meter-palette', via: ['--wm-danger'], fallback: '#e0445b'},
      {name: '--wm-meter-surface-background', kind: 'color', part: 'audio-meter-frame', via: ['--wm-component-background', '--wm-meter-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-meter-surface-border', kind: 'border', part: 'audio-meter-frame', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-meter-surface-padding', kind: 'length', part: 'audio-meter-frame', via: ['--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-meter-surface-radius', kind: 'length', part: 'audio-meter-frame', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-meter-track', kind: 'color', part: 'audio-meter-palette', via: ['--wm-surface-muted'], fallback: 'light-dark(#e4e4e4, #2a2a2a)'},
      {name: '--wm-meter-warning', kind: 'color', part: 'audio-meter-palette', via: ['--wm-warning'], fallback: '#dea028'},
      {name: '--wm-surface-lg', kind: 'length', via: [], fallback: '216px'},
      {name: '--wm-surface-md', kind: 'length', part: 'audio-meter-frame', via: [], fallback: '144px'},
      {name: '--wm-surface-sm', kind: 'length', via: [], fallback: '72px'},
      {name: '--wm-warning', kind: 'color', part: 'audio-meter-palette', via: [], fallback: '#dea028'},
    ],
    attributes: ['theme', 'size', 'width', 'height'],
  }),
} as const satisfies Record<string, StyleContract>;
