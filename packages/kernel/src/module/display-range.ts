import type {ParamDescriptor} from './parameter';

/** @internal Cut the range a control sweeps to what the parameter can be. */
export function fitDisplayRange(descriptor: ParamDescriptor): ParamDescriptor {
  const display = descriptor.displayRange;
  if (!display) return descriptor;
  if (!Number.isFinite(display.min) || !Number.isFinite(display.max) || display.min > display.max) {
    throw new RangeError('A suggested parameter displayRange must be finite and ordered.');
  }
  // A recipe's UI sweep may exceed this context's native limits, notably a
  // filter frequency in a low-sample-rate offline context. Legal writes remain
  // unchanged; an incompatible suggestion is omitted rather than inverted.
  const min = Math.max(descriptor.range.min, display.min);
  const max = Math.min(descriptor.range.max, display.max);
  return {...descriptor, displayRange: min <= max ? {min, max} : undefined};
}
