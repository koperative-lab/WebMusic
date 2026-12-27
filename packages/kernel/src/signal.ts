// @webmusic/kernel/signal
//
// Arithmetic on the audio thread: a constant, and what is done to a signal on
// its way to a parameter. Each is a building block.

export {
  AbsSignal, AddSignal, ClampSignal, CompareSignal, ConstantSignal, MultiplySignal, PowerSignal, ScaleSignal, ShapeSignal, SmoothSignal,
  type AbsSignalOptions, type AddSignalOptions, type ClampSignalOptions, type CompareSignalOptions, type ConstantSignalOptions,
  type MultiplySignalOptions, type PowerSignalOptions, type ScaleSignalOptions, type ShapeSignalOptions, type SmoothSignalOptions,
} from './block/signal';
