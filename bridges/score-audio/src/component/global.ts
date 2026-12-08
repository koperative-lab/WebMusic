// ============================================================================
// Type surface for the browser-only `@webmusic/bridge/component/global` IIFE
// bundle (DEC-095).
//
// The runtime target is `dist/component.global.js`, loaded as a classic
// <script> or pasted into a page. It carries the five packages and creates
// `window.WebMusicComponent`, the `@webmusic/bridge/component` and
// `@webmusic/bridge/app` APIs, so a component or an app exported from an
// editor runs with nothing installed. It registers
// no element until `defineComponentElement` is called. It is not an ESM or
// CommonJS module; this source exists so the bundle has a declaration file.
// ============================================================================

import type * as Component from '../component.js';
import type * as App from '../app.js';

declare global {
  /** APIs exposed by the classic `@webmusic/bridge/component/global` browser bundle: `/component` and, since DEC-142, `/app`. */
  var WebMusicComponent: typeof Component & typeof App;

  interface Window {
    WebMusicComponent: typeof Component & typeof App;
  }
}

export {};
