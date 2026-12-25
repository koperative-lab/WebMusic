// @vitest-environment jsdom

import {afterEach, expect, it} from 'vitest';
import {authored} from '../../../../test/style-contract';
import {mountAudioPlayerStrip} from '../../src/play/element/internal/player-strip';

afterEach(() => { document.body.replaceChildren(); });

it.each(['fader', 'knob'] as const)('says the volume of its %s in per cent, as the desks do', (shape) => {
  const host = document.body.appendChild(document.createElement('div'));
  const listeners = new Set<() => void>();
  let volume = 1;
  const strip = mountAudioPlayerStrip(host, {
    snapshot: () => ({playing: false, progress: 0, duration: 4, volume}), play() {}, pause() {}, seekFraction() {},
    setVolume: (value) => { volume = value; for (const listener of listeners) listener(); },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  strip.setChrome({time: 'full', volume: shape});
  const control = host.querySelector<HTMLElement>('[role="slider"][aria-label="Volume"]')!;
  expect(control.getAttribute('aria-valuetext')).toBe('100%');
  control.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
  expect(control.getAttribute('aria-valuetext')).toBe('0%');
  strip.destroy();
});

it('writes the time played before the length on every page', () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.dir = 'rtl';
  const strip = mountAudioPlayerStrip(host, {snapshot: () => ({playing: false, progress: 0, duration: 4}), play() {}, pause() {}, seekFraction() {}, subscribe: () => () => {}});
  expect(authored(host.querySelector('[part~="audio-player-time"]')!, 'direction')).toBe('ltr');
  strip.destroy();
});
