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
