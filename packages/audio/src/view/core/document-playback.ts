// Whether a player's position can be read on a document. Stateless, so it is
// the API's (DEC-165), as Score's is; the views in Headless and Element read it.

import type {AudioDocumentPlaybackBinding, AudioDocumentSnapshot} from '../../core';

/** A matching document ID alone is insufficient for transport overlays or seeking. */
export function audioDocumentPlaybackCompatible(document: AudioDocumentSnapshot, binding?: AudioDocumentPlaybackBinding): boolean {
  return document.status === 'ready' && binding?.status === 'ready' && binding.documentCoordinates === true &&
    binding.applied?.documentId === document.documentId && binding.applied.documentRevision === document.documentRevision;
}
