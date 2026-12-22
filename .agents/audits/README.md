# Audit records

Audits preserve findings, remediation and verification for a named source
baseline and environment. A copied report or a later merge does not validate
another checkout. [STATUS](../STATUS.md) owns current gaps;
[the development map](../README.md) routes to accepted contracts and the
[workflow logs](../log/README.md) explain completed review sequences.

Retained text evidence was normalized on 2026-10-22 and again on 2026-12-12:
local absolute paths and client-specific tool names became neutral
placeholders. `<local-worktree>` stands for the checkout, `<local-home>` and
`<local-downloads>` for the user's directories, and `<local-tmp>` for the
system's temporary directories. Findings, commands, counts and results were
not otherwise changed. New evidence is written with these placeholders;
`npm run check:format` rejects a machine's own directories in a tracked file.

| Date | Records | Evidence and reading boundary |
|---|---|---|
| 2026-12-18 | [Local audio DSP audit](2026-12-18-local-audio-dsp.md) | Scope reduction, reconstruction, timing and analysis regressions, package size and local benchmark conditions relative to `3f52f636`. |
| 2026-11-07 | [MOD-15 device acceptance](2026-11-07-mod15-device-acceptance.md) | Scripted Chromium evidence for rounds 11–18 (offline graph and edited-document renders, recorder desk routing, playlist, mixer, Quick Start, in-place score replacement) and the owner's manual checks, run in the [manual acceptance runner](../DEVELOPMENT.md#private-manual-acceptance-runner); it records no device results yet. |
| 2026-11-06 | [Modular composition coverage audit](2026-11-06-modular-coverage-audit.md) | Read-only static review of which sources, components and outputs use modular composition on `modular-redesign` at `fbb0925`; no runtime evidence. |
| 2026-10-17 | [Modular recovery and release fixes](2026-10-17/MODULAR-RECOVERY-AND-RELEASE-FIXES.md) | Source recovered from exact task-history edits and saved as a Git checkpoint; fresh RC-01–08 repair validation is recorded separately from unavailable historical screenshots and logs. |
| 2026-10-16 | [Modular release candidate review](2026-10-16/MODULAR-RELEASE-CANDIDATE-REVIEW.md), [evidence reproduction](2026-10-16/release-candidate-review-evidence/README.md) | Read-only follow-up finds eight additional lifecycle, timing, adapter and public-contract defects; fresh Node 22, native/browser and package-consumer evidence is distinguished from prior gates and unpublished release steps. |
| 2026-10-16 | [Modular release hardening](2026-10-16/MODULAR-RELEASE-HARDENING.md), [evidence reproduction](2026-10-16/release-hardening-evidence/README.md) | Two further reentrant lifecycle repairs, a scoped development dependency fix, and original public media with independent provenance and format checks; integrated verification is recorded in the report. |
| 2026-10-16 | [Modular release follow-up repairs](2026-10-16/MODULAR-RELEASE-FOLLOWUP-FIXES.md), [evidence reproduction](2026-10-16/release-followup-evidence/README.md) | Twelve further automation, envelope, readiness, packaging and editor findings; current verification and release boundaries are recorded separately from previous passes. |
| 2026-10-15 | [Modular release-readiness repairs](2026-10-15/MODULAR-RELEASE-FIXES.md), [evidence reproduction](2026-10-15/release-fix-evidence/README.md) | Follow-up repairs for eight runtime/editor defects, shared 0.3.0 dependency floors and release validation; date uses America/New_York and raw evidence keeps UTC timestamps. |
| 2026-10-16 | [Modular review fixes](2026-10-16/MODULAR-REVIEW-FIXES.md), [evidence reproduction](2026-10-16/fix-evidence/README.md) | Repairs for the 20 independently reproduced modular mixing, lifecycle, scheduling, envelope, project transaction and focus findings; the record distinguishes focused/native checks from integrated verification. |
| 2026-10-15 | [Modular third delivery](2026-10-15/MODULAR-THIRD-DELIVERY.md), [evidence reproduction](2026-10-15/third-evidence/README.md) | Shared scheduling and modulation phase, versioned project recovery, effect generation transitions and accessible patch editing; consult the record for verification status and limits. |
| 2026-10-15 | [Modular first delivery](2026-10-15/MODULAR-FIRST-DELIVERY.md) | Opt-in module/Session composition, stable inserts, shared controls, source regressions and native browser/offline audio evidence. |
| 2026-10-15 | [Modular second delivery](2026-10-15/MODULAR-SECOND-DELIVERY.md), [evidence reproduction](2026-10-15/second-evidence/README.md) | Per-voice ADSR, occurrence-owned note input, native CV/LFO, shared macros and automation; retained native signal and public-page evidence. |
| 2026-10-09 | [Component readiness and external preparation](2026-10-09/COMPONENT-READINESS.md) | Follow-up across all 24 tags, real player/follower composition regressions, external preparation and queue readiness, cancellation and bounded browser checks. |
| 2026-10-21 | [Editing branch review and repairs](2026-10-21-editing-review-fixes.md) | Repairs the CI-blocking ignored evidence links and the reproduced and static findings of a full branch review; lists deliberately unchanged decisions and current check results. |
| 2026-10-17 | [Editing target/session repairs](2026-10-17-editing-target-session-fixes.md) | Fixes stale waveform command targets, cancellation-time disposal reentry and paused Score session replacement; regression evidence and finite release exit criteria. |
| 2026-10-16 | [Editing post-fix release review](2026-10-16-editing-post-fix-review.md) | Two new P2 waveform-target and paused Score-session defects, with failing probes, current package checks and separately tracked publication prerequisites. |
| 2026-10-16 | [Editing recheck repairs](2026-10-16-editing-recheck-fixes.md) | Follow-up repairs and regression evidence for View rebinding, document abort callbacks, piano-roll commands, Audio history cleanup and segment labels. |
| 2026-10-16 | [Editing release recheck](2026-10-16-editing-release-recheck.md) | Four new P2 callback/rebinding/keyboard/history findings and a stale waveform label, with failing probes, current maintained tests and bounded WAV import/edit evidence. |
| 2026-10-16 | [Editing release fixes](2026-10-16-editing-release-fixes.md) | Repairs the five reproduced release-review findings, adds migration guidance and retains current regression/browser and artifact verification separately from publication. |
| 2026-10-16 | [Editing release review](2026-10-16-editing-release-review.md) | Five new reproduced selection, callback, atomicity and playback-binding defects; registry compatibility inspection and actual MIDI import/edit/download evidence, with package publication and site deployment boundaries. |
| 2026-10-15 | [Editing release-readiness follow-up](2026-10-15-editing-release-follow-up.md) | Audio interaction-session lease handoff and piano-roll keyboard selection repairs; current artifact checks and registry/authentication observations remain distinct from publication and deployment. |
| 2026-10-15 | [Editing review fixes](2026-10-15-editing-review-fixes.md) | Six reproduced lifecycle, command-target, shared-session, source-conflict, keyboard-selection and failure-result findings; repairs and current verification are separate from earlier interaction evidence. |
| 2026-10-15 | [Editing interaction acceptance and startup cleanup](2026-10-15-editing-interaction-acceptance.md) | Follow-up to P2–P4: retained intermittent startup-failure reproduction, macOS process-group probe, bounded cleanup changes and pending interaction/visual acceptance. Prior editing audits remain unchanged. |
| 2026-10-15 | [Staff-input editing P4](2026-10-15-staff-editing-p4.md) | Bounded notation entry, shared Score history/playback, staff Element boundary and current automated/browser evidence; distinguishes supported entry from complete engraving. |
| 2026-10-08 | [Component loading and waiting feedback](2026-10-08/COMPONENT-FEEDBACK.md) | Per-tag state coverage, shared square animations, source/DOM checks and bounded browser evidence; device and assistive-technology acceptance remain separate. |
| 2026-09-05 | [Project audit](2026-09-05/README.md), [repairs](2026-09-05/FIXES.md), [code alignment](2026-09-05/CODE-ALIGNMENT.md) | Read the original findings with the later repair records. Raw reproductions and logs remain in [evidence](2026-09-05/evidence/) and [repair evidence](2026-09-05/repair-evidence/); the [portable evidence manifest](2026-09-05/evidence/portable-evidence.json) locates retained log copies. |
| 2026-09-05 | [Development documentation review](2026-09-05/DEV-DOCS-REVIEW.md), [documentation reorganization](2026-09-05/DOCUMENTATION-REORGANIZATION.md) | Ownership, source alignment, checker coverage and the limits of the recorded documentation pass. |
| 2026-09-06 | [Documentation synchronization](2026-09-06/DOCUMENTATION-SYNC.md) | Branch-specific documentation checks; shared guidance did not merge runtime implementations. |
| 2026-09-08 | [Design contracts and reference compositions](2026-09-08/DESIGN-CONTRACTS.md) | Playback attachment, command authority and recorded browser smoke. Read its later integration note for the current decision identifiers and source ownership. |
| 2026-09-09 | [Score Play implementation](2026-09-09/SCORE-PLAY.md), [Score Play frontend source review](2026-09-09/SCORE-PLAY-FRONTEND.md) | Algorithm/lifecycle and source/DOM checks. The frontend report explicitly leaves rendered screenshot, touch and device acceptance open. |
| 2026-09-10 | [Score Headless reliability review](2026-09-10/SCORE-HEADLESS.md) | Public Play/Analyze/View export coverage, shared Core/I/O timing, independent algorithm cases, lifecycle repairs and integrated verification. Musical inference and browser/audio/device acceptance retain explicit limits. |
| 2026-09-10 | [Score API algorithm and contract review](2026-09-10/SCORE-API.md) | Root/model/time/JSON, complete I/O, stateless Analyze/Play/View and React contract coverage; independent arithmetic/format fixtures, reproduced repairs and explicit representation, interchange and inference limits. Builds on the preceding uncommitted Headless baseline. |
| 2026-09-10 | [Score and UIKit external styling review](2026-09-10/SCORE-STYLING.md) | Public token propagation, transparent surfaces, renderer colors, rounded frames, styling hooks and browser verification across Play/Analyze/View and UIKit. |
| 2026-09-11 | [Kernel release preparation](2026-09-11/KERNEL-RELEASE.md) | Runtime lifecycle and synchronization repairs, CommonJS export identity, public contract coverage, package/consumer validation and observed release prerequisites. |
| 2026-09-25 | [Audio Play review and repairs](2026-09-25/AUDIO-PLAY.md) | Playback callbacks, mix/queue state, source binding, capture readiness and stable meter ports; source tests and device acceptance remain separate. |
| 2026-09-25 | [Audio View review and opening performance](2026-09-25/AUDIO-VIEW.md) | Shared lazy demo analysis, bounded rendering, data caches and pointer/readiness regressions; CPU probes, browser observations and remaining binding gaps are distinguished. |
| 2026-09-25 | [Audio View track dragging](2026-09-25/AUDIO-VIEW-DRAG.md) | Relative scrubbing, viewport-only browsing, shared gesture ownership and compatibility; source and browser evidence have separate scopes. |
| 2026-09-25 | [Centered Audio View scratching](2026-09-25/AUDIO-VIEW-SCRATCH.md) | Follow-up to position dragging: scratch-session ownership, centered rendering and playback restoration; full checks, browser interaction and native output samples, with device acceptance limits. |
| 2026-09-25 | [Audio View inertia and spectral stability](2026-09-25/AUDIO-VIEW-INERTIA.md) | Follow-up to the original scratch backend: continuous audio phase, shared release motion/sound and stable spectral layers; native output, full checks, built CommonJS interoperability, site build and browser interaction results recorded; physical-device listening and latency remain unverified. |
| 2026-09-25 | [Audio waveform raster and spacing](2026-09-25/AUDIO-WAVEFORM-RASTER.md) | Follow-up to the gray waveform report: fractional bar opacity seams, a bounded integer-column raster and shared padding; native alpha measurements, full checks, site build and final layout/playback observations recorded. |
| 2026-09-25 | [Audio View frame cadence and demo density](2026-09-25/AUDIO-VIEW-FRAME-CADENCE.md) | Optional live-player frame observation, same-frame rendering and a fixed compact demo preset; verification pending. |
| 2026-09-25 | [Main Score and Agent Toolkit synchronization](2026-09-25/MAIN-SCORE-TOOLKIT-SYNC.md) | Main implementation restored alongside dev extensions; branch preservation, five-package checks and native page verification. |
| 2026-09-25 | [Main authority alignment](2026-09-25/MAIN-AUTHORITY-ALIGNMENT.md) | Corrected scope: exact main Score and Toolkit baseline with Audio/Bridge additions; current tests and inherited lint failures are distinguished. |
| 2026-09-26 | [Audio Player and companion composition](2026-09-26/AUDIO-PLAYER-COMPOSITION.md) | Central transport, linked queue/mixer/recorder, View meter migration, source-race fixes and current automated/browser evidence. |
| 2026-09-26 | [Audio Recorder naming and Play layout](2026-09-26/AUDIO-PLAY-LAYOUT.md) | Canonical recorder name, full-width Audio Play hosts, Score spacing parity, narrow-layout and interaction evidence. |
| 2026-09-26 | [Score Recorder standalone page](2026-09-26/SCORE-RECORDER-PAGE.md) | Dedicated page ownership, linked input demo, lifecycle and parameter regressions, browser recording and documentation build. |
| 2026-09-26 | [Analyze demo alignment](2026-09-26/ANALYZE-DEMO-ALIGNMENT.md) | Shared full-width layout, one demo per type-selected component, Audio host/Histogram repairs, and ten-page normal/narrow browser checks. |
| 2026-09-26 | [Score Analyze frame and startup correction](2026-09-26/ANALYZE-FRAME-AND-DEV-STARTUP.md) | Follow-up correcting the earlier bare-surface acceptance and destructive repeated Astro startup. |
| 2026-09-26 | [Score Analyze inspection redesign](2026-09-26/SCORE-ANALYZE-INSPECTION.md) | DEC-038 five-tool inventory, reusable interval/rhythm inspection, current-tree checks and bounded desktop/mobile browser evidence. |
| 2026-09-28 | [Local CI lint and attribution repair](2026-09-28/CI-LINT-AND-ATTRIBUTION.md) | Seven Score/UI diagnostics and Koperative metadata repaired in the dev tree and a local main worktree; Node 24 gates and main's release-baseline boundary are recorded separately. |
| 2026-09-29 | [Five-package 0.2.0 preparation](2026-09-29/RELEASE-0.2.0-PREPARATION.md) | Release metadata, Audio license notices, prepack guards, actual npm migration comparison and local release gates; publication and final registry verification remain manual. |
| 2026-10-15 | [Score editing P2](2026-10-15-score-editing-p2.md) | Document-bound native playback, HTML ownership and piano-roll editing; workspace/package checks, desktop/narrow browser interaction and measured offline PCM/MIDI round trips. The full gate's existing dev-server process-tree failure and live-audio/device acceptance limits are explicit. |

| 2026-10-15 | [Audio editing P3](2026-10-15-audio-editing-p3.md) | Asset/sequence history, document playback, waveform editing, processing and WAV export; full checks, external install and native offline PCM equality, with explicit pointer/screenshot/device limits. |

For a new audit, record the commit or working-tree baseline, scope, environment,
procedure, findings and actual command outcomes. Distinguish source inspection,
test doubles, rendered browser checks, audible measurements and device tests.
Link durable evidence beside the report and name unverified behavior explicitly.

Preserve previous measurements and failures. Add a dated correction or follow-up
when needed, linking to the earlier finding and the resulting change. Promote
accepted design into its owning document and current work into STATUS; an audit
is not a second live checklist. [Development](../DEVELOPMENT.md) owns the current
verification workflow.
