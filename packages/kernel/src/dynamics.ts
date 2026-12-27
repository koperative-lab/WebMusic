// @webmusic/kernel/dynamics
//
// What answers to how loud a sound is: a compressor, a limiter and a noise
// gate. Each is a building block.

export {
  Compressor, Limiter, NoiseGate,
  type CompressorBlock, type CompressorOptions, type LimiterBlock, type LimiterOptions, type NoiseGateOptions,
} from './block/dynamics';
