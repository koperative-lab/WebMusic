// ============================================================================
// Type surface for the browser-only `@webmusic/bridge/component/global` IIFE
// bundle (DEC-095).
//
// The runtime target is `dist/component.global.js`, loaded as a classic
// <script> or pasted into a page. It carries the five packages and creates
// `window.WebMusicComponent`: `@webmusic/bridge/component`,
// `@webmusic/bridge/component/element` (DEC-174) and `@webmusic/bridge/app`
// (DEC-142) together, so a component or an app exported from an editor runs
// with nothing installed. It registers no element until
// `defineComponentElement` is called. It is not an ESM or CommonJS module;
// this source exists so the bundle has a declaration file.
// ============================================================================

import type * as Component from '../component.js';
import type * as ComponentElement from './element.js';
import type * as App from '../app.js';

/** Both halves of the component runtime and the app runtime, as the bundle carries them. */
type ComponentRuntime = typeof Component & typeof ComponentElement & typeof App;

declare global {
  /** APIs exposed by the classic `@webmusic/bridge/component/global` browser bundle. */
  var WebMusicComponent: ComponentRuntime;

  interface Window {
    WebMusicComponent: ComponentRuntime;
  }
}

export {};
