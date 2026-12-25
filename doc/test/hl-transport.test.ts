// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {mountDemos} from '../src/components/demo-lifecycle';
import {bindTransport} from '../src/components/headless/hl-transport';

let stop: (() => void) | undefined;
afterEach(() => { stop?.(); stop = undefined; document.body.replaceChildren(); });

it('offers Pause while a start waits for its sound, and gives it up with the next press', () => {
  const player = {seconds: 0, duration: 4, playing: false, waiting: false,
    play: vi.fn(() => { player.waiting = true; }), pause: vi.fn(() => { player.waiting = false; })};
  document.body.innerHTML = '<section data-row><button data-hl-play></button></section>';
  stop = mountDemos('[data-row]', (root, scope) => { bindTransport(root, scope, () => player); });
  const button = document.querySelector('button')!;
  expect(button.textContent).toContain('Play');
  button.click();
  expect(button.textContent).toContain('Pause');
  button.click();
  expect(button.textContent).toContain('Play');
  expect([player.play, player.pause].map((command) => command.mock.calls.length)).toEqual([1, 1]);
});
