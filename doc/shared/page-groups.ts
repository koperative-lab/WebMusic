/**
 * The groups the pages of a package are listed in, once for the navigation,
 * the inventories and Play's import addresses; check:docs holds them equal
 * (DEC-232, DEC-235). Score and Audio divide Play, Analyze and View by
 * function, with the same words in Components, in Headless and as the sections
 * of the API pages (DEC-236); Kernel divides its classes and its entries by
 * concern. The order here is the reading order
 * everywhere, and a list that is left out means the form has nothing there.
 */

/** A row without a page of its own: the section of another page that explains it, by its heading. */
export interface PageSection {
  readonly label: string;
  readonly href: string;
}

/** A page by its slug in the directory of its group, or a section of another page. */
export type GroupRow = string | PageSection;

/** What a function does, as the inventories head it. One word has one meaning in both families. */
const FUNCTIONS = {
  // Play
  player: 'Player',
  instrument: 'Instrument',
  effect: 'Effect',
  mixer: 'Mixer',
  modulation: 'Modulation',
  midi: 'MIDI',
  recorder: 'Recorder',
  buffer: 'Buffer',
  // Analyze: a whole piece, then what is measured
  session: 'Session',
  level: 'Level',
  signal: 'Signal',
  harmony: 'Harmony',
  rhythm: 'Rhythm',
  // View
  viewer: 'Viewer',
  editor: 'Editor',
  timeline: 'Timeline',
  live: 'Live',
} as const;

export type FunctionSlug = keyof typeof FUNCTIONS;

/** Every function word, in the reading order of the pages. */
export const FUNCTION_WORDS: readonly string[] = Object.values(FUNCTIONS);

export interface FunctionGroup {
  /** Anchor of the inventory section; for Play's Headless also the last word of the import address. */
  readonly slug: FunctionSlug;
  /** Heading of the inventory section and of the navigation group. */
  readonly label: string;
  /** Tags under `/<family>/element/<capability>/`. */
  readonly element: readonly GroupRow[];
  /** Classes under `/<family>/headless/<capability>/`. */
  readonly headless: readonly GroupRow[];
}

export type Family = 'score' | 'audio';
export type Capability = 'play' | 'analyze' | 'view';

export const CAPABILITIES: readonly {readonly slug: Capability; readonly label: string}[] = [
  {slug: 'play', label: 'Play'},
  {slug: 'analyze', label: 'Analyze'},
  {slug: 'view', label: 'View'},
];

const fn = (slug: FunctionSlug, {element = [], headless = []}: {element?: readonly GroupRow[]; headless?: readonly GroupRow[]}): FunctionGroup =>
  ({slug, label: FUNCTIONS[slug], element, headless});
const section = (label: string, href: string): PageSection => ({label, href});

