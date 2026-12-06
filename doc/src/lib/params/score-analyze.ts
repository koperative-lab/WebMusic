// Complete observed-attribute catalogs for atomic Score Analyze components.
import type {ElementParamCatalog, ParamSpec, MemberSpec} from './types';
const ENTRY = '@webmusic/score/analyze/element';
const SRC = {name: 'src', kind: 'text', placeholder: 'song.mid', fallback: 'borrow input data, else await .score', note: 'Explicit score URL; overrides the score borrowed from the input player.'} as const;
const FORMAT = {name: 'format', kind: 'enum', options: ['midi', 'mxl', 'musicxml', 'abc'], fallback: 'extension, else byte detection', note: 'Parser override for an explicit source URL.'} as const;
const SPELLING = {name: 'spelling', kind: 'enum', options: ['auto', 'sharp', 'flat'], fallback: 'auto', note: 'Pitch-name spelling; automatic uses the available key context.'} as const;
const KEY = {name: 'key', kind: 'text', placeholder: 'C major', fallback: 'no key-relative degree', note: 'Explicit tonic and mode for chord interpretation; never guesses a key.'} as const;
const STABILITY = {name: 'stability-ms', kind: 'number', min: 0, max: 1000, step: 10, fallback: '80', note: 'Delay the chord-change event until a displayed name remains stable; 0 emits immediately.'} as const;
const MODE = {name: 'mode', kind: 'enum', options: ['score', 'live'], fallback: 'score', note: 'Inspect a score passage or display the player’s currently sounding chord.'} as const;
const GROUPING = {name: 'grouping', kind: 'enum', options: ['beat', 'simultaneous'], fallback: 'beat', note: 'Score mode: collect pitches within each metrical beat, or inspect only simultaneous notes. Independent of the visible window.'} as const;
const PITCH_MODE = {name: 'pitch-mode', kind: 'enum', options: ['written', 'sounding'], fallback: 'written', note: 'Use written pitches or apply each part’s declared transposition.'} as const;
const PART = {name: 'part', kind: 'text', placeholder: 'P1', fallback: 'all parts', note: 'Inspect only the part with this exact ID.'} as const;
const VOICE = {name: 'voice', kind: 'text', placeholder: '1', fallback: 'all voices', note: 'Inspect only this voice ID within the selected parts.'} as const;
const KIND = {name: 'kind', kind: 'enum', options: ['melodic', 'harmonic', 'both'], fallback: 'melodic', note: 'Consecutive notes within a voice, simultaneous notes, or both.'} as const;
const TONIC = {name: 'tonic', kind: 'text', placeholder: 'C', fallback: 'pitch classes from C, no degrees', note: 'Explicit spelled tonic, such as C, F# or Bb; never estimated.'} as const;
const SCALE = {name: 'scale', kind: 'enum', options: ['major', 'natural-minor', 'harmonic-minor', 'melodic-minor-ascending', 'melodic-minor-descending'], fallback: 'major', note: 'Textbook scale form used to spell degrees and check selected notes.'} as const;
const BEAT_GROUPS = {name: 'beat-groups', kind: 'text', placeholder: '2+3', fallback: 'conventional simple/compound grouping', note: 'Positive denominator-unit groups such as 2+3; each grouping applies to the numerator it sums to, and several groupings are separated by spaces or commas.'} as const;
const SUBDIVISION = {name: 'subdivision', kind: 'enum', options: ['1', '2', '3', '4'], fallback: '2', note: 'Equal subdivisions of each metrical beat.'} as const;
const INPUT = {name: 'input', kind: 'text', placeholder: '#my-player', fallback: 'follow the enclosing player or Rack part', note: 'Explicit input: one unique player or Rack part in the current Document or ShadowRoot; borrow its score, position and notes. Absent, containment selects the enclosing scope; an unresolved selector never falls back.'} as const;
const PORT = {name: 'port', kind: 'text', placeholder: 'source', fallback: 'follow the input element’s own playback', note: 'Follow this named source port (a webmusic.score playback source) on the input module instead of the element; with no input, on the enclosing scope’s module. Also selects the port of an explicit .inputModule (default source).'} as const;
/** The displays of each tag, the first the default (DEC-113). */
// A type switch shows above a demo once a tag has more than one drawing.
const type = (options: readonly string[], note: string): ParamSpec => ({name: 'type', kind: 'enum', ...(options.length > 1 ? {switch: true} : {}), options, fallback: options[0]!, note});
const THEME = {name: 'theme', kind: 'enum', options: ['mono', 'color'], fallback: 'mono', note: 'mono draws with the page greys; color adds a hue per pitch class, neighbours on the circle of fifths sharing a family of hues.'} as const;
/** The UI Kit's display frame, as Audio's Analyze components size it (DEC-160). */
const SIZE = {name: 'size', kind: 'enum', options: ['sm', 'md', 'lg'], fallback: 'md — height up to the 144px surface tier', note: 'Preset cap for the adaptive height: the kit surface tiers of 72, 144 or 216px; a type\'s least height wins over it. Width stays fluid.'} as const;
const WIDTH = {name: 'width', kind: 'text', placeholder: '320 or 20rem', fallback: 'fluid — fills the container', note: 'Explicit host width as a CSS length; a bare number is pixels.'} as const;
const HEIGHT = {name: 'height', kind: 'text', placeholder: '160 or 10rem', fallback: 'adaptive — follows the width at the type\'s proportions up to the size cap', note: 'Explicit frame height as a CSS length, however small; a bare number is pixels. Overrides size.'} as const;
const LABEL = (fallback: string) => ({name: 'aria-label', kind: 'text', fallback, note: 'Accessible name of the display; its current reading follows it.'}) as const;
const shell = (types: readonly string[], typeNote: string, label: string): readonly ParamSpec[] => [SRC, FORMAT, INPUT, PORT, type(types, typeNote), THEME, SIZE, WIDTH, HEIGHT, LABEL(label)];
const PROPERTIES: readonly MemberSpec[] = [
  {name: 'score', note: 'Explicit Score overrides src and borrowed input data.'},
  {name: 'inputModule', note: 'Explicit module input; follows its source port, or the one port names. null unbinds.'},
  {name: 'type', note: 'Reflects type; an unknown value reads as the default.'},
  {name: 'theme', note: 'Reflects theme.'},
  {name: 'size', note: 'Reflects size; an unknown value reads as md.'},
  {name: 'width', note: 'Reflects width as a CSS length, or undefined.'},
  {name: 'height', note: 'Reflects height as a CSS length, or undefined.'},
];
const SEEK: readonly MemberSpec[] = [
  {name: 'webscore:seek', note: '{quarters, seconds} when a display with a time axis moves the playhead; seconds are nominal.'},
  {name: 'webscore:error', note: '{operation, error} when src does not load or the canvas or a seek fails; operation is the tag.'},
];
const CHORD_CHANGE: MemberSpec = {name: 'webscore:chordchange', note: '{chord, midis} in live mode after a named held chord remains stable; silence/reset cancel it.'};

