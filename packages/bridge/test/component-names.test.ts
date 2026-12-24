// @vitest-environment jsdom
// A page that keeps the tags 0.4.0 used registers them itself, beside the
// official ones a mounted component registers. A browser takes a class once,
// so both have to work whichever came first.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import * as analyzeAudio from '@webmusic/audio/analyze/element';
import * as viewAudio from '@webmusic/audio/view/element';
import * as analyzeScore from '@webmusic/score/analyze/element';
import {defineRackControlElement} from '@webmusic/score/play/element';
import * as viewScore from '@webmusic/score/view/element';
import {OFFICIAL_COMPONENTS} from '../src/component';
import {ArrangementViewElement, componentStyleContract, componentTarget, defineArrangementViewElement, mountComponent, settableAttributes, type ComponentHandle} from '../src/component/element';
import {stubCanvas} from '../../../test/element-contract';
import {FakeAudioContext} from '../../../test/web-audio';

/** Each tag of 0.4.0 that 0.5.0 renames: its official tag, its class and the function that registers it. */
const FORMER: readonly (readonly [former: string, tag: string, type: CustomElementConstructor, define: (tag?: string) => void])[] = [
  ['audio-level-analyzer', 'audio-level', analyzeAudio.AudioLevelAnalyzerElement, analyzeAudio.defineAudioLevelAnalyzerElement],
  ['audio-spectrum-analyzer', 'audio-spectrum', analyzeAudio.AudioSpectrumAnalyzerElement, analyzeAudio.defineAudioSpectrumAnalyzerElement],
  ['audio-transient-analyzer', 'audio-transient', analyzeAudio.AudioTransientAnalyzerElement, analyzeAudio.defineAudioTransientAnalyzerElement],
  ['audio-live-view', 'audio-live', viewAudio.AudioLiveElement, viewAudio.defineAudioLiveElement],
  ['audio-clip-view', 'audio-clip', viewAudio.AudioClipElement, viewAudio.defineAudioClipElement],
  ['score-chord-analysis', 'score-chord', analyzeScore.ChordAnalysisElement, analyzeScore.defineChordAnalysisElement],
  ['score-interval-analysis', 'score-interval', analyzeScore.IntervalAnalysisElement, analyzeScore.defineIntervalAnalysisElement],
  ['score-scale-analysis', 'score-scale', analyzeScore.ScaleAnalysisElement, analyzeScore.defineScaleAnalysisElement],
  ['score-rhythm-analysis', 'score-rhythm', analyzeScore.RhythmAnalysisElement, analyzeScore.defineRhythmAnalysisElement],
  ['score-grid-view', 'score-grid', viewScore.ScoreGridViewElement, viewScore.defineScoreGridViewElement],
  ['score-pitch-view', 'score-pitch', viewScore.PitchViewElement, viewScore.definePitchViewElement],
  ['score-sheet-view', 'score-sheet', viewScore.SheetViewElement, viewScore.defineSheetViewElement],
];

const handles: ComponentHandle[] = [];
beforeEach(() => stubCanvas());
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('a component mounted in a page that keeps former tags', () => {
  it('mounts every renamed component beside the tag the page registered first, and leaves later names free', async () => {
    for (const [former, , , define] of FORMER.slice(0, 11)) define(former);
    const boxes = FORMER.map(([, tag]) => OFFICIAL_COMPONENTS.find(manifest => manifest.tag === tag)!);
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'renamed', contexts: [{id: 'root'}],
      modules: boxes.map(({name, plugin}) => ({id: name, contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, config: {}})), connections: [],
      layout: {modules: [], presentation: boxes.map(({name}, index) => ({moduleId: name, x: 0, y: index * 120}))}});
    const host = document.createElement('div'), errors: unknown[] = [];
    document.body.append(host);
    const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
    handles.push(handle);
    await handle.ready;
    expect(errors).toEqual([]);

    // Registered after everything else: a tag of 0.4.0 again, and one of the page's own for the Bridge's Element.
    FORMER[11]![3](FORMER[11]![0]);
    defineArrangementViewElement('page-arrangement');
    expect(document.createElement('page-arrangement')).toBeInstanceOf(ArrangementViewElement);

    for (const [index, [former, tag, type]] of FORMER.entries()) {
      const box = host.querySelector(tag), manifest = boxes[index]!;
      expect(box, tag).toBeInstanceOf(type);
      expect(document.createElement(former), former).toBeInstanceOf(type);
      // What a box takes and how it is styled is read from the class registered at the manifest's tag.
      expect(componentStyleContract(manifest), tag).toBe((type as unknown as {styleContract: unknown}).styleContract);
      expect(settableAttributes(manifest).length, tag).toBeGreaterThan(0);
    }
  });

  it('finds a declaration inside a container at a tag of the page’s own', () => {
    defineRackControlElement('page-desk');
    const manifest = OFFICIAL_COMPONENTS.find(({tag}) => tag === 'score-rack-part')!;
    for (const tag of [manifest.container!.tag, 'page-desk']) {
      const desk = document.createElement(tag), part = desk.appendChild(document.createElement(manifest.tag));
      expect(componentTarget(desk, manifest), tag).toBe(part);
      expect(componentTarget(part, manifest), tag).toBe(part);
    }
  });
});
