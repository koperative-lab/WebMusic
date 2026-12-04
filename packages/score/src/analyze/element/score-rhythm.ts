import {inspectScoreRhythm} from '../core';
import {defineOnce} from './base';
import {AnalysisDisplayElement, DISPLAY_ATTRIBUTES} from './internal/display/display-element';
import {createRhythmDisplay, RHYTHM_DISPLAY_TYPES, RhythmTimeline, type RhythmDisplayType} from './internal/display/rhythm-displays';
import {parseBeatGroups} from './internal/display/settings';
import type {AnalysisDisplay, DisplayState} from './internal/display/types';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** Where the written attacks of a score fall against its beats, drawn as `type` chooses (DEC-113). */
export class RhythmAnalysisElement extends AnalysisDisplayElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-rhythm'];
  static get observedAttributes(): string[] {
    return [...DISPLAY_ATTRIBUTES, 'part', 'beat-groups', 'subdivision'];
  }

  protected readonly displayTag = 'score-rhythm';
  protected readonly displayTypes: readonly string[] = RHYTHM_DISPLAY_TYPES;

  #timeline?: {revision: number; value?: RhythmTimeline};

  /** Equal divisions drawn inside each beat: 1 to 4, default 2. */
  get subdivision(): 1 | 2 | 3 | 4 {
    const raw = this.getAttribute('subdivision');
    if (raw === null) return 2;
    const value = Number(raw);
    if (value === 1 || value === 2 || value === 3 || value === 4) return value;
    this.warn(`subdivision="${raw}" must be 1, 2, 3 or 4 — using 2.`);
    return 2;
  }
  set subdivision(value: 1 | 2 | 3 | 4) { this.setAttribute('subdivision', String(value)); }

  protected override upgradedProperties(): string[] { return ['subdivision']; }

  protected createDisplay(type: string): AnalysisDisplay {
    return createRhythmDisplay(type as RhythmDisplayType, {
      timeline: (state: DisplayState) => {
        if (!state.score) return undefined;
        if (this.#timeline?.revision !== state.revision) {
          try {
            this.#timeline = {revision: state.revision, value: new RhythmTimeline(inspectScoreRhythm(state.score, {
              beatUnit: 'meter', beatGroups: parseBeatGroups(this.getAttribute('beat-groups')),
              subdivision: this.subdivision, partId: this.getAttribute('part') || undefined}))};
          } catch (error) {
            this.warn(error instanceof Error ? error.message : String(error));
            this.#timeline = {revision: state.revision};
          }
        }
        return this.#timeline!.value;
      },
    });
  }
}

/** Register <score-rhythm>; idempotent and SSR-safe. */
export function defineRhythmAnalysisElement(tag = 'score-rhythm'): void {
  defineOnce(tag, RhythmAnalysisElement);
}
