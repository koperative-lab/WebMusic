// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {defineAudioMixerElement} from '../../src/play/element/audio-mixer';
import {defineAudioPlaylistElement} from '../../src/play/element/audio-playlist';
import {authored} from '../../../../test/style-contract';

afterEach(() => document.body.replaceChildren());

describe('the status line of a desk and of a playlist', () => {
  it.each(['audio-mixer', 'audio-playlist'])('gives the empty <%s> the height a message takes', (tag) => {
    defineAudioMixerElement();
    defineAudioPlaylistElement();
    const element = document.createElement(tag);
    document.body.append(element);
    const line = element.shadowRoot!.querySelector('.wui-status')!;
    expect(authored(line, 'min-height')).toBe('3rem');
    expect(authored(line, 'height')).toBe('auto');
  });
});
