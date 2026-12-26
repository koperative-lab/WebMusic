import {describe, expect, it} from 'vitest';
import {musicFiles, readMusic} from '../../../../test/music';
import {chordTimeline, createScoreReport, detectScoreKey, distributions, findMotifs, inspectScoreChords, projectKeyFlow, rhythmPatterns, romanNumerals, segmentChords, soundingMidisAt, summarizeScore, voiceLeading} from '../../src/analyze';
import {createScoreAnalysisSession} from '../../src/analyze/headless';
import {loadScore} from '../../src/io';

/** The key by the title, the catalogue or the signature with the close; two where the piece moves between them. */
const KEYS: Readonly<Record<string, string>> = {
  'albeniz-rumores-de-la-caleta.mid': 'D minor',
  'allegri-miserere.mid': 'G minor',
  'amazing-grace-bagpipe.mid': 'Eb major',
  'banzai-bushi-shamisen.mid': 'E minor',
  'hall-tenth-regiment-march.mid': 'F major, Bb major',
  'malandro-math-metal.mid': 'E minor',
  'matsurika-jasmine-flower.mid': 'D major',
  'schubert-erlkoenig.mid': 'G minor',
  'scott-frog-legs-rag.mid': 'Db major, Ab major',
  'vivaldi-spring-allegro.mid': 'E major',
  'corelli-trio-sonata-op3-no1-grave.musicxml': 'F major',
  'galician-moinheira-de-albite.musicxml': 'C major',
  'irish-meeting-of-the-waters.musicxml': 'Ab major',
  'linh-huong-ben-em-nhung-anh-nho-ai-2-step.musicxml': 'G major, E minor',
  'linh-huong-ca-phe-sang-pho-co-bossa.musicxml': 'C major',
  'luca-gloria-q15.musicxml': 'F major',
  'mack-general-grants-march.musicxml': 'F major, Bb major',
  'mozart-kv265-variations.musicxml': 'C major',
  'mozart-voi-che-sapete.musicxml': 'Bb major',
  'sor-op35-no7-guitar-study.musicxml': 'E minor',
  'tagore-tumi-robe-nirobe.musicxml': 'C major',
  'von-tilzer-ragtime-goblin-man.musicxml': 'Bb major',
  'wand-dallas-blues.musicxml': 'Bb major',
  'boulanger-demain-fera-un-an.mxl': 'D minor',
  'burleigh-go-down-moses.mxl': 'B minor',
  'coleridge-taylor-too-late-for-love.mxl': 'G minor',
  'gonzaga-feijoada-do-brasil.mxl': 'C major',
  'johnson-lift-every-voice.mxl': 'Ab major',
  'joplin-please-say-you-will.mxl': 'Bb major',
  'liliuokalani-aloha-oe.mxl': 'G major',
  'lusitano-allor-che-ignuda.mxl': 'C major',
  'obradors-del-cabello-mas-sutil.mxl': 'F# major',
  'saint-georges-quartet-op1-no4.mxl': 'C minor',
  'satie-je-te-veux.mxl': 'C major, G major',
  'tegner-betlehems-stjarna.mxl': 'F minor, Ab major',
  'weber-clarinet-concertino.mxl': 'Eb major',
  'wolf-italian-serenade.mxl': 'G major',
};
/** Files of percussion alone. */
const DRUMS = new Set(['groove-highlife-drum-kit.mid', 'stickflow-samba-groove-906.musicxml']);

/** The path of the first number in `value` that is not finite. */
function notFinite(value: unknown, path = ''): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : path || 'result';
  if (Array.isArray(value)) return value.reduce<string | undefined>((found, item, index) => found ?? notFinite(item, `${path}[${index}]`), undefined);
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
  return Object.entries(value).reduce<string | undefined>((found, [key, item]) => found ?? notFinite(item, `${path}.${key}`), undefined);
}

describe('analysis of real music', () => {
  it.each(['midi', 'musicxml', 'mxl'].flatMap(musicFiles))('%s', async (file) => {
    const score = await loadScore(readMusic(file));
    const name = file.slice(file.indexOf('/') + 1);
    const key = detectScoreKey(score);
    const chords = segmentChords(score);
    const result = {
      key, chords, roman: romanNumerals(score, key, {segments: chords}), motifs: findMotifs(score), issues: voiceLeading(score),
    };
    // The session computes the same from its caches.
    expect(createScoreAnalysisSession(score).result).toEqual(result);
    const rest = {
      summary: summarizeScore(score), report: createScoreReport(score), distributions: distributions(score), timeline: chordTimeline(score),
      patterns: rhythmPatterns(score), spans: inspectScoreChords(score, {pitchMode: 'sounding'}), flow: projectKeyFlow(score),
    };
    expect(notFinite({...result, ...rest})).toBeUndefined();
    expect(rest.distributions.durations.length).toBeGreaterThan(0);

    if (DRUMS.has(name)) {
      expect(key.scores).toEqual([]);
      expect(chords).toEqual([]);
      expect(rest.summary.pitchRange).toBeUndefined();
      expect(soundingMidisAt(score, 1)).toEqual([]);
      return;
    }
    expect(key.scores).toHaveLength(24);
    expect(chords.length).toBeGreaterThan(0);
    const expected = KEYS[name]?.split(', ');
    const sameName: Record<string, string> = {'C#': 'Db', 'D#': 'Eb', 'G#': 'Ab', 'A#': 'Bb'};
    if (expected) expect(expected).toContain(`${sameName[key.tonic] ?? key.tonic} ${key.mode}`);
  });
});
