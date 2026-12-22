# Historical plans

This directory preserves proposals, implementation briefs and earlier review
snapshots. Their component lists, phase order, source-line citations and uses of
“current” describe the recorded baseline. They are not instructions to resume an
old backlog or evidence that a proposed capability shipped.

Start new work from [the development map](../README.md), [STATUS](../STATUS.md)
and [accepted decisions](../DECISIONS.md). Use the current
[component design contract](../design/COMPONENT-DESIGN.md) for a new capability.
The [Score review workflow](../log/2026-09-09-score-review-workflow.md) provides
an execution brief for an Audio review; these older expansion plans supply
context rather than its scope.

| Record | Historical scope | Current starting point |
|---|---|---|
| [The Component editor brought level with the App editor — 2026-12-06](2026-12-06-component-editor-alignment.md) | Accepted on 2026-12-06 (the best design on each choice, earlier ones not kept). What the 2026-12-05 Component-layer plan delivered and left open, what the App editor and its assistant gained since, a case built by operations only (Passage check), four phases and the choices as decided | [Component layer](../design/COMPONENT-LAYER.md) and STATUS APPS-01 |
| [Music software in the Component layer — 2026-12-05](2026-12-05-component-layer-music-software.md) | Accepted on 2026-12-05 (DEC-147, DEC-148). Keeps the baseline, the Component editor's interface as planned, the operations to add, the findings of the review (C1 to C12, G1 to G6), the Component layer's share of each phase and the choices as decided | [Component layer](../design/COMPONENT-LAYER.md) and STATUS APPS-01 |
| [Music software in the App layer — 2026-12-05](2026-12-05-app-layer-music-software.md) | Accepted on 2026-12-05 (DEC-141 to DEC-146). Keeps the baseline, the App editor's interface as planned, the ten phases toward interaction on the beat, audio computation and a workstation, and the choices as decided | [App layer](../design/APP-LAYER.md) and STATUS APPS-01 |
| [Modules in the packages' three forms — 2026-11-23](2026-11-23-modules-in-package-forms.md) | Order of work for DEC-097: object code in Kernel, Score, Audio and Bridge becomes Headless classes, API functions and restore registrations, and Studio takes the object language | [Package forms](../design/PACKAGE-FORMS.md) and STATUS FORM-01 |
| [Authored DSP modules — 2026-11-12](2026-11-12-authored-dsp-modules.md) | Proposal for authored DSP: a processor definition and worklet file become a module with the existing audio, note and control ports; direction accepted as DEC-073, with changes recorded in the design | [Processor modules](../design/PROCESSOR-MODULES.md) and STATUS DSP-01 |
| [Unified modular composition — 2026-11-06](2026-11-06-unified-modular-composition.md) | Roadmap U0–U10 making modular composition the only model across every Element, Headless runtime and API; U0 promotes its target model into the design | [Modular composition](../design/MODULAR-COMPOSITION.md), DEC-068 and STATUS MOD-15 |
| [Editing capabilities — 2026-10-13](2026-10-13-editing-capabilities.md) | Original proposal and P0–P8 sequence; P0 promoted to accepted design, with the current work consolidated into five phases P0–P4 | [Editing contracts and current roadmap](../design/EDIT-COMPONENTS.md#implementation-and-reference-delivery), DEC-053 and STATUS EDIT-01 |
| [Bridge sync design — 0.2](bridge-sync-design-0.2.md) | The master/follower contracts of `ScoreAudioSync` and Kernel's former `/sync` entry, removed by DEC-068 and archived from `bridges/README.md` by DEC-174 | [Bridge contracts](../design/BRIDGE-CONTRACTS.md) and [Modular composition](../design/MODULAR-COMPOSITION.md) |
| [Analysis workbench design](analysis-workbench-design.md) | Chordio workbench proposal and its visual prototype | [Analyze design](../design/ANALYZE-COMPONENTS.md) |
| [Analysis implementation brief](analysis-workbench-implementation-brief.md) | Source comparisons, implementation choices and verification notes | Analyze design and the owning references in [COMPONENTS](../COMPONENTS.md) |
| [Analysis workbench wiring](analysis-workbench-wiring.md) | Earlier composition and dependency proposal | [Architecture](../ARCHITECTURE.md) and [player binding](../design/PLAYER-BINDING.md) |
| [Score Analyze expansion](score-analyze-elements.md), [Score View expansion](score-view-elements.md) | Earlier element selection and expansion phases | [Analyze design](../design/ANALYZE-COMPONENTS.md) and [View design](../design/VIEW-COMPONENTS.md) |
| [Audio Analyze expansion](audio-analyze-elements.md), [Audio Play expansion](audio-play-elements.md), [Audio View expansion](audio-view-elements.md) | Earlier Audio element proposals and implementation corrections | STATUS and the current [Audio references](../../doc/src/content/docs/audio/index.mdx) |
| [Documentation site backlog](docs-site-backlog.md) | Earlier documentation work and completion notes | [Site plan](../docs/DOCS-SITE-PLAN.md), [conventions](../docs/DOCS-CONVENTIONS.md) and STATUS |
| [Repository review — 2026-08-22](repo-review-2026-08-22.md) | Earlier source and documentation findings | STATUS and the later [audit records](../audits/README.md) |

Preserve recorded bodies and their evidence. Add a dated navigation or correction
note when later work changes their interpretation; put accepted rules in their
current owner and remaining work in STATUS. New proposals should identify their
source baseline, scope and unresolved choices. Record completed review sequences
in [log](../log/README.md) and verification results in [audits](../audits/README.md).
