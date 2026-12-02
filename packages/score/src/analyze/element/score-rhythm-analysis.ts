import {AnalysisComponentElement, type AnalysisViewType} from './internal/analysis-component';
import {defineOnce} from './base';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** Inspect written attacks within explicit simple, compound or additive beat groups. */
export class RhythmAnalysisElement extends AnalysisComponentElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-rhythm-analysis'];
  static get observedAttributes(): string[] {
    return ['src', 'format', 'input', 'port', 'density', 'scheme', 'motion', 'window', 'part', 'beat-groups', 'subdivision'];
  }
  protected get analysisType(): AnalysisViewType { return 'rhythm'; }
}

/** Register <score-rhythm-analysis>; idempotent and SSR-safe. */
export function defineRhythmAnalysisElement(tag = 'score-rhythm-analysis'): void {
  defineOnce(tag, RhythmAnalysisElement);
}
