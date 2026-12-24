// Whether an estimate was found. An estimator always has a likeliest answer;
// its confidence tells how far that is from chance. One rule for what the
// messages of a job, the summary and the estimators that build on others say.

/** @internal Whether a key or bars were found. A confidence a message would call 0 is that of the fallback: C major, a bar from the first beat. */
export function isFound(confidence: number): boolean {
  return Math.round(confidence * 100) > 0;
}

/** @internal Whether a tempo is that of a beat. Any sound with attacks has a likeliest one: below 0.3 chance can have made it (`detectTempo`). */
export function hasBeat(confidence: number): boolean {
  return confidence >= 0.3;
}
