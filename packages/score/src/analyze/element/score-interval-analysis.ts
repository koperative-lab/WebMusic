import {AnalysisComponentElement, type AnalysisViewType} from './internal/analysis-component';
import {defineOnce} from './base';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** Inspect spelled relationships between explicitly identified score notes. */
export class IntervalAnalysisElement extends AnalysisComponentElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-interval-analysis'];
  static get observedAttributes(): string[] {
    return ['src', 'format', 'input', 'port', 'density', 'scheme', 'motion', 'window', 'part', 'voice', 'kind', 'pitch-mode'];
  }
  protected get analysisType(): AnalysisViewType { return 'intervals'; }
}

/** Register <score-interval-analysis>; idempotent and SSR-safe. */
export function defineIntervalAnalysisElement(tag = 'score-interval-analysis'): void {
  defineOnce(tag, IntervalAnalysisElement);
}
