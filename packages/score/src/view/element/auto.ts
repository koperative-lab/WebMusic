// ============================================================================
// @webmusic/score/view/auto — the drop-in entry. Importing this module (or
// loading the prebuilt global bundle via a <script> tag) registers EVERY view
// element at its default tag, so the custom elements work on a page with zero
// JS wiring:
//
//   <script type="module" src="https://cdn.jsdelivr.net/npm/@webmusic/score@0.5.0/view/auto/+esm"></script>
//   <score-view type="piano-roll" src="/midi/Arabesque%20No.1.mid"></score-view>
//
// or, classic (non-module) script:
//
//   <script src="https://cdn.jsdelivr.net/npm/@webmusic/score@0.5.0/dist/view/auto.global.js"></script>
//
// `@webmusic/score/view/global` is the package-export name for that browser
// IIFE. It has no ESM/CommonJS exports; use `@webmusic/score/view/auto` for a
// module import. Need custom tags, tree-shaking, or to wire elements by hand?
// Skip this entry and import the individual `define*` functions from
// `@webmusic/score/view/element` (DEC-173).
// ============================================================================

import {defineAllScoreViewElements} from './index';

// The side effect: register every element as soon as this module is evaluated.
defineAllScoreViewElements();

// Re-export the named API too, so the same module can also be used imperatively
// (e.g. `import {defineScoreViewElement} from '@webmusic/score/view/auto'`).
export * from './index';
