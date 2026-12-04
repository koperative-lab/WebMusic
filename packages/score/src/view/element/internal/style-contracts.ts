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
    uses: ['status'],
    parts: [
      {name: 'score-grid-grid', kind: 'box', role: 'The editor: its toolbar and its scrolling grid'},
      {name: 'score-grid-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'score-grid-group', kind: 'box', role: 'A group of tools'},
      {name: 'score-grid-tool-button', kind: 'box', role: 'A tool button', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-divider', kind: 'box', role: 'The line between two groups of tools'},
      {name: 'score-grid-snap', kind: 'box', role: 'The button that shows the snap value and opens its card', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-snap-value', kind: 'text', role: 'The snap value'},
      {name: 'score-grid-lane-toggle', kind: 'box', role: 'The button that shows or hides the velocity lane', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-zoom-button', kind: 'box', role: 'A zoom button', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-delete-button', kind: 'box', role: 'The delete button', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-history-button', kind: 'box', role: 'An undo or redo button', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-spacer', kind: 'box', role: 'The gap that pushes the last tools to the end'},
      {name: 'score-grid-values-toggle', kind: 'box', role: 'The button that opens the note values', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-viewport', kind: 'box', role: 'The scrolling window onto the grid'},
      {name: 'score-grid-canvas', kind: 'box', role: 'The whole grid, as wide and tall as the music', driven: ['width', 'height']},
      {name: 'score-grid-surface', kind: 'shape', role: 'The notes and the grid lines'},
      {name: 'score-grid-ruler', kind: 'box', role: 'The ruler of bars and beats', driven: ['height', 'background', 'border-bottom', 'color', 'width']},
      {name: 'score-grid-corner', kind: 'box', role: 'The corner beside a sticky layer', driven: ['width', 'background', 'border-right', 'padding', 'font', 'letter-spacing', 'text-transform', 'color']},
      {name: 'score-grid-keys', kind: 'shape', role: 'The piano keys beside the rows'},
      {name: 'score-grid-velocity-lane', kind: 'box', role: 'The lane of note velocities', driven: ['height', 'background', 'border-top', 'width']},
      {name: 'score-grid-overlay', kind: 'box', role: 'The veil behind a card'},
      {name: 'score-grid-card', kind: 'box', role: 'A card of settings'},
      {name: 'score-grid-card-header', kind: 'box', role: 'A card\'s header row'},
      {name: 'score-grid-card-title', kind: 'text', role: 'A card\'s title'},
      {name: 'score-grid-card-close', kind: 'box', role: 'The button that closes a card', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-snap-options', kind: 'box', role: 'The grid of snap values'},
      {name: 'score-grid-snap-option', kind: 'box', role: 'One snap value', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-snap-blank', kind: 'box', role: 'An empty cell of that grid'},
      {name: 'score-grid-note-properties', kind: 'box', role: 'The fields of the selected note'},
      {name: 'score-grid-note-form', kind: 'box', role: 'The form of those fields'},
      {name: 'score-grid-field', kind: 'box', role: 'A field with its name'},
      {name: 'score-grid-select', kind: 'box', role: 'A list of choices', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-input', kind: 'box', role: 'A field that takes a value', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-actions', kind: 'box', role: 'The row of the form\'s buttons'},
      {name: 'score-grid-action', kind: 'box', role: 'A button of the form', states: ['hover', 'focus', 'disabled']},
      {name: 'score-grid-editing-instructions', kind: 'text', role: 'How to edit, for assistive technology'},
      {name: 'score-grid-editing-status', kind: 'text', role: 'What the last edit did, for assistive technology'},
    ],
    states: [{name: 'hover', selector: ':hover', on: 'part'}, {name: 'focus', selector: ':focus-visible', on: 'part'}, {name: 'disabled', selector: ':disabled', on: 'part'}],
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
    uses: ['fretboard', 'keyboard', 'status'],
    parts: [
      {name: 'score-pitch-staff', kind: 'box', role: 'The staff type: the sounding notes engraved as <score-view> engraves, centred in its frame'},
      {name: 'score-pitch-staff-svg', kind: 'box', role: 'The engraved staff, clef and chord'},
    ],
    states: [],
    tokens: [
      {name: '--wm-score-pitch-staff-height', kind: 'length', part: 'score-pitch-staff', via: [], fallback: '9rem'},
      {name: '--wm-score-pitch-staff-padding', kind: 'length', part: 'score-pitch-staff', via: ['--wm-component-padding'], fallback: '.6rem'},
      {name: '--wm-score-pitch-staff-background', kind: 'color', part: 'score-pitch-staff', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-score-pitch-staff-border', kind: 'border', part: 'score-pitch-staff', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-score-pitch-staff-radius', kind: 'length', part: 'score-pitch-staff', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-score-pitch-staff-ink', kind: 'color', part: 'score-pitch-staff', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    ],
    attributes: ['density', 'scheme', 'fit-to-width', 'white-key-width', 'black-key-width', 'white-key-height', 'black-key-height', 'fret-width', 'string-spacing', 'string-width'],
  }),
  'score-sheet': contract({
    name: 'score-sheet',
    uses: ['status'],
    parts: [
      {name: 'score-sheet-sheet', kind: 'box', role: 'The sheet: its toolbar and its pages'},
      {name: 'score-sheet-toolbar', kind: 'box', role: 'The row of tools'},
      {name: 'score-sheet-toolbar-group', kind: 'box', role: 'A group of tools'},
      {name: 'score-sheet-tool-button', kind: 'box', role: 'A tool button', states: ['hover', 'focus', 'pressed', 'disabled']},
      {name: 'score-sheet-duration-button', kind: 'box', role: 'The button that shows the note value and opens its card', states: ['hover', 'focus', 'open', 'disabled']},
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
      {name: 'score-sheet-overlay', kind: 'box', role: 'The veil behind a card'},
      {name: 'score-sheet-card', kind: 'box', role: 'A card of settings'},
      {name: 'score-sheet-card-header', kind: 'box', role: 'A card\'s header row'},
      {name: 'score-sheet-card-title', kind: 'text', role: 'A card\'s title'},
      {name: 'score-sheet-card-close', kind: 'box', role: 'The button that closes a card', states: ['hover', 'focus', 'disabled']},
      {name: 'score-sheet-duration-options', kind: 'box', role: 'The grid of note values'},
      {name: 'score-sheet-duration-option', kind: 'box', role: 'One note value', states: ['hover', 'focus', 'pressed', 'disabled']},
      {name: 'score-sheet-title', kind: 'text', role: 'The title on the first page'},
      {name: 'score-sheet-composer', kind: 'text', role: 'The composer on the first page'},
      {name: 'score-sheet-selection', kind: 'box', role: 'The mark round a selected note'},
      {name: 'score-staff-divider', kind: 'box', role: 'The line after that header'},
    ],
    states: [{name: 'hover', selector: ':hover', on: 'part'}, {name: 'focus', selector: ':focus-visible', on: 'part'}, {name: 'pressed', selector: '[aria-pressed="true"]', on: 'part'}, {name: 'disabled', selector: ':disabled', on: 'part'}, {name: 'open', selector: '[aria-expanded="true"]', on: 'part'}],
    tokens: [
      {name: '--wm-score-sheet-active-note', kind: 'color', part: 'score-sheet-engraving', via: ['--wm-score-view-active-note', '--wm-accent'], fallback: 'rgb(240, 84, 119)'},
      {name: '--wm-score-sheet-background', kind: 'color', part: 'score-sheet-sheet', via: [], fallback: ''},
      {name: '--wm-score-sheet-max-height', kind: 'length', part: 'score-sheet-viewport', via: [], fallback: '40rem'},
      {name: '--wm-score-sheet-note', kind: 'color', part: 'score-sheet-engraving', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-score-sheet-paper', kind: 'color', part: 'score-sheet-sheet', via: [], fallback: ''},
      {name: '--wm-score-sheet-scrim', kind: 'color', part: 'score-sheet-overlay', via: ['--wm-scrim'], fallback: 'rgb(0 0 0 / .45)'},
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
