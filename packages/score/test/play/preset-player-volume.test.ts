// @vitest-environment jsdom

import {afterEach, expect, it, vi} from 'vitest';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {defineScorePlayerElement, type ScorePlayerElement} from '../../src/play/element/score-player';

defineScorePlayerElement();

function music() {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('part'), name: 'Part', staves: 1});
  builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse('C4'), onsetQuarters: Rational.ZERO,
    duration: Duration.whole(), voice: VoiceId('voice'),
  });
  return builder.build();
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it.each(['fader', 'knob'])('its %s shows the volume a key has just set, and the next key goes on from there', async (shape) => {
  const player = document.createElement('score-player') as ScorePlayerElement;
  player.setAttribute('volume-control', shape);
  document.body.append(player);
  player.score = music();
  await vi.waitFor(() => expect(player.querySelector('[role="slider"][aria-label="Volume"]')).not.toBeNull());
  const control = player.querySelector<HTMLElement>('[role="slider"][aria-label="Volume"]')!;
  const seen: Array<[string, number, number]> = [];
  for (const key of ['Home', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'End', 'ArrowLeft']) {
    control.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}));
    seen.push([key, Number(control.getAttribute('aria-valuenow')), Number(player.volume.toFixed(2))]);
  }
  for (const [key, shown, held] of seen) expect([key, shown]).toEqual([key, held]);
  expect(seen.map(([, , held]) => held)).toEqual([0, 0.05, 0.1, 0.15, 1, 0.95]);
});
