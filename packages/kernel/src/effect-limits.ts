// The lengths of an effect that take memory, for the native recipes and those of Tone.js.

/** A delay line of Web Audio is shorter than three minutes; here is room for a second more than the delay. */
export const LONGEST_DELAY = 179;
/** A browser computes a convolution of this many seconds in less than one, and holds it in some 250 MB. */
export const LONGEST_TAIL = 60;
