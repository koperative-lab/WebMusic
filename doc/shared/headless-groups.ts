/**
 * The functions Play's Headless classes are grouped by. One list serves the
 * import address (`@webmusic/<family>/play/headless/<slug>`), the section of
 * the family's Headless inventory and the navigation, and check:docs holds
 * the three equal (DEC-232). The same work has the same word in both
 * families; a family lists only the groups it fills.
 */
export interface HeadlessGroup {
  /** Last word of the import address, and the anchor of its inventory section. */
  readonly slug: string;
  /** Heading of the inventory section and of the navigation group. */
  readonly label: string;
  /** Slugs under `/<family>/headless/play/`, in reading order. */
  readonly pages: readonly string[];
}

export const HEADLESS_GROUPS: Readonly<Record<'score' | 'audio', readonly HeadlessGroup[]>> = {
  score: [
    {slug: 'player', label: 'Player', pages: ['score-player', 'interactive-player', 'metronome', 'player-controller']},
    {slug: 'instrument', label: 'Instrument', pages: ['sound']},
    {slug: 'effect', label: 'Effect', pages: ['effect']},
    {slug: 'mixer', label: 'Mixer', pages: ['rack']},
    {slug: 'modulation', label: 'Modulation', pages: []},
    {slug: 'midi', label: 'MIDI', pages: []},
    {slug: 'recorder', label: 'Recorder', pages: []},
  ],
  audio: [
    {slug: 'player', label: 'Player', pages: ['audio-player', 'audio-clip-player', 'audio-playlist', 'engines']},
    {slug: 'instrument', label: 'Instrument', pages: []},
    {slug: 'effect', label: 'Effect', pages: ['effects']},
    {slug: 'mixer', label: 'Mixer', pages: ['audio-mixer']},
    {slug: 'recorder', label: 'Recorder', pages: ['audio-recorder']},
    {slug: 'buffer', label: 'Buffer', pages: []},
  ],
};
