// Browser transport drivers (DEC-165): scroll, pointer, orientation and any
// value mapped onto a player's transport. Kernel owns them — they are not
// Score's — and this entry carries them for Score's players, as Audio's
// `@webmusic/audio/play/drivers` carries them for Audio's.
export {
  bindOrientation,
  bindPointer,
  bindScroll,
  bindValue,
  type OrientationDriverOptions,
  type PlaybackTransport,
  type PointerDriverOptions,
  type ScrollDriverOptions,
  type ValueDriverOptions,
} from '@webmusic/kernel/drivers';
