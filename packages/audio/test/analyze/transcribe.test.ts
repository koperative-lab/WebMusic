import {describe, expect, it, vi} from 'vitest';
import {AudioClip, BeatGrid} from '../../src/core';
import {transcribe} from '../../src/analyze/api/transcribe';

/** The samples the engine was given last. */
const heard = vi.hoisted((): {samples: Float32Array} => ({samples: new Float32Array(0)}));

vi.mock('@spotify/basic-pitch', () => ({
  BasicPitch: class {
    async evaluateModel(
      samples: Float32Array,
      onChunk: (frames: number[][], onsets: number[][], contours: number[][]) => void,
    ): Promise<void> {
      heard.samples = samples;
      onChunk([], [], []);
    }
  },
  outputToNotesPoly: () => [
    {startTimeSeconds: 0.48, endTimeSeconds: 0.87, pitchMidi: 60, amplitude: 0.8},
  ],
  addPitchBendsToNoteEvents: (_contours: unknown, notes: unknown[]) => notes,
  noteFramesToTime: (notes: unknown[]) => notes,
}));
vi.mock('@magenta/music', () => ({
  OnsetsAndFrames: class {
    async initialize(): Promise<void> {}
    async transcribeFromAudioBuffer(buffer: {getChannelData(): Float32Array}): Promise<{notes: unknown[]}> {
      heard.samples = buffer.getChannelData();
      return {notes: []};
    }
  },
}));
vi.mock('@tensorflow/tfjs', () => ({}));

const samples = new Float32Array(44_100);

function clip(beatGrid?: BeatGrid): AudioClip {
  return new AudioClip({sampleRate: 22_050, channelData: [samples], beatGrid});
}

describe('transcribe beat-grid tempo', () => {
  it('uses an explicitly supplied grid for both quantization and reported BPM', async () => {
    const suppliedGrid = BeatGrid.fromTempo(90, 2);
    const result = await transcribe(clip(BeatGrid.fromTempo(120, 2)), {
      beatGrid: suppliedGrid,
    });

    expect(result.bpm).toBe(90);
    expect(result.notes[0].startSeconds).toBeCloseTo(0.5);
    expect(result.notes[0].endSeconds).toBeCloseTo(5 / 6);
  });

  it('falls back to the clip grid, then to 120 BPM', async () => {
    const withGrid = await transcribe(clip(BeatGrid.fromTempo(100, 2)));
    const withoutGrid = await transcribe(clip());

    expect(withGrid.bpm).toBe(100);
    expect(withoutGrid.bpm).toBe(120);
  });

  it('reports the supplied grid tempo even with quantization disabled', async () => {
    const result = await transcribe(clip(), {
      beatGrid: BeatGrid.fromTempo(75, 2),
      quantize: false,
    });

    expect(result.bpm).toBe(75);
    expect(result.notes[0].startSeconds).toBe(0.48);
  });
});

describe('transcribe input', () => {
  it.each(['basic-pitch', 'magenta-oaf'] as const)('gives %s silence in place of a sample no recording can hold', async (engine) => {
    const left = Float32Array.from({length: 4_096}, (_, index) => Math.sin(index / 9) / 2);
    const right = left.map((value) => value / 3);
    const samplesOf = async (channelData: Float32Array[]) => {
      await transcribe(new AudioClip({sampleRate: 44_100, channelData}), {engine});
      return heard.samples;
    };
    const holes = [left.slice(), right.slice()] as const;
    holes[0][100] = holes[1][2_000] = 0;
    const broken = [left.slice(), right.slice()] as const;
    broken[0][100] = NaN;
    broken[1][2_000] = Infinity;

    expect(await samplesOf([...broken])).toEqual(await samplesOf([...holes]));
    expect(broken[0][100]).toBeNaN();
  });
});
