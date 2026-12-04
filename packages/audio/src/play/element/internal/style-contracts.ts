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
    // Its strip is built from objects (DEC-112): a toggle to play and a slider to seek.
    uses: ['status', 'toggle', 'slider'],
    parts: [
      {name: 'audio-player-strip', kind: 'box', role: 'The strip of the play toggle, the seek slider, the clock and the loading or error mark'},
      {name: 'audio-player-play', kind: 'box', role: 'The place of the play toggle'},
      {name: 'audio-player-seek', kind: 'box', role: 'The place of the seek slider'},
      {name: 'audio-player-time', kind: 'text', role: 'The clock'},
      {name: 'audio-player-elapsed', kind: 'text', role: 'The time played'},
      {name: 'audio-player-total', kind: 'text', role: 'The length of the clip, after the time played'},
      {name: 'audio-player-status', kind: 'box', role: 'The place of the loading or error mark, at the end of the transport bar'},
    ],
    states: [],
    // The transport tokens the strip read before it was built from objects are kept as fallbacks (DEC-112).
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
      {name: '--wm-transport-track', kind: 'color', part: 'audio-player-strip', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3,#1c1c1c)'},
      {name: '--wm-transport-fill', kind: 'color', part: 'audio-player-strip', via: ['--wm-accent'], fallback: 'light-dark(#999,#777)'},
      {name: '--wm-transport-thumb', kind: 'color', part: 'audio-player-strip', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)'},
      {name: '--wm-transport-radius', kind: 'length', part: 'audio-player-strip', via: ['--wm-control-radius'], fallback: '0'},
      {name: '--wm-transport-button-background', kind: 'color', part: 'audio-player-play', via: ['--wm-accent'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-button-foreground', kind: 'color', part: 'audio-player-play', via: ['--wm-accent-foreground'], fallback: 'light-dark(#fff,#111)'},
      {name: '--wm-transport-border', kind: 'color', part: 'audio-player-play', via: ['--wm-border'], fallback: 'light-dark(#111,#eee)'},
      {name: '--wm-transport-handle-size', kind: 'length', part: 'audio-player-seek', via: [], fallback: '0.9rem'},
      {name: '--wm-transport-time-padding', kind: 'length', part: 'audio-player-time', via: [], fallback: '.6rem'},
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
} as const satisfies Record<string, StyleContract>;
