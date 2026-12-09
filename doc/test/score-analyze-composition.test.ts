import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadScore} from '@webmusic/score/io';
import {describe, expect, it} from 'vitest';
import {SCORE_ANALYZE_PARAMS} from '../src/lib/params/score-analyze';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tags = [
  'score-chord',
  'score-interval',
  'score-scale',
  'score-rhythm',
] as const;
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('Score Analyze live-tool demos', () => {
  it('documents four elementary tools with the existing Arabesque notation source', () => {
    expect(Object.keys(SCORE_ANALYZE_PARAMS)).toEqual(tags);
    for (const tag of tags) {
      const page = read(`src/content/docs/score/element/analyze/${tag}.mdx`);
      expect(page).toContain(`<AnalysisFeaturePlayground tag="${tag}" />`);
      expect(page).toContain('<score-player id="piece" src="/mxl/Arabesque%20No.1.mxl"></score-player>');
      expect(page).toContain(`<${tag} input="#piece"`);
      expect(page).not.toContain(' player="#');
      expect(page).not.toContain('/xml/pattern-recurrence.musicxml');
    }
  });

  it('shows one player and the selected analysis surface in the real composition', () => {
    const demo = read('src/components/elements/AnalysisFeaturePlayground.astro');
    expect(demo).toContain('<ElementComposition>');
    expect(demo.match(/<score-player\b/g)).toHaveLength(1);
    expect(demo).toContain('const SRC = `${import.meta.env.BASE_URL}mxl/Arabesque%20No.1.mxl`;');
    expect(demo).toContain('<score-player id={playerId} src={SRC}></score-player>');
    for (const tag of tags) expect(demo).toContain(`<${tag} input={`);
    expect(demo).not.toContain(' player={');
    expect(demo).not.toContain('<motif-analysis');
    expect(demo).not.toContain('<rhythm-pattern-analysis');
    expect(demo).not.toContain('<score-live-chord-analysis');
    expect(demo).not.toContain('pattern-recurrence.musicxml');
    expect(demo).toContain('defineScorePlayerElement()');
    expect(demo).toContain('defineAllScoreAnalyzeElements()');
  });

  it('offers explicit chord modes and scale context without a key-estimation control', () => {
    expect(SCORE_ANALYZE_PARAMS['score-chord'].params.find((param) => param.name === 'mode')).toMatchObject({options: ['score', 'live'], fallback: 'score'});
    expect(SCORE_ANALYZE_PARAMS['score-chord'].params.find((param) => param.name === 'grouping')).toMatchObject({options: ['beat', 'simultaneous'], fallback: 'beat'});
    expect(SCORE_ANALYZE_PARAMS['score-scale'].params.find((param) => param.name === 'scale')).toMatchObject({options: ['major', 'natural-minor', 'harmonic-minor', 'melodic-minor-ascending', 'melodic-minor-descending']});
    const demo = read('src/components/elements/AnalysisFeaturePlayground.astro');
    expect(demo).toContain('tonic="E" scale="major"');
    // The chord demo's degrees come from a key it states; the displays have no window to set (DEC-113).
    expect(demo).toContain('<score-chord input={`#${playerId}`} key="E major">');
    expect(demo).not.toContain('window=');
  });

  it('loads the bundled Arabesque MXL as a playable spelled score', async () => {
    const bytes = readFileSync(resolve(root, 'public/mxl/Arabesque No.1.mxl'));
    const score = await loadScore(bytes, {format: 'mxl'});
    expect(score.notes.length).toBeGreaterThan(0);
    expect(score.durationSeconds).toBeGreaterThan(0);
    expect(score.notes.some((note) => note.pitch?.step === 'F' && note.pitch.alter === 1)).toBe(true);
  });
});
