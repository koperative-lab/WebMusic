// @webmusic/kernel/channel
//
// Levels and routes: a gain, a panner and a cross fade, the strip of a mixer
// with its sends, and the bus where several sounds meet. Each is a building block.

export {
  Bus, Channel, CrossFade, Gain, Panner,
  type BusOptions, type ChannelStripOptions, type ChannelSend, type ChannelSendOptions, type CrossFadeBlock, type CrossFadeOptions,
  type GainBlock, type GainOptions, type PannerBlock, type PannerOptions,
} from './block/channel';
