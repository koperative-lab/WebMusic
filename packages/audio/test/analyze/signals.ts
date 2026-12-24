// ============================================================================
// Synthetic test signals: sine, click-train, white noise, silence, arpeggio.
// Used across the analyze tests so every assertion is over a known input.
// ============================================================================

/** Deterministic mulberry32 PRNG so noise-based failures are reproducible. */
export function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A pure sine wave. */
export function sine(freq: number, seconds: number, sampleRate = 44100, amplitude = 1): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const w = (2 * Math.PI * freq) / sampleRate;
  for (let i = 0; i < n; i++) out[i] = amplitude * Math.sin(w * i);
  return out;
}

/** Digital silence. */
export function silence(seconds: number, sampleRate = 44100): Float32Array {
  return new Float32Array(Math.round(seconds * sampleRate));
}

/** White noise in [-amplitude, amplitude]. */
export function whiteNoise(seconds: number, sampleRate = 44100, amplitude = 1, seed = 1): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const rand = rng(seed);
  for (let i = 0; i < n; i++) out[i] = (rand() * 2 - 1) * amplitude;
  return out;
}

/** Noise that loses level toward the high frequencies, as wind, rumble and tape do: white noise through one pole. */
export function darkNoise(seconds: number, sampleRate = 44100, amplitude = 1, seed = 1): Float32Array {
  const out = whiteNoise(seconds, sampleRate, 0.1 * amplitude, seed);
  for (let i = 1; i < out.length; i++) out[i]! += 0.995 * out[i - 1]!;
  return out;
}

/** Short noises at random moments, four a second: many attacks and no beat. */
export function knocks(seconds: number, sampleRate = 44100, seed = 1): Float32Array {
  const next = rng(seed), out = new Float32Array(Math.round(seconds * sampleRate)), length = Math.round(0.07 * sampleRate);
  for (let count = 0; count < 4 * seconds; count++) {
    const at = Math.floor(next() * (out.length - length));
    for (let i = 0; i < length; i++) out[at + i]! += (next() - 0.5) * Math.exp(-i / (0.011 * sampleRate));
  }
  return out;
}

/** Sounds that begin on the first sample, each a second long: held, struck, and one sample alone. */
export function openings(sampleRate: number): Record<string, Float32Array> {
  const noise = whiteNoise(1, sampleRate, 0.4), since = (index: number) => index / sampleRate;
  return {
    'a tone': sine(440, 1, sampleRate, 0.4),
    'a low tone': sine(82.4, 1, sampleRate, 0.4),
    'a tone from its peak': Float32Array.from({length: sampleRate}, (_, i) => 0.4 * Math.cos(2 * Math.PI * 440 * since(i))),
    'a drum': Float32Array.from({length: sampleRate}, (_, i) => 0.8 * Math.exp(-since(i) / 0.007) * Math.cos(2 * Math.PI * 1000 * since(i))),
    noise,
    'a burst of noise': noise.map((value, i) => value * Math.exp(-since(i) / 0.009)),
    'one sample': Float32Array.from({length: sampleRate}, (_, i) => i ? 0 : 0.9),
  };
}

/** Struck chords, half a second each, with a few harmonics. */
export function struckChords(chords: readonly (readonly number[])[], seconds: number, sampleRate = 44100): Float32Array {
  return Float32Array.from({length: Math.round(seconds * sampleRate)}, (_, i) => {
    const step = Math.floor(i / sampleRate / 0.5);
    const at = i / sampleRate - step * 0.5;
    let sum = 0;
    for (const midi of chords[step % chords.length]!) {
      for (let harmonic = 1; harmonic <= 5; harmonic++) {
        sum += Math.sin(2 * Math.PI * midiToHz(midi) * harmonic * at) / harmonic ** 1.4 * Math.exp(-at * (1.5 + harmonic * 0.8));
      }
    }
    return 0.12 * sum;
  });
}

/**
 * A click train at a given BPM: short decaying impulses spaced one beat apart.
 * The default 120 BPM = a click every 0.5 s.
 */
export function clickTrain(bpm: number, seconds: number, sampleRate = 44100): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const beatSamples = Math.round((60 / bpm) * sampleRate);
  const clickLen = Math.round(0.005 * sampleRate); // 5 ms exponential click
  for (let start = 0; start < n; start += beatSamples) {
    for (let i = 0; i < clickLen && start + i < n; i++) {
      out[start + i] = Math.exp(-i / (clickLen / 4)) * (1 - (2 * i) / clickLen);
    }
  }
  return out;
}

/** Equal-temperament frequency of a MIDI note. */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * A C-major arpeggio (C-E-G-C) of sustained sine tones, one tone per quarter of
 * the duration. Strongly biases the chromagram toward C major.
 */
export function cMajorArpeggio(seconds: number, sampleRate = 44100): Float32Array {
  // C4=60, E4=64, G4=67, C5=72.
  const midis = [60, 64, 67, 72];
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const per = Math.floor(n / midis.length);
  for (let k = 0; k < midis.length; k++) {
    const w = (2 * Math.PI * midiToHz(midis[k])) / sampleRate;
    const start = k * per;
    const end = k === midis.length - 1 ? n : start + per;
    for (let i = start; i < end; i++) out[i] = 0.8 * Math.sin(w * (i - start));
  }
  return out;
}
