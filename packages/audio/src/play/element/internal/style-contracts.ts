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
    uses: ['status', 'transport'],
    parts: [
      {name: 'audio-player-status', kind: 'box', role: 'The place of the loading or error mark, at the end of the transport bar'},
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-player-surface-background', kind: 'color', part: 'transport-root', via: ['--wm-transport-surface-background', '--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-player-surface-border', kind: 'border', part: 'transport-root', via: ['--wm-transport-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-player-surface-padding', kind: 'length', part: 'transport-root', via: ['--wm-transport-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-player-surface-radius', kind: 'length', part: 'transport-root', via: ['--wm-transport-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'transport-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#444,#ccc)'},
    ],
  }),
  'audio-playlist': contract({
    name: 'audio-playlist',
    uses: ['playlist'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-playlist-surface-background', kind: 'color', part: 'playlist-root', via: ['--wm-playlist-surface-background', '--wm-component-background', '--wm-playlist-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-playlist-surface-border', kind: 'border', part: 'playlist-root', via: ['--wm-playlist-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-playlist-surface-padding', kind: 'length', part: 'playlist-root', via: ['--wm-playlist-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-playlist-surface-radius', kind: 'length', part: 'playlist-root', via: ['--wm-playlist-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'playlist-root', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-component-foreground-muted', kind: 'color', part: 'playlist-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-playlist-button', kind: 'color', part: 'playlist-root', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-button-border', kind: 'color', part: 'playlist-root', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-button-text', kind: 'color', part: 'playlist-root', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-playlist-primary-background', kind: 'color', part: 'playlist-root', via: ['--wm-playlist-button', '--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-primary-border', kind: 'color', part: 'playlist-root', via: ['--wm-playlist-button-border', '--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-playlist-primary-foreground', kind: 'color', part: 'playlist-root', via: ['--wm-playlist-button-text', '--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
    ],
  }),
  'audio-mixer': contract({
    name: 'audio-mixer',
    uses: ['mixer'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-mixer-surface-background', kind: 'color', part: 'mixer-root', via: ['--wm-mixer-surface-background', '--wm-component-background', '--wm-mixer-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-mixer-surface-border', kind: 'border', part: 'mixer-root', via: ['--wm-mixer-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-mixer-surface-padding', kind: 'length', part: 'mixer-root', via: ['--wm-mixer-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-mixer-surface-radius', kind: 'length', part: 'mixer-root', via: ['--wm-mixer-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'mixer-root', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
    ],
  }),
  'audio-recorder': contract({
    name: 'audio-recorder',
    uses: ['recorder'],
    parts: [
    ],
    states: [],
    tokens: [
      {name: '--wm-audio-recorder-surface-background', kind: 'color', part: 'recorder-root', via: ['--wm-recorder-surface-background', '--wm-component-background', '--wm-recorder-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-audio-recorder-surface-border', kind: 'border', part: 'recorder-root', via: ['--wm-recorder-surface-border', '--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))'},
      {name: '--wm-audio-recorder-surface-padding', kind: 'length', part: 'recorder-root', via: ['--wm-recorder-surface-padding', '--wm-component-padding'], fallback: '0'},
      {name: '--wm-audio-recorder-surface-radius', kind: 'length', part: 'recorder-root', via: ['--wm-recorder-surface-radius', '--wm-component-radius', '--wm-control-radius'], fallback: '0'},
      {name: '--wm-component-foreground', kind: 'color', part: 'recorder-root', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-component-foreground-muted', kind: 'color', part: 'recorder-root', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-recorder-button-border', kind: 'color', part: 'recorder-root', via: ['--wm-control-border', '--wm-border'], fallback: 'light-dark(#d8d8d8,#333)'},
      {name: '--wm-recorder-muted', kind: 'color', part: 'recorder-root', via: ['--wm-component-foreground-muted', '--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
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
    uses: ['status'],
    parts: [
      {name: 'audio-microphone-strip', kind: 'box', role: 'The frame: one row of the button and the level'},
      {name: 'audio-microphone-toggle', kind: 'box', role: 'The button that opens and closes the microphone', states: ['hover', 'focus', 'pressed', 'disabled']},
      {name: 'audio-microphone-meter', kind: 'box', role: 'The cell of the level and the status'},
      {name: 'audio-microphone-track', kind: 'box', role: 'The level\'s track'},
      {name: 'audio-microphone-level', kind: 'box', role: 'The level now, as far along the track as it reaches', driven: ['width']},
      {name: 'audio-microphone-status', kind: 'box', role: 'The place of the opening or error mark'},
    ],
    states: [{name: 'hover', selector: ':hover', on: 'part'}, {name: 'focus', selector: ':focus-visible', on: 'part'}, {name: 'pressed', selector: '[aria-pressed="true"]', on: 'part'}, {name: 'disabled', selector: ':disabled', on: 'part'}],
    tokens: [
    ],
  }),
  'audio-panel': contract({
    name: 'audio-panel',
    uses: ['parameter-rack'],
    parts: [],
    states: [],
    tokens: [],
  }),
} as const satisfies Record<string, StyleContract>;
