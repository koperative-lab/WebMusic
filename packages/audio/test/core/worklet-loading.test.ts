import {afterEach, describe, expect, it, vi} from 'vitest';
import {createTempoNode} from '../../src/analyze/headless/tempo-node';
import {prepareStretchProcessor} from '../../src/play/headless/engines/stretch-preparation';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the processors this package carries', () => {
  // Both are loaded from a Blob URL, which a Content-Security-Policy without `blob:` refuses. Chromium and Firefox call
  // that an AbortError, the name of a start the page itself has cancelled.
  it.each([['tempo', createTempoNode], ['stretch', prepareStretchProcessor]])(
    'names the %s processor when the page refuses its Blob URL', async (name, prepare) => {
      class Node { constructor(readonly context: unknown, readonly processor: string) {} }
      vi.stubGlobal('AudioWorkletNode', Node);
      const refused = new DOMException('The operation was aborted. ', 'AbortError');
      const addModule = vi.fn<(url: string) => Promise<void>>().mockRejectedValueOnce(refused).mockResolvedValue(undefined);
      const revoked = vi.spyOn(URL, 'revokeObjectURL');
      const context = {audioWorklet: {addModule}} as unknown as AudioContext;
      const start = prepare(context);
      await expect(start).rejects.toMatchObject({
        name: 'ProcessorUnavailableError', code: 'kernel-processor-unavailable', cause: refused,
      });
      await expect(start).rejects.toThrow(new RegExp(`${name}.*Blob URL: The operation was aborted\\. .*Content-Security-Policy.*blob:`));
      expect(revoked).toHaveBeenCalledExactlyOnceWith(addModule.mock.calls[0][0]);
      // The policy or the network can be put right without a new context.
      await prepare(context);
      expect(addModule).toHaveBeenCalledTimes(2);
      await prepare(context);
      expect(addModule).toHaveBeenCalledTimes(2);
    });

  it.each([['tempo', createTempoNode], ['stretch', prepareStretchProcessor]])(
    'says that the context cannot host the %s processor', async (_, prepare) => {
      await expect(prepare({} as AudioContext)).rejects.toThrow('AudioWorklet is unavailable in this audio context.');
    });
});
