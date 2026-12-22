// What a script is told it lacks for a message it had no function for (DEC-190).

/** The function a script needs to take a message of this selector, in words. */
export function scriptHandlerFor(selector: string, first?: unknown): string {
  const name = selector === 'int' ? 'msg_int(n)' : selector === 'float' ? 'msg_float(x)' : selector === 'symbol' && typeof first === 'string' ? `${first}()` : selector === 'bang' ? 'bang()' : `${selector}(…)`;
  return `what its code has a function for; this one needs function ${name} or function anything(word, …)`;
}
