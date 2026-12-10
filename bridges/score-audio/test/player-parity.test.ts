// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {defineScorePlayerElement} from '@webmusic/score/play/element';
import {createAudioClip} from '@webmusic/audio';
import {defineAudioPlayerElement} from '@webmusic/audio/play/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

defineScorePlayerElement();
defineAudioPlayerElement();

type Player = HTMLElement & {score?: unknown; clip?: unknown; stop(): void; volume: number};

function music() {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole(), voice: VoiceId('v')});
  return builder.build();
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', function AudioContext() { return new FakeAudioContext().native; });
});
afterEach(() => {
  for (const player of document.querySelectorAll<Player>('score-player, audio-player')) player.stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** Both players, given the same attributes and their own music. */
async function pair(attributes: Record<string, string> = {}) {
  const score = document.createElement('score-player') as Player;
  const audio = document.createElement('audio-player') as Player;
  for (const [name, value] of Object.entries(attributes)) {
    score.setAttribute(name, value);
    audio.setAttribute(name, value);
  }
  score.score = music();
  audio.clip = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(2000)]});
  document.body.append(score, audio);
  await vi.waitFor(() => expect(score.querySelector('[part~="score-player-strip"]')).not.toBeNull());
  return {score, audio};
}

/** What a player's strip shows: the clock, its total, the volume control's shape, and the transport itself. */
function shown(player: Player, family: 'score' | 'audio') {
  const root: ParentNode = family === 'audio' ? player.shadowRoot! : player;
  const part = (name: string) => root.querySelector<HTMLElement>(`[part~="${family}-player-${name}"]`)!;
  const volume = part('volume');
  return {
    time: !part('time').hidden,
    total: !part('total').hidden,
    volume: volume.hidden ? 'off' : volume.querySelector('[part~="knob-root"]') ? 'knob' : 'fader',
  };
}

describe('<score-player> and <audio-player> take the same words (DEC-159)', () => {
  it('show the same clock and volume control, by default and for every word, changed in place', async () => {
    const {score, audio} = await pair();
    expect(shown(score, 'score')).toEqual({time: true, total: true, volume: 'off'});
    expect(shown(audio, 'audio')).toEqual(shown(score, 'score'));
    for (const time of ['simple', 'off', 'full', 'nonsense']) {
      for (const volume of ['fader', 'knob', 'off']) {
        for (const player of [score, audio]) {
          player.setAttribute('time-control', time);
          player.setAttribute('volume-control', volume);
        }
        expect(shown(audio, 'audio'), `${time} ${volume}`).toEqual(shown(score, 'score'));
      }
    }
  });

  it('carry the same volume setting, show it on their control however it is set, and let a property win over the attribute', async () => {
    const {score, audio} = await pair({volume: '0.5', 'volume-control': 'fader'});
    const shownVolume = () => [score.querySelector('[part~="score-player-volume"] [role="slider"]'),
      audio.shadowRoot!.querySelector('[part~="audio-player-volume"] [role="slider"]')].map((slider) => slider?.getAttribute('aria-valuenow'));
    expect([score.volume, audio.volume]).toEqual([0.5, 0.5]);
    expect(shownVolume()).toEqual(['0.5', '0.5']);
    score.volume = 0.75;
    audio.volume = 0.75;
    // Set from code, the control moves with it.
    expect(shownVolume()).toEqual(['0.75', '0.75']);
    score.setAttribute('volume', '0.25');
    audio.setAttribute('volume', '0.25');
    expect([score.volume, audio.volume]).toEqual([0.75, 0.75]);
  });

  it('announce a stop command each', async () => {
    const {score, audio} = await pair();
    const stops: string[] = [];
    score.addEventListener('webscore:stop', () => stops.push('score'));
    audio.addEventListener('webaudio:stop', () => stops.push('audio'));
    score.stop();
    audio.stop();
    expect(stops).toEqual(['score', 'audio']);
  });
});
