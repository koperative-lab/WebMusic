// ============================================================================
// @webmusic/score/analyze/auto — the drop-in entry. Importing this module (or
// loading the prebuilt global bundle via a <script> tag) registers the four
// Analyze components at their default tags, so they work on a page with zero
// JS wiring:
//
//   <script type="module" src="https://cdn.jsdelivr.net/npm/@webmusic/score@0.5.0/analyze/auto/+esm"></script>
//   <score-chord type="wheel" src="/midi/Arabesque%20No.1.mid"></score-chord>
//
// or, classic (non-module) script:
//
//   <script src="https://cdn.jsdelivr.net/npm/@webmusic/score@0.5.0/dist/analyze/auto.global.js"></script>
//
// `@webmusic/score/analyze/global` is the package-export name for that browser
// IIFE. It has no ESM/CommonJS exports; use `@webmusic/score/analyze/auto` for
// a module import. Need custom tags or tree-shaking? Skip this entry and import
// the individual `define*` functions from `@webmusic/score/analyze/element`
// (DEC-173).
// ============================================================================

import {defineAllScoreAnalyzeElements} from './index';

// The side effect: register every element as soon as this module is evaluated.
defineAllScoreAnalyzeElements();

// Re-export the named API too, so the same module can also be used imperatively
// (e.g. `import {defineChordAnalysisElement} from '@webmusic/score/analyze/auto'`).
export * from './index';
