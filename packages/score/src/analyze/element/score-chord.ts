import type {BeatGroups, Key, ScoreChordGrouping, SpellingPreference, IntervalPitchMode} from '../core';
import {defineOnce} from './base';
import {chordMoment, ChordTimeline, HeldHistory, readHeld, type ChordReading, type ChordSource} from './internal/display/chord-model';
import {CHORD_DISPLAY_TYPES, createChordDisplay, type ChordDisplayType} from './internal/display/chord-displays';
import {AnalysisDisplayElement, DISPLAY_ATTRIBUTES, pickWord} from './internal/display/display-element';
import {parseBeatGroups, parseKey} from './internal/display/settings';
import type {AnalysisDisplay, DisplayState} from './internal/display/types';
import {SCORE_ANALYZE_STYLE_CONTRACTS} from './internal/style-contracts';

/** The chord under the playhead, or the chord of the notes held, drawn as `type` chooses (DEC-113). */
export class ChordAnalysisElement extends AnalysisDisplayElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_ANALYZE_STYLE_CONTRACTS['score-chord'];
  static get observedAttributes(): string[] {
    return [...DISPLAY_ATTRIBUTES, 'mode', 'grouping', 'beat-groups', 'spelling', 'key', 'pitch-mode', 'stability-ms'];
  }

  protected readonly displayTag = 'score-chord';
  protected readonly displayTypes: readonly string[] = CHORD_DISPLAY_TYPES;

  #timeline?: {revision: number; value?: ChordTimeline; error?: string};
  #held?: {key: string; value: ChordReading};
  #history = new HeldHistory();
  #changeTimer?: ReturnType<typeof setTimeout>;
  #lastEmitted?: string;

  /** Score inspection or the currently held notes; changes never command playback. */
  get mode(): 'score' | 'live' { return this.getAttribute('mode') === 'live' ? 'live' : 'score'; }
  set mode(value: 'score' | 'live') { this.setAttribute('mode', value); }

  /** Collect score pitches within one metrical beat, or inspect exact simultaneous spans. */
  get grouping(): ScoreChordGrouping { return this.getAttribute('grouping') === 'simultaneous' ? 'simultaneous' : 'beat'; }
  set grouping(value: ScoreChordGrouping) { this.setAttribute('grouping', value); }

  /** Local key reference, e.g. `C major` or `A minor`; it adds Roman degrees and is never inferred. */
  get key(): string | undefined { return this.getAttribute('key') ?? undefined; }
  set key(value: string | undefined) {
    if (value === undefined) this.removeAttribute('key');
    else this.setAttribute('key', value);
  }

  /** How held MIDI notes are spelled; a score keeps its own spelling. */
  get spelling(): SpellingPreference {
    return pickWord(this.getAttribute('spelling'), ['auto', 'sharp', 'flat'] as const, 'spelling', (message) => this.warn(message)) ?? 'auto';
  }
  set spelling(value: SpellingPreference) { this.setAttribute('spelling', value); }

  /** Written notation or concert pitch in score mode. */
  get pitchMode(): IntervalPitchMode {
    return pickWord(this.getAttribute('pitch-mode'), ['written', 'sounding'] as const, 'pitch-mode', (message) => this.warn(message)) ?? 'written';
  }
  set pitchMode(value: IntervalPitchMode) { this.setAttribute('pitch-mode', value); }

  /** Delay for a new held chord before `webscore:chordchange`, in milliseconds. */
  get stabilityMs(): number {
    const raw = this.getAttribute('stability-ms');
    if (raw === null) return 80;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0 && value <= 1000) return value;
    this.warn(`stability-ms="${raw}" must be 0 to 1000 ms — using 80.`);
    return 80;
  }
  set stabilityMs(value: number) { this.setAttribute('stability-ms', String(value)); }

  /** The chord named now: under the playhead, or of the notes held. Absent for a rest or an unnamed set. */
  get chord(): string | undefined {
    const state = this.stateAt(this.ownerDocument?.defaultView?.performance?.now?.() ?? Date.now());
    return chordMoment(this.#source(), state, new HeldHistory()).current?.chord?.symbol;
  }

  protected override get readsHeldNotes(): boolean { return this.mode === 'live'; }

  protected override upgradedProperties(): string[] {
    return ['mode', 'grouping', 'key', 'spelling', 'pitchMode', 'stabilityMs'];
  }

  protected createDisplay(type: string): AnalysisDisplay {
    return createChordDisplay(type as ChordDisplayType, this.#source());
  }

  override attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || previous === next) return;
    if (name === 'mode') {
      if (next !== null && next !== 'score' && next !== 'live') this.warn(`mode="${next}" must be score or live — using score.`);
      this.#history.clear();
      this.#clearChange();
      this.#lastEmitted = undefined;
      this.reload();
      return;
    }
    if (name === 'stability-ms') {
      this.#scheduleChange();
      return;
    }
    super.attributeChangedCallback(name, previous, next);
    if (name === 'key' || name === 'spelling') this.#scheduleChange();
  }

  override disconnectedCallback(): void {
    this.#clearChange();
    super.disconnectedCallback();
  }

  protected override heldNotesChanged(): void {
    this.#scheduleChange();
  }

  /**
   * Following a score, the chord under the playhead is announced as it changes, as a held one is in live mode:
   * a box's `chord` outlet and an app's page hear the music's chords as it plays (DEC-144).
   */
  protected override painted(state: DisplayState): void {
    if (this.mode !== 'score' || !state.score) return;
    const chord = chordMoment(this.#source(), state, new HeldHistory()).current?.chord?.symbol;
    if (chord === this.#lastEmitted) return;
    this.#lastEmitted = chord;
    this.dispatchEvent(new CustomEvent('webscore:chordchange', {detail: {chord, midis: [...state.sounding]}, bubbles: true, composed: true}));
  }

  protected override playerReset(): void {
    this.#history.clear();
    this.#clearChange();
    this.#lastEmitted = undefined;
  }

  #keyReference(): Key | undefined {
    const raw = this.getAttribute('key');
    const key = parseKey(raw);
    if (raw && !key) this.warn(`key="${raw}" must name a tonic and major or minor mode — no key assumed.`);
    return key;
  }

  /** The chord source every display of this Element reads, memoised on the state's revision. */
  #source(): ChordSource {
    const live = () => this.mode === 'live';
    const key = () => this.#keyReference();
    return {
      get live() { return live(); },
      get key() { return key(); },
      timeline: (state: DisplayState): ChordTimeline | undefined => {
        if (!state.score) return undefined;
        const cached = this.#timeline;
        if (cached?.revision === state.revision) return cached.value;
        try {
          const value = new ChordTimeline(state.score, {grouping: this.grouping, beatGroups: this.#beatGroups(),
            key: this.#keyReference(), pitchMode: this.pitchMode, spelling: this.spelling});
          this.#timeline = {revision: state.revision, value};
          return value;
        } catch (error) {
          this.warn(error instanceof Error ? error.message : String(error));
          this.#timeline = {revision: state.revision};
          return undefined;
        }
      },
      held: (state: DisplayState): ChordReading => {
        const key = this.#keyReference();
        const signature = `${state.sounding.join(',')}|${key ? `${key.tonic} ${key.mode}` : ''}|${this.spelling}`;
        if (this.#held?.key !== signature) this.#held = {key: signature, value: readHeld(state.sounding, key, this.spelling)};
        return this.#held.value;
      },
    };
  }

  #beatGroups(): BeatGroups | undefined {
    return parseBeatGroups(this.getAttribute('beat-groups'));
  }

  #clearChange(): void {
    if (this.#changeTimer !== undefined) clearTimeout(this.#changeTimer);
    this.#changeTimer = undefined;
  }

  /** In live mode, announce a named held chord once it has held still for `stability-ms`. */
  #scheduleChange(): void {
    if (this.mode !== 'live') return;
    this.#clearChange();
    const chord = this.chord;
    if (!chord) {
      this.#lastEmitted = undefined;
      return;
    }
    if (chord === this.#lastEmitted) return;
    const midis = [...this.stateAt(0).sounding];
    const publish = (): void => {
      this.#changeTimer = undefined;
      if (!this.isConnected || this.chord !== chord) return;
      this.#lastEmitted = chord;
      this.dispatchEvent(new CustomEvent('webscore:chordchange', {detail: {chord, midis}, bubbles: true, composed: true}));
    };
    const delay = this.stabilityMs;
    if (delay === 0) publish();
    else this.#changeTimer = setTimeout(publish, delay);
  }
}

/** Register <score-chord>. Idempotent, SSR-safe. */
export function defineChordAnalysisElement(tag = 'score-chord'): void {
  defineOnce(tag, ChordAnalysisElement);
}
