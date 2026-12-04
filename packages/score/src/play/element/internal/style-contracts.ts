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
    // Its desk is built from objects (DEC-114): an upright slider per strip, toggles to mute and solo, buttons for the transport, and the status.
    uses: ['status', 'slider', 'toggle'],
    parts: [
      {name: 'score-rack-control-desk', kind: 'box', role: 'The desk: its transport, its strips and its status'},
      {name: 'score-rack-control-board', kind: 'box', role: 'The master strip and the channels'},
      {name: 'score-rack-control-strip', kind: 'box', role: 'Any strip'},
      {name: 'score-rack-control-master', kind: 'box', role: 'The master strip'},
      {name: 'score-rack-control-channels', kind: 'box', role: 'The row of channel strips'},
      {name: 'score-rack-control-channel', kind: 'box', role: 'One channel strip'},
      {name: 'score-rack-control-fader', kind: 'box', role: 'The place of a strip\'s slider'},
      {name: 'score-rack-control-label', kind: 'text', role: 'A strip\'s name'},
      {name: 'score-rack-control-actions', kind: 'box', role: 'The row of a channel\'s mute and solo toggles'},
      {name: 'score-rack-control-mute', kind: 'box', role: 'The place of a mute toggle'},
      {name: 'score-rack-control-solo', kind: 'box', role: 'The place of a solo toggle'},
      {name: 'score-rack-control-status', kind: 'box', role: 'The place of the status message'},
    ],
    states: [],
    // The mixer tokens it read before it was built from objects are kept (DEC-114).
    tokens: [
      {name: '--wm-mixer-active-text', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-background', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-border', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-mixer-fader-height', kind: 'length', part: 'score-rack-control-fader', via: [], fallback: '96px'},
      {name: '--wm-mixer-fader-width', kind: 'length', part: 'score-rack-control-fader', via: [], fallback: '2rem'},
      {name: '--wm-mixer-fill', kind: 'color', part: 'score-rack-control-fader', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-mixer-handle', kind: 'length', part: 'score-rack-control-fader', via: [], fallback: '.7rem'},
      {name: '--wm-mixer-height', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-mixer-padding', kind: 'length', part: 'score-rack-control-desk', via: [], fallback: '0'},
      {name: '--wm-mixer-radius', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-mixer-surface-background', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-surface-border', kind: 'border', part: 'score-rack-control-desk', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--rc-border,var(--wm-mixer-border,var(--wm-border,light-dark(#d8d8d8,#333))))'},
      {name: '--wm-mixer-surface-padding', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-component-padding', '--wm-mixer-padding'], fallback: '0'},
      {name: '--wm-mixer-surface-radius', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-component-radius', '--wm-mixer-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-mixer-text', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-thumb', kind: 'color', part: 'score-rack-control-fader', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-track', kind: 'color', part: 'score-rack-control-fader', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3,#1c1c1c)'},
      {name: '--wm-mixer-track-border', kind: 'color', part: 'score-rack-control-fader', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-rack-control-surface-background', kind: 'color', part: 'score-rack-control-desk', via: ['--wm-mixer-surface-background', '--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-rack-control-surface-border', kind: 'border', part: 'score-rack-control-desk', via: ['--wm-mixer-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--rc-border,var(--wm-mixer-border,var(--wm-border,light-dark(#d8d8d8,#333))))'},
      {name: '--wm-rack-control-surface-padding', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-mixer-surface-padding', '--wm-component-padding', '--wm-mixer-padding'], fallback: '0'},
      {name: '--wm-rack-control-surface-radius', kind: 'length', part: 'score-rack-control-desk', via: ['--wm-mixer-surface-radius', '--wm-component-radius', '--wm-mixer-radius', '--wm-control-radius'], fallback: '0'},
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
    // Its strip is built from objects (DEC-113): toggles to record and play, the level, buttons to export, and the status.
    uses: ['status', 'toggle', 'button', 'level'],
    parts: [
      {name: 'score-recorder-strip', kind: 'box', role: 'The row of the recorder\'s controls, its level and its status'},
      {name: 'score-recorder-record', kind: 'box', role: 'The place of the toggle that records and stops'},
      {name: 'score-recorder-time', kind: 'text', role: 'The time recorded, while recording'},
      {name: 'score-recorder-play', kind: 'box', role: 'The place of the toggle that plays the take'},
      {name: 'score-recorder-meter', kind: 'box', role: 'The place of the input level'},
      {name: 'score-recorder-exports', kind: 'box', role: 'The group of export buttons'},
      {name: 'score-recorder-export', kind: 'box', role: 'The place of one export button'},
      {name: 'score-recorder-status', kind: 'box', role: 'The status line: announced, and shown when it is an error'},
      {name: 'score-recorder-status-text', kind: 'text', role: 'The status in words'},
    ],
    states: [{name: 'recording', selector: '[data-recording="true"]', on: 'part'}],
    // The recorder tokens it read before it was built from objects are kept (DEC-113).
    tokens: [
      {name: '--wm-recorder-accent', kind: 'color', part: 'score-recorder-record', via: ['--wm-recording'], fallback: 'light-dark(#c62828,#ef5350)'},
      {name: '--wm-recorder-accent-text', kind: 'color', part: 'score-recorder-record', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-background', kind: 'color', part: 'score-recorder-strip', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-border', kind: 'color', part: 'score-recorder-strip', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-recorder-button-border', kind: 'color', part: 'score-recorder-meter', via: [], fallback: ''},
      {name: '--wm-recorder-height', kind: 'length', part: 'score-recorder-record', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-recorder-meter-width', kind: 'length', part: 'score-recorder-meter', via: [], fallback: '90px'},
      {name: '--wm-recorder-muted', kind: 'color', part: 'score-recorder-strip', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-recorder-padding', kind: 'length', part: 'score-recorder-strip', via: [], fallback: '0'},
      {name: '--wm-recorder-radius', kind: 'length', part: 'score-recorder-strip', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-recorder-status-font', kind: 'font', part: 'score-recorder-status', via: [], fallback: '.6875rem/1 var(--wm-font-mono,ui-monospace,monospace)'},
      {name: '--wm-recorder-surface-background', kind: 'color', part: 'score-recorder-strip', via: ['--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-surface-border', kind: 'border', part: 'score-recorder-strip', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--rec-border,var(--wm-recorder-border,var(--wm-border,light-dark(#d8d8d8,#333))))'},
      {name: '--wm-recorder-surface-padding', kind: 'length', part: 'score-recorder-strip', via: ['--wm-component-padding', '--wm-recorder-padding'], fallback: '0'},
      {name: '--wm-recorder-surface-radius', kind: 'length', part: 'score-recorder-strip', via: ['--wm-component-radius', '--wm-recorder-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-recorder-text', kind: 'color', part: 'score-recorder-strip', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-recorder-track', kind: 'color', part: 'score-recorder-meter', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3,#1c1c1c)'},
      {name: '--wm-score-recorder-surface-background', kind: 'color', part: 'score-recorder-strip', via: ['--wm-recorder-surface-background', '--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-score-recorder-surface-border', kind: 'border', part: 'score-recorder-strip', via: ['--wm-recorder-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--rec-border,var(--wm-recorder-border,var(--wm-border,light-dark(#d8d8d8,#333))))'},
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
    // Its sections, parameter and macro dials and LFO are built from objects (DEC-118); the tokens it read before are kept.
    uses: ['envelope', 'eq', 'status', 'dial', 'toggle', 'tabs', 'trace'],
    parts: [
      {name: 'score-synth-panel-root', kind: 'box', role: 'The panel: its sections, the one outer frame'},
      {name: 'score-synth-panel-subpanel', kind: 'box', role: 'The sections inside a section, as for a shared envelope or LFO'},
      {name: 'score-synth-panel-section', kind: 'box', role: 'One section, such as the sound or the LFO'},
      {name: 'score-synth-panel-slot', kind: 'box', role: 'The place of what a section shows'},
      {name: 'score-synth-panel-description', kind: 'text', role: 'A section\'s explanation, for assistive technology only'},
      {name: 'score-synth-panel-dials', kind: 'box', role: 'The dials of the parameters'},
      {name: 'score-synth-panel-dial-group', kind: 'box', role: 'The dials of one group'},
      {name: 'score-synth-panel-dial-group-label', kind: 'text', role: 'The name of a group of dials'},
      {name: 'score-synth-panel-dial-items', kind: 'box', role: 'The row of a group\'s dials'},
      {name: 'score-synth-panel-dial', kind: 'box', role: 'The place of one parameter\'s dial'},
      {name: 'score-synth-panel-empty', kind: 'text', role: 'What the dials show while there is no parameter'},
      {name: 'score-synth-panel-macros', kind: 'box', role: 'The macros'},
      {name: 'score-synth-panel-macro', kind: 'box', role: 'One macro: its dial and its targets'},
      {name: 'score-synth-panel-macro-dial', kind: 'box', role: 'The place of a macro\'s dial'},
      {name: 'score-synth-panel-macro-targets', kind: 'box', role: 'The values a macro gives its targets'},
      {name: 'score-synth-panel-macro-target', kind: 'box', role: 'One target and its value'},
      {name: 'score-synth-panel-macro-target-label', kind: 'text', role: 'The name of a target'},
      {name: 'score-synth-panel-macro-target-value', kind: 'text', role: 'The value a macro gives a target'},
      {name: 'score-synth-panel-macro-empty', kind: 'text', role: 'A macro without targets, for assistive technology only'},
      {name: 'score-synth-panel-lfo', kind: 'box', role: 'The LFO'},
      {name: 'score-synth-panel-lfo-row', kind: 'box', role: 'The row of the LFO\'s toggle, shapes and dials'},
      {name: 'score-synth-panel-lfo-run', kind: 'box', role: 'The place of the toggle that runs the LFO'},
      {name: 'score-synth-panel-lfo-shapes', kind: 'box', role: 'The place of the tabs for the LFO\'s shape'},
      {name: 'score-synth-panel-lfo-rate', kind: 'box', role: 'The place of the rate dial'},
      {name: 'score-synth-panel-lfo-depth', kind: 'box', role: 'The place of the depth dial'},
      {name: 'score-synth-panel-lfo-wave', kind: 'box', role: 'The place of the trace of one cycle, its phase the cursor'},
    ],
    states: [],
    tokens: [
      {name: '--wm-synth-panel-surface-background', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-panel-surface-background', '--wm-component-background', '--wm-panel-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-synth-panel-surface-border', kind: 'border', part: 'score-synth-panel-root', via: ['--wm-panel-surface-border', '--wm-component-border', '--wm-panel-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-synth-panel-surface-padding', kind: 'length', part: 'score-synth-panel-root', via: ['--wm-panel-surface-padding', '--wm-component-padding', '--wm-panel-padding'], fallback: '0'},
      {name: '--wm-synth-panel-surface-radius', kind: 'length', part: 'score-synth-panel-root', via: ['--wm-panel-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-panel-background', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-panel-border', kind: 'border', part: 'score-synth-panel-root', via: [], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-panel-font', kind: 'font', part: 'score-synth-panel-root', via: [], fallback: '.8rem var(--wm-font-family,system-ui,sans-serif)'},
      {name: '--wm-panel-foreground', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-panel-gap', kind: 'length', part: 'score-synth-panel-root', via: [], fallback: '.7rem'},
      {name: '--wm-panel-padding', kind: 'length', part: 'score-synth-panel-root', via: [], fallback: '0'},
      {name: '--wm-panel-surface-background', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-component-background', '--wm-panel-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-panel-surface-border', kind: 'border', part: 'score-synth-panel-root', via: ['--wm-component-border', '--wm-panel-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))'},
      {name: '--wm-panel-surface-padding', kind: 'length', part: 'score-synth-panel-root', via: ['--wm-component-padding', '--wm-panel-padding'], fallback: '0'},
      {name: '--wm-panel-surface-radius', kind: 'length', part: 'score-synth-panel-root', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-parameter-fill', kind: 'color', part: 'score-synth-panel-dial', via: ['--wm-accent'], fallback: 'light-dark(#999,#888)'},
      {name: '--wm-parameter-foreground', kind: 'color', part: 'score-synth-panel-dials', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-parameter-gap', kind: 'length', part: 'score-synth-panel-dials', via: [], fallback: '.6rem'},
      {name: '--wm-parameter-group-gap', kind: 'length', part: 'score-synth-panel-dial-group', via: [], fallback: '.4rem'},
      {name: '--wm-parameter-heading', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-parameter-item-border', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-parameter-item-gap', kind: 'length', part: 'score-synth-panel-dial-items', via: [], fallback: '.5rem'},
      {name: '--wm-parameter-item-width', kind: 'length', part: 'score-synth-panel-dial', via: [], fallback: '5rem'},
      {name: '--wm-parameter-label', kind: 'color', part: 'score-synth-panel-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-parameter-modulation', kind: 'color', part: 'score-synth-panel-dial', via: ['--wm-accent'], fallback: 'light-dark(#999,#888)'},
      {name: '--wm-parameter-pointer', kind: 'color', part: 'score-synth-panel-dial', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-parameter-size', kind: 'length', part: 'score-synth-panel-dial', via: [], fallback: 'calc(1.5 * var(--wm-control-size, 2rem))'},
      {name: '--wm-parameter-surface-background', kind: 'color', part: 'score-synth-panel-dials', via: [], fallback: 'transparent'},
      {name: '--wm-parameter-surface-border', kind: 'border', part: 'score-synth-panel-dials', via: [], fallback: '0'},
      {name: '--wm-parameter-surface-padding', kind: 'length', part: 'score-synth-panel-dials', via: [], fallback: '0'},
      {name: '--wm-parameter-surface-radius', kind: 'length', part: 'score-synth-panel-dials', via: [], fallback: '0'},
      {name: '--wm-parameter-track', kind: 'color', part: 'score-synth-panel-dial', via: ['--wm-surface-muted'], fallback: 'light-dark(#dcdcdc,#333)'},
      {name: '--wm-macro-foreground', kind: 'color', part: 'score-synth-panel-macro-target-value', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-macro-label', kind: 'color', part: 'score-synth-panel-macro-target-label', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-macro-rack-gap', kind: 'length', part: 'score-synth-panel-macro', via: [], fallback: '.55rem'},
      {name: '--wm-macro-rack-surface-background', kind: 'color', part: 'score-synth-panel-macros', via: [], fallback: 'transparent'},
      {name: '--wm-macro-rack-surface-border', kind: 'border', part: 'score-synth-panel-macros', via: [], fallback: '0'},
      {name: '--wm-macro-rack-surface-padding', kind: 'length', part: 'score-synth-panel-macros', via: [], fallback: '0'},
      {name: '--wm-macro-rack-surface-radius', kind: 'length', part: 'score-synth-panel-macros', via: [], fallback: '0'},
      {name: '--wm-lfo-foreground', kind: 'color', part: 'score-synth-panel-lfo', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-lfo-head', kind: 'color', part: 'score-synth-panel-lfo-wave', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-lfo-height', kind: 'length', part: 'score-synth-panel-lfo-wave', via: [], fallback: '4rem'},
      {name: '--wm-lfo-wave', kind: 'color', part: 'score-synth-panel-lfo-wave', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-lfo-wave-background', kind: 'color', part: 'score-synth-panel-lfo-wave', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
    ],
  }),
} as const satisfies Record<string, StyleContract>;
