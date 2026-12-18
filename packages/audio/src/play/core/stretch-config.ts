export const stretchDefinition = {id: 'webmusic.audio.stretch', version: '10'};

/** Pitch is measured in equal-tempered semitones, independent of transport rate. */
export function pitchRatio(semitones: number): number {
  if (!Number.isFinite(semitones) || Math.abs(semitones) > 24) {
    throw new RangeError('Pitch must be finite and within -24 to 24 semitones.');
  }
  return 2 ** (semitones / 12);
}

export function formantRatio(semitones: number): number {
  if (!Number.isFinite(semitones) || Math.abs(semitones) > 12) {
    throw new RangeError('Formant offset must be finite and within -12 to 12 semitones.');
  }
  return 2 ** (semitones / 12);
}

export function validatePreservesFormants(value: boolean): boolean {
  if (typeof value !== 'boolean') throw new TypeError('preservesFormants must be a boolean.');
  return value;
}
