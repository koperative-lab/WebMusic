// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineAllViewElements} from '../src/view/element';
import {defineAllElements} from '../src/play/element';
import {defineAllAnalysisElements} from '../src/analyze/element';
import {elementContractChecks, type ElementContractSuite} from '../../../test-support/element-contract';

// A path string, not a URL: under jsdom the global URL is not the one `node:url` reads.
const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')}/`;

/**
 * Each Element with the source files that build it: its own file and the
 * renderers and shared bases it draws with. A token or a part named in any of
 * them is one the Element can show, so its contract declares it.
 */
const SOURCES: Readonly<Record<string, readonly string[]>> = {
  'score-player': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/lazy-module-soundfont.ts',
    'packages/score/src/play/element/internal/module-transport.ts',
    'packages/score/src/play/element/internal/player-strip.ts',
    'packages/score/src/play/element/internal/preset-player.ts',
    'packages/score/src/play/element/internal/rack-part.ts',
    'packages/score/src/play/element/internal/session-preload.ts',
    'packages/score/src/play/element/score-player.ts',
  ],
  'score-rack-control': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/rack-part.ts',
    'packages/score/src/play/element/internal/session-preload.ts',
    'packages/score/src/play/element/score-rack-control.ts',
    'packages/score/src/play/element/internal/rack-desk.ts',
  ],
  'score-rack-part': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/rack-part.ts',
    'packages/score/src/play/element/score-rack-part.ts',
  ],
  'score-effect': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/effect-params.ts',
    'packages/score/src/play/element/score-effect.ts',
  ],
  'score-metronome': [
    'packages/score/src/play/element/score-metronome.ts',
    'packages/score/src/play/element/internal/base.ts',
  ],
  'score-recorder': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/recorder-strip.ts',
    'packages/score/src/play/element/internal/score-recorder-export.ts',
    'packages/score/src/play/element/score-recorder.ts',
  ],
  'score-note-input': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/note-input-surface.ts',
    'packages/score/src/play/element/internal/note-names.ts',
    'packages/score/src/play/element/score-note-input.ts',
  ],
  'score-synth-panel': [
    'packages/score/src/play/element/internal/base.ts',
    'packages/score/src/play/element/internal/effect-params.ts',
    'packages/score/src/play/element/internal/envelope-emit.ts',
    'packages/score/src/play/element/internal/number-format.ts',
    'packages/score/src/play/element/internal/synth-panel-model.ts',
    'packages/score/src/play/element/internal/synth-ui.ts',
    'packages/score/src/play/element/score-synth-panel.ts',
  ],
  'score-chord': [
    'packages/score/src/analyze/element/base.ts',
    'packages/score/src/analyze/element/internal/display/display-element.ts',
    'packages/score/src/analyze/element/internal/display/draw.ts',
    'packages/score/src/analyze/element/internal/display/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/score/src/analyze/element/internal/display/chord-displays.ts',
    'packages/score/src/analyze/element/internal/player-binding.ts',
    'packages/score/src/analyze/element/internal/score-source.ts',
    'packages/score/src/analyze/element/score-chord.ts',
  ],
  'score-interval': [
    'packages/score/src/analyze/element/base.ts',
    'packages/score/src/analyze/element/internal/display/display-element.ts',
    'packages/score/src/analyze/element/internal/display/draw.ts',
    'packages/score/src/analyze/element/internal/display/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/score/src/analyze/element/internal/display/interval-displays.ts',
    'packages/score/src/analyze/element/internal/player-binding.ts',
    'packages/score/src/analyze/element/internal/score-source.ts',
    'packages/score/src/analyze/element/score-interval.ts',
  ],
  'score-scale': [
    'packages/score/src/analyze/element/base.ts',
    'packages/score/src/analyze/element/internal/display/display-element.ts',
    'packages/score/src/analyze/element/internal/display/draw.ts',
    'packages/score/src/analyze/element/internal/display/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/score/src/analyze/element/internal/display/scale-displays.ts',
    'packages/score/src/analyze/element/internal/player-binding.ts',
    'packages/score/src/analyze/element/internal/score-source.ts',
    'packages/score/src/analyze/element/score-scale.ts',
  ],
  'score-rhythm': [
    'packages/score/src/analyze/element/base.ts',
    'packages/score/src/analyze/element/internal/display/display-element.ts',
    'packages/score/src/analyze/element/internal/display/draw.ts',
    'packages/score/src/analyze/element/internal/display/palette.ts',
    'packages/ui/src/internal/display-frame.ts',
    'packages/score/src/analyze/element/internal/display/rhythm-displays.ts',
    'packages/score/src/analyze/element/internal/player-binding.ts',
    'packages/score/src/analyze/element/internal/score-source.ts',
    'packages/score/src/analyze/element/score-rhythm.ts',
  ],
  'score-view': [
    'packages/score/src/view/element/base.ts',
    'packages/score/src/view/element/internal/player-binding.ts',
    'packages/score/src/view/element/internal/score-view-base.ts',
    'packages/score/src/view/element/score-view.ts',
    'packages/score/src/view/render/binding.ts',
    'packages/score/src/view/render/renderers/base.ts',
    'packages/score/src/view/render/renderers/direction.ts',
    'packages/score/src/view/render/renderers/factory.ts',
    'packages/score/src/view/render/renderers/piano-roll.ts',
    'packages/score/src/view/render/renderers/staff-barlines.ts',
    'packages/score/src/view/render/renderers/staff-curves.ts',
    'packages/score/src/view/render/renderers/staff-directions.ts',
    'packages/score/src/view/render/renderers/staff-spacing.ts',
    'packages/score/src/view/render/renderers/staff.ts',
    'packages/score/src/view/render/renderers/svg.ts',
    'packages/score/src/view/render/renderers/tab.ts',
    'packages/score/src/view/render/renderers/waterfall.ts',
    'packages/score/src/view/render/score-visualizer.ts',
  ],
  'score-grid': [
    'packages/score/src/view/element/base.ts',
    'packages/score/src/view/element/internal/player-binding.ts',
    'packages/score/src/view/element/internal/score-view-base.ts',
    'packages/score/src/view/element/score-grid.ts',
    'packages/score/src/view/element/score-view.ts',
    'packages/score/src/view/render/binding.ts',
    'packages/score/src/view/render/renderers/base.ts',
    'packages/score/src/view/render/renderers/direction.ts',
    'packages/score/src/view/render/renderers/factory.ts',
    'packages/score/src/view/render/renderers/piano-roll.ts',
    'packages/score/src/view/render/renderers/staff-barlines.ts',
    'packages/score/src/view/render/renderers/staff-curves.ts',
    'packages/score/src/view/render/renderers/staff-directions.ts',
    'packages/score/src/view/render/renderers/staff-spacing.ts',
    'packages/score/src/view/render/renderers/staff.ts',
    'packages/score/src/view/render/renderers/svg.ts',
    'packages/score/src/view/render/renderers/waterfall.ts',
    'packages/score/src/view/render/score-grid.ts',
    'packages/score/src/view/render/score-visualizer.ts',
  ],
  'score-pitch': [
    'packages/score/src/view/element/base.ts',
    'packages/score/src/view/element/internal/player-binding.ts',
    'packages/score/src/view/element/score-pitch.ts',
  ],
  'score-live': [
    'packages/score/src/view/element/base.ts',
    'packages/score/src/view/element/internal/player-binding.ts',
    'packages/score/src/view/element/score-live.ts',
    'packages/score/src/view/render/live-notes.ts',
  ],
  'score-sheet': [
    'packages/score/src/view/element/base.ts',
    'packages/score/src/view/element/internal/player-binding.ts',
    'packages/score/src/view/element/internal/score-view-base.ts',
    'packages/score/src/view/element/score-sheet.ts',
    'packages/score/src/view/element/score-view.ts',
    'packages/score/src/view/render/binding.ts',
    'packages/score/src/view/render/renderers/base.ts',
    'packages/score/src/view/render/renderers/direction.ts',
    'packages/score/src/view/render/renderers/factory.ts',
    'packages/score/src/view/render/renderers/piano-roll.ts',
    'packages/score/src/view/render/renderers/staff-barlines.ts',
    'packages/score/src/view/render/renderers/staff-curves.ts',
    'packages/score/src/view/render/renderers/staff-directions.ts',
    'packages/score/src/view/render/renderers/staff-spacing.ts',
    'packages/score/src/view/render/renderers/staff.ts',
    'packages/score/src/view/render/renderers/svg.ts',
    'packages/score/src/view/render/renderers/waterfall.ts',
    'packages/score/src/view/render/score-sheet.ts',
    'packages/score/src/view/render/score-visualizer.ts',
  ],
};

const suite: ElementContractSuite = {
  define: () => { defineAllViewElements(); defineAllElements(); defineAllAnalysisElements(); },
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
