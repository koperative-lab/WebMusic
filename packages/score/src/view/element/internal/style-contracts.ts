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
export const SCORE_VIEW_STYLE_CONTRACTS = {
  'score-view': contract({
    name: 'score-view',
    uses: ['stage', 'status'],
    parts: [
      {name: 'score-staff-viewport', kind: 'box', role: 'The window onto the engraved staff'},
      {name: 'score-staff-header', kind: 'box', role: 'The clefs and signatures held at the start of a staff'},
      {name: 'score-staff-divider', kind: 'box', role: 'The line after that header'},
      {name: 'score-staff-playhead', kind: 'box', role: 'The playhead on the staff'},
      {name: 'score-staff-input-cursor', kind: 'box', role: 'The cursor where the next note is entered'},
      {name: 'score-tab-viewport', kind: 'box', role: 'The window onto the guitar tablature'},
      {name: 'score-tab-header', kind: 'box', role: 'The string names and TAB sign held at the start of the tablature'},
      {name: 'score-tab-playhead', kind: 'box', role: 'The playhead on the tablature'},
    ],
    states: [],
    tokens: [
      {name: '--wm-score-view-active-note', kind: 'color', via: ['--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-view-background', kind: 'color', part: 'stage-root', via: ['--wm-stage-background', '--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-score-view-note', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#333, #ddd)'},
    ],
    attributes: ['width', 'height', 'note-height', 'note-spacing', 'white-note-width', 'black-note-width', 'note-color', 'active-note-color'],
  }),
  'score-grid': contract({
    name: 'score-grid',
    uses: ['status', 'button', 'toggle', 'menu', 'text', 'number', 'keyboard', 'timeline'],
    parts: [
      {name: 'score-grid-grid', kind: 'box', role: 'The editor: its toolbar and its scrolling grid'},
      {name: 'score-grid-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'score-grid-group', kind: 'box', role: 'A group of tools'},
      {name: 'score-grid-tool-button', kind: 'box', role: 'The place of the select or draw tool\'s toggle'},
      {name: 'score-grid-divider', kind: 'box', role: 'The line between two groups of tools'},
      {name: 'score-grid-snap', kind: 'box', role: 'The place of the snap menu'},
      {name: 'score-grid-lane-toggle', kind: 'box', role: 'The place of the velocity lane\'s toggle'},
      {name: 'score-grid-zoom-button', kind: 'box', role: 'The place of a zoom button'},
      {name: 'score-grid-delete-button', kind: 'box', role: 'The place of the delete button'},
      {name: 'score-grid-history-button', kind: 'box', role: 'The place of an undo or redo button'},
      {name: 'score-grid-spacer', kind: 'box', role: 'The gap that pushes the last tools to the end'},
      {name: 'score-grid-values-toggle', kind: 'box', role: 'The place of the toggle that opens the note values'},
      {name: 'score-grid-viewport', kind: 'box', role: 'The scrolling window onto the grid'},
      {name: 'score-grid-canvas', kind: 'box', role: 'The whole grid, as wide and tall as the music', driven: ['width', 'height']},
      {name: 'score-grid-surface', kind: 'shape', role: 'The notes and the grid lines'},
      {name: 'score-grid-ruler', kind: 'box', role: 'The ruler of bars and beats', driven: ['height', 'background', 'border-bottom', 'color', 'width']},
      {name: 'score-grid-ruler-track', kind: 'box', role: 'The place of the ruler\'s UI Kit timeline, beside the corner', driven: ['width']},
      {name: 'score-grid-corner', kind: 'box', role: 'The corner beside a sticky layer', driven: ['width', 'background', 'border-right', 'padding', 'font', 'letter-spacing', 'text-transform', 'color']},
      {name: 'score-grid-keys', kind: 'box', role: 'The place of the key column, the UI Kit keyboard beside the rows', driven: ['width', 'height', 'border-right', 'background']},
      {name: 'score-grid-velocity-lane', kind: 'box', role: 'The lane of note velocities', driven: ['height', 'background', 'border-top', 'width']},
      {name: 'score-grid-overlay', kind: 'box', role: 'The veil behind a card'},
      {name: 'score-grid-card', kind: 'box', role: 'A card of settings'},
      {name: 'score-grid-card-header', kind: 'box', role: 'A card\'s header row'},
      {name: 'score-grid-card-title', kind: 'text', role: 'A card\'s title'},
      {name: 'score-grid-card-close', kind: 'box', role: 'The place of the button that closes a card'},
      {name: 'score-grid-note-properties', kind: 'box', role: 'The fields of the selected note'},
      {name: 'score-grid-note-form', kind: 'box', role: 'The form of those fields'},
      {name: 'score-grid-field', kind: 'box', role: 'A field with its caption'},
      {name: 'score-grid-caption', kind: 'text', role: 'A field\'s caption'},
      {name: 'score-grid-input', kind: 'box', role: 'The place of a field\'s menu, text or number'},
      {name: 'score-grid-actions', kind: 'box', role: 'The row of the form\'s buttons'},
      {name: 'score-grid-action', kind: 'box', role: 'The place of a button of the form'},
      {name: 'score-grid-editing-instructions', kind: 'text', role: 'How to edit, for assistive technology'},
      {name: 'score-grid-editing-status', kind: 'text', role: 'What the last edit did, for assistive technology'},
    ],
    states: [],
    tokens: [
      {name: '--wm-score-grid-max-height', kind: 'length', part: 'score-grid-viewport', via: [], fallback: '32rem'},
      {name: '--wm-score-grid-scrim', kind: 'color', part: 'score-grid-overlay', via: ['--wm-scrim'], fallback: 'color-mix(in srgb, #000 45%, transparent)'},
      {name: '--wm-score-view-active-note', kind: 'color', via: ['--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-view-background', kind: 'color', part: 'score-grid-grid', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-score-view-note', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#333, #ddd)'},
      {name: '--wm-stage-background', kind: 'color', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-stage-surface-background', kind: 'color', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
    ],
    attributes: ['width', 'height', 'note-height', 'note-color', 'active-note-color'],
  }),
  'score-pitch': contract({
    name: 'score-pitch',
    uses: ['fretboard', 'keyboard', 'staff', 'status'],
    parts: [],
    states: [],
    tokens: [],
    attributes: ['density', 'scheme', 'fit-to-width', 'white-key-width', 'black-key-width', 'white-key-height', 'black-key-height', 'fret-width', 'string-spacing', 'string-width'],
  }),
  'score-live': contract({
    name: 'score-live',
    uses: ['canvas-stage'],
    parts: [],
    states: [],
    tokens: [
      {name: '--wm-score-live-guide', kind: 'color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
      {name: '--wm-score-view-active-note', kind: 'color', via: ['--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-view-background', kind: 'color', part: 'canvas-stage-root', via: ['--wm-stage-background', '--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-score-view-note', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#333, #ddd)'},
    ],
    attributes: ['width', 'height', 'note-color', 'active-note-color'],
  }),
  'score-sheet': contract({
    name: 'score-sheet',
    uses: ['status', 'button', 'toggle', 'menu'],
    parts: [
      {name: 'score-sheet-sheet', kind: 'box', role: 'The sheet: its toolbar and its pages'},
      {name: 'score-sheet-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'score-sheet-toolbar-group', kind: 'box', role: 'A group of tools'},
      {name: 'score-sheet-tool-button', kind: 'box', role: 'The place of a tool\'s button or toggle'},
      {name: 'score-sheet-duration-button', kind: 'box', role: 'The place of the note-value menu'},
      {name: 'score-sheet-message', kind: 'text', role: 'The line that says what a tool needs'},
      {name: 'score-sheet-toolbar-spacer', kind: 'box', role: 'The gap that pushes the last tools to the end'},
      {name: 'score-sheet-viewport', kind: 'box', role: 'The scrolling window onto the grid'},
      {name: 'score-sheet-pages', kind: 'box', role: 'The pages'},
      {name: 'score-sheet-page', kind: 'box', role: 'One page', driven: ['width', 'height']},
      {name: 'score-sheet-system', kind: 'box', role: 'One system of staves'},
      {name: 'score-sheet-engraving', kind: 'box', role: 'The engraved staves of one system', driven: ['min-width']},
      {name: 'score-staff-viewport', kind: 'box', role: 'The window onto the engraved staff', driven: ['width', 'min-width']},
      {name: 'score-staff-header', kind: 'box', role: 'The clefs and signatures held at the start of a staff'},
      {name: 'score-staff-playhead', kind: 'box', role: 'The playhead on the staff', driven: ['width', 'background']},
      {name: 'score-staff-input-cursor', kind: 'box', role: 'The cursor where the next note is entered', driven: ['width', 'background']},
      {name: 'score-sheet-offscreen', kind: 'text', role: 'Text for assistive technology'},
      {name: 'score-sheet-title', kind: 'text', role: 'The title on the first page'},
      {name: 'score-sheet-composer', kind: 'text', role: 'The composer on the first page'},
      {name: 'score-sheet-selection', kind: 'box', role: 'The mark round a selected note'},
      {name: 'score-staff-divider', kind: 'box', role: 'The line after that header'},
    ],
    states: [],
    tokens: [
      {name: '--wm-score-sheet-active-note', kind: 'color', part: 'score-sheet-engraving', via: ['--wm-score-view-active-note', '--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-sheet-background', kind: 'color', part: 'score-sheet-sheet', via: [], fallback: ''},
      {name: '--wm-score-sheet-max-height', kind: 'length', part: 'score-sheet-viewport', via: [], fallback: '40rem'},
      {name: '--wm-score-sheet-note', kind: 'color', part: 'score-sheet-engraving', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-score-sheet-paper', kind: 'color', part: 'score-sheet-sheet', via: [], fallback: ''},
      {name: '--wm-score-sheet-text-font', kind: 'font', via: [], fallback: 'Georgia, \'Times New Roman\', serif'},
      {name: '--wm-score-view-active-note', kind: 'color', part: 'score-sheet-engraving', via: ['--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-view-background', kind: 'color', via: ['--wm-stage-background', '--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-score-view-note', kind: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#333, #ddd)'},
      {name: '--wm-stage-background', kind: 'color', via: ['--wm-stage-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-stage-surface-background', kind: 'color', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
    ],
    attributes: ['width', 'height', 'note-color', 'active-note-color'],
  }),
} as const satisfies Record<string, StyleContract>;