export const SCORE_ANALYZE_PARAMS: ElementParamCatalog = {
  'score-chord': {tag: 'score-chord', entry: ENTRY, params: [...shell(['name', 'track', 'wheel', 'tonnetz'], 'name: the chord as a tuner shows a note; track: chord blocks along a scrolling timeline that seeks; wheel: the circle of fifths with the key\'s region and the way here; tonnetz: the triad as a triangle on a lattice of fifths and thirds.', 'Chord name'), MODE, GROUPING, BEAT_GROUPS, SPELLING, KEY, PITCH_MODE, STABILITY], properties: [...PROPERTIES, {name: 'mode', note: 'Reflected score/live mode.'}, {name: 'grouping', note: 'Reflected score collection scope; beat by default.'}, {name: 'spelling', note: 'Reflects pitch spelling.'}, {name: 'key', note: 'Explicit tonic/mode interpretation, if assigned.'}, {name: 'pitchMode', note: 'Written or sounding score pitches.'}, {name: 'stabilityMs', note: 'Reflected live chord-change delay in milliseconds.'}, {name: 'chord', note: 'Read-only chord named now — under the playhead, or of the notes held — or undefined.'}], events: [...SEEK, CHORD_CHANGE]},
  'score-interval': {tag: 'score-interval', entry: ENTRY, params: [...shell(['clock', 'ladder', 'contour'], 'clock: the twelve pitch classes round a dial, each move a chord across it; ladder: rungs from unison to octave, moves down to the left and up to the right; contour: each voice along a timeline with its moves labelled, which seeks.', 'Interval clock'), PART, VOICE, KIND, PITCH_MODE], properties: [...PROPERTIES, {name: 'kind', note: 'Reflected interval kind.'}, {name: 'pitchMode', note: 'Written or sounding pitch comparison.'}], events: SEEK},
  'score-scale': {tag: 'score-scale', entry: ENTRY, params: [...shell(['chroma', 'necklace', 'keyscape'], 'chroma: a twelve-band pitch-class meter, the scale marked under it; necklace: twelve beads round a circle, the scale as their shape; keyscape: the key estimated for every window of the piece, short at the bottom and the whole at the apex, which seeks.', 'Pitch-class meter'), PART, VOICE, TONIC, SCALE, PITCH_MODE], properties: [...PROPERTIES, {name: 'tonic', note: 'Explicit spelled tonic or undefined.'}, {name: 'scale', note: 'Reflected textbook scale form.'}, {name: 'pitchMode', note: 'Written or sounding pitch comparison.'}], events: SEEK},
  'score-rhythm': {tag: 'score-rhythm', entry: ENTRY, params: [...shell(['necklace', 'grid', 'radar'], 'necklace: the bar as a circle, its attacks as beads joined into a shape; grid: a step sequencer\'s view of this bar and the next, a row per line, which seeks; radar: each attack by its place in the beat and the time to the next.', 'Rhythm necklace'), PART, BEAT_GROUPS, SUBDIVISION], properties: [...PROPERTIES, {name: 'subdivision', note: 'Reflected beat division.'}], events: SEEK},
};
