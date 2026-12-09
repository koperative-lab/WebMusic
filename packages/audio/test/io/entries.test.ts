// Audio I/O is its own entry (DEC-164): loading, decoding and WAV live at
// `@webmusic/audio/io`, the decode worker at `/io/worker-*`, and Play keeps
// playback and offline render. createAudioPlayerFromUrl loads through I/O.
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as io from '../../src/io';
import * as ioWorkerClient from '../../src/io/worker-client';
import * as play from '../../src/play/api';
import * as analyze from '../../src/analyze/api';
import * as analyzeHeadless from '../../src/analyze/headless';
import * as viewApi from '../../src/view/api';
import * as viewHeadless from '../../src/view/headless';
import * as load from '../../src/io/load';
import {createAudioClip} from '../../src/core';
import {createAudioPlayerFromUrl} from '../../src/play/headless';

afterEach(() => vi.restoreAllMocks());

describe('Audio entries after DEC-164', () => {
  it('reads and writes audio at io, and plays at play', () => {
    for (const name of ['loadClip', 'loadClipFromUrl', 'detectAudioFormat', 'formatFromExtension', 'decodeAudio', 'decodeAudioChunked',
      'parseWav', 'serializeWav', 'clipToWav', 'clipToBlob', 'DEFAULT_MAX_INPUT_BYTES']) {
      expect(name in io, name).toBe(true);
      expect(name in play, name).toBe(false);
    }
    for (const name of ['createDecoderWorker', 'handleDecodeRequest', 'createRequestTracker']) {
      expect(name in io, name).toBe(false);
      expect(name in play, name).toBe(false);
    }
    expect(typeof ioWorkerClient.createDecoderWorker).toBe('function');
    for (const name of ['renderClipWithEffect', 'renderAudioSequence', 'exportAudioSequenceWav', 'formatTime']) expect(name in play, name).toBe(true);
  });

  it('keeps the analysis worker client Headless, not in the API', () => {
    for (const name of ['createAnalysisWorker', 'configureAnalysisWorkerScriptUrl', 'handleAnalyzeRequest', 'createAnalysisWorkerState']) {
      expect(name in analyze, name).toBe(false);
    }
    expect(typeof analyzeHeadless.createAnalysisWorker).toBe('function');
  });

  it('exposes View\'s stateless reductions in the API and its objects in Headless', () => {
    for (const name of ['computeClipPeaks', 'peaksDuration', 'computePitchContour', 'fitPitchRange', 'pitchColumn', 'timeDomainColumn',
      'frequencyColumn', 'fitWaveformColumns']) {
      expect(name in viewApi, name).toBe(true);
      expect(name in viewHeadless, name).toBe(false);
    }
    for (const name of ['createAudioView', 'createLiveAudioView', 'LiveAudioView', 'createWaveformViewModel', 'createAudioTimeline']) {
      expect(name in viewHeadless, name).toBe(true);
    }
    expect('createLiveViewController' in viewHeadless).toBe(false);
  });

  it('loads a file into a new player in one call, decoding with the player\'s context', async () => {
    const clip = createAudioClip({sampleRate: 1_000, channelData: [new Float32Array(1_000)]});
    const loader = vi.spyOn(load, 'loadClipFromUrl').mockResolvedValue(clip);
    const context = {} as AudioContext;
    const player = await createAudioPlayerFromUrl('/wav/Arabesque%20No.1.wav', {audioContext: context, volume: 0.5, load: {format: 'wav'}});
    expect(loader).toHaveBeenCalledWith('/wav/Arabesque%20No.1.wav', {format: 'wav', context});
    expect([player.clip, player.volume]).toEqual([clip, 0.5]);
    player.dispose();
  });
});
