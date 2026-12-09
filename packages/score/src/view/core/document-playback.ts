// Whether a player's position can be read on a document. Stateless, so it is
// the API's (DEC-165); the score view and its editing session in Headless
// read it.

import type {ScoreDocumentSnapshot, ScorePlaybackSnapshot} from '../../core';

/** A matching document ID alone is insufficient for transport overlays or seeking. */
export function scoreDocumentPlaybackCompatible(document: ScoreDocumentSnapshot, playback?: ScorePlaybackSnapshot): boolean {
  return document.status === 'ready' && playback?.readiness === 'ready' &&
    playback.documentBinding?.status === 'ready' && playback.documentBinding.documentCoordinates === true &&
    playback.documentId === document.documentId && playback.documentRevision === document.documentRevision;
}
