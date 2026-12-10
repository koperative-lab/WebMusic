// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {defineRackControlElement, defineScoreRecorderElement} from '@webmusic/score/play/element';
import {Rack} from '@webmusic/score/play/headless';
import {createAudioClip} from '@webmusic/audio';
import {defineAudioMixerElement, defineAudioRecorderElement} from '@webmusic/audio/play/element';
import {AudioMixer} from '@webmusic/audio/play/headless';
import {FakeAudioContext} from '../../../test-support/web-audio';

defineRackControlElement();
defineAudioMixerElement();
defineScoreRecorderElement();
defineAudioRecorderElement();

type Desk = HTMLElement & {masterVolume: number; rack?: unknown; mixer?: unknown};

function music() {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole(), voice: VoiceId('v')});
  return builder.build();
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', function AudioContext() { return new FakeAudioContext().native; });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** Both desks over two channels, `piano` and `bass`, given the same attributes. */
function desks(attributes: Record<string, string> = {}) {
  const audio = new FakeAudioContext().native;
  const rack = new Rack({audioContext: audio});
  rack.add({id: 'piano', score: music()});
  rack.add({id: 'bass', score: music()});
  const mixer = new AudioMixer({audioContext: audio});
  const clip = createAudioClip({sampleRate: 1000, channelData: [new Float32Array(1000)]});
  mixer.add({id: 'piano', clip}).add({id: 'bass', clip});
  const score = document.createElement('score-rack-control') as Desk;
  const audioDesk = document.createElement('audio-mixer') as Desk;
  for (const [name, value] of Object.entries(attributes)) {
    score.setAttribute(name, value);
    audioDesk.setAttribute(name, value);
  }
  score.rack = rack;
  audioDesk.mixer = mixer;
  document.body.append(score, audioDesk);
  return {score, audio: audioDesk, rack, mixer};
}

/** What a desk draws: a master strip, and how many mute and solo toggles. */
function drawn(desk: Desk, family: 'score-rack-control' | 'audio-mixer') {
  const root = desk.shadowRoot!;
  return {
    master: root.querySelector(`[part~="${family}-master"]`) !== null,
    mutes: root.querySelectorAll(`[part~="${family}-mute"]`).length,
    solos: root.querySelectorAll(`[part~="${family}-solo"]`).length,
  };
}

describe('<score-rack-control> and <audio-mixer> take the same words (DEC-161)', () => {
  it('draw the master strip, mute and solo toggles alike, and take each away alike', () => {
    const cases: Record<string, string>[] = [{}, {master: 'false'}, {mute: 'false'}, {solo: 'false'}, {master: 'false', mute: 'off', solo: '0'}];
    for (const attributes of cases) {
      const {score, audio} = desks(attributes);
      expect(drawn(audio, 'audio-mixer'), JSON.stringify(attributes)).toEqual(drawn(score, 'score-rack-control'));
      document.body.replaceChildren();
    }
    const {score} = desks();
    expect(drawn(score, 'score-rack-control')).toEqual({master: true, mutes: 2, solos: 2});
  });

  it('solo the channel solo names, and set the master level master-volume gives, live', () => {
    const {score, audio, rack, mixer} = desks({solo: 'bass', 'master-volume': '0.5'});
    const soloed = () => [rack.list().filter((member) => member.solo).map((member) => member.id),
      mixer.snapshot().members.filter((member) => member.solo).map((member) => member.id)];
    expect(soloed()).toEqual([['bass'], ['bass']]);
    expect([score.masterVolume, audio.masterVolume]).toEqual([0.5, 0.5]);
    for (const desk of [score, audio]) desk.setAttribute('solo', 'piano');
    expect(soloed()).toEqual([['piano'], ['piano']]);
    for (const desk of [score, audio]) desk.removeAttribute('solo');
    expect(soloed()).toEqual([[], []]);
    for (const desk of [score, audio]) desk.masterVolume = 0.25;
    expect([score.masterVolume, audio.masterVolume, rack.masterVolume]).toEqual([0.25, 0.25, 0.25]);
  });
});

describe('<score-recorder> and <audio-recorder> answer to the same commands (DEC-161)', () => {
  it('both record, stop, toggle, play a take back, stop and toggle that, and download it, and say whether they record and play', () => {
    const score = document.createElement('score-recorder');
    const audio = document.createElement('audio-recorder');
    for (const recorder of [score, audio]) {
      for (const command of ['record', 'stop', 'toggle', 'playTake', 'stopPlayback', 'togglePlayback', 'downloadTake']) {
        expect(typeof (recorder as unknown as Record<string, unknown>)[command], `${recorder.localName}.${command}`).toBe('function');
      }
      for (const state of ['recording', 'playing', 'take']) expect(state in recorder, `${recorder.localName}.${state}`).toBe(true);
    }
  });

  it('a Score recorder announces a take starting, as an Audio recorder does, and toggles like its button', () => {
    const recorder = document.createElement('score-recorder') as HTMLElement & {record(): void; toggle(): void; recording: boolean; playing: boolean};
    document.body.append(recorder);
    const started = vi.fn();
    recorder.addEventListener('webscore:recordingstart', started);
    recorder.toggle();
    expect([recorder.recording, started.mock.calls.length]).toEqual([true, 1]);
    recorder.toggle();
    expect([recorder.recording, recorder.playing]).toEqual([false, false]);
  });
});
