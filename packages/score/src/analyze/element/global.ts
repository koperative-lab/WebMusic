// ============================================================================
// Type surface for the browser-only `@webmusic/score/analyze/global` IIFE
// bundle.
//
// The runtime target is `dist/analyze/auto.global.js`, loaded as a classic
// <script>. It registers the four Analyze components and creates
// `window.WebMusicScoreAnalyze`; it is not an ESM or CommonJS module and
// intentionally has no module exports. This source exists solely so the
// published bundle has an accurate declaration file.
// ============================================================================

import type * as Elements from './index.js';

declare global {
  /** APIs exposed by the classic `@webmusic/score/analyze/global` browser bundle. */
  var WebMusicScoreAnalyze: typeof Elements;

  interface Window {
    WebMusicScoreAnalyze: typeof Elements;
  }
}

export {};
