/** What a compressor's parameters are known by: the least, the most and the default of each. No other native parameter has them. */
const ONCE_A_BLOCK = [[-100, 0, -24], [0, 40, 30], [1, 20, 12], [0, 1, 0.003], [0, 1, 0.25]] as const;

/**
 * How often the browser reads a native parameter. Firefox does not say (its
 * `AudioParam` has no `automationRate`) and follows the specification's
 * defaults: every sample, and once a block for a compressor's. Undefined for
 * an object that only looks like an AudioParam, which takes no signal.
 */
export function nativeRate(param: AudioParam): 'a-rate' | 'k-rate' | undefined {
  const declared: unknown = param.automationRate;
  if (declared === 'a-rate' || declared === 'k-rate') return declared;
  if (Object.prototype.toString.call(param) !== '[object AudioParam]') return undefined;
  const {minValue, maxValue, defaultValue} = param;
  return ONCE_A_BLOCK.some(([min, max, value]) => minValue === min && maxValue === max && defaultValue === Math.fround(value)) ? 'k-rate' : 'a-rate';
}

/**
 * What a native parameter holds. It keeps 32 bits, so an end of `range` that
 * was written to it reads as a number beside the range: that end is meant.
 */
export function heldValue(param: Pick<AudioParam, 'value'>, range: Readonly<{min: number; max: number}>): number {
  const {value} = param;
  return [range.min, range.max].find(end => value === Math.fround(end)) ?? value;
}
