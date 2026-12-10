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
export const AUDIO_VIEW_STYLE_CONTRACTS = {
  'audio-view': contract({
    name: 'audio-view',
    uses: ['stage', 'status'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-view-guide', kind: 'color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
      {name: '--wm-audio-view-pitch', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-audio-view-region', kind: 'color', via: [], fallback: 'light-dark(rgb(0 0 0 / 12%), rgb(255 255 255 / 16%))'},
      {name: '--wm-audio-view-surface-background', kind: 'color', part: 'stage-root', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-view-surface-border', kind: 'border', part: 'stage-root', via: ['--wm-stage-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-view-surface-foreground', kind: 'color', part: 'stage-root', via: ['--wm-stage-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-view-surface-padding', kind: 'length', part: 'stage-root', via: ['--wm-stage-surface-padding', '--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-audio-view-surface-radius', kind: 'length', part: 'stage-root', via: ['--wm-stage-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'stage-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-waveform', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#999, #777)'},
      {name: '--wm-waveform-progress', kind: 'color', part: 'stage-surface', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
    attributes: ['width', 'height', 'amplitude', 'device-pixel-ratio', 'wave-color', 'progress-color', 'playhead-color', 'background-color', 'color-map', 'color-mode', 'pitch-color'],
  }),
  'audio-clip': contract({
    name: 'audio-clip',
    uses: ['status', 'button', 'toggle', 'menu', 'number', 'dial'],
    parts: [
      {name: 'audio-clip-root', kind: 'box', role: 'The clip editor: its toolbar and its waveform'},
      {name: 'audio-clip-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'audio-clip-toolbar-group', kind: 'box', role: 'A group of tools'},
      {name: 'audio-clip-tool', kind: 'box', role: 'The place of a tool: a button, a toggle, a menu or the tempo\'s number of the UI Kit'},
      {name: 'audio-clip-bpm', kind: 'box', role: 'The place of the tempo\'s number'},
      {name: 'audio-clip-message', kind: 'text', role: 'The line that says what a tool needs'},
      {name: 'audio-clip-toolbar-spacer', kind: 'box', role: 'The gap that pushes the last tools to the end'},
      {name: 'audio-clip-viewport', kind: 'box', role: 'The scrolling window onto the grid'},
      {name: 'audio-clip-canvas', kind: 'box', role: 'The box the waveform and its marks share', driven: ['width', 'height']},
      {name: 'audio-clip-stage', kind: 'box', role: 'The waveform\'s layer', driven: ['width', 'height']},
      {name: 'audio-clip-waveform', kind: 'canvas', role: 'The waveform'},
      {name: 'audio-clip-marks', kind: 'shape', role: 'The grid, the markers and the selection over the waveform'},
      {name: 'audio-clip-hud', kind: 'box', role: 'The place of the gain dial over the waveform'},
      {name: 'audio-clip-offscreen', kind: 'text', role: 'Text for assistive technology'},
      {name: 'audio-clip-overlay', kind: 'box', role: 'The veil behind a card'},
      {name: 'audio-clip-card', kind: 'box', role: 'A card of settings'},
      {name: 'audio-clip-card-header', kind: 'box', role: 'A card\'s header row'},
      {name: 'audio-clip-card-title', kind: 'text', role: 'A card\'s title'},
      {name: 'audio-clip-card-close', kind: 'box', role: 'The place of the button that closes a card'},
      {name: 'audio-clip-choices', kind: 'box', role: 'A grid of choices'},
      {name: 'audio-clip-choice', kind: 'box', role: 'The place of one choice\'s button'},
      {name: 'audio-clip-fields', kind: 'box', role: 'The fields of a card'},
      {name: 'audio-clip-field', kind: 'box', role: 'A field with its name'},
      {name: 'audio-clip-caption', kind: 'text', role: 'A field\'s caption'},
      {name: 'audio-clip-input', kind: 'box', role: 'The place of a field\'s number'},
      {name: 'audio-clip-actions', kind: 'box', role: 'The row of a card\'s buttons'},
      {name: 'audio-clip-action', kind: 'box', role: 'The place of a button that acts on the selection'},
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-clip-background', kind: 'color', part: 'audio-clip-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-clip-playhead', kind: 'color', part: 'audio-clip-root', via: ['--wm-playhead'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-audio-clip-scrim', kind: 'color', part: 'audio-clip-overlay', via: ['--wm-scrim'], fallback: 'rgb(0 0 0 / .45)'},
      {name: '--wm-audio-clip-wave', kind: 'color', part: 'audio-clip-root', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
    ],
    attributes: ['width', 'height', 'amplitude'],
  }),
  'audio-live': contract({
    name: 'audio-live',
    uses: ['canvas-stage'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-live-guide', kind: 'color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
      {name: '--wm-audio-live-pitch', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-audio-live-surface-background', kind: 'color', part: 'canvas-stage-root', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-live-surface-border', kind: 'border', part: 'canvas-stage-root', via: ['--wm-stage-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-live-surface-foreground', kind: 'color', part: 'canvas-stage-root', via: ['--wm-stage-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-live-surface-padding', kind: 'length', part: 'canvas-stage-root', via: ['--wm-stage-surface-padding', '--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-audio-live-surface-radius', kind: 'length', part: 'canvas-stage-root', via: ['--wm-stage-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'canvas-stage-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
    attributes: ['width', 'height', 'wave-color', 'color-map', 'pitch-color'],
  }),
} as const satisfies Record<string, StyleContract>;
