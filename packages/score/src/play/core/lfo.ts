// LFO waveforms. Stateless, so they are the API's (DEC-173); `LfoController`
// in Headless and `<score-synth-panel>` draw and run with them.

/** The waveforms an LFO draws. */
export type LfoShape = 'sine' | 'triangle' | 'square' | 'saw';

export const LFO_SHAPES: readonly LfoShape[] = [
  'sine',
  'triangle',
  'square',
  'saw',
];

/** LFO value in -1…1 for a phase in the conventional 0…1 cycle. */
export function lfoWave(shape: LfoShape, phase: number): number {
  switch (shape) {
    case 'triangle':
      return 4 * Math.abs(phase - 0.5) - 1;
    case 'square':
      return phase < 0.5 ? 1 : -1;
    case 'saw':
      return 2 * phase - 1;
    default:
      return Math.sin(phase * Math.PI * 2);
  }
}
