// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import {MediaEngine} from '../../src/play/headless/engines/media-engine';
import {browserMediaAdapterFactory} from '../../src/play/element/internal/browser-media-adapter';

/** What the browser allows at the moment: sound at all, as inside a press. */
let pressed = false;
const elements: Media[] = [];

/** An `<audio>` that loads and plays only what a test says. */
class Media extends EventTarget {
  crossOrigin = ''; preload = ''; loop = false; playbackRate = 1; preservesPitch = true;
  duration = NaN; readyState = 0; networkState = 2; paused = true; ended = false; seeking = false;
  error: {code: number; message: string} | null = null;
  onended: (() => void) | null = null;
  src = '';
  plays = 0;
  /** What has come of the file, as `[from, to]`. */
  loaded: Array<[number, number]> = [[0, Infinity]];
  get buffered() { return {length: this.loaded.length, start: (i: number) => this.loaded[i]![0], end: (i: number) => this.loaded[i]![1]}; }
  private granted = false;
  private place = 0;
  /** A place asked for before anything is known: the element begins there, also with the next file it is given. */
  private begins = 0;
  readonly moves: number[] = [];
  get currentTime() { return this.begins || this.place; }
  set currentTime(value: number) { if (this.readyState === 0) this.begins = value; else this.place = value; this.moves.push(value); }
  /** The clock goes on by itself. */
  run(to: number) { this.begins = 0; this.place = to; }
  removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  load() { Object.assign(this, {readyState: 0, error: null}); this.place = 0; }
  play(): Promise<void> {
    this.granted ||= pressed;
    if (!this.granted) return Promise.reject(Object.assign(new Error('not allowed'), {name: 'NotAllowedError'}));
    this.paused = false;
    return Promise.resolve().then(() => { if (this.paused) throw Object.assign(new Error('interrupted'), {name: 'AbortError'}); this.plays++; });
  }
  pause() { this.paused = true; }
  say(type: string, state: Partial<Media> = {}) {
    Object.assign(this, state);
    if (this.begins && this.readyState > 0) { this.place = this.begins; this.begins = 0; }
    this.dispatchEvent(new Event(type));
  }
}

const context = () => {
  const node = {connect: vi.fn(), disconnect: vi.fn()};
  /** A gain that has the value of the last command whose time has come. */
  let plan: Array<[value: number, at: number]> = [];
  const set = (value: number, at: number) => { plan = [...plan, [value, at] as [number, number]].sort((a, b) => a[1] - b[1]); };
  const gain = {
    get value() { return plan.filter(([, at]) => at <= made.currentTime).at(-1)?.[0] ?? 1; },
    cancelScheduledValues: vi.fn((from: number) => { plan = plan.filter(([, at]) => at < from); }),
    setValueAtTime: vi.fn(set), linearRampToValueAtTime: vi.fn(set),
  };
  const gate = {connect: vi.fn(), disconnect: vi.fn(), gain};
  const made = Object.assign(new EventTarget(), {currentTime: 5, state: 'running', node, gate, createMediaElementSource: vi.fn(() => node), createGain: vi.fn(() => gate)});
  return made as unknown as BaseAudioContext & {
    currentTime: number; state: string; node: typeof node; gate: typeof gate; createGain: ReturnType<typeof vi.fn>; createMediaElementSource: ReturnType<typeof vi.fn>};
};
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

beforeEach(() => {
  pressed = false;
  elements.length = 0;
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((name: string) => {
    if (name !== 'audio') return create(name);
    const media = new Media();
    elements.push(media);
    return media;
  }) as typeof document.createElement);
});
/** What tells one browser from the others. */
const browser = (mark: 'webkitShowPlaybackTargetPicker' | 'webkitAudioDecodedByteCount') => { Object.defineProperty(HTMLMediaElement.prototype, mark, {configurable: true, value: 0}); };
afterEach(() => {
  vi.restoreAllMocks();
  for (const mark of ['webkitShowPlaybackTargetPicker', 'webkitAudioDecodedByteCount']) Reflect.deleteProperty(HTMLMediaElement.prototype, mark);
});

