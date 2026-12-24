# Component design contracts

These documents own component responsibilities and composition intent. Start
with [Product](../PRODUCT.md), [Design principles](../DESIGN-PRINCIPLES.md) and
[Architecture](../ARCHITECTURE.md). [Decisions](../DECISIONS.md) records accepted
choices; [STATUS](../STATUS.md) distinguishes delivery from target design.

DEC-053 accepts the document/editor, playback and editable-View contracts below.
The [current five-phase roadmap](EDIT-COMPONENTS.md#implementation-and-reference-delivery)
groups delivery as P0 design, P1 Score foundation, P2 Score editing workflow,
P3 Audio single-file workflow and P4 staff editing; DEC-058 later replaced
P4's staff editing with the Score grid View. STATUS EDIT-01 tracks actual
delivery. The [dated proposal](../plans/2026-10-13-editing-capabilities.md) retains
its original phase sequence and alternatives.

| Contract | Use |
|---|---|
| [VISUAL-DESIGN.md](VISUAL-DESIGN.md) | The default theme, required for every UI the packages, the documentation site and an editor draw themselves: monochrome square controls, icon toolbars, in-component adjustment cards, hidden scrollbars and the acceptance checklist |
| [STYLING.md](STYLING.md) | Styling a presenter, an Element or a component with an author's own look: the style contract of every part, tokens, rules by part and state, skins for controls, declared image and font assets, where a project keeps them, and the development sequence (DEC-101) |
| [COMPONENT-DESIGN.md](COMPONENT-DESIGN.md) | Design questions, a copyable contract template and acceptance scenarios for any component |
| [EDIT-COMPONENTS.md](EDIT-COMPONENTS.md) | Document ownership, commands/history, editable Views, playback revision application and asset-backed audio editing |
| [PLAYER-BINDING.md](PLAYER-BINDING.md) | Borrowing Play data, state and time, including ownership, standalone use and open binding choices |
| [SHARED-CLOCK-INJECTION.md](SHARED-CLOCK-INJECTION.md) | Shared Session clock and scheduling boundaries: one authoritative timeline per Session, whose reference-time anchor the Score and Audio schedulers borrow |
| [KERNEL-LEDGER.md](KERNEL-LEDGER.md) | What Kernel admits, the capabilities extracted into it, their consumers and the policies that stay with the domains |
| [BRIDGE-CONTRACTS.md](BRIDGE-CONTRACTS.md) | What each Bridge entry owns: time axes, conversion limits and resource ownership between Score and Audio |
| [MODULAR-COMPOSITION.md](MODULAR-COMPOSITION.md) | Accepted modular redesign: capability contexts, typed ports, route ownership, shared effects/parameters and Session composition; the only composition model under DEC-068, with delivery recorded in STATUS |
| [ORGANIZATION.md](ORGANIZATION.md) | Nested components with inlets and outlets, presentation, comments and groups, presets and interpolation, and control mappings |
| [DEVELOPER-TOOLS.md](DEVELOPER-TOOLS.md) | Observing a running project, probes and watchpoints, scripts in a Worker, Web Audio Modules, and components as elements and exported code |
| [MUSIC-AUDIO-OBJECTS.md](MUSIC-AUDIO-OBJECTS.md) | Musical time and tempo, MIDI devices and clock, voices, shared buffers and sampling, spectral frames, multichannel cords, and device and network input |
| [MESSAGE-OBJECTS.md](MESSAGE-OBJECTS.md) | Messages as a Kernel port family, the modules that take and send them and the UI Kit's single-value controls |
| [PROCESSOR-MODULES.md](PROCESSOR-MODULES.md) | Authored DSP: shared processor definitions, per-context worklet preparation, the audio-thread kit and the step-by-step development sequence |
| [PACKAGE-FORMS.md](PACKAGE-FORMS.md) | What a graph places, in the packages' three forms: modules as Headless classes and API functions, structured project options, what stays Studio's, and the module behind each object (DEC-097) |
| [PARAMETERS.md](PARAMETERS.md) | One parameter surface for every module: an inlet for each parameter, controls that are views of a parameter, published parameters, bindings, authored code and plugins, with the development sequence (DEC-100) |
| [SEQUENCES.md](SEQUENCES.md) | Sequence data, its document, player and module, and their acceptance (DEC-095) |
| [APP-LAYER.md](APP-LAYER.md) | What an app is beyond its layout: the three kinds of endpoint and of choice, the Session and an app's own values, a page that shows, acts and changes scene, `mountApp`, gesture time, judging, analyzer outputs, the arrangement component and an app's document, with what each package adds (DEC-141 to DEC-146); implemented, except where it says **Target** |
| [COMPONENT-LAYER.md](COMPONENT-LAYER.md) | What a component is to an app: its four parts, a face declared by name with stable IDs, the bench it is proven on, what each editor owns, and the rules for an editor's operations (DEC-147, DEC-148); implemented, except where it says **Target** |
| [ANALYZE-COMPONENTS.md](ANALYZE-COMPONENTS.md) | Score's live analysis roles, sibling composition and Headless report boundary |
| [VIEW-COMPONENTS.md](VIEW-COMPONENTS.md) | Score's type-selected representations and separate engraving/view responsibilities |
| [STAFF-NOTATION.md](STAFF-NOTATION.md) | Written-time staff projection, beam grouping, glyph rendering and the boundary with page engraving |
| [PLAY-COMPONENTS.md](PLAY-COMPONENTS.md) | Score's playback, input and control roles with shared transport behavior |
| [AUDIO-PLAY-COMPONENTS.md](AUDIO-PLAY-COMPONENTS.md) | Audio playback, sequencing, mixing, recording and monitoring state/resource contracts |
| [AUDIO-ANALYZE-COMPONENTS.md](AUDIO-ANALYZE-COMPONENTS.md) | Audio performance analysis roles, borrowed playback and static report boundary |
| [AUDIO-VIEW-COMPONENTS.md](AUDIO-VIEW-COMPONENTS.md) | Audio projection roles, bounded drawing, data caches and responsive demo preparation |

The Score family records remain comparisons for Audio; the Audio Play, Analyze and View records
own their separate tasks and accepted contracts. Neither transfers verification
results between domains or branches.
Use the [review workflow and Audio starting brief](../log/2026-09-09-score-review-workflow.md)
to sequence algorithm, implementation, architecture and frontend acceptance.
Inspect Audio's actual source and public contracts before accepting the same
abstraction.

Find existing capabilities in [COMPONENTS](../COMPONENTS.md). Write public
member references using the [documentation templates](../docs/README.md).
Keep proposals in [plans](../plans/README.md) and dated findings in
[audits](../audits/README.md); promote accepted changes into their current owner.

Return to the [development entry point](../README.md).
