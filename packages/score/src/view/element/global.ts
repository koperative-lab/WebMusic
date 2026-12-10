// ============================================================================
// Type surface for the browser-only `@webmusic/score/view/global` IIFE bundle.
//
// The runtime target is `dist/view/auto.global.js`, loaded as a classic
// <script>. It registers every view element and creates
// `window.WebMusicScoreView`; it is not an ESM or CommonJS module and
// intentionally has no module exports. This source exists solely so the
// published bundle has an accurate declaration file.
// ============================================================================

import type * as Elements from './index.js';

declare global {
  /** APIs exposed by the classic `@webmusic/score/view/global` browser bundle. */
  var WebMusicScoreView: typeof Elements;

  interface Window {
    WebMusicScoreView: typeof Elements;
  }
}

export {};
