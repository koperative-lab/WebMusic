import {vi} from 'vitest';
import {createAudioClip} from '../../src/core';
import type {MediaPlaybackAdapter, MediaPlaybackAdapterFactory} from '../../src/play/headless/engines/media-engine';

/** A streamed file whose data, end and failure come when a test says so, on the clock of that test. */
export class StreamFixture implements MediaPlaybackAdapter {
  duration = 30; paused = true; playbackRate = 1; preservesPitch = true; loop = false; latency = 0;
  onended: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;
  /** Where its data ends. */
  data = Infinity;
  /** Refuses to sound, as a browser does outside a press. */
  refused = false;
  plays = 0;
  readonly moves: number[] = [];
  readonly unlock = vi.fn();
  readonly dispose = vi.fn();
  private place = 0;
  private since = 0;
  private readonly waiters = new Set<{resolve(): void; reject(error: unknown): void}>();
  constructor(readonly url: string, private readonly now: () => number) {}
  private get length() { return Number.isNaN(this.duration) ? Infinity : this.duration; }
  get currentTime() {
    return this.paused ? this.place : Math.min(this.length, this.data, this.place + Math.max(0, this.now() - this.since) * this.playbackRate);
  }
  set currentTime(value: number) { this.settle(value); this.moves.push(value); }
  get ended() { return this.currentTime >= this.length; }
  get waiting() { return !this.paused && !this.ended && this.currentTime >= this.data; }
  private settle(place: number) { this.place = place; this.since = this.now() + this.latency; }
  prepare(): Promise<void> {
    return this.data > this.place ? Promise.resolve() : new Promise((resolve, reject) => { this.waiters.add({resolve, reject}); });
  }
  play(): Promise<void> {
    if (this.refused) return Promise.reject(Object.assign(new Error('not allowed'), {name: 'NotAllowedError'}));
    this.settle(this.ended ? 0 : this.place);
    this.paused = false;
    this.plays++;
    return Promise.resolve();
  }
  pause() { this.place = this.currentTime; this.paused = true; }
  connect() {}
  /** Data has arrived up to here. */
  load(until = Infinity) {
    if (!this.paused) this.settle(this.currentTime);
    this.data = until;
    for (const {resolve} of this.waiters) resolve();
    this.waiters.clear();
  }
  /** The browser says that it has played out. */
  finish() { this.pause(); this.onended?.(); }
  /** The stream can go on no longer. */
  fail(message = 'The audio stream broke off.') {
    const error = new Error(message);
    for (const {reject} of this.waiters) reject(error);
    this.waiters.clear();
    this.onerror?.(error);
  }
}

/** Streams by the address they were opened with; `opened` sets one up before anything reads it. */
export function streamFixtures(now: () => number, opened: (stream: StreamFixture) => void = () => {}) {
  const streams: StreamFixture[] = [];
  const unlock = vi.fn();
  const factory: MediaPlaybackAdapterFactory = Object.assign((_context: BaseAudioContext, url: string) => {
    const stream = new StreamFixture(url, now);
    opened(stream);
    streams.push(stream);
    return stream;
  }, {unlock});
  return {factory, streams, unlock};
}

/** A clip that is known by its address only. */
export const streamedClip = (sourceUrl: string) => createAudioClip({sampleRate: 44_100, length: 0, numberOfChannels: 2, sourceUrl});
