// @vitest-environment jsdom
// The browser drivers (DEC-165) move any transport with `playing`, seconds,
// duration, scrub, seekFraction, setRate, play and pause — Score's ScorePlayer
// and Audio's AudioPlayer alike — and each returns the release of what it
// installed.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {bindOrientation, bindPointer, bindScroll, bindValue, type PlaybackTransport} from '../src/drivers';

function transport(overrides: Partial<PlaybackTransport> = {}) {
  const state = {seconds: 10, duration: 100, playing: false, rate: 1};
  const calls: string[] = [];
  const value: PlaybackTransport = {
    get seconds() { return state.seconds; },
    get duration() { return state.duration; },
    get playing() { return state.playing; },
    scrub: (delta) => { calls.push(`scrub ${delta}`); state.seconds += delta; },
    seekFraction: (fraction) => { calls.push(`seek ${fraction}`); state.seconds = fraction * state.duration; },
    pause: () => { calls.push('pause'); state.playing = false; },
    play: () => { calls.push('play'); state.playing = true; },
    setRate: (rate) => { calls.push(`rate ${rate}`); state.rate = rate; },
    ...overrides,
  };
  return {value, state, calls};
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('browser transport drivers', () => {
  it('seeks or sets the rate from a polled value, and stops polling on release', () => {
    vi.useFakeTimers();
    const seek = transport();
    let reading = 1.5;
    const release = bindValue(seek.value, {getValue: () => reading, interval: 10});
    vi.advanceTimersByTime(10);
    expect(seek.calls).toEqual(['seek 1']);
    release();
    reading = 0.25;
    vi.advanceTimersByTime(50);
    expect(seek.calls).toEqual(['seek 1']);

    const rate = transport();
    const stop = bindValue(rate.value, {getValue: () => 0.01, interval: 10, mode: 'rate'});
    vi.advanceTimersByTime(10);
    expect(rate.calls).toEqual(['rate 0.1']);
    stop();
  });

  it('pauses a playing transport while a pointer drags, scrubs by distance, and resumes', () => {
    const drag = transport();
    drag.state.playing = true;
    const surface = document.createElement('div');
    document.body.append(surface);
    const release = bindPointer(drag.value, surface, {pixelsPerSecond: 100});
    surface.dispatchEvent(new MouseEvent('pointerdown', {clientX: 0}) as PointerEvent);
    surface.dispatchEvent(new MouseEvent('pointermove', {clientX: 50}) as PointerEvent);
    surface.dispatchEvent(new MouseEvent('pointerup', {clientX: 50}) as PointerEvent);
    expect(drag.calls).toEqual(['pause', 'scrub 0.5', 'play']);
    release();
    surface.dispatchEvent(new MouseEvent('pointerdown', {clientX: 0}) as PointerEvent);
    expect(drag.calls).toHaveLength(3);
  });

  it('maps a container\'s scroll position onto the playhead', () => {
    const scroll = transport();
    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', {value: 1100});
    Object.defineProperty(container, 'clientHeight', {value: 100});
    document.body.append(container);
    const release = bindScroll(scroll.value, {container});
    container.scrollTop = 250;
    container.dispatchEvent(new Event('scroll'));
    expect(scroll.calls).toEqual(['seek 0.25']);
    release();
    container.dispatchEvent(new Event('scroll'));
    expect(scroll.calls).toHaveLength(1);
  });

  it('maps device tilt onto a seek or a rate', () => {
    const tilt = transport();
    const release = bindOrientation(tilt.value, {axis: 'gamma', range: [-45, 45]});
    const event = new Event('deviceorientation') as Event & {gamma: number};
    Object.defineProperty(event, 'gamma', {value: 0});
    window.dispatchEvent(event);
    expect(tilt.calls).toEqual(['seek 0.5']);
    release();
    window.dispatchEvent(event);
    expect(tilt.calls).toHaveLength(1);
  });
});
