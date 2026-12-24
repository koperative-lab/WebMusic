// @vitest-environment jsdom
// The presets over the real Headless player: only the audio context is a
// stand-in, whose sources report their end when a test says so.

import React from 'react';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {SimpleAudioPlayer, SimpleAudioWorkspace} from '../../src/react';
import {FakeAudioContext} from '../../../../test/web-audio';

afterEach(cleanup);

describe('Audio presets at the end of a clip', () => {
  it.each([
    ['SimpleAudioPlayer', SimpleAudioPlayer],
    ['SimpleAudioWorkspace', (props: React.ComponentProps<typeof SimpleAudioPlayer>) => <SimpleAudioWorkspace {...props} waveform={false} />],
  ])('%s plays the whole clip again at every press of Play', async (_, Preset) => {
    const context = new FakeAudioContext();
    const clip = createAudioClip({sampleRate: 8000, channelData: [new Float32Array(9600)]});
    render(<Preset clip={clip} playerOptions={{audioContext: context.native}} />);
    const place = () => screen.getByRole('slider', {name: 'Playback position'}).getAttribute('aria-valuetext');
    const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', {name})); });
    const sources = () => context.nodes.filter((node) => node.start.mock.calls.length > 0);

    for (const time of [0, 5, 10]) {
      context.currentTime = time;
      await press('Play');
      expect(sources().at(-1)!.start.mock.calls).toEqual([[time, 0]]);
      expect(screen.getByRole('button', {name: 'Pause'})).toBeTruthy();
      expect(place()).toBe('0:00 of 0:01');
      context.currentTime = time + 1.2;
      await act(async () => { sources().at(-1)!.onended!(); });
      expect(screen.getByRole('button', {name: 'Play'})).toBeTruthy();
      expect(place()).toBe('0:01 of 0:01');
    }
    expect(sources()).toHaveLength(3);
  });
});
