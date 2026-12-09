import type {IntervalPitchMode, ScaleKind} from '../core';
import {defineOnce} from './base';
import {AnalysisDisplayElement, DISPLAY_ATTRIBUTES, pickWord} from './internal/display/display-element';
import {createScaleDisplay, SCALE_DISPLAY_TYPES, type ScaleDisplayType} from '../render/scale-displays';
import {createScaleSource} from '../render/sources';
import type {AnalysisDisplay} from '../render/types';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

const SCALES = ['major', 'natural-minor', 'harmonic-minor', 'melodic-minor-ascending', 'melodic-minor-descending'] as const;

/** The pitches of a score against a chosen tonic and scale, drawn as `type` chooses (DEC-113). */
export class ScaleAnalysisElement extends AnalysisDisplayElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-scale'];
  static get observedAttributes(): string[] {
    return [...DISPLAY_ATTRIBUTES, 'part', 'voice', 'tonic', 'scale', 'pitch-mode'];
  }

  protected readonly displayTag = 'score-scale';
  protected readonly displayTypes: readonly string[] = SCALE_DISPLAY_TYPES;

  /** The pitches and the reference every display of this Element reads, from its attributes (DEC-165). */
  readonly #source = createScaleSource(() => ({
    tonic: this.tonic,
    scale: this.scale,
    pitchMode: this.pitchMode,
    part: this.getAttribute('part') || undefined,
    voice: this.getAttribute('voice') || undefined,
  }), (message) => this.warn(message));

  /** The reference tonic without octave, such as `E` or `Bb`; chosen, never inferred. */
  get tonic(): string | undefined { return this.getAttribute('tonic') ?? undefined; }
  set tonic(value: string | undefined) {
    if (value === undefined) this.removeAttribute('tonic');
    else this.setAttribute('tonic', value);
  }

  /** The reference scale; defaults to major. */
  get scale(): ScaleKind {
    return pickWord(this.getAttribute('scale'), SCALES, 'scale', (message) => this.warn(message)) ?? 'major';
  }
  set scale(value: ScaleKind) { this.setAttribute('scale', value); }

  /** Written notation or concert pitch. */
  get pitchMode(): IntervalPitchMode {
    return pickWord(this.getAttribute('pitch-mode'), ['written', 'sounding'] as const, 'pitch-mode', (message) => this.warn(message)) ?? 'written';
  }
  set pitchMode(value: IntervalPitchMode) { this.setAttribute('pitch-mode', value); }

  protected override upgradedProperties(): string[] { return ['tonic', 'scale', 'pitchMode']; }

  protected createDisplay(type: string): AnalysisDisplay {
    return createScaleDisplay(type as ScaleDisplayType, this.#source);
  }
}

/** Register <score-scale>; idempotent and SSR-safe. */
export function defineScaleAnalysisElement(tag = 'score-scale'): void {
  defineOnce(tag, ScaleAnalysisElement);
}
