// Typed failures of Audio's I/O (DEC-173), as Score's I/O has them: a load
// cancelled or timed out, an input over its byte limit and decoded audio over
// its size limits. Each carries a stable `code`; invalid options stay
// `TypeError` / `RangeError`, a caller's mistake rather than the input's.

/** Stable error used when an audio operation is cancelled without an Error reason. */
export class AudioLoadAbortError extends Error {
  readonly code = 'audio-load-aborted';

  constructor(message = 'Audio loading was aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

/** Thrown when a load, a fetch or a worker decode outlasts its `timeoutMs`. */
export class AudioLoadTimeoutError extends Error {
  readonly code = 'audio-load-timeout';
  readonly timeoutMs: number;

  constructor(timeoutMs: number, message = `Audio loading timed out after ${timeoutMs}ms`, cause?: unknown) {
    super(message);
    this.name = 'AudioLoadTimeoutError';
    this.timeoutMs = timeoutMs;
    // The failure the timeout interrupted, such as the aborted fetch.
    if (cause !== undefined) Object.defineProperty(this, 'cause', {value: cause, configurable: true, writable: true});
  }
}

/** Thrown before an input larger than `maxInputBytes` is read, copied or decoded. */
export class AudioInputLimitError extends Error {
  readonly code = 'audio-input-limit';

  constructor(message: string) {
    super(message);
    this.name = 'AudioInputLimitError';
  }
}

/** Thrown when decoded audio exceeds `maxChannels`, `maxDecodedFrames` or `maxDecodedBytes`. */
export class AudioDecodeLimitError extends Error {
  readonly code = 'audio-decode-limit';

  constructor(message: string) {
    super(message);
    this.name = 'AudioDecodeLimitError';
  }
}
