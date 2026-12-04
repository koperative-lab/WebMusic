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
    // The meter type is the level object (DEC-120).
    uses: ['stage', 'status', 'level'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-view-region', kind: 'color', via: [], fallback: 'light-dark(rgb(0 0 0 / 12%), rgb(255 255 255 / 16%))'},
      {name: '--wm-audio-view-surface-background', kind: 'color', part: 'stage-root', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-view-surface-border', kind: 'border', part: 'stage-root', via: ['--wm-stage-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-view-surface-foreground', kind: 'color', part: 'stage-root', via: ['--wm-stage-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-view-surface-padding', kind: 'length', part: 'stage-root', via: ['--wm-stage-surface-padding', '--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-audio-view-surface-radius', kind: 'length', part: 'stage-root', via: ['--wm-stage-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'stage-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      // The meter type is drawn with the level object (DEC-120); the meter tokens it read before are kept.
      {name: '--wm-meter-fill', kind: 'color', via: ['--wm-accent'], fallback: 'light-dark(#999, #777)'},
      {name: '--wm-meter-gap', kind: 'length', via: [], fallback: '2px'},
      {name: '--wm-meter-peak', kind: 'color', via: ['--wm-danger'], fallback: 'light-dark(#c0392b, #f87171)'},
      {name: '--wm-meter-track', kind: 'color', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3, #1c1c1c)'},
      {name: '--wm-waveform', kind: 'color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#999, #777)'},
      {name: '--wm-waveform-progress', kind: 'color', part: 'stage-surface', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
    attributes: ['width', 'height', 'amplitude', 'device-pixel-ratio', 'wave-color', 'progress-color', 'playhead-color', 'background-color', 'color-map', 'color-mode', 'color', 'peak-color'],
  }),
  'audio-clip-view': contract({
    name: 'audio-clip-view',
    uses: ['status'],
    parts: [
      {name: 'audio-clip-view-clip', kind: 'box', role: 'The clip editor: its toolbar and its waveform'},
      {name: 'audio-clip-view-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'audio-clip-view-toolbar-group', kind: 'box', role: 'A group of tools'},
      {name: 'audio-clip-view-tool-button', kind: 'box', role: 'A tool button', states: ['hover', 'focus', 'pressed', 'open', 'disabled']},
      {name: 'audio-clip-view-bpm', kind: 'box', role: 'The tempo field', states: ['hover', 'focus', 'disabled']},
      {name: 'audio-clip-view-tool-readout', kind: 'text', role: 'The text beside a tool\'s icon'},
      {name: 'audio-clip-view-message', kind: 'text', role: 'The line that says what a tool needs'},
      {name: 'audio-clip-view-toolbar-spacer', kind: 'box', role: 'The gap that pushes the last tools to the end'},
      {name: 'audio-clip-view-viewport', kind: 'box', role: 'The scrolling window onto the grid'},
      {name: 'audio-clip-view-canvas', kind: 'box', role: 'The box the waveform and its marks share', driven: ['width', 'height']},
      {name: 'audio-clip-view-stage', kind: 'box', role: 'The waveform\'s layer', driven: ['width', 'height']},
      {name: 'audio-clip-view-waveform', kind: 'canvas', role: 'The waveform'},
      {name: 'audio-clip-view-marks', kind: 'shape', role: 'The grid, the markers and the selection over the waveform'},
      {name: 'audio-clip-view-hud', kind: 'box', role: 'The readout at the pointer', states: ['hover', 'focus', 'disabled']},
      {name: 'audio-clip-view-offscreen', kind: 'text', role: 'Text for assistive technology'},
      {name: 'audio-clip-view-overlay', kind: 'box', role: 'The veil behind a card'},
      {name: 'audio-clip-view-card', kind: 'box', role: 'A card of settings'},
      {name: 'audio-clip-view-card-header', kind: 'box', role: 'A card\'s header row'},
      {name: 'audio-clip-view-card-title', kind: 'text', role: 'A card\'s title'},
      {name: 'audio-clip-view-card-close', kind: 'box', role: 'The button that closes a card', states: ['hover', 'focus', 'disabled']},
      {name: 'audio-clip-view-choices', kind: 'box', role: 'A grid of choices'},
      {name: 'audio-clip-view-choice', kind: 'box', role: 'One choice', states: ['hover', 'focus', 'pressed', 'disabled']},
      {name: 'audio-clip-view-fields', kind: 'box', role: 'The fields of a card'},
      {name: 'audio-clip-view-field', kind: 'box', role: 'A field with its name'},
      {name: 'audio-clip-view-input', kind: 'box', role: 'A field that takes a value', states: ['hover', 'focus', 'disabled']},
      {name: 'audio-clip-view-actions', kind: 'box', role: 'The row of a card\'s buttons'},
      {name: 'audio-clip-view-action', kind: 'box', role: 'A button that acts on the selection', states: ['hover', 'focus', 'disabled']},
    ],
    states: [{name: 'hover', selector: ':hover', on: 'part'}, {name: 'focus', selector: ':focus-visible', on: 'part'}, {name: 'pressed', selector: '[aria-pressed="true"]', on: 'part'}, {name: 'open', selector: '[aria-expanded="true"]', on: 'part'}, {name: 'disabled', selector: ':disabled', on: 'part'}],
    tokens: [
      {name: '--wm-audio-clip-background', kind: 'color', part: 'audio-clip-view-clip', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-clip-playhead', kind: 'color', part: 'audio-clip-view-clip', via: ['--wm-playhead'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-audio-clip-scrim', kind: 'color', part: 'audio-clip-view-overlay', via: ['--wm-scrim'], fallback: 'rgb(0 0 0 / .45)'},
      {name: '--wm-audio-clip-wave', kind: 'color', part: 'audio-clip-view-clip', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
    ],
    attributes: ['width', 'height', 'amplitude'],
  }),
  'audio-live-view': contract({
    name: 'audio-live-view',
    uses: ['canvas-stage'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-live-view-surface-background', kind: 'color', part: 'canvas-stage-root', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-audio-live-view-surface-border', kind: 'border', part: 'canvas-stage-root', via: ['--wm-stage-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-audio-live-view-surface-foreground', kind: 'color', part: 'canvas-stage-root', via: ['--wm-stage-foreground', '--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
      {name: '--wm-audio-live-view-surface-padding', kind: 'length', part: 'canvas-stage-root', via: ['--wm-stage-surface-padding', '--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-audio-live-view-surface-radius', kind: 'length', part: 'canvas-stage-root', via: ['--wm-stage-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'canvas-stage-root', via: ['--wm-foreground'], fallback: 'light-dark(#444, #ccc)'},
    ],
    attributes: ['height', 'wave-color', 'color-map'],
  }),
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
