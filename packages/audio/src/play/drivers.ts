// Browser transport drivers (DEC-165): scroll, pointer, orientation and any
// value mapped onto a player's transport, as `@webmusic/score/play/drivers`
// offers them. Kernel owns them; this entry carries them for Audio's players —
// `AudioPlayer` satisfies `PlaybackTransport` directly.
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
