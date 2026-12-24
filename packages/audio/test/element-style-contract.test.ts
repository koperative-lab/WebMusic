// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineAllAudioViewElements as defineViewElements} from '../src/view/element';
import {defineAllAudioPlayElements as definePlayElements} from '../src/play/element';
import {defineAllAudioAnalyzeElements as defineAnalyzeElements} from '../src/analyze/element';
import {elementContractChecks, type ElementContractSuite} from '../../../test/element-contract';

// A path string, not a URL: under jsdom the global URL is not the one `node:url` reads.
const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')}/`;

/**
 * Each Element with the source files that build it: its own file and the
 * renderers and shared bases it draws with. A token or a part named in any of
 * them is one the Element can show, so its contract declares it.
 */
const SOURCES: Readonly<Record<string, readonly string[]>> = {
  'audio-player': [
    'packages/audio/src/play/element/audio-player.ts',
    'packages/audio/src/play/element/internal/base.ts',
    'packages/audio/src/play/element/internal/browser-media-adapter.ts',
    'packages/audio/src/play/element/internal/player-connection.ts',
    'packages/audio/src/play/element/internal/player-strip.ts',
  ],
  'audio-playlist': [
    'packages/audio/src/play/element/audio-playlist.ts',
    'packages/audio/src/play/element/internal/base.ts',
    'packages/audio/src/play/element/internal/browser-media-adapter.ts',
    'packages/audio/src/play/element/internal/player-connection.ts',
    'packages/audio/src/play/element/internal/playlist-queue.ts',
  ],
  'audio-mixer': [
    'packages/audio/src/play/element/audio-mixer.ts',
    'packages/audio/src/play/element/internal/base.ts',
    'packages/audio/src/play/element/internal/browser-media-adapter.ts',
    'packages/audio/src/play/element/internal/player-connection.ts',
    'packages/audio/src/play/element/internal/mixer-desk.ts',
  ],
  'audio-recorder': [
    'packages/audio/src/play/element/audio-recorder.ts',
    'packages/audio/src/play/element/internal/base.ts',
    'packages/audio/src/play/element/internal/player-connection.ts',
    'packages/audio/src/play/element/internal/recorder-strip.ts',
  ],
  'audio-effect': [
    'packages/audio/src/play/element/audio-effect.ts',
    'packages/audio/src/play/element/internal/base.ts',
  ],
  'audio-microphone': [
    'packages/audio/src/play/element/audio-microphone.ts',
    'packages/audio/src/play/element/internal/base.ts',
  ],
  'audio-panel': [
    'packages/audio/src/play/element/audio-panel.ts',
    'packages/audio/src/play/element/internal/base.ts',
    'packages/audio/src/play/element/internal/parameter-dials.ts',
  ],
  'audio-view': [
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/view/element/audio-view.ts',
    'packages/audio/src/view/element/internal/base.ts',
    'packages/audio/src/view/element/internal/surface.ts',
    'packages/audio/src/view/render/binding.ts',
    'packages/audio/src/view/render/pitch-view.ts',
    'packages/audio/src/view/render/scroller.ts',
    'packages/audio/src/view/render/spectrogram-view.ts',
    'packages/audio/src/view/render/time-raster.ts',
    'packages/audio/src/view/render/waveform.ts',
  ],
  'audio-clip': [
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/view/element/audio-clip.ts',
    'packages/audio/src/view/element/internal/base.ts',
    'packages/audio/src/view/render/audio-clip.ts',
  ],
  'audio-live': [
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
    'packages/audio/src/view/element/audio-live.ts',
    'packages/audio/src/view/element/internal/base.ts',
    'packages/audio/src/view/element/internal/surface.ts',
    'packages/audio/src/view/render/live.ts',
    'packages/audio/src/view/render/overview.ts',
  ],
  'audio-meter': [
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
    'packages/audio/src/analyze/element/audio-meter.ts',
    'packages/audio/src/analyze/element/internal/base.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/audio/src/analyze/render/meter-display.ts',
    'packages/audio/src/analyze/render/draw.ts',
    'packages/audio/src/analyze/render/palette.ts',
  ],
  'audio-level': [
    'packages/audio/src/analyze/element/audio-level.ts',
    'packages/audio/src/analyze/element/internal/base.ts',
    'packages/audio/src/analyze/element/internal/display/display-element.ts',
    'packages/audio/src/analyze/render/draw.ts',
    'packages/audio/src/analyze/render/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/audio/src/analyze/element/internal/display/level.ts',
    'packages/audio/src/analyze/element/internal/player-binding.ts',
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
  ],
  'audio-transient': [
    'packages/audio/src/analyze/element/audio-transient.ts',
    'packages/audio/src/analyze/element/internal/base.ts',
    'packages/audio/src/analyze/element/internal/display/display-element.ts',
    'packages/audio/src/analyze/render/draw.ts',
    'packages/audio/src/analyze/render/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/audio/src/analyze/element/internal/display/transient.ts',
    'packages/audio/src/analyze/element/internal/player-binding.ts',
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
  ],
  'audio-oscilloscope': [
    'packages/audio/src/analyze/element/audio-oscilloscope.ts',
    'packages/audio/src/analyze/element/internal/base.ts',
    'packages/audio/src/analyze/element/internal/display/display-element.ts',
    'packages/audio/src/analyze/render/draw.ts',
    'packages/audio/src/analyze/render/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/audio/src/analyze/element/internal/display/oscilloscope.ts',
    'packages/audio/src/analyze/element/internal/player-binding.ts',
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
  ],
  'audio-spectrum': [
    'packages/audio/src/analyze/element/audio-spectrum.ts',
    'packages/audio/src/analyze/element/internal/base.ts',
    'packages/audio/src/analyze/element/internal/display/display-element.ts',
    'packages/audio/src/analyze/render/draw.ts',
    'packages/audio/src/analyze/render/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/audio/src/analyze/element/internal/display/spectrum.ts',
    'packages/audio/src/analyze/element/internal/player-binding.ts',
    'packages/audio/src/play/element/internal/companion-target.ts',
    'packages/audio/src/play/element/internal/module-input.ts',
  ],
};

const suite: ElementContractSuite = {
  define: () => { defineViewElements(); definePlayElements(); defineAnalyzeElements(); },
  sources: SOURCES,
  read: (file) => readFileSync(ROOT + file, 'utf8'),
};

afterEach(() => vi.restoreAllMocks());

describe('the Elements\' style contracts (DEC-101)', () => {
  it('covers every Element of the package', () => {
    suite.define();
    for (const tag of Object.keys(SOURCES)) expect(customElements.get(tag), tag).toBeDefined();
  });

  describe.each(Object.keys(SOURCES))('<%s>', (tag) => {
    const checks = elementContractChecks(tag, suite);
    it('is well formed: frozen, named for its tag, and naming presenters, parts, states and attributes that exist', () => checks.wellFormed());
    it('holds for what it renders, bare and with each card it can open', () => checks.held());
    it('declares every token its source reads and names every part it declares', () => checks.declared());
  });
});
