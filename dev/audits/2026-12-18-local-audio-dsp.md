# Local audio DSP audit

Compared the working tree for this change with `3f52f636` on macOS arm64
using Node 26.8.1 and the checked-in lockfile. Measurements cover the native
paths in Kernel and Audio. Absolute times depend on the host and workload.

## Scope and compatibility

- [Analyze Headless](../../packages/audio/src/analyze/headless/index.ts)
  now exposes five factories for clip analysis, realtime analysis, transients,
  streaming tempo and microphone tempo. The three experimental factories for
  cross-device projection, remote beat synchronization and relay hosting,
  including their types, have been removed. Applications importing those
  symbols from the earlier branch need to remove the imports. There is no
  distributed clock fallback.
- For local following, borrow the player's AudioContext and clock, pass
  microphone updates to `syncToBeat` and stop the tracker separately. Keep
  local capture and output delay estimation, input replacement and the
  opt-in route calibration cache. [Timing projection](../../packages/audio/src/analyze/headless/tempo-timing.ts)
  consumes audio frame dates. [Kernel scheduling](../../platform/shared-clock-injection.md)
  retains the Session timeline.
- [AudioAnalysisSession](../../packages/audio/src/analyze/headless/session.ts)
  owns edit detection, serialization and cache replacement. One shared
  [analysis path](../../packages/audio/src/analyze/core/analyze-clip.ts)
  applies task settings on both initial analysis and updates. A failed
  computation leaves the previous result in place. The session still
  compares decoded samples and retains the requested result arrays.
- No package manifests or lockfile changed. The native DSP paths still use
  Kernel's FFT and windows. Optional format and analysis adapters outside
  these paths retain their existing contracts.

## Findings and regression probes

| Area | Finding and change | Verification |
| --- | --- | --- |
| [Kernel spectral frames](../../platform/kernel/src/processor/spectral.ts) | A constant gain for two Hann windows modulated the output at half-window hops. Normalize by the squared window sum at each offset and prepare the completed-hop view once. Reuse reversed prefixes when building FFT tables. | With constant unit input, size 1024 and hop 512, steady output ranged from 0.666667 to 1.333333 before the change. Peak error fell below 0.0000002. [Tests](../../platform/kernel/test/musical-dsp.test.ts) exercise three overlaps, irregular blocks, startup and reset. |
| [Live stretch](../../packages/audio/src/play/core/stretch-worklet.ts) | Slow and downward-shifted grains could read past the clip. Loop alignment also skipped tempo-only changes. Reserve the final grain, reflect short seek tails and blend on loop wrap. | On a clean 220 Hz loop at 48 kHz and 0.75×, the largest adjacent sample jump fell from 0.929 to 0.0335. [Renderer tests](../../packages/audio/test/play/stretch-renderer.test.ts) include seek and end times. |
| [Resampling](../../packages/audio/src/play/core/pitch-resample.ts) | A fixed radius truncated the anti-alias filter at large ratios. Scale its support with the read step, bound it and reuse phases between grains and channels. | At 96 to 24 kHz and +24 semitones, a sine shifted to 115% of output Nyquist produced an alias at −69.2 dB relative to input, previously −21.5 dB. Also checked passband gain and 192 to 8 kHz. |
| [Onsets](../../packages/audio/src/analyze/core/onsets.ts) | A local rescan changed frame alignment, channel selection and thresholds. Reuse flux and magnitude summaries only for unmodified aligned pairs of frames. Reapply peak selection to the full sequence. | [Regression cases](../../packages/audio/test/analyze/session-incremental.test.ts) cover right-only input, distant threshold changes, aligned edits and fractional hops. All 210 seeded stereo edits at 44.1 kHz matched fresh analysis with a 512-sample window and hops of 128, 235 or 1024. |
| [Spectra](../../packages/audio/src/analyze/core/spectrogram.ts) | Onsets and chroma previously retained a complete spectrogram. A shared frame reader now feeds reductions directly. Each mel filter stores only its active bins. | [Mel tests](../../packages/audio/test/analyze/spectrogram.test.ts) compare with a dense reference. Single-channel mel, onset and chroma results matched the baseline exactly on the recording below. |
| [Loudness](../../packages/audio/src/analyze/core/loudness.ts) | Two filtered copies per channel and repeated reads of overlapping windows scaled poorly. State now crosses blocks, one scratch array is reused, and each interval contributes energy to all overlapping windows. | [Tests](../../packages/audio/test/analyze/loudness.test.ts) compare direct windows at three rates, including odd rounding. Whole-recording RMS, sample peak and 2,174 momentary values matched exactly. Integrated loudness differed by less than 0.000001 LU. |

