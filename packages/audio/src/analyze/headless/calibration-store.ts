import type {MicrophoneLatencyCalibration} from './tempo-latency';

/** Borrow a synchronous, string-valued store for a calibration profile. */
export interface CalibrationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Number of entries and the name of each, as a `Storage` has them, to also remove expired entries of other routes. */
  readonly length?: number;
  key?(index: number): string | null;
}

/** Where a microphone’s measured latency is kept, under which key and for how long. */
export interface CalibrationPersistenceOptions {
  /** Defaults to localStorage when accessible. */
  storage?: CalibrationStorage;
  /** Stable application route key. Required for unidentified devices and custom paths. */
  key?: string;
  /** Identify a digital loop by key instead of its regenerated virtual track ID. */
  virtualInput?: boolean;
  /** Maximum age of a measurement in seconds. Defaults to 30 days. */
  maxAgeSeconds?: number;
}

export interface CalibrationRoute {
  inputId: string;
  outputId: string;
  sampleRate: number;
  inputSampleRate?: number;
  channelCount?: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  inputLatencySeconds?: number;
  outputLatencySeconds?: number;
  customOutput: boolean;
}

export interface CalibrationStore {
  load(): MicrophoneLatencyCalibration | undefined;
  save(result: MicrophoneLatencyCalibration): void;
  clear(): void;
}

type Setting = boolean | CalibrationPersistenceOptions | undefined;
const VERSION = 1;
const PREFIX = 'webmusic:calibration:' + VERSION + ':';
const MAX_AGE_SECONDS = 30 * 86400;

export function validatePersistence(setting: Setting) {
  if (setting === undefined || typeof setting === 'boolean') return;
  if (!setting || typeof setting !== 'object' || Array.isArray(setting)) {
    throw new TypeError('persistCalibration expects a boolean or calibration persistence options.');
  }
  const {key, virtualInput, maxAgeSeconds, storage} = setting;
  if (key !== undefined && (typeof key !== 'string' || !key.trim())) {
    throw new TypeError('Calibration key must be a nonempty string.');
  }
  if (virtualInput !== undefined && (typeof virtualInput !== 'boolean' || (virtualInput && !key))) {
    throw new TypeError('A virtual input requires a stable calibration key.');
  }
  if (maxAgeSeconds !== undefined && (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0)) {
    throw new RangeError('Calibration maxAgeSeconds must be positive and finite.');
  }
  if (storage !== undefined && (typeof storage?.getItem !== 'function' ||
      typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function')) {
    throw new TypeError('Calibration storage requires getItem, setItem and removeItem.');
  }
}

function localStore(): CalibrationStorage | undefined {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

function identified(id: string) {
  const name = id.trim().toLowerCase();
  return name !== '' && name !== 'default' && name !== 'communications';
}

// Use a non-cryptographic FNV-1a tag to avoid serializing device IDs or
// application labels. The field order is part of the storage version.
function routeTag(route: CalibrationRoute, key?: string) {
  const encoded = JSON.stringify([
    key, route.inputId, route.outputId, route.sampleRate, route.inputSampleRate, route.channelCount,
    route.echoCancellation, route.noiseSuppression, route.autoGainControl, route.customOutput,
    route.inputLatencySeconds, route.outputLatencySeconds,
  ]);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(encoded)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

/** Validate the measured path as well as the individual fields. Copy only numeric result data. */
function checked(value: MicrophoneLatencyCalibration, fixedInput?: number, fixedOutput?: number) {
  if (!value || typeof value !== 'object') return;
  const {contextTime, roundTripSeconds, inputLatencySeconds, outputLatencySeconds, measurements, confidence} = value;
  if (![contextTime, roundTripSeconds, inputLatencySeconds, outputLatencySeconds, confidence].every(Number.isFinite) ||
      contextTime < 0 || roundTripSeconds < 0 || roundTripSeconds > .5 ||
      inputLatencySeconds < 0 || outputLatencySeconds < 0 ||
      Math.abs(inputLatencySeconds + outputLatencySeconds - roundTripSeconds) > 1e-9 ||
      (fixedInput !== undefined && fixedInput !== inputLatencySeconds) ||
      (fixedOutput !== undefined && fixedOutput !== outputLatencySeconds) ||
      !Number.isInteger(measurements) || measurements < 3 || measurements > 5 ||
      confidence <= 0 || confidence > 1) return;
  return Object.freeze({contextTime, roundTripSeconds, inputLatencySeconds, outputLatencySeconds, measurements, confidence});
}

/**
 * An entry that is whole and not too old. One dated later than now has no result yet: the computer's clock is
 * behind for a while. AudioContext times belong to individual runs: wall time alone gives the age.
 */
function read(raw: string, tag: string, route?: CalibrationRoute, maxAge?: number) {
  try {
    if (raw.length > 1024) return;
    const record = JSON.parse(raw);
    if (record?.version !== VERSION || record.route !== tag ||
        !Number.isSafeInteger(record.savedAt) || record.savedAt < 0) return;
    const age = (Date.now() - record.savedAt) / 1000;
    const result = checked(record.calibration, route?.inputLatencySeconds, route?.outputLatencySeconds);
    if (result && age < (maxAge ?? record.maxAgeSeconds)) return {result: age < 0 ? undefined : result};
  } catch { return undefined; }
}

// A device that is gone never asks for its entry again. Go by the lifetime
// each was saved with, and leave the entries of another version alone.
function sweep(storage: CalibrationStorage) {
  try {
    const names = Array.from({length: storage.length ?? 0}, (_, i) => storage.key?.(i));
    for (const name of names) {
      if (name?.startsWith(PREFIX) && !read(storage.getItem(name) ?? '', name.slice(PREFIX.length))) storage.removeItem(name);
    }
  } catch { /* What cannot be listed or removed stays unread. */ }
}

/** Each handle owns one route entry. Storage failures never interrupt capture. */
export function createCalibrationStore(setting: Setting, route: CalibrationRoute): CalibrationStore | undefined {
  if (!setting) return;
  const options = setting === true ? {} : setting;
  if (!options.key && (route.customOutput || !identified(route.inputId) || !identified(route.outputId))) return;
  const storage = options.storage ?? localStore();
  if (!storage) return;
  const tag = routeTag(options.virtualInput && route.customOutput ? {...route, inputId: ''} : route, options.key);
  const key = PREFIX + tag;
  const maxAgeSeconds = options.maxAgeSeconds ?? MAX_AGE_SECONDS;
  return {
    load() {
      sweep(storage);
      try {
        const raw = storage.getItem(key);
        if (raw === null || raw === undefined) return;
        const entry = read(raw, tag, route, maxAgeSeconds);
        if (!entry) storage.removeItem(key);
        return entry?.result;
      } catch { return undefined; }
    },
    save(value) {
      const calibration = checked(value, route.inputLatencySeconds, route.outputLatencySeconds);
      if (!calibration) return;
      try {
        storage.setItem(key, JSON.stringify({version: VERSION, route: tag, savedAt: Date.now(), maxAgeSeconds, calibration}));
      } catch { /* A denied write leaves the live measurement usable. */ }
    },
    clear() {
      try { storage.removeItem(key); }
      catch { /* The caller may still clear its in-memory result. */ }
    },
  };
}
