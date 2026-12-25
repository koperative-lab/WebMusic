// ============================================================================
// SSR-safe AudioContext construction shared by both families. Only the
// constructor lookup is common; ownership, liveness validation and
// close-on-dispose semantics deliberately stay in each consumer (they differ
// by design between the score and audio families).
// ============================================================================

type GlobalWithLegacyAudio = typeof globalThis & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

/**
 * The runtime AudioContext constructor (standard, else legacy
 * `webkitAudioContext`); `undefined` when Web Audio is absent (SSR / Node).
 */
export function getAudioContextConstructor(): (typeof AudioContext) | undefined {
  const scope = globalThis as GlobalWithLegacyAudio;
  return scope.AudioContext ?? scope.webkitAudioContext;
}

/**
 * Ask a context to run, and settle once it does. A browser grants sound only
 * inside the user's press or a few seconds after it: call this in the press
 * itself, before anything is awaited. A request that was refused stays open for
 * ever, so this watches the context instead and settles when any later press
 * starts it; it rejects when the context is closed. An offline context runs by
 * its own rendering and is left alone.
 */
export function resumeAudioContext(context: BaseAudioContext): Promise<void> {
  const live = context as AudioContext;
  if (live.state === 'running' || typeof live.resume !== 'function' || 'startRendering' in live) return Promise.resolve();
  if (live.state === 'closed') return Promise.reject(new Error('The AudioContext is closed.'));
  return new Promise<void>((resolve, reject) => {
    const settle = (finish: () => void) => { live.removeEventListener?.('statechange', changed); finish(); };
    const changed = () => {
      if (live.state === 'running') settle(resolve);
      else if (live.state === 'closed') settle(() => reject(new Error('The AudioContext is closed.')));
    };
    live.addEventListener?.('statechange', changed);
    Promise.resolve(live.resume()).then(() => settle(resolve), (error: unknown) => settle(() => reject(error)));
  });
}

/**
 * Construct an AudioContext, throwing `missingMessage` when Web Audio is
 * unavailable. Calls the constructor with no argument when `options` is
 * omitted, preserving `arguments.length`-sensitive test fakes.
 */
export function createWebAudioContext(missingMessage: string, options?: AudioContextOptions): AudioContext {
  const AudioCtor = getAudioContextConstructor();
  if (!AudioCtor) throw new Error(missingMessage);
  return options === undefined ? new AudioCtor() : new AudioCtor(options);
}
