import type {IntervalPitchMode} from '../core';
import {defineOnce} from './base';
import {AnalysisDisplayElement, DISPLAY_ATTRIBUTES, pickWord} from './internal/display/display-element';
import {createIntervalDisplay, INTERVAL_DISPLAY_TYPES, type IntervalDisplayType} from '../render/interval-displays';
import {createIntervalSource} from '../render/sources';
import type {AnalysisDisplay} from '../render/types';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** The spelled intervals of a score as it plays, drawn as `type` chooses (DEC-113). */
export class IntervalAnalysisElement extends AnalysisDisplayElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-interval'];
  static get observedAttributes(): string[] {
    return [...DISPLAY_ATTRIBUTES, 'part', 'voice', 'kind', 'pitch-mode'];
  }

  protected readonly displayTag = 'score-interval';
  protected readonly displayTypes: readonly string[] = INTERVAL_DISPLAY_TYPES;

  /** The intervals every display of this Element reads, from its attributes (DEC-173). */
  readonly #source = createIntervalSource(() => ({
    kind: this.kind,
    pitchMode: this.pitchMode,
    part: this.getAttribute('part') || undefined,
    voice: this.getAttribute('voice') || undefined,
  }), (message) => this.warn(message));

  /** Melodic moves within a voice (default), harmonic pairs that sound together, or both. */
  get kind(): 'melodic' | 'harmonic' | 'both' {
    return pickWord(this.getAttribute('kind'), ['melodic', 'harmonic', 'both'] as const, 'kind', (message) => this.warn(message)) ?? 'melodic';
  }
  set kind(value: 'melodic' | 'harmonic' | 'both') { this.setAttribute('kind', value); }

  /** Written notation or concert pitch. */
  get pitchMode(): IntervalPitchMode {
    return pickWord(this.getAttribute('pitch-mode'), ['written', 'sounding'] as const, 'pitch-mode', (message) => this.warn(message)) ?? 'written';
  }
  set pitchMode(value: IntervalPitchMode) { this.setAttribute('pitch-mode', value); }

  protected override upgradedProperties(): string[] { return ['kind', 'pitchMode']; }

  protected createDisplay(type: string): AnalysisDisplay {
    return createIntervalDisplay(type as IntervalDisplayType, this.#source);
  }
}

/** Register <score-interval>; idempotent and SSR-safe. */
export function defineIntervalAnalysisElement(tag = 'score-interval'): void {
  defineOnce(tag, IntervalAnalysisElement);
}
