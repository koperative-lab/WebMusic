// ============================================================================
// @webmusic/audio/analyze/auto — the drop-in entry. Importing this module (or loading
// the prebuilt global bundle via a <script> tag) registers EVERY analyze element
// at its default tag, so you can use the custom elements on a page with zero JS
// wiring:
//
//   <script type="module" src="https://cdn.jsdelivr.net/npm/@webmusic/audio/analyze/auto"></script>
//   <audio-spectrum input="#deck"></audio-spectrum>
//
// or, classic (non-module) script:
//
//   <script src="https://cdn.jsdelivr.net/npm/@webmusic/audio/analyze/global"></script>
//
// Need custom tags, tree-shaking, or to wire elements by hand? Skip this entry
// and import the individual `define*` functions from `@webmusic/audio/analyze/element`.
// ============================================================================

import {configureAnalysisWorkerScriptUrl} from '../headless/worker-client';
import {AudioMeterElement as LocalAudioMeterElement, defineAllAudioAnalyzeElements} from './index';

// The side effect: register all elements as soon as this module is evaluated.
const currentScript = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
configureAnalysisWorkerScriptUrl(currentScript?.src);
defineAllAudioAnalyzeElements();

// The View bundle may already own this shared tag. Its registered constructor
// is also the imperative constructor exposed by the Analyze global.
export const AudioMeterElement: typeof LocalAudioMeterElement =
  (typeof customElements !== 'undefined' && customElements.get('audio-meter') as typeof LocalAudioMeterElement | undefined) || LocalAudioMeterElement;
export type AudioMeterElement = LocalAudioMeterElement;

// Re-export the named API too, so the same module can also be used imperatively.
export * from './index';