export const FUNCTION_GROUPS: Readonly<Record<Family, Readonly<Record<Capability, readonly FunctionGroup[]>>>> = {
  score: {
    play: [
      fn('player', {element: ['score-player', 'score-note-input', 'score-metronome'], headless: ['score-player', 'interactive-player', 'player-controller', 'metronome']}),
      fn('instrument', {element: ['score-synth-panel'], headless: ['sound']}),
      fn('effect', {element: ['score-effect'], headless: ['effect']}),
      fn('mixer', {element: ['score-rack-control', section('<score-rack-part>', '/score/element/play/score-rack-control/#score-rack-part')], headless: ['rack']}),
      fn('modulation', {headless: [section('Shared parameter controllers', '/score/headless/play/sound/#shared-parameter-controllers')]}),
      fn('midi', {headless: [
        section('Web MIDI input', '/score/headless/play/interactive-player/#web-midi-input'),
        section('Note sources and sinks', '/score/headless/play/score-player/#note-sources-and-sinks'),
        section('Live pitch and MPE', '/score/headless/play/score-player/#live-pitch-and-mpe'),
        section('MIDI devices, clock and MPE', '/score/api/play/#midi-devices-clock-and-mpe'),
      ]}),
      fn('recorder', {element: ['score-recorder'], headless: [section('ScoreRecorderSession', '/score/headless/play/interactive-player/#scorerecordersession')]}),
    ],
    analyze: [
      fn('session', {headless: ['analysis-session', 'analysis-follower']}),
      fn('harmony', {element: ['score-chord', 'score-interval', 'score-scale'], headless: ['live-trackers']}),
      fn('rhythm', {element: ['score-rhythm']}),
    ],
    view: [
      fn('viewer', {element: ['score-view'], headless: ['score-view']}),
      fn('editor', {element: ['score-grid', 'score-sheet'], headless: ['score-editor']}),
      fn('timeline', {headless: ['score-map-view']}),
      fn('live', {element: ['score-pitch', 'score-live'], headless: ['pitch-view']}),
    ],
  },
  audio: {
    play: [
      fn('player', {element: ['audio-player', 'audio-playlist'], headless: ['audio-player', 'audio-clip-player', 'audio-playlist', 'engines']}),
      fn('instrument', {headless: [section('Sample voices', '/audio/headless/play/engines/#sample-voices')]}),
      fn('effect', {element: ['audio-effect', 'audio-panel'], headless: ['effects']}),
      fn('mixer', {element: ['audio-mixer'], headless: ['audio-mixer']}),
      fn('recorder', {element: ['audio-recorder', 'audio-microphone'], headless: ['audio-recorder']}),
      fn('buffer', {headless: [section('Shared buffers and buffer modules', '/audio/api/play/#shared-buffers-and-buffer-modules')]}),
    ],
    analyze: [
      fn('session', {headless: ['audio-analysis-session']}),
      fn('level', {element: ['audio-meter', 'audio-level'], headless: ['audio-meter']}),
      fn('signal', {element: ['audio-spectrum', 'audio-oscilloscope'], headless: ['realtime-analyzer']}),
      fn('rhythm', {element: ['audio-transient'], headless: [
        section('Live transient cues', '/audio/headless/analyze/realtime-analyzer/#live-transient-cues'),
        section('Streaming tempo', '/audio/headless/analyze/realtime-analyzer/#streaming-tempo'),
        section('Microphone tempo', '/audio/headless/analyze/realtime-analyzer/#microphone-tempo'),
      ]}),
    ],
    view: [
      fn('viewer', {element: ['audio-view'], headless: ['view-models']}),
      fn('editor', {element: ['audio-clip'], headless: ['audio-clip-editor']}),
      fn('timeline', {headless: ['audio-timeline']}),
      fn('live', {element: ['audio-live'], headless: ['live-projection']}),
    ],
  },
};

export interface ConcernGroup {
  /** Anchor of the section in the inventory and in the package map. */
  readonly slug: string;
  readonly label: string;
  /** Classes under `/kernel/headless/`. */
  readonly headless: readonly GroupRow[];
  /** Entries under `/kernel/api/`; the root entry is the package map itself. */
  readonly api: readonly string[];
}

export const KERNEL_CONCERNS: readonly ConcernGroup[] = [
  {slug: 'time-and-playback', label: 'Time and playback',
    headless: ['transport-clock', 'session-transport', 'sequence-player'],
    api: ['transport', 'tick', 'session', 'player', 'sequence', 'drivers']},
  {slug: 'effects-and-meters', label: 'Effects and meters',
    headless: ['insert-chain', 'analyser-meter'],
    api: ['effect', 'meter']},
  {slug: 'building-blocks', label: 'Building blocks',
    headless: ['Sources', 'Signals', 'Filters', 'Envelopes', 'Dynamics', 'Channels']
      .map((label) => section(label, `/kernel/headless/#${label.toLowerCase()}`)),
    api: ['block', 'source', 'signal', 'filter', 'dynamics', 'channel', 'tone']},
  {slug: 'graphs', label: 'Graphs',
    headless: ['module-context', 'graph-module', 'param-handle', 'module-project-runtime'],
    api: ['module', 'port', 'parameter', 'modulation', 'message', 'project']},
  {slug: 'processors', label: 'Processors',
    headless: ['processor-module'],
    api: ['processor', 'processor-worklet']},
  {slug: 'pages-and-platforms', label: 'Pages and platforms',
    headless: ['web-music-element', 'event-emitter'],
    api: ['element', 'events', 'worker', 'audio-context', 'react']},
];
