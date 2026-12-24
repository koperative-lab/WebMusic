import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  createCalibrationStore, validatePersistence, type CalibrationPersistenceOptions, type CalibrationRoute,
} from '../../src/analyze/headless/calibration-store';

const route: CalibrationRoute = {
  inputId: 'microphone-private-id', outputId: 'speaker-private-id', sampleRate: 48000,
  inputSampleRate: 48000, channelCount: 2, echoCancellation: false, noiseSuppression: false,
  autoGainControl: false, customOutput: false,
};
const result = {
  contextTime: 21.7, roundTripSeconds: .085, inputLatencySeconds: .05,
  outputLatencySeconds: .035, confidence: .76, measurements: 4,
};

function memory() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem(key: string) { return entries.get(key) ?? null; },
    setItem(key: string, value: string) { entries.set(key, value); },
    removeItem(key: string) { entries.delete(key); },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('route-specific latency persistence', () => {
  it('opens storage only on request and uses the same entry after a new start', () => {
    const storage = memory();
    vi.stubGlobal('localStorage', storage);
    expect(createCalibrationStore(undefined, route)).toBeUndefined();
    createCalibrationStore(true, route)!.save(result);
    const next = createCalibrationStore({}, {...route})!;
    const restored = next.load();
    expect(restored).toEqual(result);
    expect(Object.isFrozen(restored)).toBe(true);
    next.clear();
    expect(createCalibrationStore(true, route)!.load()).toBeUndefined();
  });

  it('isolates routes and settings even with a shared key and stores no raw identifiers', () => {
    const storage = memory(), key = 'studio-private-key';
    const open = (changes: Partial<CalibrationRoute>) => createCalibrationStore({storage, key}, {...route, ...changes})!;
    const labeled = {...result, label: 'sensitive label'};
    open({}).save(labeled);
    const serialized = JSON.stringify([...storage.entries]);
    for (const text of [key, route.inputId, route.outputId, 'sensitive label']) expect(serialized).not.toContain(text);
    expect(open({}).load()).toEqual(result);
    expect(createCalibrationStore({storage, key: 'other'}, route)!.load()).toBeUndefined();
    for (const change of [
      {inputId: 'other'}, {outputId: 'other'}, {sampleRate: 44100}, {inputSampleRate: 16000}, {channelCount: 1},
      {echoCancellation: true}, {noiseSuppression: true}, {autoGainControl: true}, {customOutput: true},
      {inputLatencySeconds: 0}, {outputLatencySeconds: 0}, {echoCancellation: undefined},
    ]) expect(open(change).load()).toBeUndefined();
    open({sampleRate: 44100}).save(result);
    open({}).clear();
    expect(open({sampleRate: 44100}).load()).toEqual(result);
  });

  it.each([{inputId: ''}, {outputId: ''}, {inputId: 'default'}, {outputId: 'communications'}, {customOutput: true}])(
    'requires an explicit application key for %o', changes => {
      const storage = memory(), unknown = {...route, ...changes};
      expect(createCalibrationStore({storage}, unknown)).toBeUndefined();
      createCalibrationStore({storage, key: 'loop'}, unknown)!.save(result);
      expect(createCalibrationStore({storage, key: 'loop'}, unknown)!.load()).toEqual(result);
    });

  it('expires by wall time even when the audio context restarts and waits while the clock is behind', () => {
    vi.useFakeTimers();
    const storage = memory();
    const store = createCalibrationStore({storage}, route)!;
    const start = Date.now();
    store.save(result);
    vi.setSystemTime(start + 10_000);
    expect(createCalibrationStore({storage, maxAgeSeconds: 10}, route)!.load()).toBeUndefined();
    store.save(result);
    vi.setSystemTime(start + 30 * 86400_000);
    expect(store.load()).toEqual(result);
    vi.setSystemTime(start + 30 * 86400_000 + 10_000);
    expect(store.load()).toBeUndefined();
    expect(storage.entries.size).toBe(0);
    store.save(result);
    vi.setSystemTime(start);
    expect(store.load()).toBeUndefined();
    vi.setSystemTime(start + 30 * 86400_000 + 20_000);
    expect(store.load()).toEqual(result);
  });

  it('clears away what other routes can no longer restore, each by its own lifetime', () => {
    vi.useFakeTimers();
    const storage = memory(), {entries} = storage;
    const listed = Object.defineProperty(Object.assign(storage, {key: (i: number) => [...entries.keys()][i] ?? null}),
      'length', {get: () => entries.size});
    const open = (inputId: string, maxAgeSeconds?: number) =>
      createCalibrationStore({storage: listed, maxAgeSeconds}, {...route, inputId})!;
    // Devices that are never connected again would otherwise keep their entry for good.
    open('week', 7 * 86400).save(result);
    const [[week]] = entries;
    open('hour', 3600).save(result);
    const hour = [...entries.keys()][1];
    // A start while the computer's clock is behind takes nothing away.
    const now = Date.now();
    vi.setSystemTime(now - 3600_000);
    expect(open('new', 60).load()).toBeUndefined();
    expect(open('hour', 3600).load()).toBeUndefined();
    expect([...entries.keys()]).toEqual([week, hour]);
    vi.setSystemTime(now);
    entries.set(week.slice(0, -1) + '!', '{damaged');
    const foreign = {'webmusic:calibration:2:0123': 'a later version', 'webmusic:other': '{', settings: 'keep'};
    for (const [key, value] of Object.entries(foreign)) entries.set(key, value);
    vi.advanceTimersByTime(7200_000);
    expect(open('new', 60).load()).toBeUndefined();
    expect(entries.has(hour)).toBe(false);
    expect([...entries.keys()].sort()).toEqual([week, ...Object.keys(foreign)].sort());
    expect(open('week', 7 * 86400).load()).toEqual(result);
  });

  it('rejects damaged, outdated or misplaced records and preserves unrelated entries', () => {
    const storage = memory();
    const store = createCalibrationStore({storage}, route)!;
    store.save(result);
    const [[key, serialized]] = storage.entries;
    const saved = JSON.parse(serialized);
    storage.entries.set('other', 'keep');
    for (const malformed of ['{', 'null', '[]', JSON.stringify({...saved, version: 2}),
      JSON.stringify({...saved, savedAt: 'today'}), JSON.stringify({...saved, route: 'another'})]) {
      storage.entries.set(key, malformed);
      expect(store.load()).toBeUndefined();
      expect([...storage.entries.keys()]).toEqual(['other']);
    }
    storage.entries.set(key, 'x'.repeat(5000));
    expect(store.load()).toBeUndefined();
    expect(storage.entries.has(key)).toBe(false);
    for (const change of [
      {confidence: '0.5'}, {measurements: 1}, {measurements: 3.5}, {confidence: 0}, {confidence: 1.01},
      {roundTripSeconds: .55}, {inputLatencySeconds: -.01}, {outputLatencySeconds: null},
      {outputLatencySeconds: .04}, {contextTime: -1},
    ]) {
      storage.entries.set(key, JSON.stringify({...saved, calibration: {...result, ...change}}));
      expect(store.load()).toBeUndefined();
      expect(storage.entries.has(key)).toBe(false);
    }
    expect(storage.entries.get('other')).toBe('keep');
    store.save(result);
    store.save({...result, inputLatencySeconds: NaN});
    expect(store.load()).toEqual(result);
  });

  it('enforces fixed sides even if a stored record has a valid sum', () => {
    const storage = memory();
    const store = createCalibrationStore({storage}, {...route, outputLatencySeconds: 0})!;
    store.save(result);
    expect(store.load()).toBeUndefined();
    const fixed = {...result, inputLatencySeconds: result.roundTripSeconds, outputLatencySeconds: 0};
    store.save(fixed);
    expect(store.load()).toEqual(fixed);
  });

  it('leaves the tracker usable when storage is absent, full or blocked', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(createCalibrationStore(true, route)).toBeUndefined();
    const denied = () => { throw new Error('storage denied'); };
    const blocked = vi.fn(denied);
    Object.defineProperty(globalThis, 'localStorage', {configurable: true, get: blocked});
    validatePersistence(true);
    createCalibrationStore(undefined, route);
    createCalibrationStore(true, {...route, inputId: ''});
    expect(blocked).not.toHaveBeenCalled();
    expect(createCalibrationStore(true, route)).toBeUndefined();
    expect(blocked).toHaveBeenCalledOnce();
    const storage = {getItem: denied, setItem: denied, removeItem: denied};
    const store = createCalibrationStore({storage}, route)!;
    store.save(result);
    expect(store.load()).toBeUndefined();
    store.clear();
  });

  it('validates options independently of storage availability', () => {
    for (const value of [{maxAgeSeconds: 0}, {maxAgeSeconds: -1}, {maxAgeSeconds: NaN}, {maxAgeSeconds: Infinity},
      {key: ' '}, {key: 1}, {virtualInput: true}, {virtualInput: 'yes', key: 'loop'}, {storage: {}}, [], null, 'always']) {
      expect(() => validatePersistence(value as CalibrationPersistenceOptions)).toThrow();
    }
    expect(() => validatePersistence({key: 'loop', maxAgeSeconds: 1, storage: memory()})).not.toThrow();
  });
});