describe('the browser adapter of a streamed clip', () => {
  it('is prepared once it can play, at once when it can already, and not after a browser stopped loading', async () => {
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!;
    let prepared = 0;
    const prepare = () => void adapter.prepare!().then(() => { prepared++; });
    prepare();
    media.say('loadedmetadata', {readyState: 1, duration: 40});
    media.say('stalled');
    await settle();
    expect(prepared).toBe(0);
    media.say('canplay', {readyState: 3});
    await settle();
    expect(prepared).toBe(1);
    prepare();
    await settle();
    expect(prepared).toBe(2);
    adapter.dispose!();
  });

  it('is prepared where the browser loads nothing before the start, not where it has only finished loading', async () => {
    vi.useFakeTimers();
    try {
      const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!;
      let prepared = 0;
      const prepare = () => void adapter.prepare!().then(() => { prepared++; });
      prepare();
      media.say('suspend', {networkState: 1});
      await vi.advanceTimersByTimeAsync(900);
      expect(prepared).toBe(0);
      media.say('canplay', {readyState: 3});
      await settle();
      expect(prepared).toBe(1);
      // Idle, and silent about what it can play.
      media.readyState = 0;
      prepare();
      await vi.advanceTimersByTimeAsync(1000);
      expect(prepared).toBe(2);
      // It loads again: that is worth waiting for.
      prepare();
      media.networkState = 2;
      await vi.advanceTimersByTimeAsync(5000);
      expect(prepared).toBe(2);
      adapter.dispose!();
      await settle();
      expect([prepared, vi.getTimerCount()]).toEqual([3, 0]);
    } finally { vi.useRealTimers(); }
  });

  it('says why a stream cannot be played, before and while it plays', async () => {
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!, onerror = vi.fn();
    adapter.onerror = onerror;
    const refused = expect(adapter.prepare!()).rejects.toThrow('The audio stream cannot be played: the browser does not know its format');
    media.say('error', {error: {code: 4, message: ''}});
    await refused;
    await expect(adapter.prepare!()).rejects.toThrow('cannot be played');
    expect(onerror).toHaveBeenCalledOnce();
    media.say('error', {error: {code: 3, message: 'broken data'}});
    expect(onerror).toHaveBeenLastCalledWith(new Error('The browser could not decode the audio stream. (broken data)'));
    // Nothing is said, and nothing waited for, once it is let go.
    media.error = null;
    const waiting = adapter.prepare!();
    adapter.dispose!();
    await waiting;
    media.say('error', {error: {code: 3, message: ''}});
    expect(onerror).toHaveBeenCalledTimes(2);
  });

  it('refuses the preparation of a stream that fails under it, also where the engine gives the adapter up at once', async () => {
    const clip = createAudioClip({sampleRate: 44_100, length: 0, numberOfChannels: 2, sourceUrl: '/a.mp3'});
    const engine = new MediaEngine(context(), clip, {adapterFactory: browserMediaAdapterFactory});
    const refused = expect(engine.prepare()).rejects.toThrow('The audio stream cannot be played: the browser does not know its format');
    elements[0]!.say('error', {error: {code: 4, message: ''}});
    await refused;
  });

  it('says it in the same words where the start is refused before the error is told', async () => {
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!;
    media.say('canplay', {readyState: 4});
    media.play = () => Promise.reject(Object.assign(new Error('The media resource was not suitable.'), {name: 'NotSupportedError'}));
    await expect(adapter.play()).rejects.toThrow('The audio stream cannot be played: the browser does not know its format');
    media.play = () => Promise.reject(Object.assign(new Error('not allowed'), {name: 'NotAllowedError'}));
    await expect(adapter.play()).rejects.toMatchObject({name: 'NotAllowedError'});
  });

  it('plays what has come of a stream whose connection breaks off, and says so where that ends', async () => {
    vi.useFakeTimers();
    try {
      const at = context(), adapter = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!, onerror = vi.fn();
      const go = async (seconds: number, moves = true) => {
        for (let ticks = Math.round(seconds * 40); ticks > 0; ticks--) {
          at.currentTime += 0.025;
          if (moves && !media.paused) media.run(media.currentTime + 0.025);
          await vi.advanceTimersByTimeAsync(25);
        }
      };
      adapter.onerror = onerror;
      pressed = true;
      // It can play what it has, which one browser says only behind the error.
      const prepared = adapter.prepare!();
      media.say('error', {readyState: 1, duration: 40, error: {code: 2, message: ''}});
      await go(0.2);
      media.say('canplay', {readyState: 3});
      await prepared;
      await adapter.play();
      await go(4);
      expect(onerror).not.toHaveBeenCalled();
      // A pause is no end, however long.
      adapter.pause();
      await go(5);
      expect([onerror.mock.calls.length, vi.getTimerCount()]).toEqual([0, 0]);
      await adapter.play();
      await go(1);
      expect([onerror.mock.calls.length, media.currentTime]).toEqual([0, expect.closeTo(5, 1)]);
      await go(0.6, false);
      expect(onerror.mock.calls).toEqual([[new Error('The audio stream broke off.')]]);
      expect(vi.getTimerCount()).toBe(0);
      // Nothing has come that it could play.
      const next = browserMediaAdapterFactory(at, '/b.mp3');
      const refused = expect(next.prepare!()).rejects.toThrow('The audio stream broke off.');
      elements.at(-1)!.say('error', {readyState: 1, error: {code: 2, message: ''}});
      await vi.advanceTimersByTimeAsync(1500);
      await refused;
      adapter.dispose!();
      next.dispose!();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    {told: 40, heard: 4.9, ends: false}, {told: Infinity, heard: 4.9, ends: false}, {told: 40, heard: 39.8, ends: true},
  ])('takes no end for one that a browser tells of a stream that broke off ($heard of $told s heard)', async ({told, heard, ends}) => {
    vi.useFakeTimers();
    try {
      const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!, onended = vi.fn(), onerror = vi.fn();
      Object.assign(adapter, {onended, onerror});
      pressed = true;
      media.say('canplay', {readyState: 4, duration: told});
      await adapter.play();
      media.say('error', {error: {code: 2, message: ''}});
      media.run(heard);
      expect(adapter.position).toBe(heard);
      // It puts its clock at the length that it was told, or makes one up.
      const length = Number.isFinite(told) ? told : heard;
      media.run(length);
      Object.assign(media, {ended: true, paused: true, duration: length});
      media.onended!();
      expect([onended.mock.calls.length, onerror.mock.calls, adapter.ended, adapter.position])
        .toEqual(ends ? [1, [], true, length] : [0, [[new Error('The audio stream broke off.')]], false, heard]);
      adapter.dispose!();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('waits only without data, and not in the moment a start takes', async () => {
    const at = context(), adapter = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!;
    pressed = true;
    expect(adapter.waiting).toBe(false);
    void adapter.play();
    media.readyState = 1;
    at.currentTime = 5.2;
    expect(adapter.waiting).toBe(false);
    at.currentTime = 5.3;
    expect(adapter.waiting).toBe(true);
    // Its data came: the clock goes.
    media.readyState = 4;
    media.run(0.1);
    expect(adapter.waiting).toBe(false);
    // The element does not say that it has run dry, but its clock stands.
    at.currentTime = 5.6;
    expect(adapter.waiting).toBe(false);
    at.currentTime = 5.7;
    expect(adapter.waiting).toBe(true);
    // A context that stands still stops the clock as well, and nothing is waited for.
    media.run(0.2);
    expect(adapter.waiting).toBe(false);
    adapter.pause();
    at.currentTime = 9;
    expect(adapter.waiting).toBe(false);
    adapter.dispose!();
  });

  it('stands where its context stops, unheard, and goes on from there with it', async () => {
    const at = context(), adapter = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!;
    const becomes = async (state: string) => { Object.assign(at, {state}); at.dispatchEvent(new Event('statechange')); await settle(); };
    const told = () => [adapter.paused, adapter.waiting, adapter.position, media.paused, media.plays];
    pressed = true;
    media.say('canplay', {readyState: 4, duration: 40});
    await adapter.play();
    media.run(2);
    await becomes('interrupted');
    expect(told()).toEqual([false, true, 2, true, 1]);
    // It sounds without another press.
    pressed = false;
    await becomes('running');
    expect(told()).toEqual([false, false, 2, false, 2]);
    // Moved meanwhile it goes on from the new place, and paused meanwhile it stays silent.
    await becomes('suspended');
    adapter.currentTime = 10;
    expect(told()).toEqual([false, true, 10, true, 2]);
    await becomes('running');
    expect(told()).toEqual([false, false, 10, false, 3]);
    await becomes('suspended');
    adapter.pause();
    await becomes('running');
    expect(told()).toEqual([true, false, 10, true, 3]);
    // Told to play while its context stands it begins with it.
    await becomes('suspended');
    void adapter.play();
    expect(told()).toEqual([false, true, 10, true, 3]);
    await becomes('running');
    expect(told()).toEqual([false, false, 10, false, 4]);
    // A closed one never goes on.
    await becomes('suspended');
    await becomes('closed');
    expect(told()).toEqual([true, false, 10, true, 4]);
    await becomes('running');
    await adapter.play();
    await becomes('suspended');
    adapter.dispose!();
    await becomes('running');
    expect([media.paused, media.plays]).toEqual([true, 5]);
  });

  it('is granted its sound in the press also where its context does not run yet', async () => {
    const at = context(), adapter = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!;
    media.say('canplay', {readyState: 4, duration: 40});
    Object.assign(at, {state: 'suspended'});
    pressed = true;
    void adapter.play();
    pressed = false;
    await settle();
    expect([media.paused, media.plays, adapter.waiting]).toEqual([true, 0, true]);
    Object.assign(at, {state: 'running'});
    at.dispatchEvent(new Event('statechange'));
    await settle();
    expect([media.paused, media.plays, adapter.waiting]).toEqual([false, 1, false]);
    adapter.dispose!();
  });

  it('tells the place that is heard where the clock of the element is ahead of it', () => {
    browser('webkitAudioDecodedByteCount');
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!;
    pressed = true;
    media.say('canplay', {readyState: 4, duration: 40});
    adapter.currentTime = 20;
    void adapter.play();
    media.run(20.01);
    expect(adapter.position).toBe(20);
    media.run(23);
    expect(adapter.position).toBeCloseTo(22.978, 6);
    adapter.playbackRate = 2;
    expect(adapter.position).toBeCloseTo(22.956, 6);
    adapter.playbackRate = 1;
    // It stands where it was heard last and goes on from there: the element is not moved for it.
    adapter.pause();
    expect(adapter.position).toBeCloseTo(22.978, 6);
    void adapter.play();
    expect(adapter.position).toBeCloseTo(22.978, 6);
    media.run(23.5);
    expect([adapter.position, media.moves]).toEqual([expect.closeTo(23.478, 6), [20]]);
    // Its own loop brings it before the place it was started at.
    media.run(0.01);
    expect(adapter.position).toBe(0);
    media.run(3);
    expect(adapter.position).toBeCloseTo(2.978, 6);
    // Its end is its end.
    media.run(40);
    media.pause();
    expect(adapter.position).toBe(40);
    adapter.dispose!();
  });

  it.each([['Chromium', 'webkitAudioDecodedByteCount', [0.05, 0.05, 0, 0.05, 0.05]], ['Firefox', undefined, [0.05, 0.05, 0, 0.05, 0.05]],
    ['WebKit', 'webkitShowPlaybackTargetPicker', [0.25, 0.25, 0.25, 0.25, 0.25]]] as const)('is late in %s after a start and a move, and after a pause only where its data are thrown away', (_, mark, late) => {
    if (mark) browser(mark);
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!, told = [adapter.latency];
    pressed = true;
    media.say('canplay', {readyState: 4, duration: 40});
    void adapter.play();
    media.run(3);
    told.push(adapter.latency);
    adapter.pause();
    told.push(adapter.latency);
    adapter.currentTime = 20;
    told.push(adapter.latency);
    // Taken back before anything was heard from there, it has nothing at hand either.
    void adapter.play();
    adapter.pause();
    told.push(adapter.latency);
    expect(told).toEqual(late);
    adapter.dispose!();
  });

  it('tells the place that is heard where the clock of the element jumps and falls behind', () => {
    browser('webkitShowPlaybackTargetPicker');
    const at = context(), adapter = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!;
    pressed = true;
    adapter.currentTime = 20;
    void adapter.play();
    media.readyState = 4;
    expect([adapter.position, adapter.latency]).toEqual([20, 0.25]);
    // The clock begins to move before anything is heard, stops while the sound catches up, and is behind it from then on.
    at.currentTime = 5.1;
    media.run(20.01);
    expect(adapter.position).toBe(20);
    at.currentTime = 5.4;
    media.run(20.37);
    expect(adapter.position).toBeCloseTo(20.12);
    at.currentTime = 5.7;
    expect([adapter.waiting, adapter.position]).toEqual([false, expect.closeTo(20.42, 5)]);
    at.currentTime = 7;
    media.run(21.625);
    expect(adapter.position).toBeCloseTo(21.72);
    // A pause keeps what was heard, and the next start begins there.
    adapter.pause();
    at.currentTime = 9;
    expect(adapter.position).toBeCloseTo(21.72);
    void adapter.play();
    expect(media.currentTime).toBeCloseTo(21.72);
    adapter.dispose!();
  });

  // Seconds, on the clock of the context: the last look at a clock that stands, the look that finds it further on, and where it is then.
  it.each([['stood while the stream was heard', 6.4, 6.425, 21.3], ['stood only a moment for that', 5.3, 5.325, 20.12], ['was not looked at while the page was busy', 5.05, 14, 28.7]])(
    'tells the place that is heard at once where the clock of WebKit %s', (_, stood, found, clock) => {
      browser('webkitShowPlaybackTargetPicker');
      const at = context(), adapter = browserMediaAdapterFactory(at, '/a.wav'), media = elements[0]!;
      pressed = true;
      media.say('canplay', {readyState: 4, duration: 40});
      adapter.currentTime = 20;
      void adapter.play();
      media.seeking = true;
      for (let time = 5; time < stood; time += 0.025) { at.currentTime = time; expect(adapter.position).toBe(20); }
      at.currentTime = found;
      media.say('seeked', {seeking: false});
      media.run(clock);
      expect([adapter.position, adapter.waiting]).toEqual([expect.closeTo(clock + 0.095, 5), false]);
      at.currentTime = found + 0.3;
      media.run(clock + 0.3);
      expect(adapter.position).toBeCloseTo(clock + 0.395, 5);
      adapter.dispose!();
    });

  it('puts a stream of WebKit back where it was told to begin when it ran on in a pause, once for each start', () => {
    browser('webkitShowPlaybackTargetPicker');
    const at = context(), adapter = browserMediaAdapterFactory(at, '/a.wav'), media = elements[0]!;
    pressed = true;
    media.say('canplay', {readyState: 4, duration: 40});
    adapter.currentTime = 20;
    void adapter.play();
    adapter.pause();
    // The page stands still for nine seconds, and the element tells only behind the next start how far it is.
    at.currentTime = 14;
    void adapter.play();
    media.run(29);
    expect([adapter.position, media.currentTime, media.moves]).toEqual([20, 20, [20, 20]]);
    at.currentTime = 14.1;
    media.run(20.05);
    at.currentTime = 15;
    media.run(20.7);
    expect(adapter.position).toBeCloseTo(20.795, 5);
    // One that goes on doing so is left there.
    adapter.currentTime = 3;
    media.run(12);
    expect(adapter.position).toBe(3);
    media.run(12.1);
    expect([adapter.position, media.moves]).toEqual([expect.closeTo(12.195, 5), [20, 20, 3, 3]]);
    adapter.dispose!();
  });

  it('is silent in WebKit once it is paused, whose graph sounds on, and heard again with the next start', async () => {
    pressed = true;
    browser('webkitShowPlaybackTargetPicker');
    const ctx = context(), out = {} as AudioNode, adapter = browserMediaAdapterFactory(ctx, '/a.mp3'), media = elements[0]!;
    adapter.connect(out);
    expect(ctx.node.connect.mock.calls).toEqual([[ctx.gate]]);
    expect(ctx.gate.connect.mock.calls).toEqual([[out]]);
    media.say('canplay', {readyState: 3, duration: 40});
    // Neither the grant nor a wait closes it.
    adapter.unlock!();
    await adapter.play();
    expect(ctx.gate.gain.value).toBe(1);
    adapter.pause();
    // Without a click, and at once.
    expect(ctx.gate.gain.linearRampToValueAtTime.mock.calls).toEqual([[0, 5.01]]);
    ctx.currentTime = 5.1;
    expect(ctx.gate.gain.value).toBe(0);
    adapter.currentTime = 3;
    expect(ctx.gate.gain.value).toBe(0);
    await adapter.play();
    ctx.currentTime = 5.5;
    expect(ctx.gate.gain.value).toBe(1);
    // Its context stops and goes on: the graph holds an old sound then as well.
    for (const again of [false, true]) {
      ctx.state = 'suspended';
      ctx.dispatchEvent(new Event('statechange'));
      if (again) { adapter.pause(); await adapter.play(); }
      ctx.state = 'running';
      ctx.dispatchEvent(new Event('statechange'));
      ctx.currentTime += 0.05;
      expect([media.paused, ctx.gate.gain.value]).toEqual([false, 0]);
      ctx.currentTime += 0.5;
      expect([media.paused, ctx.gate.gain.value]).toEqual([false, 1]);
    }
    adapter.disconnect!();
    expect(ctx.gate.disconnect).toHaveBeenCalledOnce();
    adapter.dispose!();
  });

  describe('a start after a pause in WebKit, whose graph first lets out what it still holds', () => {
    beforeEach(() => { vi.useFakeTimers(); pressed = true; browser('webkitShowPlaybackTargetPicker'); });
    afterEach(() => { vi.useRealTimers(); });
    type Told = {rate?: number; step?: number; state?: Partial<Media>; during?: (media: Media, seconds: number, adapter: ReturnType<typeof browserMediaAdapterFactory>) => void};
    /** Plays, stops and plays from 3 s; tells after how many seconds the gate opens. Meanwhile the element is as `during` says, and the timers run every `step` ms or never. */
    const opens = async ({rate = 1, step = 5, state = {}, during}: Told = {}) => {
      elements.length = 0;
      const ctx = context(), adapter = browserMediaAdapterFactory(ctx, '/a.mp3'), media = elements[0]!;
      adapter.connect({} as AudioNode);
      media.say('canplay', {readyState: 3, duration: 40});
      adapter.playbackRate = rate;
      await adapter.play();
      // The first start has nothing behind it.
      expect(ctx.gate.gain.setValueAtTime).not.toHaveBeenCalled();
      ctx.currentTime = 9;
      media.run(4);
      adapter.pause();
      adapter.currentTime = 3;
      ctx.currentTime = 10;
      Object.assign(media, state);
      await adapter.play();
      let opened: number | undefined;
      for (let ms = 0; ms <= 1500; ms += 5) {
        ctx.currentTime = 10 + ms / 1000;
        during?.(media, ms / 1000, adapter);
        if (step && ms % step === 0) await vi.advanceTimersByTimeAsync(step);
        if (ctx.gate.gain.value === 1) opened ??= ms / 1000;
        else expect(opened).toBeUndefined();
      }
      adapter.dispose!();
      expect(vi.getTimerCount()).toBe(0);
      return opened;
    };

    it('opens the gate behind the old sound and before the new one, counted from when the element is at its place', async () => {
      // As measured, in seconds of the recording: the old sound is over after 0.23, the new one comes after 0.25 at the earliest.
      for (const rate of [0.5, 1, 1.5, 2, 4]) for (const seconds of [0, 0.05, 0.11]) {
        const opened = await opens({rate, state: {seeking: seconds > 0}, during: (media, t) => { media.seeking = t < seconds; }}) as number;
        // The timers and the clock of the test go in steps of 5 ms.
        expect(opened - seconds).toBeGreaterThan(0.23 / rate - 0.0101);
        expect(opened - seconds).toBeLessThan(0.25 / rate + 0.0001);
      }
      // Whatever its clock tells: it can stand while the stream is heard.
      expect(await opens({during: (media, t) => { media.run(3 + Math.max(0, t - 0.1)); }})).toBeCloseTo(0.24, 2);
    });

    it('goes by the clock at a place that has to load, where the element says too early that it is there', async () => {
      const state = {loaded: [[0, 2], [5, 9]]} as Partial<Media>;
      for (const rate of [0.5, 1, 1.5, 2]) for (const stands of [0.05, 0.3, 0.6]) {
        const opened = await opens({rate, state, during: (media, t) => { media.run(3 + Math.max(0, t - stands) * rate); }}) as number;
        expect((opened - stands) * rate).toBeGreaterThan(0.1);
        expect((opened - stands) * rate).toBeLessThan(0.14);
      }
      // It goes on with a jump: the sound has begun.
      expect(await opens({state, during: (media, t) => { media.run(t < 0.6 ? 3 : 3 + t); }})).toBeCloseTo(0.6, 1);
    });

    it('opens by itself where no timer runs, before the new sound can come', async () => {
      expect(await opens({step: 0})).toBeCloseTo(0.24, 2);
      expect(await opens({step: 0, rate: 1.5})).toBeCloseTo(0.16, 2);
      expect(await opens({step: 0, state: {loaded: []}})).toBeCloseTo(0.12, 2);
    });

    it('opens within a second whatever the element says, and whatever it is told meanwhile', async () => {
      for (const state of [{loaded: []}, {seeking: true}, {readyState: 2}] as Partial<Media>[]) {
        expect(await opens({state})).toBeCloseTo(1, 2);
        // As a loop too short for the clock to come far, and another rate.
        expect(await opens({state, during: (_, t, adapter) => { adapter.currentTime = 3; adapter.playbackRate = t < 0.3 ? 1 : 0.5; }})).toBeCloseTo(1, 2);
      }
    });

    it('stays shut where the start is taken back before that', async () => {
      const ctx = context(), adapter = browserMediaAdapterFactory(ctx, '/a.mp3'), media = elements[0]!;
      adapter.connect({} as AudioNode);
      media.say('canplay', {readyState: 3, duration: 40});
      await adapter.play();
      adapter.pause();
      ctx.currentTime = 6;
      await adapter.play();
      ctx.currentTime = 6.05;
      adapter.pause();
      ctx.currentTime = 8;
      await vi.advanceTimersByTimeAsync(2000);
      expect(ctx.gate.gain.value).toBe(0);
      adapter.dispose!();
    });
  });

  it('puts no gate behind the stream of another browser', () => {
    for (const mark of [undefined, 'webkitAudioDecodedByteCount'] as const) {
      if (mark) browser(mark);
      const ctx = context(), out = {} as AudioNode, adapter = browserMediaAdapterFactory(ctx, '/a.mp3');
      adapter.connect(out);
      expect([ctx.createGain.mock.calls.length, ctx.node.connect.mock.calls]).toEqual([0, [[out]]]);
      adapter.dispose!();
    }
  });

  it('keeps the last sound in WebKit where it is paused at its end', async () => {
    pressed = true;
    browser('webkitShowPlaybackTargetPicker');
    const ctx = context(), adapter = browserMediaAdapterFactory(ctx, '/a.mp3'), media = elements[0]!;
    adapter.connect({} as AudioNode);
    media.say('canplay', {readyState: 3, duration: 4});
    await adapter.play();
    media.run(4);
    Object.assign(media, {ended: true, paused: true});
    adapter.pause();
    expect(ctx.gate.gain.value).toBe(1);
    adapter.dispose!();
  });

  it('lets a stream sound that was not known in the press, and the ones after it', async () => {
    const at = context();
    pressed = true;
    browserMediaAdapterFactory.unlock!(at);
    browserMediaAdapterFactory.unlock!(at);
    pressed = false;
    await settle();
    // Taken back at once it was not heard.
    expect(elements.map(({paused, plays}) => ({paused, plays}))).toEqual([{paused: true, plays: 0}]);
    const first = browserMediaAdapterFactory(at, '/a.mp3'), second = browserMediaAdapterFactory(at, '/b.mp3');
    await first.play();
    await expect(second.play()).rejects.toThrow('not allowed');
    first.connect({} as AudioNode);
    first.dispose!();
    second.dispose!();
    const third = browserMediaAdapterFactory(at, '/c.mp3');
    third.connect({} as AudioNode);
    await third.play();
    expect(elements.map(({src, plays}) => ({src, plays}))).toEqual([{src: '/c.mp3', plays: 2}, {src: '', plays: 0}]);
    // An element is connected to a graph once in its life.
    expect(at.createMediaElementSource).toHaveBeenCalledOnce();
    // What still comes for the stream before leaves this one alone.
    first.pause();
    void first.play();
    expect(elements[0]!.paused).toBe(false);
    third.dispose!();
    // Another context has its own.
    browserMediaAdapterFactory(context(), '/d.mp3').dispose!();
    expect(elements).toHaveLength(3);
  });

  it('tells WebKit again to play where its clock stands, which loses a start right behind a pause', async () => {
    vi.useFakeTimers();
    try {
      browser('webkitShowPlaybackTargetPicker');
      const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!, told = vi.spyOn(media, 'play');
      pressed = true;
      media.say('canplay', {readyState: 4, duration: 40});
      adapter.unlock!();
      await adapter.play();
      expect(told).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(100);
      expect([told.mock.calls.length, media.paused]).toEqual([4, false]);
      media.run(0.02);
      await vi.advanceTimersByTimeAsync(5000);
      expect([told.mock.calls.length, vi.getTimerCount()]).toEqual([4, 0]);
      // Without data it goes on by itself when some comes, and a pause is a pause.
      adapter.pause();
      media.readyState = 2;
      await adapter.play();
      await vi.advanceTimersByTimeAsync(200);
      expect(told).toHaveBeenCalledTimes(5);
      media.readyState = 4;
      adapter.pause();
      await vi.advanceTimersByTimeAsync(5000);
      expect([told.mock.calls.length, media.paused, vi.getTimerCount()]).toEqual([5, true, 0]);
      // It is not told for ever, and not once it is let go.
      await adapter.play();
      await vi.advanceTimersByTimeAsync(9000);
      const tries = told.mock.calls.length;
      expect(tries).toBeLessThan(30);
      expect(vi.getTimerCount()).toBe(0);
      await adapter.play();
      adapter.dispose!();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('begins at its start in an element that another stream was to begin elsewhere in', async () => {
    const at = context();
    pressed = true;
    browserMediaAdapterFactory.unlock!(at);
    await settle();
    const first = browserMediaAdapterFactory(at, '/a.mp3'), media = elements[0]!;
    first.currentTime = 12;
    expect(first.currentTime).toBe(12);
    first.dispose!();
    const second = browserMediaAdapterFactory(at, '/b.mp3');
    media.say('loadedmetadata', {readyState: 1, duration: 40});
    expect([elements.length, second.currentTime, second.position]).toEqual([1, 0, 0]);
    // A place of its own is kept.
    second.dispose!();
    const third = browserMediaAdapterFactory(at, '/c.mp3');
    third.currentTime = 7;
    media.say('loadedmetadata', {readyState: 1, duration: 40});
    expect(third.currentTime).toBe(7);
    third.dispose!();
  });

  it('asks for the grant of its own element in the press, once and only while it is silent', async () => {
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!;
    adapter.unlock!();
    await settle();
    await expect(adapter.play()).rejects.toThrow('not allowed');
    pressed = true;
    adapter.unlock!();
    pressed = false;
    await settle();
    await adapter.play();
    const plays = vi.spyOn(media, 'play'), pauses = vi.spyOn(media, 'pause');
    adapter.unlock!();
    expect([plays.mock.calls.length, pauses.mock.calls.length, media.plays]).toEqual([0, 0, 1]);
    adapter.dispose!();
  });
});

/** The adapter over a real element whose playback a test tells apart: jsdom plays and seeks nothing itself. */
function adapterOver(state: {ended: boolean; seeking: boolean; paused?: boolean; duration?: number}) {
  const media = document.createElement('audio');
  let currentTime = 10;
  const calls: string[] = [];
  Object.defineProperties(media, {
    ended: {get: () => state.ended},
    seeking: {get: () => state.seeking},
    paused: {get: () => state.paused ?? true},
    duration: {get: () => state.duration ?? NaN},
    currentTime: {get: () => currentTime, set: (value: number) => {
      calls.push(`at ${value}`);
      currentTime = value;
      state.ended = false;
      state.seeking = true;
    }},
    play: {value: async () => { calls.push('play'); }},
    pause: {value: () => { calls.push('pause'); }},
    load: {value: () => { calls.push('load'); }},
  });
  vi.spyOn(document, 'createElement').mockReturnValueOnce(media);
  const adapter = browserMediaAdapterFactory({} as BaseAudioContext, 'https://example.test/file.mp3');
  const report = (name: string) => { state.seeking = false; media.dispatchEvent(new Event(name)); };
  return {adapter, calls, report};
}

describe('browser media adapter', () => {
  it('tells no end that it has left before the browser says so', () => {
    const adapter = browserMediaAdapterFactory(context(), '/a.mp3'), media = elements[0]!, onended = vi.fn();
    adapter.onended = onended;
    media.say('canplay', {readyState: 4, duration: 40});
    media.run(40);
    Object.assign(media, {ended: true, paused: true});
    adapter.currentTime = 3;
    media.ended = false;
    media.onended!();
    expect(onended).not.toHaveBeenCalled();
    media.run(40);
    media.ended = true;
    media.onended!();
    expect(onended).toHaveBeenCalledOnce();
    adapter.dispose!();
  });

  it('leaves the end of a file before it plays on, however many places it is given', async () => {
    const {adapter, calls, report} = adapterOver({ended: true, seeking: false});
    adapter.currentTime = 0;
    adapter.currentTime = 4;
    const started = adapter.play();
    await Promise.resolve();
    expect(calls).toEqual(['pause', 'at 0', 'at 4']);
    report('seeked');
    await started;
    expect(calls).toEqual(['pause', 'at 0', 'at 4', 'play']);
  });

  it('leaves it as well where the browser holds the file for longer than it is, and does not say that it has run out', async () => {
    const state = {ended: false, seeking: false, duration: 10}, {adapter, calls, report} = adapterOver(state);
    report('loadedmetadata');
    // WebKit reckons the length of a FLAC file anew when it is sought.
    state.duration = 10.7;
    adapter.currentTime = 4;
    const started = adapter.play();
    await Promise.resolve();
    expect(calls).toEqual(['pause', 'at 4']);
    report('seeked');
    await started;
    expect(calls).toEqual(['pause', 'at 4', 'play']);
  });

  it('plays on from another place where the file goes on behind the length it told when it was opened', () => {
    // Chromium and Firefox guess the length of an MP3 file that does not say it, and correct it on the way.
    const state = {ended: false, seeking: false, paused: false, duration: 5}, {adapter, calls, report} = adapterOver(state);
    report('loadedmetadata');
    state.duration = 12;
    adapter.currentTime = 1;
    expect(calls).toEqual(['at 1']);
  });

  it('starts at once from any other place, and from the end where it was only put there', () => {
    const {adapter, calls, report} = adapterOver({ended: false, seeking: false, duration: 10});
    report('loadedmetadata');
    for (const place of [4, 0]) { adapter.currentTime = place; void adapter.play(); }
    expect(calls).toEqual(['at 4', 'play', 'at 0', 'play']);
    // The element says itself when it has run out. This one stands at its end, and can play from anywhere.
    adapter.currentTime = 10; calls.length = 0;
    adapter.currentTime = 0; void adapter.play();
    expect(calls).toEqual(['at 0', 'play']);
  });

  it('stays silent when it is paused or released on the way', async () => {
    const paused = adapterOver({ended: true, seeking: false});
    paused.adapter.currentTime = 0;
    const started = paused.adapter.play();
    paused.adapter.pause();
    paused.report('seeked');
    await started;
    expect(paused.calls).toEqual(['pause', 'at 0', 'pause']);

    const released = adapterOver({ended: true, seeking: false});
    released.adapter.currentTime = 0;
    const pending = released.adapter.play();
    released.adapter.dispose!();
    released.report('emptied');
    await pending;
    expect(released.calls).toEqual(['pause', 'at 0', 'pause', 'load']);
  });
});
