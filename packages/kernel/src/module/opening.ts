/** How many modules are being activated now. */
let activating = 0;

/** Activate a module: what it sends as it loads is sent while a project opens. */
export function whileOpening(activate: () => void): void {
  activating += 1;
  try { activate(); } finally { activating -= 1; }
}

/**
 * Whether what arrives now was sent by a module as it was activated. A value
 * sent then, as a published parameter sends its own, is one the project holds
 * and not something a person or the music did.
 */
export const sentWhileOpening = (): boolean => activating > 0;

/** How many saved values are being given to a module now. */
let giving = 0;

/** Give a module a value its project holds for one of its parameters. */
export function giveSaved(write: () => void): void {
  giving += 1;
  try { write(); } finally { giving -= 1; }
}

/**
 * Whether a parameter is being given its saved value: nobody turned it. A
 * parameter that commands something outside its module — the Session's tempo
 * or rate — leaves that alone then: the project holds it for the Session
 * itself, which may be playing already when the module is made.
 */
export const isGivenSaved = (): boolean => giving > 0;
