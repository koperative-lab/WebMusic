// @webmusic/audio/play/headless/buffer
//
// Named sample memory shared in one AudioContext, and the modules that hold,
// play and record it.

export {
  BufferModule,
  BufferPlayer,
  BufferRecorder,
  SharedBuffers,
  createBufferPlugins,
  sharedBuffersFor,
  type BufferModuleOptions,
  type BufferPluginOptions,
  type BufferUserOptions,
} from '../buffers';
