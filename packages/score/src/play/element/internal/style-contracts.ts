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
export const SCORE_PLAY_STYLE_CONTRACTS = {
  'score-player': contract({
    name: 'score-player',
    // Its strip is built from objects (DEC-112): a toggle, a slider to seek, and a slider or a dial for the volume.
    uses: ['status', 'toggle', 'slider', 'dial'],
    parts: [
      {name: 'score-player-transport', kind: 'box', role: 'The place of the transport bar of the rack or preset it plays'},
      {name: 'score-player-strip', kind: 'box', role: 'The strip of the play toggle, the seek slider, the clock and the volume control'},
      {name: 'score-player-play', kind: 'box', role: 'The place of the play toggle'},
      {name: 'score-player-seek', kind: 'box', role: 'The place of the seek slider'},
      {name: 'score-player-time', kind: 'text', role: 'The clock'},
      {name: 'score-player-elapsed', kind: 'text', role: 'The time played'},
      {name: 'score-player-total', kind: 'text', role: 'The length of the piece, after the time played'},
      {name: 'score-player-volume', kind: 'box', role: 'The place of the volume control, when one is shown'},
    ],
    states: [],
    // The transport tokens the strip read before it was built from objects, kept as the fallbacks of its own (DEC-112).
    tokens: [
      {name: '--wm-transport-surface-background', kind: 'color', part: 'score-player-strip', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-transport-surface-border', kind: 'border', part: 'score-player-strip', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-transport-surface-padding', kind: 'length', part: 'score-player-strip', via: ['--wm-component-padding'], fallback: '0'},
      {name: '--wm-transport-surface-radius', kind: 'length', part: 'score-player-strip', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-transport-height', kind: 'length', part: 'score-player-play', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-transport-gap', kind: 'length', part: 'score-player-strip', via: ['--wm-control-gap'], fallback: '0'},
      {name: '--wm-transport-foreground', kind: 'color', part: 'score-player-strip', via: ['--wm-foreground-muted', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-transport-track', kind: 'color', part: 'score-player-strip', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3, #1c1c1c)'},
      {name: '--wm-transport-fill', kind: 'color', part: 'score-player-strip', via: ['--wm-accent'], fallback: 'light-dark(#999, #777)'},
      {name: '--wm-transport-thumb', kind: 'color', part: 'score-player-strip', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777, #aaa)'},
      {name: '--wm-transport-radius', kind: 'length', part: 'score-player-strip', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-transport-button-background', kind: 'color', part: 'score-player-play', via: ['--wm-accent'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-transport-button-foreground', kind: 'color', part: 'score-player-play', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-transport-border', kind: 'color', part: 'score-player-play', via: ['--wm-border'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-transport-handle-size', kind: 'length', part: 'score-player-seek', via: [], fallback: '0.9rem'},
      {name: '--wm-transport-time-padding', kind: 'length', part: 'score-player-time', via: [], fallback: '.6rem'},
      {name: '--wm-transport-volume-width', kind: 'length', part: 'score-player-volume', via: [], fallback: '4.5rem'},
    ],
  }),
  'score-rack-control': contract({
    name: 'score-rack-control',
    uses: ['mixer'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-rack-control-surface-background', kind: 'color', part: 'mixer-root', via: ['--wm-mixer-surface-background', '--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-rack-control-surface-border', kind: 'border', part: 'mixer-root', via: ['--wm-mixer-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--rc-border,var(--wm-mixer-border,var(--wm-border,light-dark(#d8d8d8,#333))))'},
      {name: '--wm-rack-control-surface-padding', kind: 'length', part: 'mixer-root', via: ['--wm-mixer-surface-padding', '--wm-component-padding', '--wm-mixer-padding'], fallback: '0'},
      {name: '--wm-rack-control-surface-radius', kind: 'length', part: 'mixer-root', via: ['--wm-mixer-surface-radius', '--wm-component-radius', '--wm-mixer-radius', '--wm-control-radius'], fallback: '0'},
    ],
  }),
  'score-rack-part': contract({
    name: 'score-rack-part',
    parts: [
    ],
    states: [],
    tokens: [
    ],
  }),
  'score-effect': contract({
    name: 'score-effect',
    parts: [
    ],
    states: [],
    tokens: [
    ],
  }),
  'score-recorder': contract({
    name: 'score-recorder',
    uses: ['recorder'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-recorder-button', kind: 'color', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-button-border', kind: 'color', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-recorder-muted', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-score-recorder-surface-background', kind: 'color', part: 'recorder-root', via: ['--wm-recorder-surface-background', '--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-score-recorder-surface-border', kind: 'border', part: 'recorder-root', via: ['--wm-recorder-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-recorder-border,var(--wm-border,light-dark(#d8d8d8,#333)))'},
    ],
  }),
  'score-note-input': contract({
    name: 'score-note-input',
    uses: ['note-surface'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-note-accent', kind: 'color', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-note-accent-foreground', kind: 'color', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-note-overlay', kind: 'color', via: [], fallback: 'light-dark(rgb(255 255 255 / .82),rgb(17 17 17 / .82))'},
    ],
  }),
  'score-synth-panel': contract({
    name: 'score-synth-panel',
    uses: ['envelope', 'eq', 'lfo', 'macro-rack', 'section-panel', 'status'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-synth-panel-surface-background', kind: 'color', part: 'section-panel-root', via: ['--wm-panel-surface-background', '--wm-component-background', '--wm-panel-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-synth-panel-surface-border', kind: 'border', part: 'section-panel-root', via: ['--wm-panel-surface-border', '--wm-component-border', '--wm-panel-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-synth-panel-surface-padding', kind: 'length', part: 'section-panel-root', via: ['--wm-panel-surface-padding', '--wm-component-padding', '--wm-panel-padding'], fallback: '0'},
      {name: '--wm-synth-panel-surface-radius', kind: 'length', part: 'section-panel-root', via: ['--wm-panel-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
    ],
  }),
} as const satisfies Record<string, StyleContract>;