Clean single-frequency probes across 88 piano pitches at 16, 44.1, 48 and
96 kHz gave a maximum error of 0.52 cents for `detectPitch` on 8192 samples.
Thirty-nine ten-second, regularly accented click tracks from 40 to 240 BPM
at 16, 44.1 and 48 kHz gave a maximum absolute error below 0.001 BPM.
These synthetic tests measure numeric accuracy on unambiguous signals.
They cannot predict octave selection on dense music, human phrasing or vocal
naturalness.

## Performance probes

Use `parseWav` on the pinned Arabesque No. 1 WAV, 44.1 kHz stereo,
9,601,920 frames. Exclude decode time. Alternate the baseline and current
CommonJS builds, discard two warm-up pairs, then take the median of seven
pairs using `performance.now()` and garbage collection before each timed
call. Use the first ten seconds of channel one except for loudness.

| Operation | Baseline ms | Revised ms |
| --- | ---: | ---: |
| `computeSpectrogram`, 2048 samples, hop 512, 128 mel bands | 170.06 | 47.92 |
| `detectOnsets`, 1024 samples, hop 256 | 62.26 | 41.55 |
| `computeChromagram`, defaults | 38.82 | 27.96 |
| `measureLoudness`, full stereo recording | 232.93 | 186.12 |

The loudness filter's PCM scratch space is capped at 8,192 Float32 samples.
On this recording it used 4,410 samples. The power and result arrays still
grow with the number of windows. This excludes the caller's decoded input.

On the first six stereo seconds, `timeStretch` at 0.8× produced 330,750
frames per channel with OLA, WSOLA, phase vocoder and hybrid. Median times
over three runs after warm-up were 1.51, 97.40, 407.59 and 496.47 ms.
`pitchShift` at +7 semitones retained all 264,600 frames and took 712.52 ms
without formant protection and 954.42 ms with it. Keep these synchronous
offline renders off the interaction and audio threads.

For the live renderer, measure 1,000 consecutive 128-frame calls after 200
warm-up calls on a two-second stereo loop at 0.8×. The test input combined
440, 620 and 1320 Hz. At 48 kHz, the 99th percentile was 0.049 ms at
unison, 0.133 ms at +7 semitones and 0.390 ms with that shift and formant
protection. One block lasts 2.667 ms. Node timings exclude browser scheduling,
other tracks and effects. They do not guarantee a glitch-free device workload.

Bundle the browser ESM entry `@webmusic/audio/analyze/headless` using
esbuild 0.28.2 with minification, target ES2022 and no source maps.
The complete export set dropped from 121,340 to 85,468 bytes, or 43,053
to 30,611 bytes with gzip level 9. Importing only the microphone factory
already allowed tree shaking and moved from 51,957 to 51,865 bytes.
These numbers describe that entry, not the full package or a host app.

## Remaining limits

The reported `truePeakDb` is a sample peak. Loudness has no layout-aware
LFE exclusion. A mono mix for chroma and clip onsets can cancel opposite
polarities. The streaming tempo tracker measures channels separately.
Physical latency, sustained browser load, live input changes and listening
quality on different voices and ensembles still need device acceptance.
