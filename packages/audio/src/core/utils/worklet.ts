import {ProcessorUnavailableError} from '@webmusic/kernel/processor';

/** Load a processor that this package carries as text into a context. Its Blob URL lasts only that long. */
export async function loadWorklet(context: BaseAudioContext, name: string, text: string) {
  if (!context.audioWorklet?.addModule || typeof AudioWorkletNode === 'undefined') throw new ProcessorUnavailableError();
  const url = URL.createObjectURL(new Blob([text], {type: 'text/javascript'}));
  try { await context.audioWorklet.addModule(url); }
  catch (error) {
    // Chromium and Firefox call a refused module an AbortError, as if the
    // caller had cancelled, and Chromium does not even log the refusal.
    const reason = (error instanceof Error ? error.message : String(error)).trim().replace(/\.?$/, '.');
    throw new ProcessorUnavailableError(`The ${name} processor did not load from its Blob URL: ${reason} ` +
      "The page's Content-Security-Policy must allow blob: in script-src.", {cause: error});
  } finally { URL.revokeObjectURL(url); }
}
