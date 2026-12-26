/** Resource limits applied while parsing untrusted ABC input. */
export interface ABCParseLimits {
  /** Maximum UTF-8 source size accepted by the parser. */
  maxInputBytes: number;
  /** Maximum number of notes, rests, bar lines and voices accepted from the source. */
  maxTokens: number;
  /** Maximum number of measures of the score, and of each voice. */
  maxMeasures: number;
  /** Maximum duration of one note/rest in quarter notes. */
  maxDurationQuarters: number;
}

/** Optional overrides for {@link DEFAULT_ABC_PARSE_LIMITS}. */
export type ABCParseOptions = Partial<ABCParseLimits>;

/**
 * Conservative defaults for browser-side parsing of untrusted ABC files.
 * Consumers importing unusually large, trusted scores can raise these limits
 * explicitly through {@link parseABC} or `loadScore({abc: ...})`.
 */
export const DEFAULT_ABC_PARSE_LIMITS: Readonly<ABCParseLimits> = Object.freeze({
  maxInputBytes: 1_000_000,
  maxTokens: 100_000,
  maxMeasures: 4_096,
  maxDurationQuarters: 256,
});

/** Thrown when ABC parsing stops before allocating excessive work or memory. */
export class ABCParseLimitError extends Error {
  readonly code = 'abc-parse-limit';

  constructor(message: string) {
    super(message);
    this.name = 'ABCParseLimitError';
  }
}

/** Resolve and validate optional ABC resource-limit overrides. */
export function resolveABCParseLimits(options: ABCParseOptions = {}): ABCParseLimits {
  return {
    maxInputBytes: resolvePositiveIntegerLimit(
      'maxInputBytes',
      options.maxInputBytes,
      DEFAULT_ABC_PARSE_LIMITS.maxInputBytes,
    ),
    maxTokens: resolvePositiveIntegerLimit('maxTokens', options.maxTokens, DEFAULT_ABC_PARSE_LIMITS.maxTokens),
    maxMeasures: resolvePositiveIntegerLimit('maxMeasures', options.maxMeasures, DEFAULT_ABC_PARSE_LIMITS.maxMeasures),
    maxDurationQuarters: resolvePositiveNumberLimit(
      'maxDurationQuarters',
      options.maxDurationQuarters,
      DEFAULT_ABC_PARSE_LIMITS.maxDurationQuarters,
    ),
  };
}

/** Assert a byte count before decoding a binary ABC payload into a string. */
export function assertABCInputByteLength(byteLength: number, limits: ABCParseLimits): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
    throw new TypeError('ABC input byte length must be a non-negative safe integer');
  }
  if (byteLength > limits.maxInputBytes) {
    throw new ABCParseLimitError(
      `ABC resource limit exceeded: input is ${byteLength.toLocaleString()} bytes (maxInputBytes is ${limits.maxInputBytes.toLocaleString()})`,
    );
  }
}

function resolvePositiveIntegerLimit(name: keyof ABCParseLimits, value: number | undefined, fallback: number): number {
  if (value == null) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`ABC parse option ${name} must be a positive safe integer`);
  }
  return value;
}

function resolvePositiveNumberLimit(name: keyof ABCParseLimits, value: number | undefined, fallback: number): number {
  if (value == null) return fallback;
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`ABC parse option ${name} must be a positive finite number`);
  }
  return value;
}

/** Count UTF-8 bytes without allocating a second large buffer; stop after limit. */
export function utf8ByteLengthAtMost(value: string, limit: number): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
    if (bytes > limit) return bytes;
  }
  return bytes;
}
