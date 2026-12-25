import type {HeadlessSynth} from '../audio-contracts';
import type {SoundBackend, ToneInstrumentLike} from './contracts';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function isHeadlessSynth(value: unknown): value is HeadlessSynth {
  const candidate = value as Record<string, unknown>;
  return !!candidate &&
    typeof candidate.noteOn === 'function' &&
    typeof candidate.triggerAttack !== 'function';
}

/** Wrap an instrument that takes note names as a HeadlessSynth routed through the Sound bus. */
export function toneAdapter(instrument: ToneInstrumentLike): SoundBackend {
  return {
    connect: (destination) => {
      instrument.connect?.(destination);
    },
    disconnect: () => {
      instrument.disconnect?.();
    },
    noteOn: (midi, velocity, time) => {
      instrument.triggerAttack?.(midiToNoteName(midi), time, velocity / 127);
    },
    noteOff: (midi, time) => {
      instrument.triggerRelease?.(midiToNoteName(midi), time);
    },
    dispose: () => {
      instrument.dispose?.();
    },
  };
}

/** The name of the nearest key. */
export function midiToNoteName(midi: number): string {
  const key = Math.round(midi);
  return `${NOTE_NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
}
