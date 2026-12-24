// ============================================================================
// Decode-worker entry. Exports nothing; when evaluated inside a Web Worker
// (classic or module) it registers a message handler that answers
// `DecodeRequest`s with `DecodeResponse`s, transferring the channel buffers
// back zero-copy. Importing this file outside a worker (Node, SSR, main thread)
// is a harmless no-op.
//
// Use `createDecoderWorker()` from `/io/worker-client` to resolve the shipped
// worker asset, or pass it a host-created Worker/factory. A package specifier
// passed to `new URL(specifier, import.meta.url)` resolves as a relative URL,
// not through the package export map.
// ============================================================================

import {dedicatedWorkerScope, postAnswer} from '@webmusic/kernel/worker';
import {handleDecodeRequest, transferablesOf, type DecodeRequest, type DecodeResponse} from './worker-protocol';

const scope = dedicatedWorkerScope();
if (scope) {
  scope.addEventListener('message', (event) => {
    void handleDecodeRequest(event.data as DecodeRequest).then((response) => {
      postAnswer(scope, () => ({message: response, transfer: transferablesOf(response)}), ({message}): DecodeResponse => ({id: response.id, ok: false, error: message}));
    });
  });
}

export {};
