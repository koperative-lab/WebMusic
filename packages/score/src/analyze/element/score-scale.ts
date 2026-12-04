import type {IntervalPitchMode, ScaleKind} from '../core';
import {PitchTimeline, timedPitches} from '../core/display-timeline';
import {defineOnce} from './base';
import {AnalysisDisplayElement, DISPLAY_ATTRIBUTES, pickWord} from './internal/display/display-element';
import {createScaleDisplay, SCALE_DISPLAY_TYPES, scaleReference, type ScaleDisplayType, type ScaleReference} from './internal/display/scale-displays';
import type {AnalysisDisplay, DisplayState} from './internal/display/types';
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

  #timeline?: {revision: number; value?: PitchTimeline};
  #reference?: {key: string; value?: ScaleReference};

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
    return createScaleDisplay(type as ScaleDisplayType, {
      timeline: (state: DisplayState) => {
        if (!state.score) return undefined;
        if (this.#timeline?.revision !== state.revision) {
          try {
            this.#timeline = {revision: state.revision, value: new PitchTimeline(timedPitches(state.score, {
              pitchMode: this.pitchMode, partId: this.getAttribute('part') || undefined, voiceId: this.getAttribute('voice') || undefined}))};
          } catch (error) {
            this.warn(error instanceof Error ? error.message : String(error));
            this.#timeline = {revision: state.revision};
          }
        }
        return this.#timeline!.value;
      },
      reference: () => {
        const tonic = this.tonic?.trim();
        const key = `${tonic ?? ''}|${this.scale}`;
        if (this.#reference?.key !== key) {
          let value: ScaleReference | undefined;
          if (tonic) {
            try {
              value = scaleReference(tonic, this.scale);
            } catch {
              this.warn(`tonic="${tonic}" is not a pitch name without octave (C, F#, Bb) — no scale drawn.`);
            }
          }
          this.#reference = {key, value};
        }
        return this.#reference.value;
      },
    });
  }
}

/** Register <score-scale>; idempotent and SSR-safe. */
export function defineScaleAnalysisElement(tag = 'score-scale'): void {
  defineOnce(tag, ScaleAnalysisElement);
}
