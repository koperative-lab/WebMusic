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
export const AUDIO_PLAY_STYLE_CONTRACTS = {
  'audio-player': contract({
    name: 'audio-player',
    // Its strip is built from objects (DEC-115): a toggle to play, a slider to seek, and a slider or a dial for the volume (DEC-159).
    uses: ['status', 'toggle', 'slider', 'dial'],
    parts: [
      {name: 'audio-player-strip', kind: 'box', role: 'The strip of the play toggle, the seek slider, the clock, the volume control and the loading or error mark'},
      {name: 'audio-player-play', kind: 'box', role: 'The place of the play toggle'},
      {name: 'audio-player-seek', kind: 'box', role: 'The place of the seek slider'},
      {name: 'audio-player-time', kind: 'text', role: 'The clock'},
      {name: 'audio-player-elapsed', kind: 'text', role: 'The time played'},
      {name: 'audio-player-total', kind: 'text', role: 'The length of the clip, after the time played'},
      {name: 'audio-player-volume', kind: 'box', role: 'The place of the volume control, when one is shown'},
      {name: 'audio-player-status', kind: 'box', role: 'The place of the loading or error mark, at the end of the transport bar'},
    ],
    states: [],
    // The transport tokens the strip read before it was built from objects are kept as fallbacks (DEC-115).
    tokens: [
      {name: '--wm-audio-player-surface-background', kind: 'color', part: 'audio-player-strip', via: ['--wm-transport-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-player-surface-border', kind: 'border', part: 'audio-player-strip', via: ['--wm-transport-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-player-surface-padding', kind: 'length', part: 'audio-player-strip', via: ['--wm-transport-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-player-surface-radius', kind: 'length', part: 'audio-player-strip', via: ['--wm-transport-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'audio-player-strip', via: ['--wm-foreground-muted'], fallback: 'light-dark(#444,#ccc)'},
      {name: '--wm-transport-surface-background', kind: 'color', part: 'audio-player-strip', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-transport-surface-border', kind: 'border', part: 'audio-player-strip', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-transport-surface-padding', kind: 'length', part: 'audio-player-strip', via: ['--wm-component-padding'], fallback: '0'},
      {name: '--wm-transport-surface-radius', kind: 'length', part: 'audio-player-strip', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-transport-height', kind: 'length', part: 'audio-player-play', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-transport-gap', kind: 'length', part: 'audio-player-strip', via: ['--wm-control-gap'], fallback: '0'},
      {name: '--wm-transport-foreground', kind: 'color', part: 'audio-player-strip', via: ['--wm-component-foreground', '--wm-foreground-muted'], fallback: 'light-dark(#444,#ccc)'},
      {name: '--wm-transport-track', kind: 'color', part: 'audio-player-strip', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-transport-fill', kind: 'color', part: 'audio-player-strip', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-thumb', kind: 'color', part: 'audio-player-strip', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-radius', kind: 'length', part: 'audio-player-strip', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-transport-button-background', kind: 'color', part: 'audio-player-play', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-button-foreground', kind: 'color', part: 'audio-player-play', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-transport-border', kind: 'color', part: 'audio-player-play', via: ['--wm-border'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-seek-padding', kind: 'length', part: 'audio-player-seek', via: [], fallback: '.75rem'},
      {name: '--wm-transport-handle-size', kind: 'length', part: 'audio-player-seek', via: [], fallback: '12px'},
      {name: '--wm-transport-time-padding', kind: 'length', part: 'audio-player-time', via: [], fallback: '.6rem'},
      {name: '--wm-transport-volume-width', kind: 'length', part: 'audio-player-volume', via: [], fallback: '4.5rem'},
    ],
  }),
  'audio-playlist': contract({
    name: 'audio-playlist',
    // Its queue is built from objects (DEC-118): buttons for the previous and the next entry, a toggle to play, a slider to seek, a numbered list of entries, and the status.
    uses: ['status', 'button', 'toggle', 'slider', 'list'],
    parts: [
      {name: 'audio-playlist-queue', kind: 'box', role: 'The queue: its transport, its entries and its status'},
      {name: 'audio-playlist-transport', kind: 'box', role: 'The row of transport controls, shown when no player is linked'},
      {name: 'audio-playlist-previous', kind: 'box', role: 'The place of the previous button'},
      {name: 'audio-playlist-play', kind: 'box', role: 'The place of the play toggle'},
      {name: 'audio-playlist-next', kind: 'box', role: 'The place of the next button'},
      {name: 'audio-playlist-seek', kind: 'box', role: 'The place of the seek slider'},
      {name: 'audio-playlist-entries', kind: 'box', role: 'The place of the list of entries'},
      {name: 'audio-playlist-status', kind: 'box', role: 'The place of the status message'},
    ],
    states: [],
    // The playlist tokens it read before it was built from objects are kept (DEC-118).
    tokens: [
      {name: '--wm-audio-playlist-surface-background', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-playlist-surface-background', '--wm-component-background', '--wm-playlist-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-playlist-surface-border', kind: 'border', part: 'audio-playlist-queue', via: ['--wm-playlist-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-playlist-surface-padding', kind: 'length', part: 'audio-playlist-queue', via: ['--wm-playlist-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-playlist-surface-radius', kind: 'length', part: 'audio-playlist-queue', via: ['--wm-playlist-surface-radius', '--wm-component-radius', '--wm-playlist-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-component-foreground-muted', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-error', kind: 'color', part: 'audio-playlist-entries', via: ['--wm-danger'], fallback: 'light-dark(#c0392b,#ef5350)'},
      {name: '--wm-playlist-accent', kind: 'color', part: 'audio-playlist-seek', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-active', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-active-foreground', kind: 'color', part: 'audio-playlist-entries', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-playlist-background', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-playlist-border', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-playlist-error', kind: 'color', part: 'audio-playlist-entries', via: ['--wm-error', '--wm-danger'], fallback: 'light-dark(#c0392b,#ef5350)'},
      {name: '--wm-playlist-handle-size', kind: 'length', part: 'audio-playlist-seek', via: [], fallback: '12px'},
      {name: '--wm-playlist-height', kind: 'length', part: 'audio-playlist-transport', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-playlist-muted', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-component-foreground-muted', '--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-playlist-radius', kind: 'length', part: 'audio-playlist-queue', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-playlist-seek-padding', kind: 'length', part: 'audio-playlist-seek', via: [], fallback: '.75rem'},
      {name: '--wm-playlist-surface-background', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-component-background', '--wm-playlist-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-playlist-surface-border', kind: 'border', part: 'audio-playlist-queue', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-playlist-surface-padding', kind: 'length', part: 'audio-playlist-queue', via: ['--wm-component-padding'], fallback: '0'},
      {name: '--wm-playlist-surface-radius', kind: 'length', part: 'audio-playlist-queue', via: ['--wm-component-radius', '--wm-playlist-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-playlist-text', kind: 'color', part: 'audio-playlist-queue', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-thumb', kind: 'color', part: 'audio-playlist-seek', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-thumb-radius', kind: 'length', part: 'audio-playlist-seek', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-playlist-track', kind: 'color', part: 'audio-playlist-seek', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
    ],
  }),
  'audio-mixer': contract({
    name: 'audio-mixer',
    // Its desk is built from objects (DEC-117): an upright slider per strip, toggles to mute and solo, buttons for the transport, and the status.
    uses: ['status', 'slider', 'toggle', 'button'],
    parts: [
      {name: 'audio-mixer-desk', kind: 'box', role: 'The desk: its transport, its strips and its status'},
      {name: 'audio-mixer-transport', kind: 'box', role: 'The row of transport buttons'},
      {name: 'audio-mixer-play', kind: 'box', role: 'The place of the play button'},
      {name: 'audio-mixer-pause', kind: 'box', role: 'The place of the pause button'},
      {name: 'audio-mixer-stop', kind: 'box', role: 'The place of the stop button'},
      {name: 'audio-mixer-board', kind: 'box', role: 'The master strip and the channels'},
      {name: 'audio-mixer-strip', kind: 'box', role: 'Any strip'},
      {name: 'audio-mixer-master', kind: 'box', role: 'The master strip'},
      {name: 'audio-mixer-channels', kind: 'box', role: 'The row of channel strips'},
      {name: 'audio-mixer-channel', kind: 'box', role: 'One channel strip'},
      {name: 'audio-mixer-fader', kind: 'box', role: 'The place of a strip\'s slider'},
      {name: 'audio-mixer-label', kind: 'text', role: 'A strip\'s name'},
      {name: 'audio-mixer-actions', kind: 'box', role: 'The row of a channel\'s mute and solo toggles'},
      {name: 'audio-mixer-mute', kind: 'box', role: 'The place of a mute toggle'},
      {name: 'audio-mixer-solo', kind: 'box', role: 'The place of a solo toggle'},
      {name: 'audio-mixer-status', kind: 'box', role: 'The place of the status message'},
    ],
    states: [],
    // The mixer tokens it read before it was built from objects are kept (DEC-117).
    tokens: [
      {name: '--wm-audio-mixer-surface-background', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-mixer-surface-background', '--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-mixer-surface-border', kind: 'border', part: 'audio-mixer-desk', via: ['--wm-mixer-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-mixer-surface-padding', kind: 'length', part: 'audio-mixer-desk', via: ['--wm-mixer-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-mixer-surface-radius', kind: 'length', part: 'audio-mixer-desk', via: ['--wm-mixer-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-active-text', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-background', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-border', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-mixer-fader-height', kind: 'length', part: 'audio-mixer-fader', via: [], fallback: '96px'},
      {name: '--wm-mixer-fader-width', kind: 'length', part: 'audio-mixer-fader', via: [], fallback: '2rem'},
      {name: '--wm-mixer-fill', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-handle', kind: 'length', part: 'audio-mixer-fader', via: [], fallback: '12px'},
      {name: '--wm-mixer-height', kind: 'length', part: 'audio-mixer-transport', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-mixer-radius', kind: 'length', part: 'audio-mixer-desk', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-mixer-surface-background', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-mixer-surface-border', kind: 'border', part: 'audio-mixer-desk', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-mixer-surface-padding', kind: 'length', part: 'audio-mixer-desk', via: ['--wm-component-padding'], fallback: '0'},
      {name: '--wm-mixer-surface-radius', kind: 'length', part: 'audio-mixer-desk', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-mixer-text', kind: 'color', part: 'audio-mixer-desk', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-thumb', kind: 'color', part: 'audio-mixer-fader', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-mixer-track', kind: 'color', part: 'audio-mixer-fader', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-mixer-track-border', kind: 'color', part: 'audio-mixer-fader', via: [], fallback: 'transparent'},
    ],
  }),
  'audio-recorder': contract({
    name: 'audio-recorder',
    // Its strip is built from objects (DEC-116): toggles to record and play, the level, buttons to export, and the status.
    uses: ['status', 'toggle', 'button', 'level'],
    parts: [
      {name: 'audio-recorder-strip', kind: 'box', role: 'The row of the recorder\'s controls, its level and its status'},
      {name: 'audio-recorder-record', kind: 'box', role: 'The place of the toggle that records and stops'},
      {name: 'audio-recorder-time', kind: 'text', role: 'The time recorded, while recording'},
      {name: 'audio-recorder-play', kind: 'box', role: 'The place of the toggle that plays the take'},
      {name: 'audio-recorder-meter', kind: 'box', role: 'The place of the input level'},
      {name: 'audio-recorder-exports', kind: 'box', role: 'The group of export buttons'},
      {name: 'audio-recorder-export', kind: 'box', role: 'The place of one export button'},
      {name: 'audio-recorder-status', kind: 'box', role: 'The status line: announced, and shown when it is an error'},
      {name: 'audio-recorder-status-text', kind: 'text', role: 'The status in words'},
    ],
    states: [{name: 'recording', selector: '[data-recording="true"]', on: 'part'}],
    // The recorder tokens it read before it was built from objects are kept (DEC-116).
    tokens: [
      {name: '--wm-audio-recorder-surface-background', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-recorder-surface-background', '--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-recorder-surface-border', kind: 'border', part: 'audio-recorder-strip', via: ['--wm-recorder-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-recorder-surface-padding', kind: 'length', part: 'audio-recorder-strip', via: ['--wm-recorder-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-recorder-surface-radius', kind: 'length', part: 'audio-recorder-strip', via: ['--wm-recorder-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-component-foreground-muted', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-recorder-accent', kind: 'color', part: 'audio-recorder-record', via: ['--wm-recording'], fallback: 'light-dark(#c62828,#ef5350)'},
      {name: '--wm-recorder-accent-text', kind: 'color', part: 'audio-recorder-record', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-background', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-button-border', kind: 'color', part: 'audio-recorder-meter', via: [], fallback: ''},
      {name: '--wm-recorder-height', kind: 'length', part: 'audio-recorder-record', via: ['--wm-control-size'], fallback: '2rem'},
      {name: '--wm-recorder-meter-width', kind: 'length', part: 'audio-recorder-meter', via: [], fallback: '90px'},
      {name: '--wm-recorder-muted', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-component-foreground-muted', '--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-recorder-status-font', kind: 'font', part: 'audio-recorder-status', via: [], fallback: '.6875rem/1 var(--wm-font-mono,ui-monospace,monospace)'},
      {name: '--wm-recorder-surface-background', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-recorder-surface-border', kind: 'border', part: 'audio-recorder-strip', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-recorder-surface-padding', kind: 'length', part: 'audio-recorder-strip', via: ['--wm-component-padding'], fallback: '0'},
      {name: '--wm-recorder-surface-radius', kind: 'length', part: 'audio-recorder-strip', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-recorder-text', kind: 'color', part: 'audio-recorder-strip', via: ['--wm-component-foreground', '--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-recorder-track', kind: 'color', part: 'audio-recorder-meter', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3,#1c1c1c)'},
    ],
  }),
  'audio-effect': contract({
    name: 'audio-effect',
    parts: [
    ],
    states: [],
    tokens: [
    ],
  }),
  'audio-microphone': contract({
    name: 'audio-microphone',
    uses: ['toggle', 'level', 'status'],
    parts: [
      {name: 'audio-microphone-strip', kind: 'box', role: 'The frame: one row of the toggle and the level'},
      {name: 'audio-microphone-toggle', kind: 'box', role: 'The place of the toggle that opens and closes the microphone'},
      {name: 'audio-microphone-meter', kind: 'box', role: 'The cell of the level and the status'},
      {name: 'audio-microphone-level', kind: 'box', role: 'The place of the level object'},
      {name: 'audio-microphone-status', kind: 'box', role: 'The place of the opening or error mark'},
    ],
    states: [],
    tokens: [
    ],
  }),
  'audio-panel': contract({
    name: 'audio-panel',
    // Its parameters are dials of the UI Kit (DEC-124); the rack's `--wm-parameter-*` tokens stay.
    uses: ['dial'],
    parts: [
      {name: 'audio-panel-root', kind: 'box', role: 'The panel: a group of dials for the target and for each insert'},
      {name: 'audio-panel-group', kind: 'box', role: 'One group: the target, or one insert'},
      {name: 'audio-panel-group-label', kind: 'text', role: 'A group\'s name'},
      {name: 'audio-panel-items', kind: 'box', role: 'The row of a group\'s dials'},
      {name: 'audio-panel-dial', kind: 'box', role: 'The place of one parameter\'s dial'},
      {name: 'audio-panel-empty', kind: 'text', role: 'What the panel shows while there is no parameter'},
    ],
    states: [],
    tokens: [
      {name: '--wm-parameter-background', kind: 'color', part: 'audio-panel-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-parameter-border', kind: 'color', part: 'audio-panel-root', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
      {name: '--wm-parameter-fill', kind: 'color', part: 'audio-panel-dial', via: ['--wm-accent'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-parameter-foreground', kind: 'color', part: 'audio-panel-root', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-parameter-gap', kind: 'length', part: 'audio-panel-root', via: [], fallback: '.6rem'},
      {name: '--wm-parameter-group-gap', kind: 'length', part: 'audio-panel-group', via: [], fallback: '.4rem'},
      {name: '--wm-parameter-heading', kind: 'color', part: 'audio-panel-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777, #aaa)'},
      {name: '--wm-parameter-item-gap', kind: 'length', part: 'audio-panel-items', via: [], fallback: '.5rem'},
      {name: '--wm-parameter-item-width', kind: 'length', part: 'audio-panel-dial', via: [], fallback: '5rem'},
      {name: '--wm-parameter-label', kind: 'color', part: 'audio-panel-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777, #aaa)'},
      {name: '--wm-parameter-modulation', kind: 'color', part: 'audio-panel-dial', via: ['--wm-accent'], fallback: 'light-dark(#999, #888)'},
      {name: '--wm-parameter-padding', kind: 'length', part: 'audio-panel-root', via: [], fallback: '.6rem'},
      {name: '--wm-parameter-pointer', kind: 'color', part: 'audio-panel-dial', via: ['--wm-foreground'], fallback: 'light-dark(#111, #eee)'},
      {name: '--wm-parameter-radius', kind: 'length', part: 'audio-panel-root', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-parameter-size', kind: 'length', part: 'audio-panel-dial', via: [], fallback: 'calc(1.5 * var(--wm-control-size, 2rem))'},
      {name: '--wm-parameter-surface-background', kind: 'color', part: 'audio-panel-root', via: ['--wm-component-background', '--wm-parameter-background', '--wm-surface'], fallback: 'light-dark(#fff, #111)'},
      {name: '--wm-parameter-surface-border', kind: 'border', part: 'audio-panel-root', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-parameter-border,var(--wm-border,light-dark(#d8d8d8, #333)))'},
      {name: '--wm-parameter-surface-padding', kind: 'length', part: 'audio-panel-root', via: ['--wm-component-padding', '--wm-parameter-padding'], fallback: '.6rem'},
      {name: '--wm-parameter-surface-radius', kind: 'length', part: 'audio-panel-root', via: ['--wm-component-radius', '--wm-parameter-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-parameter-track', kind: 'color', part: 'audio-panel-dial', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8, #333)'},
    ],
  }),
} as const satisfies Record<string, StyleContract>;
