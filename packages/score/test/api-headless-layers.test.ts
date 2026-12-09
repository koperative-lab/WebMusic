// What a Score entry holds (DEC-164): stateless functions are the API's,
// objects are Headless, and the names Score shares with Audio carry its prefix.
import {describe, expect, it} from 'vitest';
import * as analyze from '../src/analyze/api';
import * as analyzeHeadless from '../src/analyze/headless';
import * as play from '../src/play/api';
import * as playHeadless from '../src/play/headless';

describe('Score API and Headless after DEC-164', () => {
  it('keeps the analysis projections in the API', () => {
    for (const name of ['projectNameplate', 'projectBasicInspection', 'projectRhythmPatternFlow', 'projectKeyFlow', 'soundingMidisAt']) {
      expect(name in analyze, name).toBe(true);
      expect(name in analyzeHeadless, name).toBe(false);
    }
    expect(typeof analyzeHeadless.createAnalysisFollower).toBe('function');
  });

  it('names the session and key detection after the score, as Audio names its after the clip', () => {
    expect(typeof analyzeHeadless.createScoreAnalysisSession).toBe('function');
    expect(typeof analyze.detectScoreKey).toBe('function');
    expect('createAnalysisSession' in analyzeHeadless).toBe(false);
    expect('detectKey' in analyze).toBe(false);
  });

  it('renders offline from the API only', () => {
    for (const name of ['renderScoreToBuffer', 'renderScoreToWav', 'bufferToWav']) {
      expect(name in play, name).toBe(true);
      expect(name in playHeadless, name).toBe(false);
    }
  });
});
