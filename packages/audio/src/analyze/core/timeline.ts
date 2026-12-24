/** Frequency ranges and smoothing shared by a live window and a decoded clip. */
export interface AudioFrameOptions {
  /** 1–128 logarithmic bands, from 40 Hz to at most 16 kHz. Default 24. */
  readonly bands?: number;
  /** 1–64 [low, high] pairs in Hz. Defaults to 25–180, 180–2000, 2000–16000. */
  readonly ranges?: readonly (readonly [number, number])[];
  /** Previous weight on the normalized values, 0 (default) to less than 1. */
  readonly smoothing?: number;
  /** Samples per window, a power of two from 64 to 32768. Default 4096. */
  readonly fftSize?: number;
}

export interface AudioTimelineOptions extends AudioFrameOptions {
  /** Frames per second, 1–120. Default 20. */
  readonly fps?: number;
  readonly signal?: AbortSignal;
}

/** A compact, structured-cloneable table. Borrow its columns, clone before transferring or changing them. */
export interface AudioTimelineData {
  readonly fps: number;
  readonly duration: number;
  readonly frames: number;
  readonly columns: Readonly<Record<string, Float32Array>>;
}

export interface AudioTimeline {
  readonly data: AudioTimelineData;
  /** The frame at or immediately before this position, clamped at either end. */
  at(seconds: number): Record<string, number>;
  /** Frames with timestamps in [start, end), in time order. */
  range(start: number, end: number): Record<string, number>[];
}

/** @internal Wrap a table without copying or mutating its contents. */
export function audioTimeline(data: AudioTimelineData): AudioTimeline {
  const keys = Object.keys(data.columns);
  const frame = (index: number) => {
    const row: Record<string, number> = {seconds: index / data.fps};
    for (const key of keys) row[key] = data.columns[key][index];
    return row;
  };
  const position = (seconds: number) => {
    if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite time in seconds.');
    return Math.min(data.frames, Math.max(0, seconds * data.fps));
  };
  return {
    data,
    at: seconds => frame(Math.min(data.frames - 1, Math.floor(position(seconds) + 1e-9))),
    range(start, end) {
      const first = Math.max(0, Math.ceil(position(start) - 1e-9)), limit = position(end) - 1e-9;
      const output: Record<string, number>[] = [];
      for (let i = first; i < limit; i++) output.push(frame(i));
      return output;
    },
  };
}
