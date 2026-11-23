// ============================================================================
// Type surface for the browser-only `@webmusic/bridge/component/global` IIFE
// bundle (DEC-095).
//
// The runtime target is `dist/component.global.js`, loaded as a classic
// <script> or pasted into a page. It carries the five packages and creates
// `window.WebMusicComponent`, the `@webmusic/bridge/component` API, so a
// component exported from an editor runs with nothing installed. It registers
// no element until `defineComponentElement` is called. It is not an ESM or
// CommonJS module; this source exists so the bundle has a declaration file.
// ============================================================================

import type * as Component from '../component.js';

declare global {
  /** APIs exposed by the classic `@webmusic/bridge/component/global` browser bundle. */
  var WebMusicComponent: typeof Component;

  interface Window {
    WebMusicComponent: typeof Component;
  }
}

export {};
