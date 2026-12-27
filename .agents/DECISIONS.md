# Accepted design decisions

> Current decision register. The product direction was confirmed by the maintainer on 2026-09-05. “Accepted” describes a design choice, not implementation completion. [STATUS](STATUS.md) tracks the remaining work; source and technical contracts are linked by [Architecture](ARCHITECTURE.md).

Decision entries retain their dated wording. DEC-046 supersedes DEC-021's
three-package branch split for source integration; it does not change what was
published in the first npm release. Read [STATUS](STATUS.md) and the target
branch's tracked files before making a delivery claim.

To find a decision without reading the register in order, use the generated
[decision index](DECISION-INDEX.md). It groups every entry by topic, names the
document that owns the current rule, and lists the later decisions that cite
each entry, which is where a refinement or replacement is recorded.

## DEC-001 — A toolkit that grows from demos to music applications

**Decision:** optimize for composable musical capabilities that can support interactive demos, music software, online workstations, and artistic installations.

**Reason:** the same musical material and behavior should survive changes in scale and presentation.

**Consequence:** application concerns such as project persistence, undo, collaboration, and arrangement/session editing need explicit application-layer designs. They are not implied by the existence of a player or mixer.

**2026-10-13 refinement:** [DEC-053](#dec-053--document-owned-editing-and-borrowed-playback)
assigns optional single-document history to domain editors. Project/global
history, persistence and collaboration retain the application boundary above.

**Owner:** [Product](PRODUCT.md).

## DEC-002 — Three interoperable integration choices

**Decision:** support Web Components, Headless objects, and API + UI composition. APIs and UI may also be used independently.

**Reason:** convenience and control are both legitimate needs; choosing a custom UI should not discard the runtime.

**Consequence:** public state, commands, ownership, and events are usable without an Element. Framework adapters wrap these contracts rather than redefine them.

**Owners:** [Product](PRODUCT.md), [Component design](design/COMPONENT-DESIGN.md).

## DEC-003 — Separate musical domains and a neutral presenter layer

**Decision:** Score and Audio do not depend on each other. Kernel contains domain-neutral primitives; UI contains domain-neutral presentation. Bridge owns code that needs both families.

**Reason:** symbolic and sampled music have different models, units, dependencies, and processing needs.

**Consequence:** cross-domain assembly is explicit; adding a shared helper to kernel or UI requires a domain-neutral contract. An Element composes Headless behavior and UI directly; no mandatory extra adapter class is introduced.

**Owner:** [Architecture](ARCHITECTURE.md), including all listed policy tables.

## DEC-004 — One authoritative transport timeline per musical session

**Decision:** participants that perform together follow one session time authority. Musical positions and audio samples map to its timeline explicitly. Independent sessions may remain independent.

**Reason:** playback, recording, analysis followers, and visual projections must agree after time mutations.

**Consequence:** shared AudioContext time alone is insufficient. Sharing a TransportClock instance requires explicit mutation authority and invalidation/re-arm semantics for future scheduled work. The direction is accepted; the concrete protocol and migration still require technical decisions and implementation.

**Owners:** [Architecture](ARCHITECTURE.md), [Shared-clock design](design/SHARED-CLOCK-INJECTION.md). Current readiness: STATUS.

## DEC-005 — Conversion declares information loss and assumptions

**Decision:** Bridge connects domains through named operations, not an implicit claim of lossless equivalence.

**Reason:** rendering chooses a sound realization; transcription estimates notes and timing from audio.

**Consequence:** document units, offsets, tempo/BeatGrid assumptions, sample rate, engine requirements, and what is inferred or lost. Keep family-neutral note events in Audio and Score construction in Bridge.

**Owner:** [Bridge](../packages/bridge/README.md).

## DEC-006 — Reuse through explicit resource ports

**Decision:** integrate existing formats, engines, timbres, renderers, algorithms, workers, and external inputs through explicit interfaces and optional capabilities.

**Reason:** the toolkit should compose existing resources without forcing every application to install every engine.

**Consequence:** distinguish install-time optionality, static entry requirements, runtime capabilities, and licensing/resource costs. Report unavailable features through declared failure paths; do not silently reinterpret data.

**Owners:** [Architecture](ARCHITECTURE.md), package integration references.

## DEC-007 — State and resource ownership are reviewable contracts

**Decision:** each state value and resource has an explicit owner. Borrowed resources are retained by their owner; created resources have a cleanup path.

**Reason:** composition, asynchronous operations, and repeated mounting otherwise produce duplicate state, stale starts, and leaks.

**Consequence:** designs cover cancellation, late results, reentrancy, partial failure, and disposal as well as successful playback. A presenter owns its DOM and subscriptions, not the bound music engine.

**Owner:** [Component design](design/COMPONENT-DESIGN.md); concrete lifecycle contracts live with each capability.

## DEC-008 — Reusable behavior with replaceable visual expression

**Decision:** ship usable presenter defaults and expose stable styling/interaction seams, while allowing custom surfaces and entire replacement UIs.

**Reason:** dense music software and expressive installations can share behavior while looking different.

**Consequence:** public tokens, parts, and named node accessors are deliberate APIs. Private selectors and DOM order are not. Styling choices preserve interaction semantics; accessibility is included in acceptance.

**Owner:** [Design principles](DESIGN-PRINCIPLES.md), with package-specific mechanics in the UI reference.

## DEC-009 — Add components for distinct contracts

**Decision:** a new public component must provide a distinct task, data/lifecycle contract, or reusable interaction. Fixed configurations and compositions can remain examples or modes.

**Reason:** a large inventory of near-identical tags increases choice and maintenance cost without increasing capability.

**Consequence:** a declaration or companion may share one workflow page while retaining an explicit catalog entry. Historical expansion plans record options and rejections, not a target count to rebuild.

**Owner:** [Component design](design/COMPONENT-DESIGN.md), page ownership in [Site plan](docs/DOCS-SITE-PLAN.md).

## DEC-010 — Documentation has explicit owners and derived inventories

**Decision:** separate current intent, implementation status, public reference, contributor workflow, and historical evidence. Generate inventories from the files and catalogs they describe.

**Reason:** multiple hand-maintained copies of counts, completion states, and rules already drifted.

**Consequence:** STATUS is the current work list; historical reports link forward. Template rules map to named checks or manual acceptance. A green check proves only its documented scope.

**Organization update (2026-09-09):** repository-wide guidance lives under
`dev/`, with component design, documentation authoring and release operations in
their own directories. AGENTS and its tool-specific symlink route through maintained
directory indexes. Package/platform contracts remain beside source; archived
release machinery remains beside its historical scripts. Generated inventories
provide discovery without substituting for these reading routes.

**Organization update (2026-09-25):** `AGENTS.md` is the sole maintained agent
instruction entry point. The earlier tool-specific instruction symlink is retired; current
guidance and generated inventories no longer require it.

**Owner:** [Documentation entry point](README.md), [Conventions](docs/DOCS-CONVENTIONS.md).

## DEC-011 — Analyze and View can borrow a player's data and state

**Date / status:** 2026-09-06; accepted composition direction. Concrete new
members and unresolved options remain design work, not published APIs.

**Problem:** attaching companion components currently exposes inconsistent
event and data bindings, requiring application glue or repeated data inputs.

**Decision:** playback-connected Analyze and View may bind to Play as the source
of loaded data, current state, and authoritative playback position. The same
behavior must be composable through Web Components, Headless, and API + UI.
Data-only operation remains available where appropriate.

**Alternatives considered:** requiring repeated `src` inputs for every companion;
embedding all readouts and analysis inside the player; or creating a player per
view. These obscure data ownership, constrain layout, or duplicate playback state.

**Consequences:** companions borrow resources and subscribe to current state and
changes; they do not create another transport. Interactive companions delegate
authorized commands to the owner. Preserve the capability dependency rules through
structural contracts and explicit composition. This binding is distinct from
cross-domain shared-clock injection and does not require that protocol to ship first.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), companions borrow through the Kernel `source` and `transport` port families, by containment or `input`; the `player=` attribute is retired. Borrowing semantics are unchanged: no second transport, delegated commands and data-only operation.

**Owner:** [Player binding design](design/PLAYER-BINDING.md), including the maintainer's
target markup and unresolved contract choices. STATUS owns delivery gaps.

**Verification implications:** cover initial attachment, data readiness and
replacement, pause/seek/rate/loop, note identity, multiple companions, rebind and
cleanup with actual supported player modes. Public examples must continue to use
implemented members until the corresponding contract ships.

## DEC-012 — Atomic musical surfaces with explicit sibling composition

The initial tag inventory below is narrowed by DEC-014; its composition rule remains in effect.

**Date / status:** 2026-09-08; accepted and implemented, browser acceptance pending.

**Problem:** moving a workbench into several differently named tags still leaves
keyboards, staffs, fretboards and settings inside each analysis. The application
cannot independently compose or reuse those surfaces.

**Decision:** every Analyze component owns one core musical surface. Key, chord,
Roman, motif and voice-leading lanes stay separate; live chord naming is only a
nameplate. Key wheels, candidate rankings, pitch evidence and chord history have
their own Analyze tags. Reusable keyboard, current-staff, fretboard and whole-score
views are explicit siblings bound to the same player.

Display configuration belongs to each tag's attributes and application-owned
controls. Each Analyze tag-owned live demo pairs one player with that component;
optional supporting views belong to separate composition examples. External
Parameters configure displayed elements and can set native `hidden` when a
composition includes optional siblings. Musical interactions, such as seeking a
chord or selecting an alternate interpretation, stay with the surface that gives
them meaning.

**Alternatives considered:** internally reproducing the full workbench in each
feature tag; merely hiding its dock controls; or building separate player engines.
These retain coupling, hidden computation or duplicated playback authority.

**Consequences:** reuse algorithms and lifecycle infrastructure while keeping
rendering and computation scoped to the selected surface. The `analysis-view`
name remains a type-selected single surface, but its combined-workbench UI and
`show`/`shell`/`range`/`tuning` controls are removed. Existing callers migrate
supporting displays to sibling tags. DEC-009 applies to distinct musical tasks;
DEC-011 supplies their shared data/state connection. Play retains audio ownership.

**Owner:** [Atomic Analyze and View design](design/ANALYZE-COMPONENTS.md).

**Verification implications:** exact public surfaces, one rendered core, no
internal pitch displays/settings, independent external control and visibility,
copy/reset round trips, player data/snapshot reuse, correct seek units,
evidence-unit labels, lifecycle cleanup and browser/audio acceptance.

## DEC-013 — Live Analyze Elements and Headless score reports

DEC-014 further narrows the retained live Element inventory; report ownership is unchanged.

**Date / status:** 2026-09-08; accepted.

**Problem:** whole-score summary cards, histograms and rhythmic vocabularies
remain reports even when decorated with a playback cursor or occurrence link.
They crowd the Analyze Element collection with interfaces whose main result
does not develop during a performance.

**Decision:** Score Analyze Elements present playback position, current notes or
accumulating performance evidence. Remove `score-analysis`,
`analysis-histogram` and `rhythm-patterns`, including their individual
registration helpers and the former `defineScoreAnalysisElements` pair helper.
Keep `createScoreReport` in Headless and `distributions`/`rhythmPatterns` in
the Analyze API; document their custom report workflow under Headless.

Player-bound key wheels, candidate rankings and pitch evidence consume actual
note activity. Waiting and reset states do not substitute full-score statistics.
Their existing explicit standalone inputs remain available without a player.
The score-following analysis lanes and timeline retain musical navigation.

**Consequences:** this refines DEC-012's atomic surface rule. Report logic and
neutral UI presenters remain reusable without retaining report custom elements.
Old report URLs redirect to the Headless workflow. Tag-owned live demos continue
to contain only their player and current component, configured by Parameters.

**Owner:** [Analyze component design](design/ANALYZE-COMPONENTS.md) and the
[Score report reference](../doc/src/content/docs/score/api/analyze.mdx#reports).

**Verification implications:** retired tags are absent from exports,
registration, catalogs and navigation; retained live evidence updates from note
events and clears appropriately; report APIs, demos and redirects remain usable.

## DEC-014 — Five task-specific Analyze Elements

DEC-038 supersedes this five-tag Element inventory; its distinction between
task-specific surfaces and code-only specialist algorithms remains relevant.

**Date / status:** 2026-09-08; accepted.

**Problem:** even after reports moved out of Elements, diagnostic rankings,
pitch evidence, secondary visualizations and generic aliases made the collection
hard to choose from. Atomic rendering alone does not justify a public tag.

**Decision:** retain five distinct performance and practice tasks:

| Element | Task |
|---|---|
| `chord-analysis` | Follow and navigate a score's chord progression |
| `live-chord-analysis` | Name the sounding chord and inspect alternate readings |
| `key-analysis` | Follow and navigate score key changes |
| `roman-analysis` | Read harmonic degrees and function in context |
| `voice-leading-analysis` | Inspect voice contours and navigate issues |

Remove `key-candidates`, `pitch-evidence`, `key-wheel`, `chord-history`,
`motif-analysis`, `analysis-view` and `analysis-timeline`, their classes,
registration helpers, demos and catalog entries. Prune their private Element
rendering and state paths. Do not recreate them as modes inside retained tags.
Headless/API algorithms and neutral presenters remain available. The removed
history wrapper does not imply a new Headless history factory.

**Alternatives considered:** hiding tags only in navigation would retain their
maintenance and selection cost. Merging every display into one configurable
Element would reverse DEC-012. Keeping separate current-chord and progression
tags is deliberate: one accepts note activity, the other supplies score context
and seeking. Key changes and Roman harmonic function also answer different tasks.
Voice-leading preserves the explicitly requested voice-inspection use case.

**Consequences:** this supersedes the inventories in DEC-012 and DEC-013 while
preserving their one-surface, external-Parameters and explicit-composition rules.
There is no note-only key-diagnostic Element; custom callers can use
`createLiveKeyTracker`. Former generic Element users choose the relevant fixed
tag. Old URLs redirect to the appropriate retained or Headless/API reference.

**Owner:** [Analyze component design](design/ANALYZE-COMPONENTS.md) and the
[Analyze Element reference](../doc/src/content/docs/score/element/index.mdx#analyze).

**Verification implications:** assert exactly five registrations and public
classes, preserve underlying Headless/API capabilities, migrate shared lifecycle
and seek regressions to retained tags, and verify the five isolated player-bound
demos, external Parameters, reset behavior and redirects.

## DEC-015 — Type-selected Score View families

**Date / status:** 2026-09-08; accepted.

**2026-10-13 extension:** [DEC-053](#dec-053--document-owned-editing-and-borrowed-playback)
adds optional document-bound editing and focused keyboard interaction to existing
View surfaces. The original passive usage below remains valid; runtime editing
is implemented, and STATUS EDIT-01 tracks its remaining verification.

**2026-11-04 refinement:** [DEC-056](#dec-056--score-view-draws-three-types-annotations-only-on-staff)
removes the `map` and `thumbnail` types below and limits score annotations to
`staff`. The three-family structure and the remaining type-switch guarantees
are unchanged.

**Problem:** separate tags for keyboard, current-note staff and fretboard repeat
one held-note input contract. Separate map and thumbnail tags repeat Score input
and loading, making the View catalog and composition examples harder to choose.

**Decision:** retain three View Elements. `score-view` selects `piano-roll`,
`staff`, `waterfall`, `map` or `thumbnail`; `pitch-view` selects `keyboard`,
`staff` or `fretboard`; `sheet-view` keeps its independent optional OSMD engraving
contract. Each instance renders only its selected type, and applications use
sibling instances to show several representations simultaneously. Parameters
controls type and presents only relevant options outside the component.

Type switches preserve resolved data and borrowed player state. Pitch types
share one held-note tracker; map and thumbnail do not instantiate a full
playback visualizer. Thumbnail stays a passive preview. Map borrows the same
native Score and nominal timeline as other score types and converts seek units
explicitly. No type owns a player, synth or musical clock.

**Alternatives considered:** retaining aliases would keep the redundant public
inventory. Combining every View into one tag would mix note activity with whole
Score input and optional engraving resources. Keeping map and thumbnail separate
would duplicate source loading and require separate player-binding fixes.

**Consequences:** remove the five old View tags and their class/registration
exports; redirect old pages to the retained families and document type migration.
The underlying API/Headless/render helpers remain. This refines DEC-012's View
inventory while preserving its explicit sibling composition and external control
rules; DEC-014's five Analyze tasks remain unchanged.

Responsive presentation preserves readable musical geometry inside a
shrinkable host. Reuse UIKit's scrolling pitch surfaces and Stage minimum
drawing width; settings must not reload borrowed data. Waterfall's Element
injects the shared keyboard through a structural render port, while the
explicit render entry retains its independent fallback and has no static UI
dependency. Source and owning references define the port and styling options.

**Owner:** [View component families](design/VIEW-COMPONENTS.md) and the
[View reference](../doc/src/content/docs/score/element/index.mdx#view).

**Verification implications:** exact registrations/exports; source and note
identity across type switches; no duplicate borrowed subscriptions; cheap
thumbnail/map paths; non-unit-rate and failed map seeks; responsive rendering;
conditional Parameters, Copy/Reset and old-route migration.

## DEC-016 — Play roles share transport behavior without merging unrelated tasks

**Date / status:** 2026-09-09; accepted.

**Problem:** Play's transport already accepts Score, Rack and borrowed controller,
but its imperative methods and documentation did not consistently reflect those
modes. A raw tag count obscures the separate role of a nonvisual declaration.

**Decision:** retain the five interactive roles `score-player`,
`rack-control`, `note-input`, `score-recorder` and `synth-panel`, plus nonvisual
`rack-part`. Reuse existing layout/section options and one player facade family.
Expose live readback and fraction seeking through each built-in handle, keeping
optional members for custom legacy handles. Rack uses its existing member
transport axis; nominal single-score seeking explicitly rejects there.

Preserve authored composition across player mode switches, use one authoritative
owner for input/recording state, and preserve Synth Panel route ports for
same-context DSP replacement. UI configuration remains external. No new tag,
shared-clock implementation or Rack companion snapshot is implied.

**Alternatives considered:** a player `type` combining mixing, input, recording
and synthesis would mix different inputs, clocks and resource owners. Additional
transport aliases would repeat the same command adapters. Retaining silent Rack
no-op methods would leave imperative and presenter behavior inconsistent.

**Consequences:** existing tag names remain stable. Callers using Rack nominal
seek must choose transport seconds or a fraction. Stable DSP ports avoid
reconnecting application routing after every same-context section edit; context
replacement still requires reconnecting. Frontend and real-device acceptance
remain distinct follow-up work.

**Main integration clarification:** retain the existing `score-player`
canonical entry and `simple-score-player` compatibility constructor/tag over
one implementation. Retain main's published Synth dry-bypass contract: with a
context, input/output ports remain available and stable even when no DSP section
is active. This preserves existing application routes while adding the reviewed
replacement and rollback guarantees. The earlier feature audit's dormant-port
behavior is historical evidence, not the integrated public contract.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), the roles remain as module roles — `score-player` is a Source and, when outermost, the Session provider; `score-rack-control` a Rack; `score-rack-part` a Source; `score-note-input` a note Source; `score-recorder` a note sink producing a source; `score-synth-panel` a control view or processor. Rack member-axis seek becomes Session-seconds seek on the Session provider.

**Owner:** [Play component design](design/PLAY-COMPONENTS.md) and the
[Play Element reference](../doc/src/content/docs/score/element/index.mdx#play).

**Verification implications:** exercise actual engine failures, source/descriptor
replacement, callback reentrancy, suspended audio clocks and external connection
identity. Check exact mode capabilities and borrowed cleanup without claiming
sample-accurate group synchronization from unit tests.

The following decisions were integrated from the original main draft snapshot
`7340408`. That snapshot used DEC-013–DEC-016 for these contracts; they are
registered here as DEC-017–DEC-020 to preserve the reviewed Score decisions
already on main. Dated evidence keeps its original identifiers and states this
mapping explicitly.

## DEC-017 — Shared nonvisual playback attachment

**Date / status:** 2026-09-08; accepted. Checkout-specific delivery belongs to STATUS.

**Problem:** event-only connections omit initial state, resolved source data and
note occurrence identity. Repeating structural contracts in every Element makes
Headless composition and source replacement inconsistent.

**Decision:** place the Score playback-source contract in Score's shared core,
exported through its existing model entry. Play produces it; Analyze and View
consume it without importing Play. It exposes coherent snapshots and subscription,
source revision/readiness, explicit position units, note occurrences and optional
commands. DOM `player` selectors resolve this nonvisual connection.

**Alternatives considered:** importing sibling engines, putting Score models in
Kernel, or requiring every consumer to reconstruct state from DOM events.

**Consequences:** independent engines and domain boundaries remain intact. A
consumer requests only available capabilities. Native player data is borrowed;
explicit local data remains a separate, documented source choice. Compatibility
event sources remain usable with explicitly narrower guarantees.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), the Score playback source stays in Score core as the payload of the Kernel `source` port (schema `webmusic.score`). DOM `player` selectors are replaced by `input` and containment; compatibility event sources are retired.

**Owner:** [Player binding](design/PLAYER-BINDING.md) and Architecture.

**Verification implications:** initial/reentrant subscription, late attachment,
source replacement, non-unit-rate seek, equal-pitch polyphony, unavailable data,
and teardown must be covered through public contracts.

## DEC-018 — Observable transport commands on a stable position axis

**Date / status:** 2026-09-08; accepted. Checkout-specific delivery belongs to STATUS.

**Problem:** a shared clock reader cannot invalidate previously scheduled sound;
ambiguous seconds and fire-and-forget commands can leave views reporting a
position that playback did not accept.

**Decision:** evolve the existing TransportGroup authority with revisioned command
outcomes and coherent snapshots. New position/seek contracts use the declared
content axis independent of playback rate. Participant mappings distinguish that
axis from local content position, audio reference time and loop phase. Existing
command methods remain compatibility surfaces over the same authority.

**Alternatives considered:** a globally shared writable clock, a separate Session
class in every domain, or rate conversion independently implemented by every view.

**Consequences:** successful, superseded and failed work are distinguishable;
participants cancel and re-arm through their actual scheduling capabilities.
Affine mapping remains a useful default, while arbitrary warping and precise
independent loop scheduling require separate contracts and evidence. The protocol
does not imply shared-instance clock injection or sample-accurate sound.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), commands and outcomes are exposed through the Kernel `transport` port over the Session. `TransportGroup` becomes a Session internal and Kernel's `/sync` entry is no longer public; player command methods delegate to the transport port.

**Refinement (2026-12-24):** under
[DEC-196](#dec-196--a-session-waits-for-its-sound-and-follows-a-stream) a
Session that waits for its sound says so in its snapshot beside `paused`, and
no command queues behind a start that waits.

**Owner:** [Shared-clock design](design/SHARED-CLOCK-INJECTION.md), Kernel
transport/synchronization and Bridge references.

**Verification implications:** command ordering, reentrancy, preparation failure,
replacement, participant rate/offset mapping and two independent groups must be
verified; audible precision remains a measured acceptance boundary.

## DEC-019 — Compositions demonstrate the toolkit; modes have explicit contracts

**Date / status:** 2026-09-08; accepted. Checkout-specific delivery belongs to STATUS.

**Problem:** a full application shell can become the only reusable surface, while
permissive mode option bags hide unsupported configuration and introductory pages
expose architecture choices before a dependable musical result.

**Decision:** support Chordio and MVMNT experiences as compositions of reusable
musical behavior and presentation. Preserve convenient complete presets, while
allowing their constituent capabilities to be used independently. New programmatic
mode configuration selects the mode and compatible options together and reports
invalid combinations. Beginner routes first provide a runnable audible task;
subsequent examples show the same task at different integration depths.

**Alternatives considered:** a universal workbench as every application's layout,
a tag for each visual variation, and silently ignored programmatic options.

**Consequences:** existing permissive APIs may remain migration surfaces. Distinct
tasks/lifetimes justify separate components; counts and directory symmetry do not.
The reference application proves shared contracts through source replacement,
late followers, seek/rate/loop and cleanup before further primitive expansion.

**Owner:** [Component design](design/COMPONENT-DESIGN.md), [Product](PRODUCT.md),
[Site plan](docs/DOCS-SITE-PLAN.md) and each capability's public reference.

**Verification implications:** mode validation must preserve the current view on
failure. Reference examples must exercise real resources, user gestures and
teardown; documented limitations stay visible.

## DEC-020 — One page per family start, and one inventory per form

**Date / status:** 2026-09-08; accepted. Checkout-specific delivery belongs to STATUS.

The Score family page's walkthrough responsibility is refined by DEC-022 below;
the single family route and form-inventory decisions remain in effect.

**Problem:** a reader arriving at a family met two orientation pages before any
runnable result — a scope Overview and a separate Getting Started — and then met a
third Overview inside every capability group. Nine navigation pages per family
described the same nineteen owning pages. The split also forced each capability
Overview to restate the group's registration and theming, so a shared rule was
maintained in three places per family and could disagree with itself.

**Decision:** the family route `/<family>/` owns scope, the capability table, full
installation and the progressive walkthrough as one page. Each form keeps exactly
one inventory for the whole family — `/<family>/element/` for tags, registration
and shared theming, `/<family>/headless/` for export ownership — each with a
section per capability. A capability group expands directly to the pages that own
an element or an object; it has no Overview leaf, matching the rule UI presenter
classes already followed. Removed routes redirect to the surviving inventory, and
older redirects that targeted them were repointed rather than chained.

**Alternatives considered:** hiding the capability Overviews from the sidebar while
leaving the pages and their duplication in place; keeping the Overviews and
deleting only Getting Started; and distributing every export name onto its leaf
page with no inventory at all, which would have removed the completeness check.

**Consequences:** the Headless export table is the completeness check at family
level rather than capability level, and `check:docs` reads the family inventory
together with the capability's object pages. The two inventories stay hidden from
the sidebar, so the family page and the API pages are responsible for linking
them; a form inventory that nothing links becomes unreachable. Bridge keeps its
own Overview shape, because a single-entry package has no capability groups to
collapse.

**Owner:** [Site plan](docs/DOCS-SITE-PLAN.md), [Conventions](docs/DOCS-CONVENTIONS.md) and
the three page templates.

**Verification implications:** `checkCapabilityGroups` now rejects a capability
`index.mdx` instead of requiring one, and asserts the family element inventory
exists and carries no demo. The capability-Overview title rule is gone, and with
it the only machine check on those titles. A static redirect drops the URL
fragment, so an anchored inbound link must be repointed at the surviving heading
rather than left to bounce. `checkLinks` now fails a repository link that resolves
only through a redirect, so this cannot regress silently; a redirect still serves
an external bookmark.

## DEC-021 — First release contains Kernel, UI Kit and Score

**Date:** 2026-09-10. **Status:** Accepted for the first-release branch split.

**Problem:** Audio and Bridge need continued development while the initial
release concentrates on symbolic music and its shared infrastructure.

**Decision:** `main` contains Kernel, UI Kit and Score. Audio and Bridge source,
tests, public documentation and demos continue on `dev`. UI Kit remains a
separate package supporting Score Elements and visual renderers. Score retains
sound playback and its three integration choices. The long-term cross-domain
architecture remains accepted.

**Alternatives considered:** leaving deferred packages in the main workspace but
excluding only npm publication; removing UI without replacing Score's presenter
imports. Both would make the checkout disagree with its usable release surface.

**Consequences:** package policy, build order, workspace references, consumer
checks, release manifests, documentation catalogs and navigation must describe
the same three-package release. Keep dev-only Audio/UI capabilities while
integrating main fixes. Existing uncommitted Score work is preserved separately.

**Owner:** [Release policy](release/RELEASING.md), [Architecture](ARCHITECTURE.md)
and [Status](STATUS.md).

**Verification implications:** run the full check and docs build for `main`,
verify packed external-consumer imports, and validate the merged `dev` baseline
separately. Branch preparation does not publish npm packages or deploy docs.

## DEC-022 — Keep the Score overview focused on orientation and setup

**Date / status:** 2026-09-10; accepted from the maintainer's page review.

**Problem:** the Score overview repeats working examples already owned by Quick
Start and the capability references, including a live workbench above navigation.

**Decision:** `/score/` owns package scope, capability navigation, installation
and registration guidance. Remove its live workbench and capability code
walkthroughs. Quick Start owns the first composed player example; detailed usage
stays with the owning Element, Headless, API and presenter pages.

**Alternatives considered:** removing only the live widget while retaining the
long code walkthrough; keeping duplicate examples on both orientation pages.

**Consequences:** preserve installation instructions and the family/inventory
routes from DEC-020. Update inbound example links and Introduction's description
of the Score page. This is a documentation change, not a package API change.

**Owner:** [Site plan](docs/DOCS-SITE-PLAN.md).

**Verification implications:** check links and anchors, regenerate documentation
inventories, and verify the built Score page has no workbench or demo bundle.

## DEC-023 — Classify UI Kit by interaction and presentation responsibility

**Date / status:** 2026-09-10; accepted from the maintainer's UI Kit review.

**Problem:** the presenter catalog mixes value editors with generic panels and
mixes analytical readouts with render hosts, status and row navigation. The
overview also substitutes Element subclassing for the product's API + UI path,
making independent presenter use harder to discover.

**Decision:** use six functional groups: Transport and navigation, Parameters
and modulation, Mixing and capture, Note input, Views and analysis, and Layout
and feedback. Put TrackList beside transport/navigation and Panel, Stage,
Status and Workbench under layout/feedback. Preserve the independent contracts
for input versus passive pitch views, reports versus live readouts, and
snapshot, rendering and frame-pull lifecycles. Lead the overview with npm
installation and a direct mount against application-owned state.

**Alternatives considered:** preserving the five groups while changing only
labels; classifying by consuming Score Element; merging input/readout contracts
because they share a visual; creating one category for every API shape.

**Consequences:** npm subpaths remain unchanged. Keep existing category URL
segments when only their label changes; redirect moved page routes and update
all maintained inbound links. Catalog composition details are secondary to
choosing a presenter. A behavior-only Element has no applicable presenter,
and a presenter without a current Element consumer remains independently usable.

**Owner:** [Site plan](docs/DOCS-SITE-PLAN.md), the presenter catalog, the
classification policy and the UI package reference.

**Verification implications:** reconcile catalog membership, sidebar labels,
public pages, redirects and generated inventories; check the direct npm example
against public declarations. Layout categories do not establish uniform
rendering or accessibility; verify those against each entry's actual contract.

## DEC-024 — Engrave scrolling staff notation from written Score data

**Date / status:** 2026-09-11; accepted from the maintainer's staff-notation review.

**Problem:** the staffrender adapter receives pitch and quantized timing after
written duration, rests, voice relationships and clefs have been discarded.
Triplet eighths appear as individual flags with incorrect values, and authored
clefs and changing measure boundaries cannot be reproduced from that input.

**Decision:** keep `<score-view type="staff">` and its existing renderer API,
but project the original Score's written notes and measure grid separately from
the sounding-note sequence. Preserve notation metadata in the model and I/O.
Implement meter/voice-aware beam grouping in View core and use MIT-licensed
VexFlow 4.2.5 on the browser `/render` path for SVG glyphs and beam geometry.
Use the inspected MuseScore rules as a behavioral reference, with independent
implementation and tests. No MuseScore source is included in WebMusic.

**Alternatives considered:** adding beams over staffrender's quantized glyphs
would preserve incorrect durations and clefs; making OSMD mandatory would change
the optional page-engraving lifecycle; translating MuseScore's engraving engine
would introduce a different implementation and licensing scope.

**Consequences:** written rational time and source identity remain authoritative;
playback still uses the borrowed nominal timeline. No new Element option or
clock is introduced. Staff spacing becomes notation-aware, so explicit rhythmic
spacing can expand to fit glyphs. `sheet-view` remains the separate optional
page-engraving surface from DEC-015. Full MuseScore layout parity, cross-staff
or cross-measure beams, nested tuplets and complete expressive engraving are
not implied by this change.

**Owner:** [Scrolling staff notation](design/STAFF-NOTATION.md),
[View component families](design/VIEW-COMPONENTS.md), Core/I/O notation contracts.

**Verification implications:** test MusicXML metadata round trips, exact written
projection, variable meters, beam groups and note identity. Check built renderer
imports, synchronous teardown, source replacement, responsive scrolling,
highlighting, themes and actual notation in the browser. Keep unsupported and
unverified behavior in STATUS and the owning public pages.

## DEC-025 — Audio Play keeps state and stable resource ports with their owners

**Date / status:** 2026-09-25; accepted for dev following the Audio Play review.

**Problem:** Audio Elements duplicated mixer state, borrowed playback data could
remain stale, and changing meter parameters destroyed caller-owned routes.
Callback reentry and queue updates also lost newer intent or current position.

**Decision:** retain the five Audio Play responsibilities. Expose readonly clip
data and an Element source-change notification; make Headless mixer snapshots
and change notifications authoritative; update playlist policy without replacing
its queue; preserve meter ports through tuning; commit readiness/state before
callbacks and invalidate stale work. Group seeking distinguishes naturally ended
members from independently paused ones. Recorder level uses multichannel mean
square; context readiness precedes capture success.

**Alternatives considered:** merging unrelated Play tasks; copying Headless
values into each Element; rebuilding resources for every parameter; adopting
Score-specific payloads or silently claiming a new shared clock/capture backend.

**Consequences:** existing tags and entry paths stay stable. Additive readback and
configuration APIs support custom UI. Invalid selection/ranges fail before
mutating working state. Existing meter scaling/decay and ScriptProcessor capture
limits remain explicit; future precision improvements require their own contract.
Main's first-release package scope is unchanged.

**Owner:** [Audio Play design](design/AUDIO-PLAY-COMPONENTS.md), the applicable
Headless/Element references and shared Kernel meter contract.

**Verification implications:** regress callback reentry, future starts, source
replacement, multiple observers, cleanup failure, queue-preserving edits, capture
resume/cancellation and stable meter routes. Device and audible timing acceptance
remain separate from source and build checks.

## DEC-026 — Audio track gestures preserve transport and viewport authority

**Date / status:** 2026-09-25; accepted for dev following the maintainer's request
for switchable DJ-style seeking and independent waveform browsing.

**Follow-up:** [DEC-027](#dec-027--centered-audible-scrubbing-borrows-a-player-session)
supersedes the position-only scrub and no-pause policy below. The original
choice and its dated verification remain available as historical context.

**Problem:** an absolute position slider cannot move a track relatively without
jumping on press; a second pointer listener would conflict with annotation and
follow. Continuous high-rate pointer seeks also cause unnecessary engine work.

**Decision:** extend the existing neutral surface slider with gesture geometry,
lifecycle, thresholded drag/click modes and cancellation. AudioView adds explicit
seek/scrub/pan/none modes, retains absolute seek as its default, and keeps annotation
priority. Audio converts stable CSS deltas to content seconds and coalesces track
commands per frame. Playback owns accepted time; viewport-only panning never seeks.
Pan suspends follow while selected; scrub suspends it during the gesture.

**Alternatives considered:** creating a second DJ component or clock; installing
competing Element pointer handlers; silently replacing default seek behavior;
pausing and resuming borrowed playback; claiming ordinary seeks implement vinyl
sound processing.

**Consequences:** configuration and accessible labels describe the actual command.
New modes are opt-in, reusable UIKit behavior remains domain-neutral, and all
cancellation/replacement paths release capture and pending presentation work.
Main's first-release package scope is unchanged.

**Owner:** [Audio View design](design/AUDIO-VIEW-COMPONENTS.md), AudioView's public
reference and the [Stage presenter](../doc/src/content/docs/uikit/api.mdx).

**Verification implications:** exercise defaults, both directions, final release,
clamps/loops, coalescing, pointer ownership, follow, annotation, mode/source/zoom
changes and disconnect. Keep browser/device and audible behavior evidence separate.

## DEC-027 — Centered audible scrubbing borrows a player session

**Date / status:** 2026-09-25; accepted for dev after the maintainer clarified
that scrub must hold the playhead at the center, pause normal playback while
held, sound forward/reverse movement at gesture speed, and restore the prior
playing/paused state on release. This supersedes DEC-026's position-only scrub
and no-pause policy; its seek/pan/none compatibility remains accepted.

**Follow-up:** [DEC-028](#dec-028--scratch-inertia-and-continuous-phase-stay-with-play)
adds continuous audio phase and release inertia. The original grain-based
implementation and its dated verification remain historical evidence.

**Follow-up (2026-12-24):**
[DEC-202](#dec-202--a-scrub-holds-the-session-of-a-player-that-is-alone-in-it)
gives an `<audio-player>` that is the only source of its own Session this
gesture, by holding that Session. Everything else in a Session stays
position-only.

**Problem:** repeatedly seeking a running transport gives position navigation,
but does not produce a held, centered track or audible reverse motion. A View
must not create a second audio engine or dispose a borrowed player to supply it.

**Decision:** Audio Play owns an optional scratch session over decoded PCM and
its existing gain/pan/effect route. Beginning the session suspends ordinary
playback. Signed gesture movement produces bounded forward/reverse audio grains;
normal release ends the session and restores the state captured at its start.
Cancellation ends without automatic resume. External transport commands and
source/session replacement invalidate obsolete restoration work.

Audio View borrows that capability and keeps the renderer in centered-playhead
mode whenever scrub is selected and annotation is off. The waveform/spectrogram
moves beneath the line, including blank padding at either clip boundary. The
visible-range contract reports only its intersection with real clip time.
No-PCM or legacy players without the capability retain position-only scrubbing
without a playback-state promise. Pan remains viewport-only; default seek and
click/keyboard compatibility remain intact.

**Alternatives considered:** replacing the playback engine inside View;
pretending repeated seek commands provide reverse audio; requiring every player
backend to support decoded-buffer scratching; resuming a stale or replaced
source; centering only away from clip boundaries.

**Consequences:** the optional session is explicit and owned by Play. Gesture
speed affects sample playback speed and pitch; this is not pitch-preserving
time stretching or an independently synchronized clock. Centered rendering and
the scratch capability remain reusable outside the documentation demos. The
first-release main package scope does not change.

**Owner:** [Audio View design](design/AUDIO-VIEW-COMPONENTS.md), the owning
AudioView and AudioClipPlayer public references, and the shared timeline
renderer contract.

**Verification implications:** exercise center geometry at zero/end and on short
clips, signed/silent movement, prior paused/playing states, normal release versus
cancellation, pending context readiness, external invalidation, unsupported
players, resource teardown and two concurrent views. Automated DSP/graph checks,
rendered browser evidence and audible/device acceptance remain separate.

## DEC-028 — Scratch inertia and continuous phase stay with Play

**Date / status:** 2026-09-25; accepted for dev after the maintainer reported
spectrogram flicker and requested release inertia in both track motion and sound,
with a more continuous DJ-style response. This follows DEC-027 without changing
the public scratch-session method names or the seek/pan/none defaults.

**Problem:** restarting a short audio grain at each pointer update makes pointer
cadence audible. Ending sound and motion immediately on release lacks the
requested inertia. A separate View animation would diverge from audible position,
and native scrolling can displace layers between cached spectrogram paints.

**Decision:** Audio Play retains continuous native sample phase through bounded
local PCM windows, smooth rate changes and phase-aligned crossfades. Its scratch
session owns the release transition using AudioContext time: signed velocity
converges toward the configured normal rate if previously playing, or zero if
paused. Accepted position and sound share that transition, then restore the
captured playing intent. Silent clicks and stationary releases do not fling.

`end(true)` remains pending and the session remains active during the coast.
Cancellation stops it immediately and settles the pending completion. View keeps
the borrowed handle until completion; cancellation, replacement and re-grabbing
cannot allow obsolete restoration or detach the current owner. A new session
inherits the original playing intent. Legacy/no-PCM fallback remains positional.

Spectrogram image, region and playhead layers move as one viewport. Cached ticks
retain their backing pixels, and stripe replacement preserves overlap colors.
Native scroll remains a position-mode input, not a second presentation offset.

**Alternatives considered:** View-owned easing; event-by-event grain retriggering;
whole-clip reverse copies; ending the session before its release animation;
removing virtualization or repainting every spectral tick.

**Consequences:** Play owns all audible state and release time; View stays a
borrower. Scratch speed changes pitch. Local windows and visual stripes keep
resource use bounded. This contract does not promise pitch-preserving stretching,
seamless loop scratching, physical turntable equivalence or device latency.

**Owner:** [Audio View design](design/AUDIO-VIEW-COMPONENTS.md), AudioClipPlayer's
scratch-session reference, AudioView's gesture reference and the shared
spectrogram renderer contract.

**Verification implications:** cover uninterrupted sample phase, reversals,
refills, idle braking, release motion and sound, prior playing/paused states,
stationary clicks/holds, re-grabbing, cancellation/configuration changes,
context suspension and resource cleanup. Check spectrogram layer alignment and
cached/overlap pixel stability. Preserve the prior audit and record new automated,
native-output, browser and device evidence separately.

## DEC-029 — Audio Player controls playback and Play companions attach to it

**Date / status:** 2026-09-25; accepted following the maintainer's Audio Play
composition request. Supersedes DEC-025's tag/entry stability for the player and
meter organization; its algorithm and lifecycle requirements remain applicable.

**Follow-up:** DEC-030 removes the temporary Element compatibility surface at
the maintainer's request; the composition and ownership decision remains active.

**Problem:** the clip, queue and mixer Elements each presented transport controls,
while recorder audition created another player. Metering was classified as Play
although it only observes a signal. This obscured the session command owner.

**Decision:** expose `AudioPlayer` and `audio-player` as the stable central
transport over one selected clip, queue or mix. Retain tested clip/queue/mixer
engines underneath it. Playlist and mixer attach their backend to this owner;
their linked surfaces focus on selection and mix controls. Recorder owns capture
and sends take audition to the linked player. A selector or explicit object links
companions, with late binding, replacement and identity-checked detachment.
Meter controller, PCM helpers and Element belong to View; Play never imports View.

**Alternatives considered:** renaming only the tag; copying queue and mixer
algorithms into a monolithic player; keeping multiple linked transport bars;
removing low-level standalone APIs. The selected facade keeps the distinct
resource lifetimes and current low-level integration choices.

**Consequences:** `audio-clip-player` remains a compatibility registration;
`AudioClipPlayer` remains the single-clip engine. Meter imports migrate from Play
to View. Selecting a new nonempty source pauses the previous backend; detachment alone
does not stop borrowed playback. Borrowed transports are never disposed by the facade. A mixer has no
single-clip snapshot; a queue exposes its active clip. The facade adds no clock
and makes no new sample-accurate group scheduling claim. Main Score and Agent
Toolkit remain authoritative and unchanged.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), `audio-player` remains the central Source and, when outermost, the Session provider. The playlist becomes a queue source and the recorder a microphone source plus capture sink, attached by containment or `input` instead of linked selectors. The mixer is a Rack; an outermost mixer owns a Session. "Adds no clock" now means no component adds a clock beside its Session.

**Owner:** [Audio Play design](design/AUDIO-PLAY-COMPONENTS.md),
[Audio View design](design/AUDIO-VIEW-COMPONENTS.md) and the owning public pages.

**Verification implications:** cover empty/clip/queue/mix transitions, stale async
work, callback reentry, ownership on detach/reconnect, no duplicate linked
transport, recorder source handoff, meter exports, and the rendered compositions.

## DEC-030 — Audio Elements expose only their current component names

**Date / status:** 2026-09-26; accepted at the maintainer's request. Supersedes
DEC-029's temporary old-player registration policy.

**Follow-up:** DEC-031 makes AudioRecorder the canonical Element name after the
maintainer simplified the tag. Its symbols are current definitions, not aliases.

**Problem:** retaining retired Element names, aliases, styling fallbacks and
page redirects creates parallel entry points for a development migration that
has no compatibility requirement.

**Decision:** remove the `audio-clip-player` registration, its Element class,
registration function and detail aliases; use `audio-player` and AudioPlayerElement.
Remove deprecated AudioRecorderElement, defineAudioRecorderElement and
AudioRecorderRecordedDetail aliases; use their AudioClipRecorder equivalents.
Remove old player-name surface tokens and the former player/Play-meter route
redirects. Current references and demos use the canonical component names.

**Alternatives considered:** maintaining aliases indefinitely or deleting the
underlying playback engines. AudioClipPlayer, AudioPlaylist, AudioMixer and
AudioRecorder remain real nonvisual capabilities with their existing ownership
contracts. Independent component usage and structural bindings remain supported.

**Consequences:** applications using retired Element symbols or tags must adopt
the current names; no deprecated registration is shipped by Element, auto or
global entries. Meter is registered through View. Dated evidence keeps the old
names as historical context. Main Score and Toolkit behavior remain unchanged.

**Owner:** [Audio Play design](design/AUDIO-PLAY-COMPONENTS.md) and the public
Audio Element references.

**Verification implications:** exercise canonical registration and playback,
assert retired exports/registrations are absent, validate built public entries,
and compile the updated examples.

## DEC-031 — Audio Recorder uses the task name and Play layouts follow Score

**Date / status:** 2026-09-26; accepted at the maintainer's request. Updates
DEC-030's recorder naming choice without restoring compatibility aliases.

**Problem:** the clip-qualified recorder tag is unnecessarily specific, while
Audio Play demonstrations differ from Score in component gaps and host sizing.

**Decision:** name the Element `audio-recorder`, with AudioRecorderElement,
defineAudioRecorderElement and AudioRecorder detail types. Remove the previous
clip-qualified Element, source/page paths and registration. Keep recording and
player ownership unchanged. Audio Play hosts fill their parent width, shrink
inside flex/grid layouts and respect hidden. Compositions use Score's 0.5rem
component gap; AudioPlayer uses the same 0.75rem default control gap. A queue
without its own transport has no reserved space above its first row.

**Alternatives considered:** keeping both recorder names or applying corrective
widths only inside demos. The canonical Element owns sizing; demo wrappers own
component spacing and preserve complete composed markup for Copy/Reset.

**Consequences:** imports, tags, styling tokens and page links use AudioRecorder
names. Historical evidence keeps its recorded baseline. Main Score and shared UI
defaults remain authoritative; the queue spacing change affects only the option
that omits its transport.

**Owner:** [Audio Play design](design/AUDIO-PLAY-COMPONENTS.md) and public Play pages.

**Verification implications:** canonical registration and recorder lifecycle;
rendered full-width layouts and equal gaps at ordinary and narrow widths;
connected playback, selection, reset and copied composition.

## DEC-032 — Score Recorder owns an independent recording page

**Date / status:** 2026-09-26; accepted at the maintainer's request.

**Problem:** the independently usable Score Recorder was nested in Note Input's
reference and optional demo editor, making the recording task harder to discover
than its Audio counterpart.

**Decision:** `/score/element/play/score-recorder/` owns the complete
`<score-recorder>` contract and a live sibling note-input/recorder composition.
Note Input owns its input surfaces and links to that recording page. Catalogs,
Toolkit demo mappings and related references point to the standalone owner.

**Alternatives considered:** keeping the optional recorder editor under Note
Input, or duplicating its contract across both pages.

**Consequences:** this is an explicit documentation/demo exception to the main
Score reference baseline. Runtime APIs, package tests and Toolkit behavior retain
main's authority. The new demo captures through `.source` once, with separately
owned input monitoring; it releases subscriptions and monitoring on navigation.

**Owner:** [Site plan](docs/DOCS-SITE-PLAN.md),
[component page template](docs/COMPONENT-PAGE-TEMPLATE.md) and the public recorder
reference.

**Verification implications:** canonical links, page order, copied source setup,
scoped parameters, recording/playback and disposal/remount after navigation.

## DEC-033 — Analyze demos use the common component composition

**Date / status:** 2026-09-26; accepted at the maintainer's request to align all
Analyze component demos with the existing demo design.

**Problem:** Score Analyze used a different sibling gap and player height, while
Audio Analyze mixed local margins, incomplete copied compositions and repeated
per-type panels.

**Decision:** use the shared ElementPlayground and ElementComposition with one
main demo per page, full-width sibling components and a `0.5rem` gap. Keep player
geometry at its package default. Configure types and supporting runners/players
through scoped Parameters; Copy includes the complete real composition and Reset
restores its attributes and bindings. Hidden runners reserve no visible space.

**Alternatives considered:** separate CSS corrections in each page, or keeping
multiple panels that only change the component's `type`.

**Consequences:** this explicitly updates Score demo layout from main's baseline;
Score analysis algorithms and runtime APIs retain main's authority. The initial
bare-surface interpretation was corrected by DEC-034 after rendered review. Audio host sizing/native visibility
belongs to the owning Element, not corrective documentation CSS.

**Owner:** [Component page template](docs/COMPONENT-PAGE-TEMPLATE.md) and the
owning Score/Audio Analyze references.

**Verification implications:** every Analyze page at normal and narrow widths,
mode changes, real player seeking, complete copied markup, scoped Parameters,
Reset and runner result/error lifecycle.

## DEC-034 — Score Analyze owns one standard component surface

**Date / status:** 2026-09-26; accepted at the maintainer's explicit correction
that Score Analyze still lacked borders and spacing after DEC-033.

**Problem:** the demo alignment changed sibling gaps, but both the workbench
and musical presenters remained bare. The result lacked the component border,
background and interior spacing used by Score Play.

**Decision:** all five Score Analyze Elements use one outer component surface
with the shared neutral background, border, radius and equal padding defaults.
Public component/workbench surface tokens and the existing `surface` part
remain the customization contract. Inner lanes/nameplates stay unframed; bare
workbench chrome continues to omit configuration controls. Demo composition
retains full-width siblings and a `0.5rem` gap.

**Alternatives considered:** adding a frame only around documentation demos,
or independently framing each internal presenter.

**Consequences:** this is a scoped Score runtime styling and regression-test
exception to main's baseline. It supersedes DEC-033's bare-surface interpretation;
analysis algorithms, transport authority and public behavior remain as before.

**Owner:** [Analyze design](design/ANALYZE-COMPONENTS.md) and the public Score
Analyze Styling references.

**Verification implications:** inspect the actual frame/padding, not only host
width and sibling gap, on every Analyze page. Check normal/narrow containers,
single background painting, inherited themes, caller overrides, native hidden,
reconfiguration/remount, and keyboard seeking against the same framed layout.

## DEC-035 — Audio Analyze Elements are performance tasks, not clip reports

**Date / status:** 2026-09-26; accepted for the dev Audio checkout at the
maintainer's request. Browser/audio acceptance remains in STATUS.

**Problem:** the five Audio Analyze tags mostly expose a hidden offline runner,
whole-clip metrics, file facts and distributions. A playhead on the generic
timeline does not make those reports useful musical performance surfaces, and
its dependency on a second clip load splits ownership from the player.

**Decision:** publish three task-specific Analyze Elements:
`audio-onset-analysis` for attack navigation, `audio-beat-analysis` for pulse
navigation, and `audio-pitch-analysis` for current sounding fundamental. The
lanes borrow the selected player's clip, position and seek command; the pitch
surface borrows its active analyser. Each owns only its derived state,
presenter and subscriptions. Retire the five previous Audio Analyze tags and
registration helpers without aliases. Keep whole-clip key, tempo, loudness,
pitch tracks, summaries, chroma, rankings and distributions in the existing
API/Headless and application-owned UI workflow.

**Alternatives considered:** leaving static cards in Element beside new live
tags; keeping a hidden runner that loads the same URL as Play; or treating a
cursor over a complete report as sufficient performance behavior. Those
retain the wrong responsibility or duplicate data ownership.

**Consequences:** Audio Element imports, catalogs, demos and routes move to the
three tasks; old bookmarks redirect to the relevant API/Headless or new task
reference. This narrows the public Audio Element contract before release while
preserving nonvisual algorithms and worker/session entries. DEC-033's shared
demo composition still applies, but its hidden-runner Audio clause is superseded.
DEC-013/014 retain their Score-specific inventory and are not rewritten.

**Owner:** [Audio Analyze design](design/AUDIO-ANALYZE-COMPONENTS.md) and the
public [Audio Analyze API](../doc/src/content/docs/audio/api/analyze.mdx)
and Element references.

**Verification implications:** exact registration/export inventory, no hidden
runner or report tags, one live surface per task, player snapshot/source
replacement, clip-second seek and actual accepted position, late async result
invalidation, realtime pause/seek/end cleanup, standalone data use, two
followers per owner, Copy/Reset and browser/keyboard/audio acceptance.

## DEC-036 — Audio Analyze Elements are live inspection tools

**Date / status:** 2026-09-26; accepted for the dev Audio checkout. This
supersedes DEC-035's three-tag Element inventory; nonvisual analysis ownership
and the player-borrowing rule remain. Browser and device acceptance remain in
STATUS.

**Problem:** replacing static reports with onset/beat navigation lanes and a
current-pitch readout still describes analysis as event display around a player.
It does not provide the concrete listening tools needed while adjusting a
signal: measuring levels against a threshold, probing a live spectrum, or
tuning to a reference. Beat and onset positions can remain Headless/API data
and be composed with the existing audio View surface.

**Decision:** publish `audio-level-analyzer`, `audio-spectrum-analyzer` and
`audio-tuner` as the three Audio Analyze Elements. Each is one live tool over
a borrowed player analyser or explicit caller-owned analyser. Level shows
sampled RMS/sample peak/crest with threshold, freeze and peak hold. Spectrum
provides log-frequency FFT inspection, freeze and peak hold. Tuner exposes
current note, frequency and cents against a configurable A4 reference.
Retire `audio-onset-analysis`, `audio-beat-analysis` and
`audio-pitch-analysis` from Element exports/registration/catalogs/pages,
without removing their underlying Analyze API or Headless capabilities.

**Alternatives considered:** retaining the navigation lanes as extra Analyze
tags, merging all measurements into a generic dashboard, or making a passive
View meter claim the same tool responsibility. Those obscure component choice
or place inspection/calibration controls in the wrong layer.

**Consequences:** the three tools borrow graph and playback state without
creating an AudioContext, player, microphone request or separate transport.
Their visual measurements are deliberately bounded: sampled level is not
integrated LUFS or true peak, FFT magnitudes are not calibrated SPL, and a
tuner cannot prove a unique note from ambiguous audio. Static tempo, onset,
key, loudness and pitch-track data stay in API/Headless. Applications can
convert a Headless/API beat grid into point regions for `audio-view.regions`
when they need performance markers. DEC-033's one-player, one-component demo
composition still applies, without a hidden runner.

**Owner:** [Audio Analyze design](design/AUDIO-ANALYZE-COMPONENTS.md), the
[Audio Analyze Element inventory](../doc/src/content/docs/audio/element/index.mdx#analyze)
and the owning tag references.

**Verification implications:** exact public tag inventory, independent tools
sharing one owner, explicit-analyser precedence, threshold/freeze/hold/probe/A4
interaction, play/pause/seek/source replacement, graph loss and cleanup,
Copy/Reset, keyboard/focus and browser/device measurements. Use actual API
members and units in each leaf reference; a static page or test cannot certify
acoustic precision.

## DEC-037 — Audio Analyze offers five distinct live tools

**Date / status:** 2026-09-26; accepted for the dev Audio checkout. This
supersedes DEC-036's three-tag Element inventory and its exclusion of the
independent meter. The API/Headless ownership of static reports and the
player-borrowing rule remain in force. Browser and device acceptance remain in
STATUS.

**Problem:** level and spectrum inspection are useful, but a dedicated tuner is
not a broadly useful analysis surface for the intended music-software workflow.
A compact meter is still needed alongside detailed inspection, and musicians
also need to examine short waveform structure and the attack evidence of a
live signal. Neither an offline report nor another generic dashboard serves
those operational tasks.

**Decision:** publish exactly five Audio Analyze tags: `audio-meter`,
`audio-level-analyzer`, `audio-spectrum-analyzer`, `audio-oscilloscope` and
`audio-transient-analyzer`. The existing meter is a compact normalized RMS/FFT
monitor with level/spectrum mode and caller-configured scale/hold; it does not
claim the dBFS history or threshold of the level analyzer. The oscilloscope
offers a trigger-aligned time-domain window, adjustable timebase, freeze and
time/amplitude probe. The transient analyzer uses successive spectral-flux and
energy observations, sensitivity and a refractory interval to expose recent
onset cues. It does not infer BPM or a beat grid. Remove `audio-tuner` from
Element exports, registration, catalogs and current pages while retaining
nonvisual pitch analysis.

**Compatibility boundary:** `audio-meter` is canonically exported and
registered by Analyze. Existing View Element imports and auto-registration
remain valid for the same tag and underlying implementation. The Analyze
Element facade has one explicit adapter to that implementation and its existing
View meter controller; this exception does not license a general
Analyze-to-View dependency, a duplicate custom element, or a new transport.
The `audio-view type="meter"` projection remains in View.

**Alternatives considered:** retaining the tuner as a sixth tool, removing the
meter or folding it into the level analyzer, calling a passive View projection
the independent meter, or surfacing whole-clip BPM/beat-grid results as a live
transient tool. These either blur the five tasks, break the compact monitor
workflow, or overstate what a borrowed live analyser can establish.

**Consequences:** level, spectrum, oscilloscope and transient tools borrow a
player analyser or explicit caller-owned analyser; the meter retains its
documented optional caller-supplied context tap. None creates a player,
transport or microphone request. Oscilloscope history is bounded by the
analyser's available sample window and cannot promise a sample-accurate
trigger. Transient events are sampling-cadence cues, not a stable clip-time
onset map. Whole-clip pitch, onset, tempo, key, loudness and beat-grid output
remain API/Headless data; applications can still compose a beat grid with
`audio-view.regions`. DEC-033's one-player, one-component demo rule applies to
all five tools.

**Owner:** [Audio Analyze design](design/AUDIO-ANALYZE-COMPONENTS.md),
[Audio View design](design/AUDIO-VIEW-COMPONENTS.md), the
[Audio Analyze Element inventory](../doc/src/content/docs/audio/element/index.mdx#analyze)
and each owning tag reference.

**Verification implications:** assert an exact five-tag Analyze inventory and
the absence of tuner, with idempotent legacy View meter registration. Cover
player/explicit-analyser binding, owned meter-tap cleanup, source replacement,
pause/seek/end and missing graphs; threshold, hold and freeze; spectrum and
time-domain probes, trigger/timebase bounds, transient sensitivity/refractory
behavior and false-cue limits; Copy/Reset, keyboard/focus, responsive browser
layouts and real audio/device checks. Static tests cannot certify acoustic
precision or sample-accurate onset timing.

## DEC-038 — Score Analyze exposes five inspection tools

**Date / status:** 2026-09-26; accepted for this `dev` checkout by the
maintainer's Score Analyze redesign request. This supersedes DEC-014's Element
inventory, not its one-surface composition rule or DEC-013's API/Headless report
ownership. Score remains main-owned under the current branch synchronization
policy; promote this explicit product change to main before treating it as a
shared baseline.

**Problem:** four Score Analyze Elements primarily display precomputed labels
alongside a playback cursor. Seeking a label is useful, but music-software
users also need to choose a passage, inspect the notes and rhythmic evidence,
and compare plausible interpretations. A separate Roman lane duplicates the
chord progression while applying one estimated key to the entire score. The
limited voice-leading rules are valuable in specialist work but do not justify
one of the default five tools.

**Decision:** publish exactly five independent Score Analyze Elements:
`live-chord-analysis` for sounding-note chord interpretation,
`chord-analysis` for passage-level chord and key-relative harmony inspection,
`key-analysis` for passage-level tonal and scale evidence,
`interval-analysis` for selected melodic and vertical note relationships, and
`rhythm-analysis` for meter-aligned onset and subdivision inspection. Each
Element owns one core surface and may reveal contextual evidence for its own
selection. Its inspection controls and results do not edit the Score. The
caller-owned player remains the only playback and timeline authority; standalone
Score input remains supported.

`roman-analysis` and `voice-leading-analysis` leave the public Element
inventory, registration, catalogs and current pages. `romanNumerals`,
`voiceLeading`, their Headless projections and session results remain available
for application-owned or specialist UI. The chord inspector may show a coarse
Roman degree relative to an explicit or estimated key, but must not call it
contextual harmonic-function, modulation, inversion or cadence inference. The
new interval and rhythm algorithms are API/Headless data, not calculations
hidden in the DOM presenter. Whole-score reports and motif search keep their
existing API/Headless ownership.

**Alternatives considered:** retaining seven public tags, renaming the four
seekable lanes without changing their interactions, or combining all theory
questions into a single configurable workbench. These increase selection cost
or leave the user unable to test an analysis hypothesis. Voice-leading can still
be composed from its algorithm when that specialist task is needed.

**Consequences:** selection and its evidence are local to each tool unless the
application supplies an explicit source selection. Analysis parameters use
musical quarters or declared note identities; the existing `window` attribute
continues to mean visible duration in seconds. Current computed results must
be distinguishable from the user's chosen reading. Missing score, no notes,
ambiguous results and unsupported score context remain visible states, not
apparently confident labels. Chord, key and interval pitch basis must state
whether written or sounding notes are analyzed, especially for transposing
parts. Retiring a default Element does not remove its code-only analysis.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), the
[Score Analyze Element inventory](../doc/src/content/docs/score/element/index.mdx#analyze),
and each owning Element/API reference.

**Verification implications:** assert the exact five public tags and retired
redirects; exercise selected evidence, keyboard/pointer inspection, local
interpretation changes, score/part/range replacement, player seek and reset,
and API/Headless reuse. Check note and part provenance, meter changes, empty
and ambiguous cases, late player attachment, multiple companions, cleanup and
responsive browser behavior. Static tests cannot establish music-theory
correctness for every style or audible/device timing.

## DEC-039 — Score Analyze lanes omit the visible evidence block

**Date / status:** 2026-09-26; accepted at the maintainer's correction to the
four rendered Score Analyze lanes. This changes DEC-038's visual treatment,
not its five-tool inventory, analysis data or local selection contract.

**Problem:** the chord, key, interval and rhythm lanes append an always-visible
text evidence section beneath the musical timeline. The repeated headline,
provenance and explanation read as an introduction below the component's main
interaction, crowding the performance surface.

**Decision:** remove that visible under-lane evidence section from all four
lanes. The selected band and current readout remain visual; chord and key
candidate buttons move into a compact control row above their lane. The
read-only `.analysis` result and selection events retain the detailed evidence
for application-owned inspectors. Selection details remain available to screen
readers through a nonvisual status, without adding a visible prose block or
announcing every passive playback tick. Candidate choice, local pinning and
player seeking retain their existing behavior.

**Alternatives considered:** shortening the evidence paragraphs, hiding the
section with CSS while leaving its focusable buttons beneath the lane, or
removing the selected evidence data altogether. These either keep the extra
panel, create inaccessible controls, or discard useful analysis contracts.

**Consequences:** the visual component no longer provides a persistent
provenance report; applications that need one compose it from `.analysis` and
`webscore:analysisselect`. The stable `inspection` part is retired with the
visible section; styling references must identify the candidate row and
remaining surface parts accurately. DEC-038 continues to govern the tools,
selection, API/Headless ownership and failure states. DEC-034's single outer
component surface remains unchanged.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md) and the four
owning Score Analyze Element pages.

**Verification implications:** inspect every lane at desktop and narrow widths
for no visible under-lane text, preserved current readout and candidate access,
keyboard/focus and screen-reader selection feedback, correct `.analysis` data
and events, and no regression to seeking or source replacement.

## DEC-040 — Score Analyze favors recurring musical patterns

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's request to replace the three less useful Score Analyze Elements.
This supersedes DEC-038's five-tag inventory and DEC-014's retired-motif rule,
while retaining their one-surface composition and API/Headless boundaries.

**Problem:** the `key-analysis`, `interval-analysis` and `rhythm-analysis`
lanes expose valid algorithms, but their default visual tasks are less useful
for making and testing musical decisions. A tonal label can be unstable over a
short passage; an interval label or beat grid alone does not reveal recurring
material. The user needs to locate a musical idea elsewhere in a piece and
compare rhythmic phrases in time.

**Decision:** publish four independent Score Analyze Elements:
`live-chord-analysis` and `chord-analysis` remain, while `motif-analysis`
shows repeated melodic interval-and-duration phrases and
`rhythm-pattern-analysis` shows repeated voice-local onset-and-duration
phrases. Their interactive surfaces follow the selected player's score and
position, support standalone score inspection, and let the user select and
navigate occurrences without editing notes or creating another transport.
Motif matching is transposition-invariant but duration-sensitive; rhythm
pattern matching ignores pitch and must preserve note/part/voice provenance.
Neither tool claims to detect performed groove, syncopation, harmonic function
or a composer's intended theme.

Retire the three former Element tags from registration, catalogs and current
pages without compatibility aliases. Keep `detectKey`, `analyzeIntervals` and
`inspectScoreRhythm` as code-only analysis, along with applicable Headless
projections. Preserve `findMotifs` and `rhythmPatterns` as API results:
the new Elements are live, selectable projections, not relabelings of static
whole-score motif or rhythmic-vocabulary reports. The old `rhythm-patterns`
report bookmark continues to lead to the report workflow; the newly revived
`motif-analysis` URL leads directly to its Element page.

**Alternatives considered:** keep five tags by inventing a third replacement,
retain all three old lanes alongside the new tools, or turn the static
`rhythm-patterns` report tag into the new tool. Those choices add redundant
navigation or conflate a report with interactive phrase inspection.

**Consequences:** the two pattern tools must make recurrence and occurrence
identity visible while keeping detailed evidence available through their
nonvisual analysis contracts. Phrase length, overlap, rests, polyphony and
meter changes require explicit semantics and truthful empty/ambiguous states.
Their selections are local; seeking a match uses the existing player's nominal
score-time mapping. DEC-039's prohibition on an always-visible prose block
beneath a lane still applies. Existing callers of retired tags migrate to the
new tools or compose the retained code-only algorithms themselves.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), the
[Score Analyze Element inventory](../doc/src/content/docs/score/element/index.mdx#analyze),
and the owning Element/API references.

**Verification implications:** assert exactly four registered Analyze tags
and three retired redirects; verify repeated transposed motifs and voice-local
rhythms against authored rests, overlaps and meter changes, plus selected
occurrence seeking, keyboard/pointer access, source replacement, stale-load
cleanup and responsive layout. Browser and musical judgment remain separate
from algorithm unit tests.

## DEC-041 — Score Analyze readings avoid false controls and layout shifts

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's review of the four DEC-040 Analyze tools. This refines their
presentation and does not change the four-tag inventory or the underlying
analysis algorithms.

**Problem:** chord candidate and alternate readings look like commands even
when choosing one has no useful effect on the score or playback. The live
nameplate also repeats an uninformative temporal caption. Motif and rhythm
lanes show both a recurrence ID and a multiplication count, while an empty
current readout can collapse and shift the surface during playback.

**Decision:** the chord-progression Element keeps its selectable, seekable
bands but omits its candidate-button row. Detailed chord candidates remain
available through `.analysis` for application-owned inspectors. The live-chord
Element displays alternate interpretations as noninteractive secondary text
below the primary chord symbol and omits the temporal caption. Neither Element
offers a user-triggered `webscore:chordpick` interaction. Motif and
rhythm-pattern lanes retain recurrence IDs on their occurrences, omit the
separate `×` repetition count, and reserve the top readout's space when its
text is temporarily empty.

**Alternatives considered:** preserve buttons and make their effect more
prominent, hide all alternate readings, or display a placeholder word in an
empty top readout. The selected presentation keeps useful interpretation data
without implying a command, and reserves geometry without invented text.

**Consequences:** documentation and parameter catalogs no longer advertise
chord-pick events or candidate controls. The live nameplate remains readable
at narrow widths, and the pattern lanes remain stable across empty/active
transitions. Applications needing to choose or compare an alternate reading
use the available nonvisual analysis data and own that interaction.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), the four
owning [Score Analyze Element pages](../doc/src/content/docs/score/element/index.mdx#analyze),
and the corresponding Score/UI presenters.

**Verification implications:** inspect normal and narrow live demos for no
inert candidate controls, noninteractive alternate text below the primary
symbol, no redundant caption, recurrence IDs without a count, and a steady
lane position while the top readout appears or clears. Check source-facing
`.analysis` candidate data, event catalogs and keyboard/focus behavior.

## DEC-042 — Dense Score Analyze passages use stable, readable projections

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's review of all four Score Analyze demos with the full Arabesque No.1
score. This refines DEC-038, DEC-040 and DEC-041 without changing their four-tag
inventory or the underlying analysis algorithms.

**Problem:** a complete score can generate many short chord changes and dozens
of recurring phrase groups. Drawing every result in one small lane makes the
bands too narrow to read, while an aggregated overflow row piles unrelated
occurrences on top of each other. The live-chord nameplate also changes shape
as playback moves among silence, unnamed pitch sets and named chords.

**Decision:** Score Analyze Elements use display projections sized for musical
inspection. The chord-progression Element groups the score into two
measure-aligned harmonic cells per bar; each cell summarizes its notes and is
selectable and seekable as one interval. The underlying Headless/API chord
segments remain available unchanged. Motif and rhythm-pattern Elements show a
bounded number of distinct recurrence tracks relevant to the current view,
without combining remaining groups into a crowded visual row; their full
results and selected evidence remain nonvisual data. Pattern lanes reserve a
fixed row/readout footprint across playback and use a four-bar automatic view
to keep short phrases legible. The live-chord Element reserves
its symbol, voicing and alternate-reading rows even when they are empty;
unnamed held sets show their literal pitch names as the main readout without
inventing a chord identity or event.
An empty passage is named in the reserved pattern readout; its live status
remains available to assistive technology without adding a visible row.

**Alternatives considered:** shrinking typography, drawing every event or
group at once, or hiding overflow behind a visually merged band. Those choices
either leave text unreadable or imply a relationship the analysis did not find.

**Consequences:** the chord surface reports an interval-level harmonic summary,
not every instantaneous note-set change. Its selection evidence must describe
the same interval; applications requiring event-level timing use Headless/API.
Pattern tracks may change identity with the visible passage, but their geometry
must stay steady and every displayed occurrence keeps its own selection/seek
identity. Detailed analysis must not be discarded merely because it is not
drawn. Silence, ambiguous material and unnamed pitch sets remain distinct from
a named chord.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), the four
owning Score Analyze Element pages, and the Score/UI presenters.

**Verification implications:** test cell and pattern projections against dense
and sparse scores, meter changes, interval evidence, selection and seek;
inspect all four demos during playback at desktop and narrow widths for
unoverlapped labels and unchanging component height. Confirm `.analysis` and
Headless/API outputs keep their documented provenance.

## DEC-043 — Park recurrence Elements while retaining their algorithms

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's request to move the two recurrence components to a research
branch. This supersedes DEC-040's four-tag inventory and the pattern-Element
portions of DEC-041 and DEC-042; their dated rationale remains historical.

**Problem:** the `motif-analysis` and `rhythm-pattern-analysis` lanes require
more study before their occurrence IDs and visual projections are useful to
musicians. Keeping them in the current Element inventory would present
unfinished interaction choices as settled product surfaces.

**Decision:** publish only `chord-analysis` and `live-chord-analysis` as Score
Analyze Web Components in `dev`. Remove the two recurrence tags, their
registration, demos, parameter catalogs and Element pages from the current
checkout. Retain their implementation snapshot on the local
`score-pattern-analysis-research` branch for later exploration. Keep
`findMotifs`, `findRhythmPatternOccurrences`, `rhythmPatterns` and applicable
Headless projections in the API/Headless layers; callers may analyze those
results without a bundled recurrence UI. Old Element URLs redirect to the
corresponding API analysis sections.

**Alternatives considered:** leave the current lanes in `dev` while hiding
their documentation, or remove the recurrence algorithms as well. The first
leaves accidental public tags; the second discards useful nonvisual analysis
outside the requested component scope.

**Consequences:** the Score Analyze Element contract and composition policy
have exactly two tags. Chord progression selection and live-chord display
retain the applicable DEC-041/042 layout refinements. Recurrence UI is no
longer a supported Element workflow on `dev`, while algorithm contracts and
tests remain independently verifiable. The research branch is local until
explicitly published; it is not a second active checkout.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), the
[Score Analyze Element inventory](../doc/src/content/docs/score/element/index.mdx#analyze),
and the owning API/Headless references.

**Verification implications:** assert the exact two-tag registration and no
pattern Element entry; verify old-page redirects and retained API/Headless
exports. Check chord and live-chord visual behavior independently. Future
recurrence UI work requires a new decision and browser/music usability review.

## DEC-044 — Retire three narrow Audio View Web Components

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's request to remove the three components.

**Problem:** `<audio-clip-thumbnail>`, `<audio-minimap>` and
`<audio-region-list>` add separate public tags, parameters, demos and lifecycle
contracts without enough value in the current Audio View workflow.

**Decision:** remove these three tags and their Element classes, registration,
catalog entries and standalone demos. Audio View exposes `<audio-view>` for
waveform, spectrogram, meter and region display, plus `<audio-live-view>` for
rolling observations. Retain the existing clip/region models, viewport APIs,
Headless/Render operations and independent UI Kit presenters for applications
that compose their own overview or region controls. Redirect the retired Element
documentation URLs to the current `<audio-view>` reference.

**Alternatives considered:** keep the three tags while removing only their
demos, or remove the lower-layer data and presenter capabilities as well. The
first would leave unsupported public components available; the second would
remove reusable capabilities outside the requested Web Component scope.

**Consequences:** Audio View auto/global registration and the Element export
surface contain only the two retained View tags, plus the existing legacy
`audio-meter` registration alias. Existing users of the retired tags must move
to `<audio-view>` or compose the lower-layer APIs and UI presenters directly.
The late-binding gap formerly tracked as AUDIO-VIEW-01 for Minimap and
RegionList no longer applies to the supported Element inventory.

**Owner:** [Audio View design](design/AUDIO-VIEW-COMPONENTS.md), the
[Audio Web Component inventory](../doc/src/content/docs/audio/element/index.mdx#view),
and the Audio View source and export policy.

**Verification implications:** assert the exact current View tag set and the
absence of retired exports/registration; verify the old documentation redirects
and retained AudioView/LiveView, clip/region, and UI Kit capabilities. Build the
site and check its demos and prefixed routes.

## DEC-045 — Prefix every Score Web Component tag with its domain

**Date / status:** 2026-09-27; accepted for this `dev` checkout by the
maintainer's request to unify Score and Audio Web Component names. This
supersedes the tag-stability and `simple-score-player` compatibility portions of
DEC-016; its behavior, ownership and resource decisions remain in force.

**Problem:** all current Audio Element tags begin with `audio-`, while eight of
the eleven Score Element tags and five publicly exported Score demo tags lack a
`score-` prefix. The mixed HTML names make registration and composition less
predictable across the two domain packages.

**Decision:** keep `score-player`, `score-recorder` and `score-view`. Rename the
other canonical tags to `score-rack-control`, `score-rack-part`,
`score-note-input`, `score-synth-panel`, `score-chord-analysis`,
`score-live-chord-analysis`, `score-pitch-view` and `score-sheet-view`. Apply the
same prefix rule to the five formerly unprefixed tags in the public
`@webmusic/score/play/demos` entry. Retire the deprecated
`simple-score-player` tag, constructor, registration and export; use
`score-player`. Element, auto and global registration expose only current tags.
Keep Audio's existing `audio-` names. Move Score Element reference pages to
their tag-named routes and redirect old page URLs to the matching current pages.

**Scope:** the HTML custom-element tag names, demo tags, their registration,
composition selectors, catalogs, examples and documentation routes change.
Existing Score Element class and `define*Element` symbol names, Headless names,
event operation values, CSS parts and UI presenter identifiers are separate
contracts and remain stable, apart from the retired simple-player alias.

**Alternatives considered:** remove Audio's prefix or retain all old Score tags
as aliases. Removing the Audio prefix would change an already consistent family;
retaining old registrations would preserve two competing naming conventions.

**Consequences:** callers using the eight old Score tags or the retired
simple-player alias must update markup or registration calls. Old reference
bookmarks still navigate to the new pages, but redirects do not register old
custom elements. Demo-only tag users must adopt their prefixed names. The change
is a user-approved Score exception in this `dev` checkout, not an automatic
change to `main`.

**Owner:** [Score Play](design/PLAY-COMPONENTS.md),
[Score Analyze](design/ANALYZE-COMPONENTS.md),
[Score View](design/VIEW-COMPONENTS.md), and the
[Score Element inventory](../doc/src/content/docs/score/element/index.mdx).

**Verification implications:** assert exact default registrations for Play,
Analyze, View, auto/global and the public demo entry; assert old tags do not
register. Check Rack declaration lookup, package exports, catalogs, live demos,
new documentation pages and redirects at the normal and prefixed site base.

## DEC-046 — Integrate the five-package development surface into main

**Date / status:** 2026-09-28; accepted by the maintainer's request to merge
the current `dev` source into `main`. This supersedes DEC-021's ongoing branch
split while preserving the historical scope of the first release.

**Problem:** a separate Audio/Bridge checkout and main-only fixes now require
repeated synchronization, and the maintainer wants one maintained source tree.

**Decision:** `main` will contain Kernel, UI Kit, Score, Audio and Bridge,
including their source, tests, public references and demos. The five-package
policy and dependency order describe the integrated source and the packages
eligible for a future reviewed release. Keep Score and Audio independent, with
cross-domain behavior in Bridge and neutral foundations in Kernel and UI.
Retain the accepted Score changes from DEC-032 through DEC-045 in this merge.

**Alternatives considered:** continue the permanent branch split, or move only
selected Audio/Bridge source files while leaving their tests, policies and
documentation behind. Both would preserve duplicate synchronization work or
an inconsistent package surface.

**Consequences:** current guidance, package policy, manifests, build order,
site navigation and checks must describe the same five-package source tree.
The original three-package `0.1.0` npm release and its verified Agent Toolkit
baseline remain historical facts; integrating changed source does not update
that release, publish Audio/Bridge, create a tag or prove registry availability.
Until a separate release is verified, generated Agent Toolkit material must
identify this tree as a source snapshot. A push to the official `main` branch
also triggers the current CI Pages deployment, so its site content and demo
asset provenance require review before that push.

**Owner:** [Architecture](ARCHITECTURE.md), [Status](STATUS.md),
[Release policy](release/RELEASING.md) and the owning package/public references.

**Verification implications:** resolve the main worktree changes without
discarding uncommitted work; run the full local gate, documentation build,
external consumer check and dependency audit on the merged tree. Check the
five-package manifests, public exports and Agent Toolkit source-snapshot
claims. Verify CI and deployment on the exact target commit separately; none
of these checks establishes npm publication or live device/audio behavior.

## DEC-047 — Four elementary Score analysis tools with explicit musical context

**Date / status:** 2026-10-03; accepted by the maintainer's request to develop
basic music-theory analysis before resuming recurrence research. This supersedes
DEC-043's two-tag inventory and DEC-042's fixed half-bar aggregate chord
projection; the research branch and dated evidence remain untouched.

**Problem:** separate score/live chord tags duplicate one musical task, while
basic interval, scale-degree and metrical questions have no direct component.
Recurrence lanes and inferred-key reports do not provide those elementary facts.

**Decision:** register exactly four Score Analyze tags: `score-chord-analysis`,
`score-interval-analysis`, `score-scale-analysis` and `score-rhythm-analysis`.
Chord `mode="score"` is the default; `mode="live"` selects the held-note nameplate
on that same tag. Remove the separate live-chord class/registration and redirect
its documentation bookmark to the merged reference. Every score surface reuses
API/Headless inspection and neutral UI presenters, can borrow one player's Score
and timeline, and also accepts standalone explicit input.

Chord score inspection uses simultaneous, spelled complete triads/sevenths,
including bass and inversion. Key-relative degrees require an explicit major or
minor reference and do not assert harmonic function. Interval inspection keeps
spelling, diatonic size, quality, direction, semitones and source identities;
ambiguous chord attacks do not invent a melodic line. Scale inspection requires
a chosen tonic and one of major, natural minor, harmonic minor, ascending melodic
minor or descending melodic minor; alterations are descriptive, not errors.
Rhythm inspection uses simple/compound pulses and requires explicit grouping
for irregular meters. Written durations and exact beat placement remain separate
from performance judgments. Written/sounding pitch basis is explicit where
applicable; no component estimates a key to fill missing context.

**Alternatives considered:** restore recurrence research first; add an inferred
key component; retain separate chord tags; or put every report in one component.
These alternatives do not establish four independent elementary musical tasks
with clear, reusable inputs.

**Consequences:** migrate `score-live-chord-analysis` to
`score-chord-analysis mode="live"`. Historical tags remain unregistered. The
four tag-owned demos use the existing `public/mxl/Arabesque No.1.mxl` asset
and pair one real player with one tool. They inspect the piece’s actual notes
and preserve its written spelling; generated substitute scores are not used.
Scale starts with an explicit E-major reference. Synthetic elementary examples
belong in regression tests. Controls, Copy and Reset remain outside the
component. API/Headless retain detailed data and specialist algorithms; the
research branch is not merged as part of this work.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md), owning
[Element pages](../doc/src/content/docs/score/element/index.mdx#analyze)
and [Analyze API](../doc/src/content/docs/score/api/analyze.mdx).

**Verification implications:** assert the exact tag/export/catalog inventory;
cover C–F♯ versus C–G♭, transposing parts, explicit-key chord inversions, all
minor forms, tie continuations, simple/compound/additive meters, invalid context,
source replacement, mode changes, cancellation and repeated cleanup. Verify
public examples and responsive keyboard/pointer demos on the same tree. Unit
and static checks do not establish audible timing or accessibility acceptance.

## DEC-048 — Metrical chord collections and readable elementary inspection lanes

**Date / status:** 2026-10-07; accepted after reviewing the four elementary
Analyze tools against the existing Arabesque No. 1 demos. This supersedes
DEC-047's simultaneous-only default for the chord Element and refines the lane
presentation. DEC-047's four tasks, explicit context and strict chord dictionary
remain in force; its dated record is retained above.

**Problem:** exact simultaneous slices fragment arpeggiated material into
unhelpful short sets. Dense lanes can leave the primary reading too small to
read, repeat generic failure text, and reserve blank rows for overlapping notes
far outside the visible passage. These presentations obscure valid evidence.

**Decision:** score-mode `score-chord-analysis` defaults to `grouping="beat"`.
Each actual metrical pulse collects all selected source notes that overlap its
half-open span, retaining sustained and sequential notes and their identities.
Simple 2/3/4 meters use one denominator unit per pulse; compound 6/9/12 meters
use groups of three. Other numerators require explicit `beat-groups`, whose
positive integer values must sum to each inspected numerator. Grouping is
independent of the visible seconds window. `grouping="simultaneous"` retains
exact note-boundary inspection. Live mode continues to inspect held MIDI notes.

`inspectScoreChords()` keeps its simultaneous default and adds explicit
`grouping: 'beat'` and `beatGroups`; `projectBasicInspection()` also keeps its
simultaneous default and accepts `chordGrouping: 'beat'`. Chord results and spans
identify their grouping. Only complete, correctly spelled triads and supported
sevenths receive names. No passing tone is removed, missing tone inferred, key
estimated or harmonic function asserted. The lowest collected source pitch
determines the displayed bass/inversion; a grouped reading does not prove the
passage's structural harmonic bass. Unmatched collections display their pitches.

The musical rationale is bounded by the distinction between texture and
analysis: arpeggios can express a chord, harmonic duration can vary, and
non-chord-tone classification depends on surrounding motion. Beat grouping is
an explicit collection method, not an automatic harmonic reduction. See the
University of Puget Sound's *Music Theory for the 21st-Century Classroom*:
[Arpeggiated Accompaniments §14.3.1](https://musictheory.pugetsound.edu/mt21c/ArpeggiatedAccompaniments.html),
[Harmonic Rhythm §9.2](https://musictheory.pugetsound.edu/mt21c/HarmonicRhythm.html)
and [Introduction to Non-Chord Tones §10.1](https://musictheory.pugetsound.edu/mt21c/NonChordTonesIntroduction.html).

All four score lanes retain a prominent full current readout and quieter
configuration context. Visible material determines occupied rows; offscreen
overlap must not create blank space. Melodic interval pairs use an arrow and
harmonic pairs use `+`. Rhythm uses compact duration/beat labels while preserving
exact units and source notation in evidence. Semantic lists, keyboard commands,
source identities and `.analysis` remain available. No additional report panel,
player, clock or sibling musical view is created inside a tool.

**Alternatives considered:** retain simultaneous slicing as the only component
view; restore a fixed half-bar window; or infer an underlying harmony by removing
non-chord tones. The first under-serves arpeggiated input, the second ignores
metrical pulse, and the third requires analysis beyond the elementary contract.

**Consequences:** expose grouping in the chord reference and external Parameters;
Copy/Reset preserve it. Keep API/Headless defaults compatible. The chord Arabesque
demo starts with a four-second viewport; the other three start with one second.
Those are demo display settings, not musical grouping rules. Detailed inspection
evidence remains available independently of presentation.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md),
[Analyze API](../doc/src/content/docs/score/api/analyze.mdx), the
[four Element references](../doc/src/content/docs/score/element/index.mdx#analyze)
and the [Harmony presenter reference](../doc/src/content/docs/uikit/readouts.mdx).

**Verification implications:** preserve simultaneous-default regressions and
test metrical collection of arpeggios, sustained overlaps, passing tones,
compound/irregular meter, clipped selections, transposition and bass provenance.
Verify readouts, harmonic separators, visible row compaction, narrow layouts,
keyboard/pointer seeking and Copy/Reset on the real Arabesque demos. Tests and
static checks do not replace browser, audible or accessibility evidence.

**DEC-048 display refinement, 2026-10-07:** at the maintainer's request, chord
labels no longer repeat the grouping caption. Named chords appear above their
source note names with octaves; unmatched sets show only note names. Grouping
remains explicit in configuration and inspection evidence. Chord timeline
labels wrap with content-sized row height instead of ellipses, preserving their
time coordinates. The chord demo now starts at one second, like the other three,
to give its labels more room. This refines DEC-048's initial presentation, not
its musical collection or matching rules.

**DEC-048 note-row clarification, 2026-10-07:** unmatched pitches remain in
the secondary note/voicing row, with the primary chord-name row empty. This
applies to the current score readout, timeline and stable live nameplate,
superseding DEC-042's unnamed-held-set promotion to the main readout. Empty
name slots retain their row so notes align with those beneath named chords.

**DEC-048 live display refinement, 2026-10-07:** the performance surface omits
the MIDI-spelling caption and starts directly with the chord name. Its quieter
note row follows the same hierarchy as score mode; unmatched notes remain below
an empty chord row. Fixed reading rows and scrollable, unabridged long lines
retain the live layout's stability. MIDI spelling limitations remain in the
public reference rather than recurring above every reading.

**DEC-048 structured readout refinement, 2026-10-07:** interval, scale and rhythm
replace a changing secondary sentence with fixed fields under the primary
reading. Their three equal-width slots are Notes/Motion/Semitones,
Note/Reference/Relation and Bar/Beat/Duration (qn), respectively. Rhythm keeps
the same slots for attacks, rests and tie continuations; unavailable values
stay empty. Field labels, order and horizontal positions remain stable while
values change. Gaps clear values but retain labels and reserved space. The
chord symbol/note presentation is unchanged.

UIKit adds domain-neutral `FlowReadoutField {id, label, value}` and
`FlowReadout {primary?, secondary?, fields?}` for `FlowBand.readout` and
`FlowLaneState.pinned`. Score uses the same structural field shape without a
new named field export. Existing secondary text remains available for consumers
that do not use the structured fields. The presenter derives stable slots from
the full band collection and measures the maximum wrapped heading/field space
on content or geometry changes. Its fixed three-column grid keeps playback to
value updates without per-frame measurement or readout resizing. More generic
UI fields continue in additional rows; these Score tools supply exactly three.
Verify slot identity, long values, gaps, narrow widths and semantic field text;
do not infer that fixed readout geometry fixes the separate scrolling lane's
visible row count.

## DEC-049 — Per-numerator beat groups, a wrapped-label minimum width and the interval overlap contract

**Date / status:** 2026-10-07; accepted after the independent review of the
`dev` consolidation (`92e841a` and `4471a22`). This supersedes DEC-048's rule
that one `beat-groups` list must sum to every inspected numerator and refines
DEC-048's wrapped chord labels. It records, rather than changes, the harmonic
interval contract that DEC-047's implementation introduced.

**Problem:** the chord Element's default beat grouping failed for any score
with an irregular meter until `beat-groups` was set, and one list could never
satisfy a score whose irregular numerators differ. Wrapped chord labels had no
lower width bound: a 30-second `window` on the Arabesque demo produced 10px
bands with one glyph per line and rows nearly 500px tall. `analyzeIntervals`
began reporting same-voice overlaps with different onsets without a recorded
decision. A full-range float selection rounded a triplet-ending last chord
span, the stable live nameplate exposed an unnamed note set to screen readers
twice, unobserved attributes could put a tool into an error state, and the
independent-loops demo decoded the complete recording for every session.

**Decision:**

- `BeatGroups` is one list or an array of lists. Each list applies to the
  meter numerator equal to its sum; lists with equal sums are rejected.
  Numerators 2/3/4 and 6/9/12 keep their conventional pulses unless a list
  sums to them; any other numerator without a matching list throws. The
  `beat-groups` attribute accepts several groupings separated by spaces or
  commas, for example `2+3 2+2+3` for 5/8 and 7/8. Chord and rhythm inspection
  share the rule; API/Headless defaults are unchanged.
- A wrapped band narrower than 48 measured pixels hides its label stack, is
  marked `data-label-fit="hidden"`, keeps its title and semantic entry, and
  does not raise the shared row height. Bands at or above 48px keep complete
  stacks. The threshold is a presenter constant, not a public token, and the
  fit is recomputed only with measurements: data changes, resize and zoom.
- Harmonic intervals include a note sustained in one voice beneath a later
  attack in that same voice; continuation and stop fragments remain excluded
  as attacks. The 0.2.0 release excluded such same-voice pairs.
- A chord selection whose float bounds reach the Score's start or end uses the
  authored Rational ends; bounds strictly inside the Score remain decimal
  approximations.
- The stable nameplate marks its visible note row `aria-hidden` while the live
  region speaks the same unnamed notes.
- An Element validates only the attributes it observes.
- The independent-loops demo decodes the Arabesque recording once per excerpt
  length through a shared site helper and keeps only the opening excerpt; a
  failed load is forgotten so the next start can retry.

**Alternatives considered:** keep the strict single-list rule and improve only
its error message; cap the wrapped row height while still wrapping single
glyphs; revert the harmonic overlap change. The first leaves the default chord
tool unusable on mixed meters, the second keeps unreadable labels, and the
third removes tested, musically defensible evidence.

**Consequences:** the chord and rhythm Element references, the Analyze API
page, the Parameters catalog and the Harmony presenter reference describe the
new rules. Single-list callers are unaffected unless they relied on a mismatch
throwing for a conventional meter. Browser evidence for long chord windows is
recorded in STATUS when the correction is verified on the site.

**Owner:** [Score Analyze design](design/ANALYZE-COMPONENTS.md),
[Analyze API](../doc/src/content/docs/score/api/analyze.mdx),
the [chord](../doc/src/content/docs/score/element/analyze/score-chord.mdx)
and [rhythm](../doc/src/content/docs/score/element/analyze/score-rhythm.mdx)
Element references and the
[Harmony presenter reference](../doc/src/content/docs/uikit/readouts.mdx).

**Verification implications:** cover mixed 4/4, 5/8 and 7/8 scores with one
and several lists, equal-sum rejection, a conventional meter replaced by a
matching list, hidden and restored wrapped stacks across zoom and resize,
exact triplet ends, nameplate `aria-hidden`, unobserved attributes, and the
cached excerpt's disposal and retry paths. Unit checks do not establish the
rendered result; verify the chord demo at long windows in a browser.

## DEC-050 — PitchView keyboard fits two octaves unless scrolling is enabled

**Date / status:** 2026-10-07; accepted by the maintainer's request for an
optional scroll mode and a responsive MIDI 48–71 keyboard.

**Problem:** the keyboard defaulted to MIDI 36–84 with a minimum key width.
Ordinary demo containers therefore showed only part of the range and could
move when new notes arrived. Disabling `follow` alone still allowed manual
overflow and did not fit the full range.

**Decision:** keyboard mode defaults to `low="48"`, `high="71"` and disabled
scrolling. The Element reuses UIKit's full-range `fitToWidth` option, so the
board scales with its container, ignores fixed/minimum widths while fitted,
and has no scrolling focus stop. `scroll="true"` restores minimum or explicitly
configured widths; `follow` independently controls new-note following in that
mode. Turning scrolling off resets the horizontal offset while retaining held
notes and the borrowed player subscription. Staff, fretboard and Headless
behavior, key heights and the neutral UIKit defaults are unchanged.

An explicit `scroll` attribute is authoritative. Without it, an explicit
`fit-to-width` retains its inverse compatibility meaning; without either
attribute the keyboard fits. The read-only `.scrollable` and `.fitToWidth`
getters report this effective choice. The inherited `HTMLElement.scroll()`
method is not replaced. Parameters primarily expose `scroll`; the legacy
fitting row appears only for existing explicit `fit-to-width` settings.

**Alternatives considered:** change only the demo; disable only automatic
following; hide overflow without fitting. These leave ordinary consumers
unchanged or hide part of the requested keyboard range.

**Consequences:** exact-width waterfall/keyboard compositions explicitly opt
into scrolling to preserve pitch-column alignment. Out-of-range sounding notes
remain available in `.active`; fitting does not infer or expand the range.

**Owner:** [View families](design/VIEW-COMPONENTS.md) and the
[PitchView reference](../doc/src/content/docs/score/element/view/score-pitch.mdx).

**Verification implications:** test default endpoints, scroll and legacy
precedence, preserved notes/subscriptions, cleanup, focus and offset resets,
and exact waterfall alignment. Verify fitted and scrolling keyboards in wide
and narrow containers, including Parameters, Copy and Reset, with Arabesque No. 1.

## DEC-051 — One type-selected live meter with mono and colour themes

**Date / status:** 2026-10-08; accepted by the maintainer's request to give
`audio-meter` the seven MiniMeters-style displays. This supersedes DEC-037's
description of the meter as a two-mode normalized RMS/FFT-bar monitor; the
five-tag Analyze inventory, the API/Headless ownership of static reports and
the player-borrowing rule remain in force. Browser and device acceptance
remain in STATUS.

**Problem:** the compact monitor offered one level bar and one bank of bars
through the neutral meter presenter, while a music workstation expects the
familiar at-a-glance instruments: VU, loudness, waveform, oscilloscope,
spectrum, spectrogram and stereometer. Adding seven tags would multiply the
same binding, tap and lifecycle code; the inspection tools already own
gestures, so the meter needs displays, not interaction.

**Decision:** `audio-meter` keeps one tag and selects its drawing with
`type`: `vu` (default), `loudness`, `waveform`, `oscilloscope`, `spectrum`,
`spectrogram` and `stereometer`. `theme` selects `mono` (default), which
encodes sound only as a ramp between the page's surface and ink tokens, or
`color`, which adds hue for frequency position and a perceptual colormap for
intensity. Every display is a square-cornered canvas with square cells, dots
and lamps. The reductions (VU ballistics, K-weighted windows, histories,
trigger alignment, correlation) live in a DOM-free `AudioMeterDisplay` in
View Headless; the painters live in View render; the Element composes them
with the UI kit's canvas stage and resolves its colours from public tokens
through computed style. The retired two-mode DOM presenter is replaced: `mode`
remains a compatibility alias (`spectrum` maps to the spectrum, anything else
to the VU dial) that applies only while `type` is absent, `bars` now defaults
to a continuous spectrum curve, and the presenter's inner `track`, `fill`,
`peak`, `spectrum` and `bar` parts are retired while `part="wrap"`, the outer
surface tokens and the legacy `--wameter-*` aliases remain effective.

The box adapts: width fills the container; without an explicit height each
type keeps its aspect ratio until the `size` preset's cap, which maps `sm`,
`md` (default) and `lg` onto the UI kit's `--wm-surface-sm/md/lg` tiers so
the meter follows the same scale as the kit's other drawing surfaces. `width`
and `height` attributes, or the existing height tokens, fix a custom box.

The stereometer and loudness displays need separate channels, which an
`AnalyserNode` does not provide. The controller may attach an owned stereo
branch (`analyser -> two-channel fan-out -> ChannelSplitterNode -> two
analysers`) to the analyser it reads, including a borrowed one. This is the
single permitted change to a borrowed node: one added output edge, removed
with a selective `disconnect(branch)`, never a disconnect of the owner's
connections or a retune. A mono input is up-mixed to both channels.

**Alternatives considered:** seven new Analyze tags; keeping the DOM
presenter beside the canvas types; reading stereo from the player's internal
graph; or shipping colour-only displays. Separate tags duplicate the binding
and tap contracts; two presenters make one tag two designs; the player's
graph is private; and a colour-only meter has no page-neutral default.

**Consequences:** the K-weighting biquads move to the Audio core so the
offline loudness analysis and the live meter share one derivation. Readings
are meter-grade: windows polled on animation frames overlap or skip, the
loudness bar is a windowed K-weighted estimate rather than a gapless, gated or
certified EBU R128 measurement, peaks are sample peaks, spectrum magnitudes
remain the analyser's own decibel window, and the trigger is not
sample-accurate. The Element declares the `stage` presenter instead of
`meter`; `audio-view type="meter"` still composes the neutral meter presenter.
Documentation demos keep one player and one meter with external Parameters
for type, theme and the display attributes.

**Owner:** [Audio Analyze design](design/AUDIO-ANALYZE-COMPONENTS.md),
[Audio View design](design/AUDIO-VIEW-COMPONENTS.md), the
[meter reference](../doc/src/content/docs/audio/element/analyze/audio-meter.mdx)
and the [metering Headless page](../doc/src/content/docs/audio/headless/analyze/audio-meter.mdx).

**Verification implications:** assert the seven types and two themes, the
legacy `mode` mapping, type changes that keep the graph and stage, the stereo
branch attached only for the two displays and removed with a selective
disconnect on type change, source replacement and removal, the owned-tap and
borrowed-analyser cleanup, palette resolution fallbacks, every painter in both
themes, the VU calibration, K-weighting coefficients and window estimates,
trigger alignment, correlation and spectrum projection; verify the demo's
type/theme controls, Copy/Reset and narrow layouts in a browser. Static tests
do not establish calibrated loudness, true peak or acoustic accuracy.

## DEC-052 — Loading and source waiting use shared square animations

**Date / status:** 2026-10-08; accepted at the maintainer's request.

**Problem:** source placeholders such as “No live source” and “Waiting for a score”
interrupt the otherwise minimal component presentation, and some asynchronous views
remain blank until their source or renderer finishes loading.

**Decision:** UI Status owns two neutral, square animations: sequential four-cell loading
for pending work, and a slower outlined-square pulse for source/input waiting. Score
and Audio Play, View and Analyze compose these states without another player or clock.
Status adds `waiting`; Workbench adds `loading` and `waiting` phases. Keep descriptions
in a polite live region, mark only loading busy, and retain visible error and meaningful
empty-result text. Reduced-motion and stepped/no-motion surfaces use static indicators.

**Alternatives considered:** independent per-component animations or treating every empty
surface as loading. Both would obscure the distinction between pending work and missing input.

**Consequences:** animations use existing foreground/surface tokens, sharp square geometry
and CSS only. Pending feedback preserves mounted content and state, and stops being visible
when data arrives. Existing `empty`, `error` and `ready` meanings remain intact.
Queue rows, mixer desks, recorder operations, synth configuration sections and pitch
followers use the same presenter. A valid silent or paused source is not pending work;
an immediately usable note input has no artificial loading phase. The nonvisual rack-part
declaration reports readiness to its visible desk. Native Audio Player exposes current
`loading` and `loadError` plus `webaudio:loadstatechange` so companions can share its
readiness without initiating another load. Score Player, Audio Player, AudioView
and AudioMixer accept an explicit `loading` flag for application-owned asynchronous
preparation. It initiates no work and preserves assigned payloads and player
position; clearing it resumes automatic readiness and never cancels or hides an
internal pending request. Player getters and notifications combine this flag
with their native readiness. Audio Player also forwards its selected backend's
loading and failure; unrelated queue prefetch leaves a ready session usable.
Applications own cancellation and late-result guards for external preparations,
and mark every component whose required input is being prepared. Readiness follows
the selected drawing's actual input, rather than unrelated retained data from
another mode. Source discovery and replacement must refresh feedback even before
playback, without retaining subscriptions to superseded owners.

**2026-11-18 refinement:** a component waiting for its data draws its empty
surface under the waiting indicator, not the indicator alone
([DEC-082](#dec-082--a-component-without-its-data-still-shows-itself)).

**Owner:** [Design principles](DESIGN-PRINCIPLES.md),
[Status presenter](../doc/src/content/docs/uikit/api.mdx),
[Workbench](../doc/src/content/docs/uikit/api.mdx),
and the affected Element references.

**Verification implications:** loading/waiting/ready/error transitions, source replacement,
cancellation, teardown, unchanged-update stability, light/dark themes, narrow layouts and
reduced motion. Browser and screen-reader acceptance remain distinct from DOM regressions.
<a id="dec-047--document-owned-editing-and-borrowed-playback-proposed"></a>
<a id="dec-047--document-owned-editing-and-borrowed-playback"></a>

## DEC-053 — Document-owned editing and borrowed playback

**Identifier note:** drafted as DEC-047 on the editing branch while DEC-047–052
were assigned in parallel; registered as DEC-053 when the branches merged. Dated
editing records before 2026-10-21 that say DEC-047 mean this decision.

**Date / status:** 2026-10-13; accepted design in P0 following the maintainer's
request to start the first planned step. Runtime implementation was pending
at acceptance. P1–P4 are now implemented; their verification is tracked by
[STATUS EDIT-01](STATUS.md) and the [editing contracts](design/EDIT-COMPONENTS.md).

**Problem:** existing immutable Score/Audio edits and View interactions do not
provide persistent document ownership, undo, editable surfaces or a protocol
for applying new content to playback. Audio history based on complete PCM
snapshots would multiply memory use even for single-file editing.

**Chosen contract:** introduce domain Headless editors that own document
identity, monotonic content revision, transactions and optional bounded local
history. Play borrows a Core read-only document source and separately reports
the revision it has actually applied. View borrows document state and commands;
initial editing extends the existing piano-roll and waveform surfaces. A
nonvisual `score-document` / `audio-document` declaration supplies an HTML path
with explicit ownership. `.editor` and `editor` select content; `editable` only
enables View mutation. Conflicting independent sources fail explicitly. The first
playback integration pauses, prepares and applies content, remains paused, and
reports applied, superseded or failed. Stale/failed playback stays gated until
reconciliation; it does not promise seamless live replacement.

Audio documents use shared assets and immutable segment references from the
first editor. Segment-aware playback avoids full-output rendering per commit.
Local DSP may produce bounded new assets; export explicitly renders output.
Project-wide history, persistence and collaboration remain application-owned.
Core ports keep Play/View independent of concrete Edit implementations. Audio
loading has one browser-declaration adapter to the existing Play loader, with an
exact importer/target/symbol exception and no code-only Edit reachability.

Musical note timing edits remove the edited note's absolute performed overlay,
use written quarters and preserve effective velocity in `velocityOverride`.
Pitch/velocity-only edits retain performed timing. The model extension ships with
Score JSON v0.2 migration in P1. History defaults to 100 transactions; audio uses
asset retention budgets. Position maps compose from the last applied revision;
missing/repeat mappings explicitly reset position and clear loops. These rules
and their failure/lifecycle details belong to the editing design.

**Alternatives considered:** private View-owned editors; duplicate visual
editor tags for every existing surface; application-only playback glue; full
PCM undo snapshots; and immediate live replacement or complete DAW scope.
Each leaves unclear ownership, duplicates behavior or couples the first useful
editing workflow to substantially broader work.

**Consequences:** refine DEC-001's application-only undo boundary: optional
single-document history is domain-owned; global/project history remains in the
application. Extend DEC-015's passive View contract with opt-in editing and local
keyboard interaction, without making a toolbar mandatory. Extend DEC-011/017
with document ownership and applied-revision compatibility while preserving
existing passive source precedence. Staff input and multi-track editing retain
separate scope decisions. Product, Architecture and family/binding owners adopt
this target in P0. Actual exports, executable policies, references and demos
change together when each implementation layer exists, not as empty scaffolds.

**2026-11-04 refinement:** [DEC-055](#dec-055--editing-is-a-view-feature-not-a-capability)
moves the editor, declaration and operations into View and Audio sequence
export into Play. The ownership and playback contract above is unchanged; the
separate Edit capability, its `/edit*` entries and the Edit-to-Play loader
exception no longer exist.

**2026-11-04 refinement:** [DEC-057](#dec-057--editable-documents-are-an-api-not-a-web-component)
replaces the nonvisual `score-document` / `audio-document` declarations and the
`editor="#id"` selector with application-owned editors created through
`loadScoreEditor` / `loadAudioClipEditor` and lent through `.editor`.

**2026-11-04 refinement:** [DEC-058](#dec-058--score-editing-moves-to-a-dedicated-grid-view)
moves Score note editing from `<score-view>` to `<score-grid-view>`; `<score-view>`
is read-only and Score staff editing is removed.

**Refinement (2026-12-24):** under
[DEC-205](#dec-205--an-edited-document-plays-on-its-sessions-schedule-like-a-clip-and-its-pieces-fade-into-each-other)
the player of an edited document takes its passes from the Session's
scheduling binding, and its pieces fade into each other. What an edit does to
playback stays as it is here.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md). The
[dated proposal and implementation sequence](plans/2026-10-13-editing-capabilities.md)
retains the planning baseline.
[STATUS](STATUS.md), EDIT-01, owns current delivery tracking.

**Verification implications:** demonstrate MIDI edit/undo/playback/export
consistency, document/playback revision acknowledgement and failed/canceled
replacement behavior; demonstrate Audio structural history and playback without
full-PCM copies per edit. Verify source conflicts, late binding, resource release,
keyboard/pointer behavior and application-owned history through all supported
integration forms. Accepted target syntax must not enter current public
references as though it were shipped.

<a id="dec-048--staff-input-inside-the-existing-score-view"></a>

## DEC-054 — Staff input inside the existing Score View

**Identifier note:** drafted as DEC-048 on the editing branch; registered as
DEC-054 when the branches merged. Dated editing records before 2026-10-21 that
say DEC-048 mean this decision.

**Date / status:** 2026-10-15; accepted for P4 implementation. Current
verification and remaining interaction checks belong to [STATUS](STATUS.md), EDIT-01.
**Superseded 2026-11-04** by [DEC-058](#dec-058--score-editing-moves-to-a-dedicated-grid-view):
staff input, its Headless controller and its browser adapter are removed. The
entry below is the record of the bounded P4 contract that shipped on the branch.

**Problem:** notation entry needs an explicit input mode, written spelling,
duration, staff and voice, plus measure completion. Piano-roll gestures do not
provide those semantics. A separate tag would duplicate the same document,
player binding and scrolling notation renderer without establishing a different
resource lifecycle.

**Chosen contract:** retain `<score-view type="staff" editor="#document" editable>`.
A separate nonvisual staff-input controller owns only local cursor and entry
settings. A browser adapter reuses the existing scrolling staff renderer and
handles keyboard input only on its focused input surface. Enabling `editable`
permits editing; an explicit note-input mode arms A–G entry. Escape disarms it.
The shared `ScoreEditor` remains the sole content and history owner, so undo from
either staff or piano roll can reverse the other surface's latest command.

An atomic notation-entry command uses rational written quarters and preserves
pitch spelling and duration notation. It fills the chosen voice/staff's gaps
inside an existing measure with actual rest notes. Other voices and staves are
unchanged. Entry cannot cross a measure boundary or silently truncate sounding
notes. Unsupported tied, tuplet, grace, chord and other grouped structures fail
explicitly. MIDI-derived synthetic display bars are not authored measures;
this first input contract requires a real measure grid supplied by MusicXML or
the application. It does not infer a notation score from arbitrary MIDI.

**Alternatives considered:** a new `score-staff-editor` tag; reusing piano-roll
shortcuts; storing auto-rests only in renderer state; and automatically rewriting
complex or unmeasured music. The chosen boundary shares existing resources while
keeping notation operations explicit and atomic.

**Consequences:** extends DEC-053's editable View subset to staff without adding
an Element or an Edit-to-View dependency. The optional OSMD sheet renderer stays
separate and passive. Complete engraving, chord/tie/tuplet authoring, measure-grid
editing and page layout remain outside this bounded P4 delivery.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md),
[Score View family](design/VIEW-COMPONENTS.md) and
[scrolling notation](design/STAFF-NOTATION.md).

**Verification implications:** test local focus and armed entry, pitch/duration
shortcuts, exact rests and independent voices, structural rejection, shared undo,
playback revision application and MIDI silence for rests. Verify passive staff
and separate input instances retain their behavior. Browser keyboard evidence,
pointer behavior and visual/accessibility acceptance are recorded separately.

## DEC-055 — Editing is a View feature, not a capability

**Date / status:** 2026-11-04; accepted at the maintainer's request before the
editing work is published. Supersedes the entry and capability layout of
[DEC-053](#dec-053--document-owned-editing-and-borrowed-playback); its
document-ownership, history and playback-binding contract is retained.

**Problem:** DEC-053 delivered editing as a fourth capability family beside
Play, Analyze and View, with `/edit`, `/edit/headless`, `/edit/element` and
`/edit/auto` entries, separate documentation groups and its own policy rows.
Every editing surface is an existing View, so the extra family added navigation,
entries and checks without a different user-facing role.

**Chosen contract:** document editing extends View in both domains. The View
API root exports semantic operations, position maps, document contracts and
Audio range-processor recipes. `/view/headless` exports `ScoreEditor` and
`AudioClipEditor`. `/view/element` exports `<score-document>` and
`<audio-document>`; `defineAllViewElements()` and Audio's
`defineAllAudioElements()` register them, and `@webmusic/audio/view/auto`
registers `<audio-document>`. Score View keeps explicit registration and gains
no `/auto` entry. Rendering and WAV export of an edited Audio sequence join the
existing Play export API. The Score–Audio and Core boundaries are unchanged.

**Alternatives considered:** keeping the package entries and only hiding Edit
in the documentation, which leaves a public family the site does not present;
and letting each View create a private editor without a declaration, which
loses one shared document and history across several Views and the player.

**Consequences:** no `/edit*` entry is published; the unpublished editing
release needs no compatibility aliases. Audio View already depends on Play, so
the `<audio-document>` URL loader uses the ordinary View-to-Play edge and the
importer-specific exception is removed. Element composition, catalogs, build
entries, side-effect lists, reachability rules and documentation routes list
the editing pieces under View. The View API root still cannot reach its
Headless, render or Element layers, so editors are imported from
`/view/headless`.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md) and
[Architecture](ARCHITECTURE.md).

**Verification implications:** package policy, architecture and documentation
checks must find no Edit capability; built-entry tests must load the editing
values from the View and Play entries with shared Core identity; demos and
snippets must import only published View/Play subpaths.

## DEC-056 — Score View draws three types; annotations only on staff

**Date / status:** 2026-11-04; accepted at the maintainer's request. Refines
[DEC-015](#dec-015--type-selected-score-view-families).

**Problem:** `<score-view>` mixed three full renderers with a navigation strip
(`map`) and a static preview (`thumbnail`), each with its own attributes, event
and styling token. Score expression annotations were also drawn three different
ways: in a strip above the piano roll, in a rail beside the waterfall and on the
staff. Only staff notation places expressions where musicians read them.

**Chosen contract:** `<score-view type>` accepts exactly `piano-roll` (default),
`staff` and `waterfall`; any other value falls back to `piano-roll`.
`ScoreViewElementType` equals `ScoreViewType`. The element no longer has
`for-part`, `cells`, `webscore:seek`, `ScoreViewSeekDetail` or
`--wm-score-view-map`, and no longer composes the UI timeline. Only the staff
draws annotations: `showAnnotations` belongs to `StaffRenderOptions` and the
React `StaffView`, `show-annotations` affects only `type="staff"`, and
`validateScoreViewConfiguration` rejects it for the other types. Piano roll and
waterfall reserve no annotation space.

The underlying pieces stay public: Headless `createScoreMapView`, the
`createScoreMap` layout, the `@webmusic/ui/timeline` presenter (now a
standalone presenter) and the `/view/render` thumbnail renderer with its own
overview annotations. Applications that need a map or preview compose them
directly.

**Alternatives considered:** separate `score-map` / `score-thumbnail` tags,
which DEC-015 already rejected for duplicating input and binding; and keeping
annotations off by default on piano roll and waterfall, which would not make
them staff-only.

**Consequences:** this changes behavior published in `0.2.0`; the
[editing migration guide](release/EDITING-MIGRATION.md) records the upgrade.
Element composition lists `score-view` with `stage` and `status` only. The
internal horizontal and vertical annotation drawers and the map annotation
layer are removed with their tests.

**Owner:** [View component families](design/VIEW-COMPONENTS.md).

**Verification implications:** type parsing and fallback; type switches
without reload across the three types; staff-only forwarding of
`show-annotations`; configuration rejection for other types; piano roll and
waterfall render no annotation marks; the retained map, timeline and thumbnail
APIs keep their own tests.

## DEC-057 — Editable documents are an API, not a Web Component

**Date / status:** 2026-11-04; accepted at the maintainer's request before the
editing work is published. Refines [DEC-053](#dec-053--document-owned-editing-and-borrowed-playback)
and [DEC-055](#dec-055--editing-is-a-view-feature-not-a-capability).

**Problem:** `<score-document>` and `<audio-document>` were nonvisual Elements
that loaded a file, owned an editor for their connected lifetime and were found
by players and views through `editor="#id"`. A document is application data, not
something rendered. Tying its lifetime to DOM connection and selector discovery
added loading state, reload races, selector-resolution states and source-change
events that an application owning the editor does not need.

**Chosen contract:** remove both Elements and the `editor` selector attribute
from `score-player`, `score-view`, `audio-player` and `audio-view`. Add
`loadScoreEditor(url, options)` and `loadAudioClipEditor(url, options)` to the
domain's `/view/headless`, next to `createScoreEditor` / `createAudioClipEditor`.
They combine the existing loader options (format, AbortSignal, limits and, for
Audio, an injectable decode loader with the default fixed to non-streaming and no
implicit AudioContext) with the editor options, and reject without creating an
editor when loading fails. The application owns the editor, assigns it through
each Element's `.editor` property and disposes it; Elements borrow it and never
dispose it. Source-conflict, playback-application and editable rules are
unchanged.

**Alternatives considered:** keeping the Elements beside the API, which leaves two
ownership models to document and test; and keeping `editor="#id"` pointing at
any element exposing `.editor`, which has no built-in owner to point at.

**Consequences:** the Elements, their exports, catalogs, pages and playground
demos are removed; demos create editors in script. No migration is needed for
published packages because neither Element was released. Kernel's
`observeElementSource` remains as the Elements' explicit-object adapter.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md).

**Verification implications:** loader success and failure, format validation,
abort, option forwarding and no editor on failure; Element binding through
`.editor` only, with `editor` no longer an observed attribute; existing conflict,
lifecycle and playback-application tests rewritten to assign editors directly.

## DEC-058 — Score editing moves to a dedicated grid View

**Date / status:** 2026-11-04; accepted at the maintainer's request before the
editing work is published. Supersedes [DEC-054](#dec-054--staff-input-inside-the-existing-score-view)
and refines [DEC-053](#dec-053--document-owned-editing-and-borrowed-playback)
and [DEC-055](#dec-055--editing-is-a-view-feature-not-a-capability).

**Problem:** `<score-view>` mixed three read-only renderers with two editing
surfaces: a piano-roll editor that replaced the canvas piano roll whenever an
editor was bound, and bounded staff input. Its `editable` attribute meant
something different per `type`, the piano-roll editing surface had no grid,
ruler, keys, snap choice, velocity editing or zoom, and features could not be
withheld by the application. The maintainer asked for `<score-view>` to stay a
display and for note editing to look and behave like a DAW piano roll.

**Chosen contract:** `<score-view>` is read-only. It keeps `.editor` and
`.interactionSession` as a read-only follow: it draws the editor's visible
content, including a shared draft, with its normal renderers and follows a bound
player only through document-compatible snapshots. It no longer has `editable`,
`data-editable-state` or edit events, and its piano-roll options no longer
include `pixelsPerQuarter` / `editingGrid`.

A new `<score-grid-view>` draws a piano-roll grid: written-pitch rows with piano
keys, bar/beat/snap lines from the score's time signatures, a bar ruler and an
optional velocity lane. It reads `.score`, `src`, a player's score or a borrowed
`.editor`, and follows `player` like the other score Views. Editing requires a
ready `.editor` and `editable`; a one-row icon toolbar then appears along the
top of the grid window, with names in accessible labels and tooltips. The piano
keys, ruler and velocity lane are sticky layers that stay in place while the
notes scroll. `tools` lists the
offered features — `move`, `resize`, `draw`, `delete`, `velocity`, `snap`,
`zoom`, `history` (absent means all). Selection is always available while
editing. The toolbar picks the pointer tool (`select` / `draw`), snap, velocity
lane and zoom; those are also `tool`, `snap`, `velocity-lane`,
`pixels-per-quarter` and `note-height` attributes, which toolbar, wheel and
keyboard changes reflect and announce with `gridsettingschange`. Each gesture is
one atomic editor command, so history, playback revision application and shared
sessions are unchanged. A collapsible numeric form keeps a non-pointer path to
every edit. The renderer is `mountScoreGrid` in `/view/render`; the two Elements
share one data/player/editor binding base. Score staff editing — Headless
`createStaffViewEditing`, render `mountStaffEditor`, and staff input — is
removed; the notation-entry Core operation remains.

**Alternatives considered:** a `type="grid"` on `<score-view>`, which keeps an
editing-only attribute set on a multi-type Element; per-feature boolean
attributes, which multiply attributes without a natural default; keeping staff
editing as a Headless API with no Element; and a separate editing toolbar
Element, which would need its own binding to the grid's interaction state.

**Consequences:** applications that edited through `<score-view editable>` use
`<score-grid-view editable>`. Neither was published, so no package migration is
needed. Audio editing on `<audio-view>` is unchanged. Staff/notation editing is
out of scope until a new decision; the passive staff and sheet Views are
unaffected.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md) and the
[Score View family](design/VIEW-COMPONENTS.md).

**Verification implications:** read-only `<score-view>` with a bound editor and
shared draft; grid display without an editor; every feature gated by `tools` in
both toolbar and gestures/keys; draw, marquee, move with and without snap,
resize, velocity-lane commit, zoom bounds and settings reflection; editor
attachment cleanup and playback application retargeted from the old piano-roll
surface. Browser pointer, keyboard, focus and visual acceptance are recorded
separately.

## DEC-059 — One required visual language for all UI

**Date / status:** 2026-11-04; accepted at the maintainer's request. Makes
Design principles §7 concrete; does not change any public API.

**Problem:** the neutral-palette and square-geometry principle lived only as
prose in Design principles, and the frontend skill and workflow were framed as
review steps. New UI could therefore be built without consulting them: the
first `<score-grid-view>` toolbar used rounded text buttons, a blue note
default, native menus, visible scrollbars and instructions inside the canvas,
and had to be redone.

**Chosen contract:** [Visual design](design/VISUAL-DESIGN.md) is the required
visual language for every visible UI — presenters, Element surfaces, renderer
controls and the component area of demos. It fixes the neutral token palette,
square one-height controls, mono captions, square line icons, single-row icon
toolbars, in-component adjustment cards over a scrim with modal focus, hidden
scrollbars with sticky labels, no explanatory text inside components, and demo
configuration in Parameters, with an acceptance checklist. AGENTS, the
frontend skill and workflow, and the rule map route every UI change to it
before coding.

**Alternatives considered:** leaving the principle as prose and fixing drift
in review, which repeats the rework; and a UIKit theme package, which would
not cover renderer-owned surfaces such as the grid.

**Consequences:** existing components that predate it remain until touched;
a component change brings the touched surface into line. Adjustment cards are
currently implemented by the grid renderer; a shared UIKit card presenter is
the reuse target when a second component needs one.

**Owner:** [Visual design](design/VISUAL-DESIGN.md).

**Verification implications:** the visual checklist and browser comparison
beside an existing component are part of UI acceptance; automated checks do
not establish visual conformance.

## DEC-060 — Sheet View engraves its own pages and edits notation

**Date / status:** 2026-11-04; accepted at the maintainer's request. Replaces
the OpenSheetMusicDisplay sheet renderer and refines
[DEC-058](#dec-058--score-editing-moves-to-a-dedicated-grid-view), which left
notation editing out of scope.

**Problem:** `<score-sheet-view>` depended on the optional
OpenSheetMusicDisplay peer. It could not be edited, it followed only note
events, and its asynchronous engine, injected constructors and separate ink
model differed from every other View. The maintainer asked for a sheet that is
drawn by WebMusic itself and edited like a notation program such as MuseScore,
with selectable, movable and enterable notes, as the grid does for piano roll.

**Chosen contract:** the staff engraver gains an internal system mode: it
engraves a measure range, restates clef and key at the system start, and
justifies to an exact width by spreading spare width over columns by duration
weight. `mountScoreSheet` in `/view/render` measures natural measure widths,
breaks them into systems and stacks systems on A4 pages (`layout="page"`) or
in a column (`layout="flow"`); `zoom` scales the staff. `<score-sheet-view>`
shares the data, player and editor binding of the other score Views. With a
ready `.editor` and `editable` it shows a one-row icon toolbar and edits through
four new Core operations — `set-pitches`, `notes-to-rests`, `tie-notes` and
`write-notation` — that act locally on the named events, so they work in real
scores with beams, slurs, chords, voices and tuplets. `tools` gates `pitch`,
`input`, `duration`, `tie`, `accidental`, `delete`, `history` and `zoom`.
OpenSheetMusicDisplay is removed from the package: `renderOSMDStaffVisualizer`,
`OSMDStaffOptions`, the React `StaffView` `osmd` prop, the element's
`OpenSheetMusicDisplay`/`osmd` properties, the optional peer and its site
license supplements. MuseScore is a reference for interaction and layout
behavior only; no GPL code is used.

**Alternatives considered:** keeping OSMD for display and adding an editing
overlay, which leaves two engraving models and an optional peer; a new
SMuFL engine written from scratch, which would trail the existing VexFlow
engraver for a long time; and extending `enter-notation`, whose whole-measure
rewrite rejects most measures of real scores.

**Consequences:** the sheet needs no peer and follows players like the grid.
Applications that used OSMD through the package must render it themselves.
Rewriting tuplet or grace rhythms, chord and voice entry, tuplet entry and
ties or slurs drawn across system breaks are not offered yet and are tracked
in STATUS.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md#score-sheet-editing),
[Score View family](design/VIEW-COMPONENTS.md) and
[scrolling notation](design/STAFF-NOTATION.md).

**Verification implications:** system justification and clef/key restatement,
page and flow layout, each operation's local behavior and refusals, keyboard
pitch/input/duration/delete paths and feature gating are covered by unit tests;
engraving quality, pointer drags and playback following need browser and
visual acceptance on a real score.

## DEC-061 — Audio editing moves to a dedicated clip View

**Date / status:** 2026-11-04; accepted at the maintainer's request. Applies
[DEC-058](#dec-058--score-editing-moves-to-a-dedicated-grid-view) and
[DEC-060](#dec-060--sheet-view-engraves-its-own-pages-and-edits-notation) to
Audio.

**Problem:** Audio editing was a mode of `<audio-view>`: `editable` applied only
to `type="waveform"`, was switched off by `annotate`, and overlapped
`interactive`, `drag-mode` and `scrollable`. Its controls were text buttons and
native selects in a collapsible form, with instructions drawn inside the
component, contrary to DEC-059. Segment gain and fades could be set only by
typing numbers; segments, fades, gain and markers were not drawn.

**Chosen contract:** `<audio-view>` is read-only. With `.editor` it draws the
document's waveform and follows its playback, but it has no `editable` and no
edit events. A new `<audio-clip-view>` (renderer `mountAudioClip` in
`/view/render`) is a waveform editor modeled on Adobe Audition's waveform view
and DAW clip editors; it shares no code with them. It draws a time ruler with
markers, one lane per channel with segment boundaries, fade handles, a segment
gain line and an optional envelope lane, and edits a borrowed `AudioClipEditor`
when `editable`. `tools` offers `split`, `delete`, `clipboard`,
`trim`, `silence`, `gain`, `fade`, `envelope`, `markers`, `process`, `snap`,
`zoom` and `history`; range selection is always available. Range amplify, range fades with linear, logarithmic or
cosine curves, and silence are non-destructive splits plus `set-gain`,
`set-envelope` or `splice`; normalize, reverse, invert and DC-offset removal are
range processors. A new Core `set-annotations` operation edits markers. Snap
offers zero crossings and time grids. Every edit is one atomic editor command.

**Alternatives considered:** keeping `editable` on `<audio-view>` and only
restyling it, which keeps a type-dependent attribute set on a multi-type
Element; and destructive sample editing, which would copy PCM for every gain or
fade change.

**Consequences:** applications that edited through `<audio-view editable>` use
`<audio-clip-view editable>`; editing was never published, so no package
migration is needed. `mountWaveformEditor` is replaced by `mountAudioClip`.
Spectral editing, multitrack arrangement and real-time effects remain outside
this View.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md#audio-clip-editing) and
[Audio View components](design/AUDIO-VIEW-COMPONENTS.md).

**Verification implications:** the operations and range helpers, snapping,
tool gating, gestures and keys are unit tested; waveform drawing, handle
dragging, playback following and long-recording performance need browser
acceptance.

## DEC-062 — A document beat grid read through a Kernel tempo clock

**Date / status:** 2026-11-04; accepted at the maintainer's request. Extends
[DEC-061](#dec-061--audio-editing-moves-to-a-dedicated-clip-view) and the
shared-clock direction in [platform/shared-clock-injection.md](design/SHARED-CLOCK-INJECTION.md).

**Problem:** Audio had a `BeatGrid` on decoded clips and a Kernel
`TimelineMapping`, but no editable grid on a document and no way to read beats
from a running transport. DJ-style control — a grid laid over the waveform,
fine adjustment while listening, beat snap, quantized seeking and beat jump —
needs one grid that both the editor and the player see, and a beat reading
taken from the same clock that plays.

**Chosen contract:** Kernel's transport entry gains a domain-neutral
constant-tempo `TempoGrid` (`bpm`, `anchor` downbeat position, `beatsPerBar`),
pure helpers (`tempoGridPosition`, `snapToTempoGrid`, `tempoGridJump`,
`tempoGridLines`, `tempoGridMapping`, `tapTempo`) and a read-only `TempoClock`
that pairs a `TransportClockReader` with a grid (`beatAt`, `positionAt`,
`nextGridTime`, `timeAtBeat`). An `AudioSequence` may carry an optional
`beatGrid` (`bpm`, fractional `anchorFrame`, `beatsPerBar`) changed only by
the new `set-beat-grid` operation, so grid edits are undoable document
commits. The anchor follows content edited before it and keeps its bar phase
through deletions; edits after it leave the grid in place. A revision whose
timeline is unchanged (same format, length and segments, identity position
map) — a grid or marker edit — is applied by a player in place without
pausing. `AudioPlayer` exposes `tempoGrid` and `tempoClock` for the applied
document (or a clip's `BeatGrid`). `<audio-clip-view>` gains the `grid`
feature, the `grid`, `quantize` and `grid-edit` settings, `beat`/`bar` snap,
a Grid Edit toolbar mode modeled on DJ software (set downbeat, BPM field, tap,
1 ms nudges, 0.01 BPM stretch, ×2/×½, beats per bar, remove, drag to move),
quantized ruler seeks that keep the playing beat phase, and PageUp/PageDown
beat jump.

**Alternatives considered:** a grid held only by the View or the player, which
would give the editor and the player different grids and no undo; a variable
(beat-list) grid, which DJ workflows rarely need first and which needs a
warp-marker contract; and making every revision pause playback, which makes
adjusting the grid while listening impossible.

**Consequences:** DEC-053's pause-on-revision rule now applies to revisions
that change what plays; metadata-only revisions keep playing. A constant grid
cannot follow rubato or edits after its anchor; dynamic grids remain open. The
`TransportGroup` still coordinates positions, not beats; beat-synchronous
group commands are a later step.

**Owner:** [Kernel API](../doc/src/content/docs/kernel/api/index.mdx),
[Audio clip editing](design/EDIT-COMPONENTS.md#audio-clip-editing) and the
[clip View reference](../doc/src/content/docs/audio/element/view/audio-clip.mdx).

**Verification implications:** grid math, the operation and anchor mapping,
in-place revision application, the Grid Edit tools, tap tempo, snap, quantize
and beat jump are unit tested; audible alignment, drag feel and long-recording
drawing need browser and listening acceptance.

## DEC-063 — Modular composition separates resources, routing and Session authority

**Date / status:** 2026-10-14; accepted contract baseline for the maintainer's
modular redesign. The 2026-10-15 first-delivery implementation adds opt-in
runtime APIs; existing default composition remains unchanged. Current
verification is recorded in [STATUS](STATUS.md).

**Problem:** nested players, Rack controls, synth panels and analysis need to
reuse existing engines, effects and parameters. DOM containment and shared
configuration alone cannot determine resource ownership, audio routing or
transport authority, and can create duplicate processing or scheduling.

**Decision:** use capability-based Headless modules with stable identity,
typed ports, parameter handles and precise connection/registration leases.
Keep DOM layout, resource ownership, signal connections and Session membership
independent. Borrowed source data, player resources and scheduling authority
are separate capabilities. Source role and Session ownership are separate
configuration dimensions.

Headless callers pass a ModuleContext; Elements discover borrowed capabilities
through one scoped request protocol without hard-coded provider tags. A Rack
provides channels, a real summing/master bus and default route slots. Explicit
patches replace only named defaults; taps and sends are independent. Failed
replacement preserves the working graph, and a lost explicit target never
silently restores speaker output or borrows another target.

In the new opt-in mode, the outermost player supplies Session authority and
nested players participate unless explicitly independent. A source-free root
uses a Headless SessionTransport; it fabricates neither a Score nor an audio
output and does not select its first child as master. Each engine registers once.
Rack mixes and passes through Session authority. A Session provider is not an
implicit audio master; common processing uses an explicit Rack/bus.

Effect definitions and live EffectInstances remain distinct. A shared InsertChain
contract preserves same-context boundary ports, candidate rollback and the
existing `.effect` stage through a compatibility slot. Attached panels edit the
same parameter/effect instances and own no target DSP; standalone insert hosts
retain ownership of their Headless runtime and existing port/section semantics.
ParamSurface enumerates parameter handles; ParamMapping defines controller
scaling and modulation, rather than conflating those ranges with parameter limits.

**Alternatives considered:** infer all relationships from DOM tags; rebuild
players when effects change; copy effect recipes into each panel; make every
Rack a transport; or introduce a generic framework and move all DSP into Kernel
before reconciling domain lifecycle contracts. These choices couple independent
resources or hide duplicate state and unsupported behavior.

**Consequences:** the contract adds an opt-in composition path. Existing Score
Play roles (DEC-016), legacy Rack seek axes, and AudioPlayer's single-backend
facade without an additional clock (DEC-029) remain intact outside that path.
Session commands extend DEC-018's axis, revision and cancellation guarantees;
same-instance clock consumption remains governed by the existing clock design.
One member leaving cancels only its own scheduled work.

Score and Audio remain independent packages. Neutral audio/control capabilities
can interoperate structurally; Bridge owns composition requiring both domain
models or time mappings. UI keeps structural bindings without importing Kernel
or domain types. Shared effect mechanisms are extracted only after lifecycle
behavior is reconciled. The first delivery adds Kernel `/module` and `/session`,
with shared InsertChain in `/effect`, and domain Play adapters. It introduces
no mandatory DSP package, retired tags or wholesale effect-catalog migration.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), the opt-in consequence is superseded. There is no `composition` attribute and no legacy discovery path; the rest of this decision applies to every instance.

**Owner:** [Modular composition](design/MODULAR-COMPOSITION.md),
[Architecture](ARCHITECTURE.md), the two Play contracts and [Status](STATUS.md).
The modular contract owns invariants and target examples; concrete signatures
and public entries are reviewed with their implementing steps.

**Verification implications:** the contract's MC-01 through MC-19 scenarios
cover capability discovery, resource leases, exact routes, effect sharing,
Session registration, compatibility and later sound/precision work. Add focused
tests with each implementation and perform combined browser/audio acceptance for
the first delivery. Step one established the documented baseline; the runtime
steps require independent focused and combined evidence. Neither a static
check nor an implementation decision establishes audible timing precision.

## DEC-064 — Session scheduling is a borrowed anchor; projects store declarative identity

**Date / status:** 2026-10-15; accepted for the maintainer's third modular
delivery (steps 11–12). Current verification belongs in [STATUS](STATUS.md).

**Problem:** a shared start command alone cannot invalidate notes, source starts
or automation already submitted to the audio system. Saving live objects cannot
restore their ownership, and a visual connection editor must not introduce a
second graph or transport authority.

**Decision:** keep one Session command writer and lend schedulers an immutable
`SessionSchedulingBinding`. Its authority identity, local named axis, epoch and
reference-time anchor are distinct from presentation revisions. Invalidate old
scheduled work before publishing the new anchor. Map Session seconds to local
seconds explicitly, with finite offset and positive scale. The continuous clock
and loop-folded scheduling segments are separate reads. Native schedulers can
submit work on both sides of a loop before its boundary; legacy followers retain
their explicit coordinated fallback.

Session-bound automation and cyclic modulation derive time from this binding,
with declared pause, seek and loop semantics. This does not upgrade a media
element, external instrument or callback-only parameter to native audio-rate
precision. Release tails and graph switching retain explicit backend limits;
successful scheduling does not establish acoustic synchronization at a device.

Effect switching is explicit: ordinary InsertChain keeps instance reuse and
immediate retirement, while `TransitionInsertChain` creates fresh owned
generations with native linear crossfade and an optional finite tail budget.
External ports remain stable; parameter/CV/automation identity stays with its
generation. Retiring graphs are bounded and clean up on the audio clock. This
policy does not silently change every existing component effect setter.

Kernel owns a versioned, bounded JSON `ModuleProject` contract and its realized
`ModuleProjectRuntime`. The document records stable module/context/port IDs,
exact plugin versions, asset references, base parameters, connections, modulation,
macros, automation and Session state. Layout is separate from routing. A
factory registry resolves code already supplied by the application; project data
never loads executable code. The application resolves assets and owns storage,
file import/export, history and undo.

Restore validates data and stages a fresh graph behind its own output boundary.
The staged graph owns its Session, modules and leases while borrowing the audio
environment. Failed or superseded work releases only its candidates. Missing
plugins and unsupported endpoints remain inspectable unresolved records; their
specifications survive export and explicit retry. A restored Session is paused
unless the caller explicitly requests playback. Commit and retirement are
logical graph operations, not a hardware-atomic or crossfaded audio transaction.

UI Kit exposes a structural patch-editor binding. The presenter displays
authoritative state and submits connect, disconnect and layout commands; it owns
only DOM and subscriptions. Native select controls and named port buttons offer
keyboard equivalents, layout movement keeps stable IDs, and unresolved routes
remain visible with text diagnostics.

**Alternatives considered:** lend every engine a writable clock; let watcher
ticks define native loop boundaries; serialize AudioNodes or component trees;
execute plugin URLs from a saved document; or let the editor own a parallel
graph. Each obscures cancellation, resource ownership or recoverable identity.

**Consequences:** DEC-063's separation of context, audio and transport remains.
Kernel is domain-neutral; Bridge supplies factories that know Score and Audio,
and UI imports neither. Existing standalone clocks, absolute audio-clock
automation and legacy group APIs retain their contracts. Projects do not include
sample payloads, device state, current voices or undo stacks. Renaming and layout
changes need not recreate DSP; topology restoration may replace owned engines
and cut their tails. Unsupported schema/plugin versions require explicit
migration or registration rather than guessed compatibility.

**Refinement (2026-12-24):** under
[DEC-195](#dec-195--what-follows-a-session-reads-the-passes-it-plays-and-a-message-acts-at-its-own-time)
a Session also lends the passes it plays, under
[DEC-196](#dec-196--a-session-waits-for-its-sound-and-follows-a-stream) a
media element is followed and not scheduled, and under
[DEC-197](#dec-197--each-start-tells-its-end-once-and-a-failed-member-is-in-nobodys-way)
the notice by which a Session withdraws what is scheduled names its cause.

**Owner:** [Shared-clock design](design/SHARED-CLOCK-INJECTION.md),
[Modular composition](design/MODULAR-COMPOSITION.md), the Kernel/Bridge/UI public
references and [Status](STATUS.md).

**Verification implications:** exercise cancellation before re-arming,
non-unit rate/offset mapping, loop-crossing work and independent authorities.
Verify rendered/submitted timing separately from UI notifications. Round-trip
projects with renamed/reordered modules, missing plugins, failed asset loads,
late restores and borrowed contexts. Test keyboard wiring, focus, diagnostics,
narrow layouts and restoration through the public runnable example. Static
checks alone establish neither sound precision nor device behavior.

## DEC-065 — Provider scope changes separate in-place re-routing from rebinding

**Date / status:** 2026-10-21; accepted with the modular release-candidate review
fixes. Audio Elements adopt it; Score adoption is MOD-13 in [STATUS](STATUS.md).

**Problem:** a provider republishes its context when its target, destination,
admission, Session or audio environment changes. Treating every republication
alike either ignored a new destination, leaving Audio routes on the old node, or
rebuilt engines, Session membership and desk mixes for a change that moves one
default route. Each domain also kept its own scope comparison and route lease,
and those copies had already drifted.

**Decision:** Kernel classifies a republished context with
`moduleScopeChange(previous, next)`: `none` when the audio environment, Session,
registry, admission and destination resolver are identical (a new target alone
keeps the scope), `destination` when only the destination resolver changed, and
`scope` for any other change or a missing side. `sameModuleScope()` is the `none`
shorthand. On `destination`, a consumer keeps its engine, Session participant,
registrations and desk state; it re-derives its child context and replaces only a
default route. An admitted route belongs to the provider's desk and is unchanged.
On `scope`, it releases its route, registration and membership, then rebinds.
`routeModuleOutput(context, module, port)` is the single normal-route helper:
admission when present, otherwise the scope's default destination or speakers.
Its lease retracts only the default it installed.

Only a Session owner maps declarative transport state, such as `rate` and a
whole-Session `loop`, to Session commands; an inherited leaf never rewrites its
provider's transport. A participant's `ready` describes its latest preparation
attempt: a retried preparation replaces a rejected promise, and Elements report
each failed preparation, activation or attachment where it occurs.

**Alternatives considered:** compare scopes without the destination (stale
routes); rebuild on every change (lost mixes, cut notes and re-registration);
keep per-domain comparison and route code (silent drift between domains).

**Consequences:** Kernel `/module` gains three domain-neutral functions and no
domain types. Re-routing replaces one default edge within a task; it is not a
crossfade. Score Elements still use `sameModuleScope()` and rebind on a
destination-only change until MOD-13, so a mixed composition currently keeps
Audio state but recreates Score engines and Rack channel state.

**2026-11-06 refinement:** under [DEC-068](#dec-068--modular-composition-is-the-only-composition-model), the classification applies to every module, including Score (MOD-13). Sound, source-data and parameter changes also edit a module in place; only a scope change rebinds.

**Owner:** [Modular composition](design/MODULAR-COMPOSITION.md), the
[Kernel API](../doc/src/content/docs/kernel/api/index.mdx) and the Audio
player/mixer Element references; [Status](STATUS.md) owns MOD-13.

**Verification implications:** unit tests cover classification, routing leases,
nested-leaf rate and loop, in-place re-routing that retains the engine, Session
membership and desk levels, and per-attempt failure reporting. Audible and
browser behavior of a destination change during playback remains a manual
check under VERIFY-01.

## DEC-066 — Demos use only the owner-maintained Arabesque No. 1 files

**Date / status:** 2026-11-04; accepted by the repository owner. Supersedes the
generated *WebMusic Study No. 1* demo media.

**Problem:** the modular source tree had replaced the Arabesque No. 1 demo files
with a generated study and its generator, inventory and hash gate. Demos and
examples then drifted between pieces and generated fixtures, and the owner's
choice of demo music was not stable across branches.

**Decision:** `apps/doc/webmusic/public/` is maintained by the repository owner
and is read-only for agents. Every musical demo, playground, Headless or
programmatic demo, copyable snippet, Parameters placeholder and documentation
example uses Arabesque No. 1 from it: MXL for notation, MIDI for Score playback
and editing, WAV for decoded audio and MP3 for native decode or streaming. A
shorter demo uses a passage of the piece. Generated studies, hand-built note
lists and synthesized PCM stay in automated tests. `scripts/demo-assets.mjs`,
`apps/doc/webmusic/assets.json` and `check:demo-assets` are removed;
`check:demo-music` checks every documentation media reference against the four
files and only reads the folder. AGENTS.md states the rule as owner-fixed.

**Consequences:** demos share one piece and one set of loaders. The restored
files have no established redistribution rights, so DEV-05 stays open and
deployment or a release that ships them waits for the owner's rights review. The
owner removed the former study's `public/licenses/` files. `public.sha256` pins
the approved folder contents, `check:demo-music` compares the folder with it, and
a local agent hook refuses tool edits to the folder or the pin.

## DEC-067 — Four-direction score and keyboard composition

**Date / status:** 2026-10-08; accepted by the maintainer's request and confirmed
scope: keyboard, piano roll and waterfall support four directions; staff,
fretboard, map and thumbnail keep their normal reading direction.

**2026-11-05 refinement:** [DEC-056](#dec-056--score-view-draws-three-types-annotations-only-on-staff)
removes the `map` and `thumbnail` types and limits score annotations to
`staff`. The four-direction contract below is unchanged for piano roll and
waterfall, which draw no annotations in any direction. The Element
`show-annotations` default of false now applies to the staff, the only type
that draws annotations; the imperative staff renderer keeps its default of true.

**Problem:** fixed horizontal keyboards and downward waterfalls prevent
applications from composing equivalent views at different sides of a musical
installation. ScoreView also displays advanced annotations before an application
has asked for them.

**Decision:** keyboard `direction` names the key fronts (`up`, `down`, `left`,
`right`; default `down`). Piano-roll direction names increasing score time
(default `right`); waterfall direction names note travel toward its landing
edge (default `down`). Low pitches remain left or bottom, and labels remain
upright. Width options retain pitch breadth and keyboard height options retain
key depth regardless of direction. Vertical pitch compositions supply a height.
The Element direction attribute is inert for other views; strict staff render
configuration rejects it. `.options.direction` overrides the ScoreView attribute.

Waterfall retains true natural/accidental pitch geometry in every direction;
piano roll retains equal semitone lanes. Several independent PitchViews can
borrow one player and align with a waterfall through common range, pitch
breadths and scroll container. No keyboard becomes part of the score renderer,
and no companion creates another transport or clock.

ScoreView Elements default `show-annotations` to false across all five types.
Explicit opt-in and `.options.showAnnotations` retain the existing precedence;
notes, rests and ordinary staff notation remain visible. Imperative renderers
retain their annotation defaults.

**Alternatives considered:** rotate the complete component with CSS; turn
staff/engraving alongside piano views; embed keyboards into the renderer; or
change imperative annotation defaults. These would rotate labels, disrupt
reading order, couple independent components or change unrelated API callers.

**Consequences:** coordinate mapping, cursor, time following, virtualization,
annotations and overflow use the selected axes. Changing direction retains
source and nominal playback position. UI remains domain-neutral and exposes
keyboard geometry through its existing presenter. The Arabesque composition
demo uses one player and independently mounted keyboards at opposite edges.

**Owner:** [View families](design/VIEW-COMPONENTS.md),
[ScoreView](../doc/src/content/docs/score/element/view/score-view.mdx),
[PitchView](../doc/src/content/docs/score/element/view/score-pitch.mdx)
and [UIKit pitch](../doc/src/content/docs/uikit/readouts.mdx).

**Verification implications:** all four directions, default and invalid values,
property/attribute precedence, unchanged bindings and source identity, exact
natural/accidental alignment, resize/follow/virtualization, native keyboard
scrolling, upright labels, annotations opt-in, and unchanged imperative defaults.
Browser acceptance remains distinct from DOM and geometry tests.

## DEC-068 — Modular composition is the only composition model

**Date / status:** 2026-11-06; accepted by the repository owner. Scope and
sequence: [Unified modular composition](plans/2026-11-06-unified-modular-composition.md);
delivery: STATUS MOD-15. Phase U0 fixes the detailed contract in
[Modular composition](design/MODULAR-COMPOSITION.md) and records which earlier
decisions it amends or supersedes.

**Problem:** the [2026-11-06 coverage audit](audits/2026-11-06-modular-coverage-audit.md)
found that only the Play audio graph uses DEC-063's modules. Views, Score
analysis, recorders, the playlist, MIDI input, documents, offline render and
outputs stay outside it, Kernel implements two of the five port families, and
every player keeps a second legacy composition path behind the
`composition="modules"` opt-in.

**Decision:** every source, instrument, processor, modulator, Rack, analyser,
view and sink is a module in one composition model with Kernel port families
`audio`, `note`, `control`, `transport` and `source`. The opt-in attribute and
the legacy discovery paths (descendant-Rack selection, `closest('audio-player')`
connections, `player=` companion binding) are removed rather than kept beside
it. A standalone player is a Session of one. The change ships in the
unpublished 0.3.0 and may break its public APIs; the release notes list each
break and its replacement.

**Alternatives considered:** make modular the default and keep a deprecated
legacy mode for one release; keep the opt-in and only extend coverage. Both keep
two composition semantics in every player and double the test and reference
surface.

**Consequences:** DEC-063's "opt-in" consequence and the compatibility promises
of DEC-011, DEC-016, DEC-017, DEC-018, DEC-029 and DEC-065 are reviewed in U0.
Pure data APIs (parsing, loading, offline analysis, conversions) remain
functions. Score and Audio stay independent; neutral contracts move to Kernel
and cross-domain mappings stay in Bridge.

**Verification implications:** a Kernel conformance kit runs against every
module factory; the architecture check rejects Elements outside the module
helpers and remaining legacy attributes; MC-01–MC-19 extend to the new port
families, sinks and companions before RELEASE-01.

**U0 contract (2026-11-06):** the [single composition model](design/MODULAR-COMPOSITION.md#single-composition-model)
fixes the module roles, port fields and schema IDs, the Element grammar
(`input`/`port`, `target`, `slot`, `session="local"`), outermost-provider Session
election and the Session of one, and the retired-surface table. That table
retires `LoopPlayer` (Session loop with repeat count), `AbPlayer` (named source
variants), `TonePlayer` (external participants), `PlayerController`,
`MidiPlayerController`, `bindClock` and the `Player` alias (transport port),
Kernel's public `/sync` entry, and Bridge's `ScoreAudioSync` family (Session
composition with Bridge axis mappings). DEC-011, DEC-016, DEC-017, DEC-018,
DEC-029, DEC-063 and DEC-065 carry dated refinements.

**Round 5 choice (2026-11-07):** measured against the test suites, forcing every
instance onto the module path failed 162 tests whose behavior exists only on the
legacy path (preset player UI, editor document binding, standalone synth panels
with LFO and envelopes, `.rack` and `.controller`). The owner chose to port all of
it into the module path and then delete the legacy path, adding rounds as
needed. `.rack` and `.controller` therefore move into the module path instead of
being retired; the retired-surface table is corrected accordingly.

**Round 10 choices (2026-11-07):** the companion selector is `input` everywhere,
including `<audio-mixer>`, whose `input="#id"` makes it that player's mix
backend instead of a Rack; no Element reads `player=` or `source=` any longer.
Audio analysers and the meter tap the linked module's audio port and follow its
Session transport (the player module now enumerates `audio`, `source` and
`transport` ports); the linked player element still supplies loading and error
status, and a bare element that only exposes `.analyser` is no longer an audio
source. An outermost `score-rack-control` owns a Session like an outermost
`audio-mixer` (MC-23). Kernel's `composition` boundary, `isModularComposition`
and the unused `MirrorClockMaster` are removed. The architecture check rejects
the retired attributes, markup and exports (MC-27).

**Rounds 11–16 choices (2026-11-07):** Score views and analysis share one
companion follower in Score core; Kernel `/element` owns companion discovery
(`observeCompanionInput`: explicit `.inputModule`, then `input`, then
containment, with a `port` attribute moving it onto a module's `webmusic.score`
source port), which Audio's companion helper also uses with its `port`
attribute reserved for audio taps. `score-note-input` is a note Source with a
`notes` output port and `score-recorder` a note Sink that records a selected
note output; inside a provider the recorder auditions a take as a Session-free
scope member, so the audition is routed like the scope without moving its
transport. A playlist plays into one queue bus with a stable `output` port, a
mixer lists `channel:<id>` taps, and a player over either lists that group's
output as its own (observed, never rerouted). A borrowed queue is one Session
participant on `queue-entry-seconds`, commanded through the Session by its
player and playing in the scope's AudioContext: Session time is the selected entry's time,
an entry change re-anchors the Session at 0 in one committed seek, and the
Session ends with the queue — we chose this over a cumulative queue axis because
unloaded entries have no known length. `.score` and `.sound` replace a mounted
Score engine in place (a score restarts the Session at 0; a sound that changes
the Session timing class still rebuilds), and `SessionParticipantLease.refresh()`
republishes a member whose duration changed in place. `renderModuleGraph()`
renders a whole graph offline with its own Session; the offline environment
presents its context as live until rendering and ticks lookahead schedulers in
rendered time.

**Round 17 choices (2026-11-07):** inside a provider, a `score-recorder`'s live
monitoring and take audition share one `output` bus routed once under the
recorder's module ID, so in a desk both are the recorder's own Rack channel —
we chose one recorder channel over admitting each audition as a new member
because a take is the recorder's sound, not a separate player. Bridge
`registerAudioParticipant` activates and attaches Session scheduling only for an
engine reporting `sharedSessionClock`, matching `<audio-player>`; other engines
are commanded. An `AudioPlayer` document-sequence scheduler takes its lookahead
ticks from the module environment's `createTickSource`, so offline renders
include edited Audio documents.

**Round 18 choices (2026-11-08):** manual device acceptance runs in a separate
`apps/test` workspace rather than on documentation pages, so checks can mount
compositions the reference pages do not show and keep a per-environment record
without adding test chrome to the site; its catalog is the single list of
manual checks and it reads Arabesque from the site's public folder without
copying it. A `ScorePlayer` that follows a Session never takes a direct
transport command, including while it replaces its score; the module stops the
Session first.

**Round 19 choices (2026-11-09):** a Session start instant reaches every member
that can honour it — `AudioPlaylist.play(when)` forwards it to the entry, and the
streaming engine, which cannot schedule a media element on the audio clock,
waits it out on a timer — rather than widening the drift tolerance, because a
constant 60 ms offset is audible against other members. An `<audio-player>`'s
editor document is its own Session source like a clip, never a borrowed group.
`ScorePlayer.replaceSynth` decides the timing class from the connected
candidate, since a `Sound` declares its capabilities only once its backend
exists. A Session transport control redraws every frame while the Session runs.

**Round 20 choices (2026-11-09):** every version an agent delivers carries its
own unit tests, runs them in CI through `npm run check`, and adds or updates the
manual checks for what only a person can judge; a release passes three gates
in order — CI on the exact commit, the local automated gate, then a person's
manual acceptance of that commit — and nothing is published before all three.
Manual results are never committed: we chose a Markdown report held by the
person who accepted the build, verified by `npm run release:acceptance` against
the release commit, over an audit table in Git, because a stored table goes
stale against the next commit and mixes evidence of different builds. The
runner keys its stored results to version, commit and working tree for the
same reason, is light and English only, and builds every check from the
packages' own components.

**Round 22 choices (2026-11-09):** manual acceptance is a conversation, not an
artifact. The owner tests a handed-off commit in the runner and reports what
fails; the agent fixes it as a new round and hands off the new commit; when the
owner says acceptance is complete, that statement is gate 3, and a merge into
`dev` or a release follows CI and the local gate on that exact commit and the
owner's instruction. This supersedes round 20's exported report and
`npm run release:acceptance`, which are removed: a stored report added a step
without adding evidence the owner had not already given in the conversation.
The runner keeps its per-build record and an optional Markdown export for
pasting findings.

**Refinement (2026-12-24):** the strip of `<score-player>` answers for the
Session it conducts. Its button, `pause()` and a pending start read playing
from the Session; the bar and the clock stay the piece's and stand at its end.
A request to play while the Session runs changes nothing. In the Session's
last quarter of a second, as from `webscore:end`, it waits for the end and
begins anew
([DEC-198](#dec-198--play-at-the-end-begins-anew-and-a-member-at-its-own-end-rests)).
[DEC-200](#dec-200--a-session-that-an-audio-player-owns-counts-one-source-at-a-time)
says what the Session of an `<audio-player>` counts, and
[DEC-207](#dec-207--an-offline-render-has-everything-that-was-asked-for-or-is-refused)
what an offline render waits for or refuses.

## DEC-069 — Elements preload on mount; readouts keep one length

**Date / status:** 2026-11-09; accepted at the maintainer's request.

**Problem:** before the first play a composed desk showed a waiting mixer, an
effect panel reported "Module target unavailable" and a meter waited for its
player, because every module was prepared only by the first play. A parameter
readout changed length with its value (`1` → `0.15`) and printed descriptor
units such as `linear-gain`, so dials shifted sideways while they were turned.

**Decision:** a Session's owner preloads it on mount — `<score-player>` and an
outermost `<score-rack-control>` call `Session.preload()` as members join, and
`<audio-player>` preloads its first-play path by default. Preparation creates
the AudioContext in its suspended state, builds engines, loads samples, admits
desk channels and realizes their inserts, and never plays or resumes; the first
play resumes the context from its gesture. `preload="none"` restores the lazy
path, and a page without Web Audio skips the default. The default
`<audio-player>` preload waits for the connecting script, so an `.audioContext`,
`.clip` or `.player` assigned there is the one it prepares, and a late
`.audioContext` rebuilds a Session root's own environment around it. The
parameter rack gives every item one fixed width, shows one fixed count of
decimals per parameter (from its step, capped by its range's magnitude), and
shows physical units only; descriptors keep their machine units.

**Alternatives considered:** exposing channel and parameter structure without
audio resources, which would duplicate the Kernel Rack's admission and insert
model as a second, pre-audio state; preloading only in the acceptance runner,
which would leave every application with the same empty first frame.

**Consequences:** MODULAR-COMPOSITION's rule that discovery allocates nothing
still holds — preparation is an owner's mount action, not discovery. Pages
mounting several independent Session roots create one suspended context each
at mount instead of at first play. Score's lazy-inspection tests opt out with
`preload="none"`; new tests cover the default and the opt-out. Status feedback
(DEC-052) remains for genuinely missing input, such as a take player before
its first recording.

**Owner:** [Modular composition](design/MODULAR-COMPOSITION.md), the
`<score-player>`, `<score-rack-control>`, `<audio-player>` and parameter rack
references.

**Verification:** `packages/score/test/play/element-preload.test.ts`,
`packages/audio/test/play/clip-player-element.test.ts` and
`packages/ui/test/parameter.test.ts`; every acceptance-runner canvas shows its
desk channels, effect knobs and meters before play.

## DEC-070 — The documentation site owns its page shell

**Date / status:** 2026-11-11; accepted by the repository owner.

**Problem:** the documentation site wore the Starlight theme: its header,
sidebar, table of contents, search slot, asides and Expressive Code frames,
re-skinned through about seventy `--sl-*` overrides and a second dark palette.
The acceptance runner and the component library already follow
[Visual design](design/VISUAL-DESIGN.md) directly, so the documentation was the
one surface that looked like a theme rather than like the components.

**Decision:** the site drops Starlight and keeps Astro only as the compiler from
MDX and `.astro` demos to static HTML. `apps/doc/webmusic/src/site/` owns the
page: a one-height top bar with a tab per section, search and the repository
link; the section's pages in a left column (opened from a menu button on narrow
screens); the article with breadcrumbs; the page contents beside it on wide
screens; previous and next pages. The navigation tree is
`src/site/navigation.ts`, with directory groups listed by `sidebar.order`, and
the UI Kit groups read from `UI_PRESENTER_CLASSES`. The site is light only, in
the same tokens and geometry as the runner. Code blocks use a monochrome Shiki
theme in a hairline frame with a copy icon; `:::note` and `:::caution` stay,
through the Sätteri processor's directives. Content, URLs, redirects, frontmatter
keys, live demos, local search, llms files and site notices are unchanged.

**Alternatives considered:** a self-written Vite and MDX generator without
Astro, which would rewrite about seventy `.astro` demos and every Astro-based
gate for no reader-visible gain; keeping Starlight and overriding more of it,
which keeps the theme's structure and a second palette.

**Consequences:** the black site mode is gone; demos already rendered on light
canvases. Expressive Code and its `postcss-nested` override leave the tree.
Heading ids still come from Astro, so inbound fragments are unchanged. The
navigation, search dialog and page chrome are site code, covered by
`test/navigation.test.ts` and the existing search and breadcrumb tests.

**Owner:** [Documentation site plan](docs/DOCS-SITE-PLAN.md) §"Site shell".

**Verification:** `npm run check:docs`, the documentation workspace tests and
`npm run docs:build`; every built anchor link resolves; the shell is checked in
a browser at wide and phone widths with keyboard focus.

## DEC-071 — Web Component and Headless demos show the default interaction only

**Date / status:** 2026-11-11; accepted by the repository owner.

**Problem:** every Web Component page carried a playground: a Parameters strip
with one control per observed attribute, structured editors for effects, Rack
parts and synth-panel properties, a live markup readout, Copy and Reset. It
duplicated the reference tables, cost a large client runtime with its own tests,
and is the job of a component library with an editor rather than of reference
documentation.

**Decision:** a Web Component demo shows the component in its default
composition with the real controls it needs, such as its transport, keys or
toolbar. `ElementDemo` frames it with the entry and tag; there is no Parameters
strip, markup readout, Copy or Reset, and no structured editors. The one
exception is a type switch: an element with several drawings, surfaces or
recipes marks that attribute `switch: true` in the catalog (`type`, or an
equivalent such as `layout`), and `ElementDemo` shows one toggle per value, so
a reader can see every variant without the reference tables. Every Web
Component page has one shape: main demo, a short prose introduction, Import,
Ports and composition, topics, API, Styling and Related, checked by
`scripts/element-docs-policy.mjs`. The attribute,
property and event tables document configuration, and code examples show it.
Interactive adjustment and code generation belong to the separately maintained
component library. The parameter catalog (`src/lib/params`) stays as data for
the site checks and other tools. Headless demos follow the same rule
(extended by the owner on 2026-11-12): the shared `HeadlessDemoFrame` shows the
object working in its default configuration with only the controls that
operate it, and no Parameters, code readout, Copy or Reset; the Headless page
explains how it works and documents its API. UI Kit presenter demos keep their
Parameters. This supersedes the demo-configuration rule of DEC-059 for Web
Component demos, and the Parameters, copied-markup and Copy/Reset consequences
recorded for Element demos in earlier decisions (DEC-012, DEC-013, DEC-015,
DEC-031, DEC-033, DEC-048, DEC-050 and DEC-051).

**Alternatives considered:** keeping the strip collapsed by default, which keeps
its runtime and tests; keeping Copy without Parameters, which only copies the
markup already shown in the page's code examples.

**Consequences:** demos that a property editor used to configure set what they
need from their own script; the synth panel demo nests the panel and a note
input in a player, so it edits the player's instrument. Page prose no longer
refers to Parameters, Copy or Reset on Element pages. The two effect pages use
their own demo, an effect inside a player with an attached panel, instead of
the shared modular-composition example, so their recipe switch is audible.
Headless demos build their objects with fixed defaults; operation controls (a
playlist's next entry, a Rack part's mute, an editor's edit and undo) sit in the
canvas, and debugging consoles such as raw edit-operation fields are gone. The
Headless parameter catalog (`src/lib/headless-params`) stays as data.

**Owner:** [Visual design](design/VISUAL-DESIGN.md) §"Documentation demos",
[Component page template](docs/COMPONENT-PAGE-TEMPLATE.md) and the
[site plan](docs/DOCS-SITE-PLAN.md).

**Verification:** the documentation tests and build, including the page-shape
policy and its unit tests; every Element page renders its demo without a
Parameters strip, and every Headless frame has none (`headless-docs-policy`);
the changed demos and type switches are checked in a browser.

## DEC-072 — Keep Doc public and all other applications private

**Date / status:** 2026-11-12; accepted by the repository owner.

**Problem:** the public toolkit still carried an application hierarchy and the
manual acceptance runner after the component Library had moved to the private
repository. Website and Studio now belong to that private application suite;
their ownership should be clear in the source layout and verification commands.

**Decision:** `doc/` is the public repository's only application. The Astro
documentation workspace moves from `apps/doc/webmusic/` to `doc/`, and its
shared catalogs and UI assets move from `apps/doc/shared/` to `doc/shared/`.
Website, Library, Studio and Test (the manual acceptance runner) belong to the
separate closed-source `WebMusic-studio` repository under `apps/`. The public
repository retains package source, package tests, documentation source and
documentation tests. The public workspace, build, typecheck, lockfile, scripts
and CI must not depend on private application source.

Private applications consume built public package entries and may read the
documentation catalogs, references and approved media through their configured
public-checkout link. Moving the documentation directory preserves every
owner-maintained media file and `public.sha256` byte for byte; the Arabesque-only
and read-only policy in AGENTS remains unchanged at its new `doc/public/` path.
Public documentation URLs and npm package contracts do not change.

**Alternatives considered:** retaining an otherwise empty public `apps/`
hierarchy, which obscures the single public application's location; leaving
Test public, which splits application ownership across repositories.

**Consequences:** Doc has its own local documentation navigation; the private
Website owns the project hub. The runner's source and application checks move
to the private repository, while the owner's manual acceptance remains a gate
for the exact public version and commit. Public CI continues to verify the
public packages and documentation; private application checks run separately.
Maintained links and generated inventories follow the new paths. Dated records
retain their original prose, commands and evidence, with navigation links
repaired where needed.

**Owner:** [Architecture](ARCHITECTURE.md#packages-and-deployment-boundaries),
[Doc application](../doc/README.md) and
[private runner workflow](DEVELOPMENT.md#private-manual-acceptance-runner).

**Verification:** regenerate documentation inventories; run public source and
package checks and the Doc build; verify the moved asset inventory against its
unchanged pin. Run the private application checks and runner build, then inspect
Doc, Website, Library, Studio and Test through their actual development entries.
Application build success does not establish audible or device acceptance.

## DEC-073 — Authored DSP is a Kernel processor-module contract

**Date / status:** 2026-11-13; direction accepted by the repository owner, who
asked for the framework to be built on the `dsp-modules` branch. Delivery:
STATUS DSP-01.

**Problem:** no package registers its own `AudioWorkletProcessor`, so a
developer cannot add per-sample DSP — a custom voice, a waveshaper, a research
algorithm — as a module. Sound can only be assembled from native Web Audio
nodes, and `Effect.createAudioNodes` is synchronous, so an effect cannot wait
for a worklet to load. The [proposal](plans/2026-11-12-authored-dsp-modules.md)
records the baseline.

**Decision:** authored DSP is a Kernel contract over `AudioWorklet`, in the
entries `/processor` and `/processor-worklet`. One serializable
`ProcessorDefinition` is shared by both threads. Preparation in a context is
asynchronous and separate from synchronous graph edits. A processor exposes
only the existing port families, and every parameter is an `AudioParam` behind
the existing `ParamHandle` path. A changed contract needs a new version.
Shared memory is optional and reported as a capability. Processor code is
trusted, like project plugin factories. Open choices follow the proposal's
recommendations until the owner changes them.

**Alternatives considered:** a separate platform package, which would
duplicate port and parameter types Kernel already owns; an asynchronous
`Effect` contract, which would make every insert edit asynchronous; a
`ScriptProcessorNode` fallback, which imitates a capability on the main thread.

**Consequences:** Kernel gains two public entries and their policy, build and
reference surfaces. The existing synths and effects do not migrate. Subgraph
modules, latency compensation, a beat axis and isolated third-party loading
remain separate proposals.

**Owner:** [Processor modules](design/PROCESSOR-MODULES.md), which also owns
the development sequence.

**Verification:** each step adds unit tests and, from the first audible step,
browser evidence; unit tests against structural fakes do not establish sound
or timing.

## DEC-074 — Objects make components; components make apps

**Date / status:** 2026-11-15; accepted by the repository owner, who fixed the
three names.

**Problem:** Studio patches graphs in the manner of Max, but WebMusic had no
names for what a patch is made of, what a finished patch becomes, or what a
user assembles from finished patches. Max's own words (object, patch) and the
repository's existing words (module, Element, Web Component, component
library) overlapped, so the same thing could be called four names and one name
could mean three things.

**Decision:** WebMusic has three product layers, and maintained writing uses
these names for them:

1. **Object** — one node in a Studio graph, the counterpart of a Max object: a
   typed box with inlets and outlets whose behavior is one Kernel module
   created by a project plugin. Some objects show a package Component inside
   their box; that does not make them components.
2. **Component** — a graph of objects, the counterpart of a Max patch. A
   component is portable code: a developer copies it into a web project,
   installs the WebMusic packages, and it runs with no other dependency on
   Studio, private source or a hosted service. The packages' own Components
   are the official components; components built in Studio or
   shared by the community meet the same contract.
3. **App** — music software a user assembles from several components chosen
   in the Library, official or from the community.

Earlier names are retired in current writing, at the owner's request the
same day: *Web Component* becomes *Component*, Studio's *patch* becomes
*component*, and *Headless object* or *Headless component* becomes *Headless
class* (the code) or *Headless instance* (one running). *Custom element* names
the browser technology. Words that keep their technical meaning: *module* (the
Kernel runtime unit behind an object), *project* (the serialized Kernel
document a component's graph is saved as), *Element* (the class behind a
Component's tag) and *presenter* (a UI Kit renderer).

**Alternatives considered:** keeping Max's names, which would make "object"
and "patch" mean Studio-only things a developer never installs; calling a
graph a "module", which already names the Kernel runtime unit; leaving the
layers unnamed, which lets Studio, Library and documentation drift apart.

**Consequences:** documentation, Studio and Library describe the same three
layers. A component's portability is a delivery requirement, not a label:
until a component built from objects can be exported as runnable code that
uses only public package entries, only the packages' own Components are
components in the full sense (STATUS LAYER-01). Current documentation,
comments, Studio and the private applications use the new names; dated
records, earlier decisions and public API identifiers and URLs (`/element`,
`define…Element`, `@webmusic/ui/patch-editor`) are not renamed.

**2026-11-18 refinement:**
[DEC-081](#dec-081--a-layer-is-a-contract-a-component-in-a-graph-is-an-object)
defines each layer by the contract it meets. It replaces "some objects show a
package Component inside their box; that does not make them components" with
the rule that a component placed in a graph is a box with ports, and states
what each layer is made of for components authored in code and as graphs. The
three names are unchanged.

**Owner:** [Product definition](PRODUCT.md#objects-components-and-apps).

**Verification:** documentation and agent instructions use the three names
consistently; the export contract gets its own design and tests when it is
built, including a fresh web project that installs only the packages.

## DEC-075 — Messages are a Kernel port family; objects and controls build on them

**Date / status:** 2026-11-15; accepted by the repository owner, who asked for
the P0 gaps of the Max comparison to be built under the DEC-074 layers.
Delivery: STATUS MSG-01.

**Problem:** a Max patch is mostly messages — bangs, numbers, symbols and
lists between logic objects. WebMusic's five port families carry audio, notes,
modulation, transport and sources, but no general value, so a component
cannot express "every 250 ms, count to eight, flash on zero". Studio had no
objects for it and the UI Kit no single-value controls to show it.

**Decision:** `message` becomes the sixth port family, in Kernel because it is
domain-neutral. A message is a selector and typed atoms (int, float, symbol,
dict, array) with an optional logical time in AudioContext seconds. Delivery
is synchronous and depth first, inputs in connection order; nesting past 512
stops with an error. Timed events come from a `MessageClock` with lookahead and
carry their time; pointer and keyboard events are untimed and immediate. A
`message` connection may target a parameter. Kernel `/objects` ships the
object library as project plugins whose live state is exported in their
config and which act only after their graph commits, which adds an optional
`activate` hook to project module instances. UI Kit `/controls` ships ten
single-value presenters over structural bindings.
[Messages, objects and controls](design/MESSAGE-OBJECTS.md) owns the contract.

**Alternatives considered:** passing messages as control signals, which are
audio-rate numbers and cannot carry symbols, lists or discrete events; a
separate message package, which would duplicate Kernel's port, lease and
project types; delivering on microtasks, which loses Max's depth-first order
and makes `trigger` meaningless; timers on Session position, which would stop
a `metro` whenever the transport is paused and needs tempo the Session does
not have yet.

**Consequences:** Kernel gains a port family, a project connection kind, an
`activate` hook and the `/objects` entry; UI Kit gains `/controls`. Existing
families, plugins and projects are unchanged. Transport-locked timers,
musical time values, subpatches and presets remain later work.

**Refinement (2026-12-24):**
[DEC-211](#dec-211--one-message-has-a-budget-for-all-that-it-sets-off) puts a
budget for all that one message sets off beside the limit on nesting, and
[DEC-212](#dec-212--what-waits-between-the-page-and-another-thread-is-counted-at-both-ends)
counts what waits between the page and another thread.

**Owner:** [Messages, objects and controls](design/MESSAGE-OBJECTS.md).

**Verification:** unit tests for message parsing, ordering, overflow, clocks,
every object and every control; browser evidence for timing and controls; the
owner's manual checks.

## DEC-076 — Components nest; layout, presets and mappings are project data

**Date / status:** 2026-11-16; accepted by the repository owner, who asked for
the P1 gaps of the Max comparison (reuse, organization and parameter state).
Delivery: STATUS ORG-01.

**Problem:** a component could not contain a component, so a graph could not
be organized or reused in parts. Its layout had one set of positions and no
comments or groups, values could not be stored and recalled, and there was no
way to drive a parameter from a MIDI controller or a key without patching.

**Decision:** nesting uses the project's existing contexts. A `component`
object owns a child context whose modules are its contents and lends that
context a boundary: one channel per inlet and outlet. The `inlet`, `outlet`,
`inlet~` and `outlet~` objects inside connect to it; nothing is flattened or
copied. The shell's config lists its channels; editors keep it in step with
the edge objects. Project modules may observe their context's capabilities
through a new object-context `scope`. The project layout gains optional
`presentation` positions, `comments` and `groups`, and the project an optional
`mappings` list from MIDI controllers, pitch bend, program change or keys to
parameter endpoints; the runtime updates both without rebuilding. Kernel adds
`PresetBank` with capture, recall and interpolation over parameter surfaces,
`ControlMappings` with learning, and the `preset` and `nodes` objects. Score adds
`MidiControlSource`. UI Kit `/controls` adds a preset grid, an interpolation pad
and a mapping overlay. [Organization](design/ORGANIZATION.md) owns the contract.

**Alternatives considered:** flattening nested components into prefixed IDs
before restoring, which makes the runtime's document differ from the edited
one and loses the nested record on export; a separate nested runtime per
component, which would give each its own Session and output gate; storing
presets outside the project, which loses them with the file; mapping through
patched objects only, which needs a cord for every controller.

**Consequences:** the project schema gains optional fields that version-1
readers without them reject, so documents using them need this Kernel. A
component's inner modules are ordinary records of the same project. Presets
cover their own component (the modules of the preset's context). Transport-
locked time, subpatch abstractions loaded from files, and preset morphing over
time remain later work.

**Owner:** [Organization](design/ORGANIZATION.md).

**Verification:** unit tests for nesting through the runtime, boundaries,
presets, interpolation, mappings and the schema; tests for the new controls;
Studio tests for encapsulation, clipboard, arrangement and views; browser
evidence and the owner's manual checks.

## DEC-077 — Musical time, devices, voices, buffers and channels in components

**Date / status:** 2026-11-16; accepted by the repository owner, who asked for
the P2 gaps of the Max comparison (music and audio capabilities).
Delivery: STATUS MUS-01.

**Problem:** components had seconds but no bars or beats, so a timer could not
follow a tempo; MIDI covered notes and controllers only; there was no voice
allocation, no named sample memory, no frame-based spectral processing, no
multichannel cord and no microphone, game controller, HID or OSC input.

**Decision:** a project's Session carries an optional `tempo` (BPM and meter)
and the runtime lends its root context a `MusicalTimeSource` under the
`MUSICAL_TIME` capability, so objects read bars, beats and ticks (480 per
quarter) and schedule on the beat grid; tempo changes rebuild nothing. Message
objects accept note values (`4n`, `8nt`, `4nd`, `1.2.0`, ms, Hz). A lone word in
message text is its own selector (`stop`, as in Max); a quoted word stays a
`symbol`. Kernel adds `VoiceAllocator`, a `poly` shell that owns one child
context per voice with a `voice` object, `multichannelPlugin` and `mc.pack` /
`mc.unpack` over ordinary multichannel Web Audio connections, an OSC 1.0 codec
with `oscin` / `oscout` over a WebSocket bridge, `transport`, `makenote`,
`gamepad` and `hid`, and a worklet-side spectral frame (FFT, Hann window,
overlap-add). Score adds MPE pitch, pressure and sysex input, MIDI clock in and
out, a message-to-MIDI sink and MIDI device objects over one shared access
whose device inputs fan out to every object. Audio adds named `SharedBuffers`
per AudioContext with `buffer`, `groove`, `record` and `adc` objects, and
renders an edited clip back to samples. [Music and audio objects](design/MUSIC-AUDIO-OBJECTS.md)
owns the contract.

**Alternatives considered:** a tempo map in the Session clock itself, which
would change every scheduler and is not needed for one tempo and meter; a
flattened `poly` that copies voices into prefixed IDs inside the runtime,
which makes the exported document differ from the restored one; one buffer
store per runtime, which would hide a recording from another runtime on the
same AudioContext; a WebSocket OSC server in the packages, which a browser
cannot open; each MIDI object owning the device's handler, which lets the
last one silence the others.

**Consequences:** documents using `session.tempo` need this Kernel. `poly`
voices are ordinary contexts of the same project; editors that show one voice
must write the others (Studio copies the first). A buffer outlives a rebuild
when it is declared the same way, and goes with its last `buffer` object.
Message text `stop` now arrives as selector `stop` rather than `symbol stop`.
Tempo maps, time signature changes, an `mc.` form of processors and an OSC
bridge program remain later work.

**Refinement (2026-12-24):** under
[DEC-195](#dec-195--what-follows-a-session-reads-the-passes-it-plays-and-a-message-acts-at-its-own-time)
whatever counts in musical time reads the passes a Session plays, under
[DEC-218](#dec-218--a-projects-microphone-opens-with-a-press-in-it) a
project's microphone opens with a press, and under
[DEC-220](#dec-220--an-app-holds-its-page-and-a-document-replaces-it-whole-or-not-at-all)
a buffer's name holds again what was there before, once the module that
declared it has gone.

**Owner:** [Music and audio objects](design/MUSIC-AUDIO-OBJECTS.md).

**Verification:** unit tests for musical time, voices, OSC, the FFT and
overlap-add, transport-locked metro, makenote, poly, multichannel, MIDI device
objects and fan-out, MPE, clock and sysex, shared buffers, recording and
rendering an edit; Studio tests for the new objects and voice copies; browser
evidence in Studio and the private runner's checks L1–L6, and the owner's
manual checks.

## DEC-078 — Observing, scripting, plugins and exporting components

**Date / status:** 2026-11-16; accepted by the repository owner, who asked for
the P3 gaps of the Max comparison (developer experience).
Delivery: STATUS DEVX-01; it also delivers the first export path of LAYER-01.

**Problem:** a running component could not be watched without patching
`print` objects into it; there was no way to run user code, to script the
editor, or to host the web's plugin format; and a component made in Studio
could not leave Studio, because its view objects were Studio's own plugins.

**Decision:** `ModuleProjectRuntime` gains `observe(listener)`, which reports
each message and note just before it crosses a cord, in delivery order and
depth, without changing delivery, and `probeSignal(endpoint)`, an analyser on
an audio or control output that follows it across rebuilds. Message clocks
can `hold`, `resume` (shifting held events by the time held) and `step`, and
`MessageDebugger` sets trace and break watchpoints with conditions. Editor
cords carry their project `recordId`. Kernel `/objects` adds `ScriptSandbox`,
user code in a Worker that reaches its host only through messages and offered
functions, and the `js` object over it. Kernel `/module` adds `wamPlugin`, a
structural adapter for Web Audio Modules 2.0 whose host group and URL policy
the application supplies. A new Bridge entry, `@webmusic/bridge/component`,
holds what a component needs outside Studio: the standard plugin set, the view
objects (`webmusic.surface.*`, moved from Studio), the controls of interface
objects, an asset resolver, `mountComponent`, `defineComponentElement`, and
generators of an exported module and a standalone page. Studio uses the same
entry. [Developer tools](design/DEVELOPER-TOOLS.md) owns the contract.

**Alternatives considered:** a global message tracer in the Kernel, which
would mix every runtime's traffic; slowing delivery for illustration, which
would change the timing the user is debugging; running scripts on the main
thread with `new Function`, which lets a loop freeze the page and gives code
the whole page; bundling a WAM SDK in the packages, which ties a release to it;
exporting components as a flattened script, which loses the project the user
can open again; keeping view objects in Studio, which makes exported
components lose their keyboards and scopes.

**Consequences:** the Bridge gains `@webmusic/ui` as an optional peer, used
only by `/component`. Documents with Studio's `studio.keys`, `studio.scope`,
`studio.meter`, `studio.spectrum` or `studio.roll` are migrated by Studio to
`webmusic.surface.*`. A break holds the message clock of its AudioContext for
every runtime on it; audio keeps playing. The Worker isolation keeps scripts
off the page but is not a security boundary: a dynamic `import()` still
reaches the network. A standalone page loads the published packages from a
CDN and so works only once the release it names is published; DSP processors
outside the packages are declared as resources the page must supply.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md).

**Verification:** unit tests for observation order and depth, observers
across rebuilds, signal probes, watchpoints with hold, step and resume,
the script sandbox and `js` object in a VM-run Worker prelude, the WAM adapter
against a structural fake, and the component entry in jsdom; Studio tests for
the library, templates and debugging helpers; browser evidence in Studio and
the private runner's checks M1–M3, and the owner's manual checks.

## DEC-079 — A layout records a resized box's size

**Date / status:** 2026-11-17; accepted by the repository owner, who asked
that Studio's objects can be resized, sit on a grid without overlapping, and
be arranged by their connections.
Delivery: STATUS ORG-01.

**Problem:** a layout position held only `x`, `y` and `collapsed`, and the
schema rejects any other field. A box resized in an editor therefore had
nowhere to keep its size, and a component exported from that editor would
show its views and controls at their default sizes.

**Decision:** `ProjectModuleLayout` gains optional `width` and `height`, in
canvas pixels from 1 to 100 000, in both `layout.modules` and
`layout.presentation`. Absent means the box's natural size. The editor
binding reports them as `ProjectEditorModule.size` when both are present and
keeps them when a module moves. `mountComponent` gives a presentation item
with a size that size and lets its element fill it. Grid snapping, the
no-overlap rule and arrangement by connections are editor behavior and stay
out of the project.

**Alternatives considered:** keeping sizes in Studio's own storage, which
loses them with the file and in export; a size object nested in the
position, which would break the flat shape `collapsed` already uses; storing
grid and arrangement settings in the project, which ties the document to one
editor's interaction.

**Consequences:** documents that use the fields need this Kernel; version-1
readers without them reject such documents, as DEC-076 already notes for its
fields. A view element inside a sized box must follow its box's size.

**Owner:** [Organization](design/ORGANIZATION.md#layout).

**Verification:** Kernel editor tests for the size, its validation and its
survival across a move; a Bridge test that a sized presentation item keeps
its size; Studio canvas tests for resizing, grid snapping, the no-overlap
rule and arrangement; browser evidence and the owner's manual checks.

## DEC-080 — A box sizes what it holds

**Date / status:** 2026-11-18; accepted by the repository owner, who asked
that every object adapt to the size of its box and reported that dials and
buttons on the canvas could not change the values cabled to them.
Delivery: STATUS ORG-01.

**Problem:** DEC-079 recorded a box's size, but only the box followed it. A
control kept its one-row size in a corner of a larger box, so most of the box
did nothing when pressed; a keyboard, a scope, a meter, a spectrum, a roll and
a buffer kept their own heights and left the rest of a taller box empty. The
dial was read by the angle of the pointer from its centre, which on a control
24 px across turns a vertical drag — the usual way to turn a small dial —
into one jump to the middle and nothing after it. Studio and the exported
component also disagreed about the natural size of a control.

**Decision:**

- UI Kit controls accept `fill`: the control takes its host's whole width and
  height, and its glyph, track, knob or cells scale with it. A slider accepts
  `orientation: 'auto'` and stands upright while it is taller than it is wide.
- `createKnob` accepts `gesture: 'drag'`: the value changes by the distance
  dragged from the press (up or right raises it; `dragDistance` pixels for the
  whole range, 160 by default) and a press without a drag changes nothing.
  `'angle'` stays the default for `createKnob`. `mountDial` uses `'drag'`.
- The Bridge's `mountObjectControl` always fills its host. `controlSize(name,
  text)` gives each control's natural size in CSS pixels, in cells of 32 px,
  and `viewWidth(kind)` each view's natural width; a box without a recorded
  size takes these, in Studio and in `mountComponent` alike.
- `fitViewElement(element, kind, box)` makes a view as tall as its box: the
  drawing takes the height its readouts and tools leave, through the element's
  public height token or `height` attribute, and follows the box when it is
  resized. `mountComponent` uses it for every item with a recorded size.

**Alternatives considered:** scaling a box's content with a CSS transform,
which blurs canvases and scales text and hit targets with the box; container
query units inside the controls, which need size containment and so give a
control no natural size at all; keeping the angle-read dial and enlarging it,
which leaves a small dial unusable; a relative drag on `createKnob` by
default, which would change the transport's shipped volume knob.

**Consequences:** a control's host must have a size: `fill` gives a control
no size of its own. An exported component's unsized controls change from a
160 × 60 cell to their natural size, matching what Studio's interface shows.
A view in a box too short for its tools is clipped by the box. Elements other
than the six view kinds need a fitting of their own before they can follow a
box.

**Owner:** [Organization](design/ORGANIZATION.md#layout); the control
contract is in the [controls reference](../doc/src/content/docs/uikit/values.mdx).

**Verification:** UI Kit tests for the drag gesture, `fill` and the automatic
slider; Bridge tests for natural sizes, an unsized cell and view fitting;
Studio tests for the box frames; browser evidence and the owner's manual
checks for every object at its natural, an enlarged and a reduced size.

## DEC-081 — A layer is a contract; a component in a graph is an object

**Date / status:** 2026-11-18; accepted by the repository owner, who reported
that `keys`, `scope` and `roll` are the packages' Components and yet are
listed in Studio as objects. It refines DEC-074. The same day the owner
directed that the Library follow rule 5 and that `buffer` be split (rules 5–7
as recorded here). The layer definitions apply now. The manifest of rule 4
and the split of rule 7 are implemented in Bridge `/component`, with sixteen
official components placed by manifest on 2026-11-19, players, desks, a
recorder and a panel by DEC-084 on 2026-11-20, and the declarations by
DEC-089; the Library's apps of rule 5 are not. Delivery:
STATUS LAYER-01.

**Problem:** DEC-074 names three layers, and Product states under it that
each is made only from the one below. Two of these statements do not hold
together:

- The packages' Components are the official components, but five of them are
  placed in a graph as the objects `keys`, `scope`, `meter`, `spectrum` and
  `roll`. DEC-074 says such a box "does not make them components", so one
  thing is a component on a web page and an object in Studio.
- An official Component is written in code from a Headless class and
  presenters. It is not made of objects, so "made only from the one below"
  describes components built in Studio and not the official ones.

The implementation follows the same split. A component built in Studio enters
a graph through the `component` object and its edge objects (DEC-076). An
official Component enters through a `webmusic.surface.*` plugin and a
per-kind branch in `@webmusic/bridge/component` that creates, configures,
binds and fits its element (DEC-078, DEC-080). Each further Component —
a staff, a waveform, a transport — needs new code in that entry before a
graph can hold it, and an app builder would need a third way to place both.

**Decision:**

1. **A layer is the contract a thing meets**, not where it came from or how
   large it is.

   | Layer | Contract | Package counterpart |
   |---|---|---|
   | Object | A typed box with ports that runs only inside a graph | API functions, Headless classes and UI Kit presenters |
   | Component | Self-contained and portable, with its own interface; it runs alone on a web page | Components |
   | App | Several components, laid out on a page, cabled together and sharing one Session | — |

   The test between the first two is whether the thing is useful alone on a
   page. A slider, a dial or a button is not, so interface objects stay
   objects. `score` and `sample` are Headless players with no interface and
   stay objects.

2. **A component is authored in code or as a graph, under one contract.** The
   packages' Components are authored in code and are sealed: they cannot be
   opened in Studio. A component built in Studio is a graph of objects and
   can be opened. Both follow the same formula — nonvisual behavior plus an
   interface — and both meet DEC-074's portability requirement.

3. **Any component can be placed in a graph, where it is a box with ports.**
   This is the one rule that crosses the layers, and it is Max's rule for an
   abstraction, a bpatcher or a hosted plugin. The `component` object already
   applies it to graph-authored components; code-authored components follow
   it too. `keys`, `scope`, `meter`, `spectrum` and `roll` are therefore
   official components placed in a graph, and are described so.

4. **Every component carries a manifest.** It declares the component's ports
   (name, family and direction, over the six port families), its parameters
   and the resources DEC-074 already requires. A graph-authored component's
   manifest is derived from its edge objects. A code-authored component's
   manifest is declared beside its Element and names the public property or
   event that carries each port. A host — Studio, `mountComponent` or an app —
   places, cables and sizes a component from its manifest alone, with no
   branch for the component's kind.

5. **An app is a project whose boxes are all components.** It adds a page
   layout to the presentation layout of DEC-076 and uses the same cords,
   ports and Session as any graph. It has no runtime of its own, and it runs
   and exports through `mountComponent` like a component. The Library builds
   apps this way. A companion that borrows a player's data, state and time
   (DEC-011) is cabled to it: the player's `module` to the companion's
   `inputModule` (DEC-063). The markup a Library card copies stays the way to
   use one official Component on a page; a composition of several is an app,
   and the Library no longer nests their markup to make one.

6. **Libraries list the two layers apart.** Objects are grouped by family.
   Components are grouped by who made them: official, the user's own, and the
   community. The Library and the components group of Studio's Object Library
   draw from the same listing, so a component exported from Studio can be
   placed in an app. The five view objects move to the official components;
   the text typed into their boxes does not change.

7. **`buffer` is split into its data and its view.** The `buffer` object keeps
   the named buffer of DEC-077 and shows nothing in its box. A buffer's
   waveform is the official component `<audio-clip-view>` placed in a graph
   and bound to a buffer by its name, as `groove` and `record` are — Max's
   `buffer~` beside its `waveform~`. Editing a buffer through that view writes
   back to the store, as `editableBuffers` does today.

This replaces two statements made under DEC-074. Product's "each layer is
made only from the one below it" becomes: an app is made only of components; a
graph-authored component is made of objects and of other components; a
code-authored component is made of the packages' public entries. DEC-074's "some
objects show a package Component inside their box; that does not make them
components" becomes rule 3.

**Alternatives considered:** keeping the Library's nested markup as a second
way to make an app, which gives apps no cords, no message family, no presets
or mappings and no export through `mountComponent`; keeping a buffer's
waveform inside the `buffer` box, which leaves one object showing a component
and so outside both layers; keeping DEC-074's wording, which leaves one thing
in two layers and a code change in the Bridge for every Component a graph
should hold; following Max fully, so that a keyboard and a scope are only
objects, which leaves the packages' tags without a layer although they are
what a developer installs; rebuilding the official Components as graphs of
objects so that every component is made from the layer below, which would
make each package Component depend on the project runtime and discard its
hand-written code; drawing the line by size ("as large as a plugin"), which
gives no test a reviewer can apply; a separate runtime for apps, which would
add a second routing and clock model beside the Session.

**Consequences:** the manifest is a new public contract. Its open choices
were settled in delivery the same day:

- **Where it is declared:** in Bridge `/component`, beside the Elements it
  names, because UI Kit imports no Kernel or domain types and Score and Audio
  stay independent. A graph-authored component's manifest is derived by
  `projectManifest`.
- **How a port is carried:** by the public member the Element already has.
  An audio input is connected to an `AnalyserNode` handed to `analyser`; a
  source input hands the upstream module to `inputModule` (DEC-063); a note
  output forwards the note port of `module`. `inputModule` names a player or
  source module, not an audio signal, so the Bridge was right to hand an
  audio cord to `analyser`; this entry's first draft said otherwise. A value
  that is not a port — the clip view's buffer name — is a parameter.
- **How a sealed component is sized:** the manifest carries its natural
  `width` and a `fit` (a height token measured against a public part, or the
  `height` attribute), which replace DEC-080's per-kind tables. A component
  without a fit keeps its own height.
- **Which come first:** the five, then `<audio-level-analyzer>` as `level`,
  added with its manifest alone, and `<audio-clip-view>` as `clip`.

The `webmusic.surface.*` plugin IDs and their configs stay readable, so saved
projects and exported components keep working; the per-kind functions of
DEC-078 and DEC-080 are replaced by manifest-based ones in the unpublished
entry. A project that placed a `buffer` in its presentation is migrated by
`migrateBufferViews`, which places a `clip` bound to that name beside it and
in its place in the presentation. Studio's Object Library and boxes follow
the manifests in the private repository. Rule 5 is not yet met: the players,
racks and companions the Library composes own their Headless instances and
Session inside their Elements, and how such a component's module joins a
graph's Session needs its own design before the Library can build apps as
projects. DEC-084 settles that design; the Library's apps remain.

**Refinement (2026-12-24):** under
[DEC-217](#dec-217--a-boxs-saved-form-has-a-version-and-one-reader-knows-the-form-before-it)
the saved form of a component's box has a version, and `readComponentProject`
gives the form before it today's. `migrateBufferViews` is its former,
deprecated name.

**Owners:** [Product](PRODUCT.md#objects-components-and-apps) for the layers
and [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest) for the
manifest.

**Verification:** tests that a manifest is derived from edge
objects and matches the `component` object's ports; that the five view
objects are placed, bound and fitted through their manifests with no branch
on their kind; that one official Component outside the five is placed in a
graph by adding only its manifest; that projects saved with
`webmusic.surface.*` records load unchanged; and that a project of
components alone runs through `mountComponent`; that a `buffer` box shows
nothing, a clip view bound to its name shows and edits it, and a project with
a presented `buffer` migrates to that pair; and that a Library app of a
player and its companions, cabled through `module` and `inputModule`, behaves
as their nested markup did. Browser evidence and the owner's manual checks
cover the two listings, a sealed component in a resized box, and an app built
and exported in the Library.

## DEC-082 — A component without its data still shows itself

**Date / status:** 2026-11-18; accepted at the maintainer's request.

**Problem:** placed in a graph before a cord reaches it, `roll`, `meter` and
`clip` showed only the outlined waiting square on a blank box, while `keys`,
`scope`, `spectrum` and `level` drew their whole interface. A component whose
data has not arrived looked like one that had failed to load. DEC-052 already
says pending feedback preserves mounted content; these three replaced it.

**Decision:** missing data is a state of the data, not of the interface. A
component waiting for its input draws its empty surface — what it shows with
nothing in it — and the DEC-052 waiting indicator over that surface, never the
indicator alone. The surface stays operable where it can be: its toolbar,
zoom and scrolling work, and nothing borrowed or edited is pretended.

- `<score-grid-view>` draws its keys, ruler and grid lines with no notes. This
  covers no source, `.inputModule = null`, a player without a score and an
  editor that is not ready; the empty grid borrows no editor.
- `<audio-clip-view>` draws an empty clip, its ruler and lane, with no audio
  or editor yet, or an editor that is not ready.
- `<audio-meter>` draws its type at rest, as it would for silence, without a
  source.
- `<score-sheet-view>` and `<score-view>` draw a blank score — one empty 4/4
  bar on one staff — as a staff, a roll or a waterfall. `<score-view>` draws
  a score whose data has no notes the same way, under its `empty` state; a
  piano roll or waterfall draws notes only, so its blank surface is its frame.
- `<score-pitch-view>` draws its keyboard, staff or fretboard with nothing
  sounding.
- The Score analyses (`chord`, `interval`, `rhythm`, `scale`) draw an empty,
  disabled lane — axis and beat lines, no bands.
- `<audio-live-view>` draws a waveform's centre line; a spectrogram stays
  clear.

The indicator sits in a `waiting` layer over the surface that takes no
pointer input, in the stage status of a canvas surface, or, for UI Kit's
Workbench, over a stage that already holds the caller's surface. Loading, failure
and a blocked editor keep their DEC-052 presentation. Data accessors report
the truth: `.score`, `.clip` and `.snapshot` stay `undefined` while waiting.

**Alternatives considered:** hiding the waiting indicator on an empty surface,
which would lose the distinction DEC-052 draws between missing input and an
empty result; and placeholder data, which would show notes or audio nobody
supplied.

**Consequences:** a score view's host is now a positioning context, through
the zero-specificity rule each view already installs. The blank score is
internal to Score core, shared by View and Analyze. A renderer measuring an
empty sequence shows the octave from middle C instead of an inverted range.
Tests that asserted a removed surface while waiting now assert the empty
surface and its indicator. An analysis bound through `inputModule` now reads
that module's score, which DEC-068 promised and placing analyses in a graph
exposed. Players, recorders, racks and mixers are reviewed against this rule
when their manifests are designed (STATUS LAYER-01); DEC-084 places the
players and desks, which wait in their existing waiting state without an
asset.

**Owners:** [Design principles](DESIGN-PRINCIPLES.md) for the rule, and the
[`<score-grid-view>`](../doc/src/content/docs/score/element/view/score-grid.mdx),
[`<audio-clip-view>`](../doc/src/content/docs/audio/element/view/audio-clip.mdx),
[`<audio-meter>`](../doc/src/content/docs/audio/element/analyze/audio-meter.mdx)
and other affected Element references.

**Verification:** tests that a grid with `.inputModule = null` draws an empty
grid under a `waiting` layer and replaces it when a score arrives and returns
to it when the score goes; that a disposed editor leaves the empty grid, not a
blank box; that a clip view without audio draws an empty clip under the layer
and that a ready editor replaces it; and that a meter without a source paints
a silent `vu` frame while `.snapshot` stays `undefined`; that a score view
whose source goes keeps its blank staff under the indicator; that an analysis
bound to a module analyses its score; and that every official component placed
with no cords mounts its Element. Browser evidence: the sixteen placed with no
cords each draw their surface, and the score components cabled to Arabesque
No. 1 draw and analyse it.

## DEC-083 — Icon buttons name themselves at once; Help explains objects, not components

**Date / status:** 2026-11-18; accepted by the repository owner, who asked
that every icon button on the site show its name in a black box the moment
the pointer rests on it, and that the Library and Studio menus end in a Help
toggle that, while pressed, shows what the hovered thing does, as an
instrument's info view does. The owner then narrowed both the same day:
only buttons without text are named, and Help explains small controls and
the basic layers, not everything.

**Problem:** icon buttons named themselves only through the platform's
`title` tooltip: a system-styled box that appears after about a second, in
the platform's font and colours, and not at all for keyboard focus. A
toolbar of icons read as a row of guesses. Studio crammed a sentence of
purpose into each menu tab's title, where it could only be read slowly.

**Decision:**

- The UI Kit's `controls` entry exports `mountTooltips(document, options)`.
  It is one delegated tooltip per document: the name of the element under the
  pointer, in an ink box (`--wm-foreground` fill, `--wm-accent-foreground`
  mono text, square, no shadow) just below and right of the pointer, shown at
  once and following it, in the top layer above modal cards. Keyboard focus
  shows the same box under the focused control, under all of a dial; a focus
  that a press gives shows none. It reaches open shadow roots, and goes with the
  pointer and the focus from control to control inside one, so it serves every component on the page without each drawing its own.
- Only an element that shows no words (no letter or digit) is named: its
  `title`, or the `aria-label` of a control (button, link, tab, slider and the
  like) — every icon button. A card, a tab, a chip, a readout or a component
  shows its own text and gets no box; nor does a field that shows its value, or
  a dial with its whole name printed under it. While a box is shown, the element's
  `title` waits beside it, so the platform's tooltip never follows; an icon
  control whose title was its only name keeps that name meanwhile.
- Help mode is one per document (`setHelp`, `help: true`). In it, an element's
  `aria-description` joins its name in the box, including on elements that
  show text. The description is the same text assistive technology reads.
- Help explains only small things and the basic layers (DEC-074).
  Icon tools, chips, filters and parameters say what they do in one plain
  sentence. An object says what an object is and then what this one does. A
  component — a Library card, a component box or cell in Studio — says only
  what a component is: no line can tell what a whole component does. Pages,
  page names and other text navigation carry no description.
- Components keep naming icon buttons in `aria-label` and `title`, so a
  component on a page without tooltips still names itself through the
  platform. A page opts in once: the documentation site and every closed-source
  application mount the tooltips; the Library and Studio menus end in a Help
  toggle (`?` key), remembered per viewer.

**Alternatives considered:** a tooltip inside each component, which an
overflowing frame clips and which repeats across every presenter; removing
`title` from the components, which leaves a component pasted into another
project with no visible names; and a docked info panel, which takes a corner
of Studio's canvas permanently for text that matters only while help is on.

**Consequences:** a page that mounts tooltips changes an element's `title`
attribute while that element's box is shown. A text element that keeps a
`title` still gets the platform's own delayed tooltip, so the applications
drop titles that repeat or expand shown text. Descriptions are authored only
where help should explain something; an element without one shows only its
name in help mode. Touch input shows no box.

**Owner:** [Visual design](design/VISUAL-DESIGN.md#icons); the API is in the
[controls reference](../doc/src/content/docs/uikit/values.mdx).

**Verification:** UI Kit tests for naming only what shows no text, the lifted
title, shadow roots, press, touch, help mode and release; application tests
for the object and component help; browser evidence and the owner's manual
checks on the documentation site, the Library and Studio.

## DEC-084 — A player or desk in a graph borrows the graph's Session

**Date / status:** 2026-11-20; accepted by the repository owner, who asked
that players and racks be designed as components too. It meets the part of
DEC-081 rule 5 that DEC-081 left open: how a component that owns a player
and Session inside its Element joins a graph's Session.

**Problem:** `<score-player>`, `<audio-player>`, `<score-rack-control>` and
`<audio-mixer>` are the packages' Components, but none had a manifest, so no
graph could hold them. Each owns its Session when it is outermost on a page.
Placed in a graph that way, a player would start a second Session beside the
graph's, with its own clock and transport, and the graph's transport, its
other players and its companions would not follow it. A desk takes its
channels from the players nested inside it in markup, and a graph has no
markup nesting: its members arrive by cords.

**Decision:** a placed player or desk is a nested member of the graph, by
the DEC-063 rules a nested Element already follows on a page.

1. **The box lends a module context.** A component with an audio output
   bound through `context` gets, on its box, the context the graph gives that
   box's module: the graph's audio environment, Session and registry, with
   the box's own output bus as its default destination. The Element finds it
   through the DEC-063 context request, as a player nested in another finds
   its. A player in it is a nested player with its own source: its engine
   joins the graph's Session, and its transport, shown with
   `controls="show"`, commands that Session, as the graph's transport does. A
   desk in it is a nested Rack: its master plays into the box's output.
2. **A desk's inputs are channels.** Each audio input bound through `admit`
   is one channel strip, numbered from 1. The box offers the cord's audio as
   an output port, and the host admits it through the Element's `module`,
   whose `admit(module, port)` gives an output its own channel. A Rack's
   module already has it; `<audio-mixer>`'s module gains it. The first
   delivery gives `rack` and `mixer` four inputs.
3. **A source output carries the Element's module.** A cord from a player's
   `source` port hands the player's own `module` to the companion's
   `inputModule`, so a roll, a sheet or an analysis follows that player as it
   would nested inside it.
4. **The music is a project asset.** A manifest's `asset` names the role the
   box's module loads — a Score or an AudioClip — and the Element property it
   is given to. The asset is a declared resource (DEC-074), and the
   placement uses Arabesque No. 1. Without it, the player waits (DEC-082).
5. **Bind before connecting; remove before releasing.** A host binds the
   Element on its box before the box joins the page, so the player never
   starts a Session of its own, and takes it off the page before releasing
   the binding, so losing the lent context does not start one either.
6. **The host preloads the Session it owns.** DEC-069 has a Session's owner
   preload it as members join. In a graph that owner is the host, so
   `mountComponent` and Studio call `keepComponentSessionPreloaded`: a placed
   player's sound, parameters and inserts are real before the first play.
7. **A recorder takes notes; a panel takes a target.** A note input bound
   through `inputModule` gives the Element a module whose `notes` output
   repeats the notes cabled to the box, which is the member
   `<score-recorder>` already records from. A source input bound through
   `moduleTarget` hands the upstream module to a panel, which then edits that
   module's parameters and inserts; with no cord it is explicitly unbound and
   borrows nothing by containment.
8. **A companion of an audio player is cabled from it.** `<audio-playlist>`
   and `<audio-recorder>` play through an `<audio-player>`: nested in one on
   a page, linked through `.player` in a graph. A source input bound through
   `player` hands the companion the Element of the box its cord comes from —
   `track`, which gains a `source` output — so a queue is that track's
   transport and one participant of the graph's Session, and a take is
   auditioned through it. With no cord the companion is linked to no player:
   it shows itself and waits, and never plays by itself on a context of its
   own outside the graph.
9. **A queue plays into its own box.** A playlist's entries are every asset
   role with its manifest's prefix (`entry1`, `entry2`, …), loaded as clips
   and named by their files. `<audio-playlist>` in a lent scope that is not
   a player's and names a default destination builds its queue on that
   scope's AudioContext and plays into that destination, so the queue's audio
   leaves by the playlist's `output`. Nested in a player or alone on a page
   it keeps its own context, as before.
10. **A named buffer has three uses.** A parameter that names a shared buffer
    says how its Element uses it: `clip` edits it (`<audio-clip-view>`),
    `wave` shows it read-only as the Element's `clip` (`<audio-view>`), and
    `take` writes each recorded take to it (`<audio-recorder>`), so a `clip`,
    a `wave` or a `groove` of that name has the recording. A manifest with
    `scope` is lent the graph's module context although it has no audio
    output, so the microphone is captured in the graph's AudioContext.
11. **An Audio view follows a track by containment.** A source input bound
    through `owner` lends the view, on its box, a module context whose
    `AUDIO_PLAYER_OWNER` is the Element of the box its cord comes from — the
    capability an `<audio-player>` lends its nested companions (DEC-068). The
    view then follows that track as if nested in it: its playhead, and its
    clip when it has none of its own. A manifest's `spectrogram` has the host
    compute the Element's `.spectrogram` from the clip it shows, at most 2048
    columns, because `<audio-view>` draws a spectrogram only from data given
    to it.
12. **An insert takes the audio through the Element.** Audio ports bound
    through `insert` give the box an input and an output and the Element the
    graph's `context`; the host connects the box's input to the Element's
    `input` and its `output` to the box's output. `<score-synth-panel>` in
    `mode="insert"` with its `eq` section is placed this way.

The first four components placed this way are `player` (`<score-player>`),
`track` (`<audio-player>`), `rack` (`<score-rack-control>`) and `mixer`
(`<audio-mixer>`). `recorder` (`<score-recorder>`) and `panel`
(`<score-synth-panel>`, attached to the player its cord comes from) followed
the same day, and `wave` (`<audio-view>`), `take` (`<audio-recorder>`) and
`playlist` (`<audio-playlist>`) the day after: every Component of the
packages with an interface of its own is now placed. `wave` then gained a
source input from a `track` and a `spectrogram` type, and `eq`
(`<score-synth-panel mode="insert" sections="eq">`) placed the panel's insert
mode.

**Alternatives considered:** a player in a graph that keeps its own Session,
which makes two clocks and two transports; a separate Session object that
players are cabled to, which adds a port family for what the context already
lends; a desk whose members are boxes nested inside its box, which would make
a second way to group modules beside components (DEC-076); a desk with one
input that sums every cord, which loses the per-cord strip that makes it a
desk; and a desk input count set by an argument, deferred because a
manifest's ports are fixed today.

**Consequences:** the manifest gains three bindings (`context`, `admit`, a
`source` output through `module`) and an optional `asset`. A component plugin
loads its asset before it makes its ports, and stays synchronous when it has
none. `mountComponent` binds each component before it is shown and removes
its interface before it releases the bindings, and each Element in its stage
is a block, as in Studio's boxes. The graph's transport and a player's own
are two views of one Session. The Library's apps as projects (DEC-081 rule 5)
are not delivered by this decision. A host that owns a graph's Session now
prepares its members when they join, not at the first play. In
`mountComponent` the box, not the Element, carries a component's natural
width and the Element fills it, because `<audio-view>` owns its inline width.
`<audio-view>` draws an empty waveform under the waiting indicator until its
audio arrives (DEC-082). `wave` draws the waveform only: the Element's
spectrogram is computed by the host (rule 11) and its meter type is not
offered, since a buffer has no analyser. The insert panel is placed with its
`eq` section only; its `effects` section needs an effect list handed to it,
which no box argument describes yet (STATUS LAYER-01).
`<score-effect>`, `<audio-effect>` and `<score-rack-part>` show nothing and
were left out; DEC-089 placed them as they are.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest);
[Modular composition](design/MODULAR-COMPOSITION.md#session-time-and-commands)
for the nested-member rules it reuses.

**Verification:** Bridge tests that a placed player's Session is the
graph's and its score is the asset; that a source cord from a player hands
the companion that player's module; that a rack and a mixer admit their four
inputs as numbered channels; and that destroying the component releases the
channels and leaves the player with no Session of its own; that the notes
cabled to a recorder reach the module its Element listens to; and that a
panel is attached to the player its cord comes from, whose parameters exist
before any play, and to nothing without a cord. Browser evidence:
a player, a roll, a recording, a rack and a mixer placed with Arabesque No. 1,
started from the player's own transport and paused from the graph's, at one
position; a panel showing its player's sound and envelope before play; and a
recorder capturing a take played on `keys`. Bridge tests also cover a `wave`
following its buffer, a take written to its buffer, and a `take` and a
`playlist` linked to the track cabled to them, with the queue as that track's
transport playing into the playlist's box; Audio tests cover the empty
waveform. Browser evidence: a playlist of two entries started from its
track's transport on the graph's Session and paused from the graph's, and a
take shown by a `wave` of its buffer. Recording from a real microphone is the
owner's check. Bridge tests cover a `wave` following its track, a bounded
spectrogram, and an `eq` joined between its box's ends in the graph's
context; browser evidence covers both views' playheads following a playing
track and the recording reaching a meter through the `eq`. The owner's manual checks cover placing them in Studio and hearing
a player through a rack.

## DEC-085 — A component in a graph is set by its Element's own attributes and tokens

**Date / status:** 2026-11-21; accepted by the repository owner, who asked
that a component placed in a graph be set in as much detail as a component
in an app: a meter's type, a view's editing switch, a keyboard's key sizes.
It extends the manifest of DEC-081.

**Problem:** a component in a graph could be given only what its manifest
turned into box arguments — a keyboard's range, a scope's timebase — and the
attributes the manifest fixed. Everything else its Element documents (a
meter's `type`, a clip view's `tools`, a view's `theme`) and every styling
token it reads could not be set per box, so a component behaved one way on a
page, where the author writes those attributes and tokens, and a poorer way
in a graph. A second vocabulary of per-component options in the manifest
would repeat each Element's reference and fall behind it.

**Decision:** a component's settings in a graph are its Element's public
settings, kept in its module's config and applied by the Bridge wherever the
component is placed.

1. **Two records in the config.** `attributes` maps an attribute of the
   Element to its value, and `style` maps a custom property to its value. A
   component without settings has neither key, so existing projects and
   exported components are unchanged.
2. **The Element decides what a setting may write.** An attribute is written
   only when the Element observes it, so an event handler or an unknown name
   is never written. It is never written when the graph owns it (`src`,
   `input`, `port`, `target`, `session`, `id` and the like: sources,
   connections and identity come from cords, assets and the host), when a
   box argument writes it, or when the manifest lists it in `locked`. A
   custom property is written only under the public `--wm-` prefix, with a
   value that loads nothing (`url()`, images and declaration separators are
   refused). What does not pass is left out without an error.
3. **The manifest's attributes become defaults.** A setting replaces an
   attribute the manifest gives the Element in a graph, and taking the
   setting out gives it back. `locked` names the attributes the host needs
   as they are (`keys`: `layout`, `routing`). `roll` and `sheet` locked
   `editable` and their editing tools until DEC-086 lent them an editor.
4. **A resized box still sizes the Element.** While a fit holds the height
   attribute or token, a setting for it waits; the natural size gives it
   back.
5. **A setting never lends what the host does not.** A clip view's
   `editable="false"` turns off the editing a host allowed; no setting turns
   on editing the host did not allow.

**Alternatives considered:** options declared one by one in each manifest,
which duplicates the Element references and needs a manifest change for every
new attribute; more box arguments, which are positional and cannot carry a
dozen optional settings; a pass-through of any attribute and any CSS, which
lets a shared project file write event handlers and load remote resources; a
project-level stylesheet, which would style every box of a kind at once and
could not be exported with one component; and settings kept by Studio alone,
which an exported component would not have.

**Consequences:** `@webmusic/bridge/component` gains `componentSettings`,
`settableAttributes`, `withComponentSetting`, `isStyleSetting`,
`GRAPH_ATTRIBUTES` and the `ComponentSettings` types, and `ComponentManifest`
gains `locked`. `configureComponentElement` applies settings before the box
arguments, and removes those that are gone. A host that edits settings offers
the attributes in `settableAttributes` and describes them from the Element's
own reference; Studio's Inspector does, with the parameter catalog the
documentation uses. Interface objects (`slider`, `dial`) have no settings of
this kind yet: their look is still their box's size and the page's tokens.
Score views in a graph were read-only until DEC-086 lent them an editor.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#component-settings).

**Verification:** Bridge tests that only observed, unowned, unlocked
attributes and safe `--wm-` properties are read from a config; that a setting
is written over the manifest's attribute and gives it back when removed; that
a box argument's attribute cannot be set; that a height setting waits while a
resized box sizes the Element; and that `mountComponent` gives an exported
component the settings in its project. Browser evidence in Studio: a meter
switched to a spectrum, a keyboard's key width set by its token, and a clip
view's editing turned off, each kept when the component is reopened. The
owner's manual checks cover the same in Studio and in an exported component.

## DEC-086 — A view in a graph edits the score its source plays; an edit pauses the Session

**Date / status:** 2026-11-21; accepted by the repository owner, who asked for
the `editable` switch of score views in a graph after DEC-085 left it locked.
It extends DEC-053's revision protocol to a player that follows a Session,
and DEC-085's settings.

**Problem:** a `roll` or `sheet` in a graph follows the box its `source` cord
comes from through `inputModule`, but edits only through a borrowed `.editor`
that owns the score, and nothing in a graph made or lent one. Every score
source in a graph also follows the graph's Session (DEC-084), and a player
that follows a Session could not apply a document at all: the DEC-053
protocol pauses the player's own transport for each revision, which a
Session follower does not own, so attaching a document threw, and the
Session's scheduler kept the timeline it was made with.

**Decision:**

1. **The source's score becomes a document.** The first editing view cabled
   to a box that plays a score turns that score into one document, a
   `ScoreEditor` owned by the host's `ComponentSurfaces`. The box plays the
   document from then on: the `score` object through `setDocumentSource`, a
   `player` component through its Element's `.editor` in place of `.score`.
   The document is kept for as long as the surfaces exist, so it outlives a
   rebuild of the graph and the cord that asked for it. It is not written
   back to the project's asset.
2. **A `source` cord lends it.** A component whose manifest says
   `edits: 'score'` borrows the document of the box its cord comes from while
   its `editable` attribute is on, and lets go when it is turned off; other
   views on the same source keep following it and show the same document.
   `editable` is an ordinary setting (DEC-085), off unless its author turns
   it on, so `roll` and `sheet` no longer lock it or their editing tools.
3. **A revision pauses the Session.** For a player that follows a Session,
   DEC-053's "pause playback" is the Session's pause: the player asks the
   member that joined the Session, which pauses it when it is playing. The
   player writes no transport. The Session keeps its position, its scheduler
   adopts the new timeline there, cancelling what the old one scheduled, and
   the member is read again for its length. Playing again is an explicit
   command, as before. A revision arriving while the Session is paused is
   adopted without a command.
4. **A fixed-height view keeps its toolbar.** Under a `height` attribute the
   grid and the sheet are as tall as their host and scroll in their viewport,
   so the editing toolbar a box now shows does not scroll away.

**Alternatives considered:** adopting the timeline while the Session keeps
playing, which is what a workstation does but contradicts DEC-053's rule
that a revision which changes what plays pauses playback, and leaves "play
while preparing" undefined for a Session; an editor made by each view, which
would give two views of one source two documents; an editor kept by Studio
alone, which an exported component would not have; a host option like
`editableBuffers`, unnecessary because the setting is off until an author
turns it on; and writing each edit into the project as a new asset, which
needs a score serialization the project format does not have.

**Consequences:** `ScorePlayer` gains `setSessionRequests` and the
`ScoreSessionRequests` type; `ScorePlayerModule` supplies them for the Session
it joins and takes them back on disposal. A followed player with no member
requests adopts a revision without pausing. The Session's position is not
mapped through an edit: one that moves time leaves the Session where it was.
`ComponentSurfaces` gains `document(id, peek?)`, and `SurfaceSlot` gains
`score`, `document` and `lender`; `ComponentManifest` gains `edits`.
Turning `editable` on while the graph plays pauses it once, because attaching
a document is a revision. Edits are undone with the view's own history, not
the host's, and are lost when the component is closed: saving them needs the
score in the project (STATUS LAYER-01). `<score-grid-view>` and
`<score-sheet-view>` with a `height` attribute now scroll in their viewport
instead of in their host.

**Refinement (2026-12-24):** under
[DEC-205](#dec-205--an-edited-document-plays-on-its-sessions-schedule-like-a-clip-and-its-pieces-fade-into-each-other)
the player of an edited document takes its passes from the Session's
scheduling binding. What an edit does to the Session stays as it is here.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#editing-a-score-from-a-view)
for the graph; [editing contracts](design/EDIT-COMPONENTS.md) and the
[ScorePlayer reference](../doc/src/content/docs/score/headless/play/score-player.mdx#apply-document-revisions)
for the revision protocol.

**Verification:** a Score test that a Session follower applies a document
without writing its transport: attaching and editing pause the Session, its
position stays, the next play schedules the document's notes from there, the
Session reads the new length, and a revision while paused commits nothing.
Bridge tests that the first request makes one document per source and keeps
it; that an editing roll borrows the document its `score` object then plays
while a second roll borrows none; that a `player` Element is given the
document in place of its score; and that turning `editable` on and off lends
and returns it. Browser evidence in Studio: a roll set to editable shows its
toolbar, a note moved with the arrow keys reaches the player as document
revision 1, and the transport pauses at its position. The owner's manual
check O3 covers hearing the edit.

## DEC-087 — An edited score is saved in the config of the box that plays it

**Date / status:** 2026-11-21; accepted by the repository owner, who asked for
edited scores to be saved with the component after DEC-086 left them in
memory. It changes the lifetime DEC-086 rule 1 gave a document.

**Problem:** under DEC-086 a score edited in a graph lived in the host's
`ComponentSurfaces` and was gone when the component was closed. A component
is one project JSON document: Studio stores it as text, copies it, exports
it as a module or a page, and reads it back, and nothing else travels with
it. A Score does not fit in that document as it is. Arabesque No. 1 is about
400 kB of Score JSON in some 40 000 values, against the project schema's
50 000 values and 65 536 characters a string; an asset is a URI of at most
8 192 characters that the host resolves, so a `data:` URI does not fit
either; and a loader gives every note a new ID on each load, so a list of
edits or a difference against the asset cannot be applied to it again.
Documents also had no end: a box deleted and a new one given its ID, or
another project shown in the same surfaces, met the old box's document.

**Decision:**

1. **The score is saved in its box.** A box that plays a score exports its
   config with the edited score under `document`:
   `{format: 'webmusic.score+json', encoding: 'gzip+base64', data: string[]}`,
   the Score's own JSON (`Score.toJSON`, read by `scoreFromJSON`), gzipped,
   as base64 text in strings of at most 32 768 characters. It is written
   through `exportConfig`, the path an object's state already takes, so it is
   in every export of the project and nowhere else. Arabesque No. 1 takes
   about 37 000 characters.
2. **A box starts from the score saved in it.** The `score` object's plugin
   and a `player` component's plugin read `document` when they make the box
   and start it with that document, before any view edits: the box plays the
   saved score, alone on a page or in a graph. The asset still loads and is
   never written, so it remains the original.
3. **Only an edited score is saved.** A document whose content is what it
   began as exports what it began from: nothing for the asset, the same text
   for a restored score. Undoing every edit in the view removes `document`
   again.
4. **A document lives as long as its box.** Each module of a box counts
   itself in and out of the surfaces. A rebuild makes the new module before
   it disposes the old one, so the document stays through it, undo history
   included; when the last module of a box is disposed the document goes, and
   a new box with that ID starts from its own score or its own config. A
   document already edited is newer than any config and stays when a config
   is read; one never edited gives way to a saved score.
5. **Reverting gives the asset back.** `ComponentSurfaces.revert(id)` replaces
   the box's document with a new one made from the score the box loaded: the
   box plays the asset at once, the views that edit borrow it, and the box
   saves no score.
6. **A saved score is untrusted input.** The text is bounded before it is
   decoded (1 000 000 characters), the inflated size while it inflates
   (24 MB), and the result is validated by `scoreFromJSON` and the editor. A
   box whose saved score cannot be read stays unresolved with its config, so
   the project loads, the problem is shown, and nothing is overwritten.
7. **Encoding is off the edit.** An edit is encoded after the call that made
   it, one at a time, the newest last. `ComponentSurfaces.subscribe` tells a
   host when what a box saves changed, `settled()` resolves when every edit
   so far is encoded, and `ComponentHandle.save()` waits for it. A score too
   large to save, or a platform without compression streams, leaves the box
   `unsaved`: it keeps what it last saved and says so.

**Alternatives considered:** the Score's JSON as structure in the config,
which exceeds the schema's limits for a piano piece; raising those limits,
which changes a Kernel contract for every project to carry one kind of data;
a new asset holding the edited score, which needs storage beside the project
in every host and a second file in every export, and makes a copied project
point at another project's file; the edits as a list of commands replayed on
the asset, or a difference against it, which fail because note IDs are new
on every load and history is bounded; MIDI as the saved form, which is small
but loses spelling, voices and notation a `sheet` edits; and a host that
writes the score into the project itself, which every host would repeat and
an exported component would not have.

**Consequences:** `@webmusic/bridge/component` gains `encodeScore`,
`decodeScore`, `canSaveScores`, `SAVED_SCORE_FORMAT` and
`SAVED_SCORE_ENCODING`; `ComponentSurfaces` gains `withDocument`, `revive`,
`revert`, `forget`, `enter`, `documentState`, `subscribe` and `settled`, and
the `ComponentDocumentState` type; `ComponentHandle` gains `save()`. The
`config.document` key of `webmusic.score-player` and of the `player`
component's plugin is reserved for it. A host that shows another project in
the same surfaces first disposes the boxes it shows (restoring an empty
project does) or calls `forget()`. A project with an edited score needs
`CompressionStream` and `DecompressionStream` where it is loaded. Reverting
is not part of the host's undo: the edits are the document's, and they go
with it. The saved form depends on the Score JSON schema, whose reader
migrates earlier versions. An edit made within the encoding of the one
before it is saved a moment later; a page closed in that moment keeps the
earlier one.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#saving-an-edited-score)
and the [Bridge API](../doc/src/content/docs/bridge/api/index.mdx).

**Verification:** Bridge tests that a score encodes to text a project holds
and decodes to the same notes and IDs; that input which is not a saved score
is refused; that an edit appears in the box's config and leaves it when
undone; that a `score` object and a `player` component play the saved score
from a project mounted again, with and without a view that edits; that an
unreadable saved score leaves its box unresolved with its config; that
`revert` gives the asset back in place and a deleted box takes its document
with it; and that an untouched document gives way to a saved score while an
edited one stays. Browser evidence in Studio: an edited note is in the file
after the edit, plays after a reload, does not appear in another file whose
boxes have the same IDs, returns with its box when a deletion is undone, and
is gone after a revert. The owner's manual check O4 covers hearing it.

## DEC-088 — Every display part answers to shared roles; a component and an app each have a theme

**Date / status:** 2026-11-22; accepted by the repository owner, who asked that
every display part of an object and a component have a style interface, so a
component can be styled in depth in its interface and an app styled as a
whole. It extends DEC-085's settings from official components to interface
objects, to a component and to an app.

**Problem:** the visual design already resolves every value through
`--wm-<part>-<role>` to a shared `--wm-<role>`, and DEC-085 lets an official
component in a graph be given its own tokens. Three things were missing.
Some twenty colour tokens of the packages ended in a literal without passing
a shared role — error text, scrims, range thumbs and tracks, grid lines, a
clip's playhead, sounding notes in the grid and the sheet — so a page that
set the shared roles restyled most of a component and left those behind. An
interface object (`slider`, `dial`, `toggle` and the rest) showed its tokens
and could not be given any. And there was no place to style a component as a
whole, or an app as a whole: every box had to be set one by one.

**Decision:**

1. **Every colour reaches a shared role.** A part's own token falls back to a
   shared role before its literal: errors to `--wm-danger`, scrims to the new
   `--wm-scrim`, a clip's playhead to `--wm-playhead`, sounding notes to
   `--wm-accent` as `<score-view>` already had it, range thumbs to
   `--wm-foreground`, tracks and subtle surfaces to `--wm-surface-muted`,
   grid lines to `--wm-border`, secondary marks to `--wm-foreground-muted`.
   The literal stays last, so nothing looks different until a role is set.
   A piano's black keys, a loop region and a spectral map keep their own
   colours: they are meaning, not theme.
2. **The shared roles are named in one list.** `THEME_TOKENS` in
   `@webmusic/bridge/component` lists them with the kind of value each takes
   and its fallback: foreground, muted foreground, surface, muted surface,
   border, control border, accent, content over accent, danger, recording,
   playhead, scrim, focus ring, control radius, control size, component
   radius and border, and the two font families. Editors offer this list; a
   theme may hold any `--wm-` token.
3. **A component has a theme.** `layout.style` in the project holds custom
   properties of the presentation as a whole. Kernel keeps them as names and
   text; a host applies those a setting may write (DEC-085: a `--wm-` name
   and a value that loads nothing). `mountComponent` writes them on the root
   it makes, and a component defined as a custom element writes them at
   `:host` from inside its shadow root.
4. **An interface object is styled like a component.** `style` in the config
   of an interface object is written on its box by `mountComponent` and by
   Studio, with the same check.
5. **The nearest setting wins, as CSS has it.** A box's own style is written
   on the box, the component's theme on the component's root, and an app's
   on whatever holds its components, so a box's own colour stands in a themed
   component. A theme at `:host` is the lowest declaration there is: a rule
   the page writes for the element wins over it, while a value the page sets
   only on an ancestor does not. An app that means to restyle a themed
   component sets its tokens on that component's element.
6. **An app's theme is set once.** The Library gives a composed app a theme
   of the same shared roles, written on the app's root and in its code as one
   `:root` rule, above each element's own tokens.

**Alternatives considered:** a second set of names (`--wm-theme-*`) that a
component's theme would read first, which lets an ancestor override a themed
component but doubles the vocabulary every page has to learn; a theme kept
in a module's config, which has no module to belong to; a new `--wm-` role
for every orphan token, which grows the vocabulary without need where a
shared role already says the same thing; following the foreground for a
piano's black keys, which turns them light on any dark page; and a theme
object in JavaScript, which nothing in CSS could override.

**Consequences:** Kernel's `ProjectLayout` gains `style` (at most 256 custom
properties, each a nonempty string of at most 256 characters); a runtime
older than this refuses a project that has one. `@webmusic/bridge/component`
gains `THEME_TOKENS`, `componentTheme`, `withComponentTheme`,
`styleSettings`, `styleDeclarations` and `applyComponentStyle`, and the
`ThemeToken` and `ThemeTokenKind` types. `--wm-scrim` is a new shared role.
A page that already sets `--wm-danger`, `--wm-accent`, `--wm-border`,
`--wm-foreground`, `--wm-foreground-muted`, `--wm-surface-muted` or
`--wm-playhead` now restyles the parts listed in rule 1 as well. Studio's
boxes set `--wm-component-border: 0` round what they show, and a theme that
sets the frame is written nearer, so it shows on the canvas too. A nested
component's interface objects carry their own style as top-level ones do.

**Owner:** [Visual design](design/VISUAL-DESIGN.md#palette) for the roles,
[Developer tools](design/DEVELOPER-TOOLS.md#component-theme) for the theme,
and the [Bridge API](../doc/src/content/docs/bridge/api/index.mdx).

**Verification:** a Kernel test that `layout.style` round-trips and refuses
what is not a custom property; Bridge tests that every listed role takes its
fallback as a setting, that a theme is read, written and removed, that a
mounted component carries its theme on its root and an interface object its
style on its box, both without what loads, and that a defined element
carries it at `:host`; UI, Score and Audio suites unchanged by the new
fallbacks. Browser evidence in Studio: a theme of four roles restyles a
roll, a keyboard, a scope, a dial and a toggle at once and is in the file; a
dial's own colour stands over it; a value that loads is refused. In the
Library: an app's theme restyles a player and its roll together and appears
in the code as one `:root` rule. The owner's manual check O5 covers looking
at it.

## DEC-089 — A component made of objects meets the same contract as an official one

**Date / status:** 2026-11-22; accepted by the repository owner, who asked
that every official Component be placed, the declarations `<score-effect>`,
`<audio-effect>` and `<score-rack-part>` included, that `eq` open as much as
it can, and that a component made of objects in Studio be brought into
another graph and an app on the same terms as an official one, with objects
as the logic between them. It extends DEC-076, DEC-081 and DEC-084.

**Problem:** an audit after DEC-084 found four gaps between the two ways of
authoring a component that DEC-081 rule 2 says meet one contract.

1. A component's edge objects carried messages and audio only, so a
   component made of objects had no note or source ports: it could not play
   an outside synth, record outside notes, or hand its player's score to an
   outside view.
2. A nested component shown in its box showed only its interface objects;
   the official components inside it were missing, and an exported page
   showed every level's components at once, at the wrong place.
3. Placing a user's component file copied it, and the copy's ports did not
   follow the file's edge objects; editing the file never reached the copy.
4. Library listed the packages' Elements and Studio its own listing, so a
   component made in Studio was not offered where the official ones are.

Three Elements had no manifest because they draw nothing of their own.

**Decision:**

1. **Notes and sources cross a component's edge.** Kernel `/objects` adds
   `inlet.note n`, `outlet.note n`, `inlet.source n` and `outlet.source n`.
   A shell's channel kinds are `message`, `audio`, `note` or `source`, and
   its ports `in<n>` and `out<n>` take that family. A note channel repeats
   notes; a source channel is a `SourceRelay` (Kernel `/module`), a module
   that stands for whichever module is cabled into it and passes on its
   ports, parameters, inserts and changes. `sourceOrigin(module)` reads
   through relays to the module a source comes from.
2. **The runtime carries sources.** A project module instance may name the
   module a source cord from one of its ports carries (`sourceOutput`) and
   may accept a source cord itself (`connectSource`). The runtime uses them
   before the host's connector, which then receives the carried module. An
   official box that forwards its Element's module carries it as a relay, so
   a view inside a component follows a player outside it, and the reverse.
3. **One rule for what a level shows.** Bridge `componentContents(project,
   shell?)` lists what one level of a component shows — interface objects,
   official components and nested components set to show theirs
   (`config.embed`) — where its presentation puts them. `mountComponent`
   shows the top level and draws a nested component as a framed cell of its
   own level; Studio's boxes use the same function.
4. **A placed file is followed by reference.** Studio records the file a
   nested component was placed from and when it was read (`config.link`).
   Opening a component brings every linked component up to date with its
   file — objects, cords, presentation, assets — and the file's edge objects
   become the shell's ports; cords to a port that still exists stay, and a
   file that is gone leaves the last copy. Opening a linked component opens
   its file. The project still holds the contents, so an exported component
   needs no file.
5. **One listing.** The studio site's listing reads the official components
   from their manifests and the user's component files from the store Studio
   keeps. Studio's Component Library and Library draw from it: Library lists
   the user's own under Mine, each opening in Studio, and names on each
   official card the box a graph places it as. Community components are
   listed when there is a place that holds them.
6. **Declarations are wrapped as they are.** `effect` (`<score-effect>`) and
   `audio-effect` (`<audio-effect>`) take the player or track their cord comes
   from as `moduleTarget` and add one insert to its chain; a `panel` cabled to
   the same player shows its controls. `part` (`<score-rack-part>`) is placed
   inside a `<score-rack-control>` of its own, as the declaration needs, which
   gives it a channel strip and plays its score in the graph's Session through
   the box's output. A manifest may name such a `container`.
7. **`eq` opens.** Its `effects` argument lists Score effect types, separated
   by commas, which play before its EQ; its `sections` are a setting
   (DEC-085). A manifest's word parameter may be such a `list`, and a
   manifest may `configure` Element properties a config describes.

**Alternatives considered:** one edge object with a family argument
(`inlet 0 note`), which changes the meaning of existing `inlet` boxes;
handling source cords only in the Bridge's connector, which cannot see
through a component's edge; flattening nested components when they are
shown, which DEC-076 rejected; keeping placed files as copies, which leaves
a component made once and used in many graphs out of date; a second listing
in Library, which is the gap itself; leaving the declarations as objects,
which leaves three Elements of the documentation without a component.

**Consequences:** Kernel's project instance type gains `sourceOutput` and
`connectSource`, and Kernel `/module` gains `SourceRelay` and
`sourceOrigin`. A nested component not set to show its contents shows nothing
in an exported page; one set to show them is a framed cell there as in
Studio. Studio's `config.link` is its own record; other hosts read and keep
it but do not follow it. The demo music rule applies to the documentation's
static showcases; what users load into Studio and apps is theirs (the
owner's clarification of 2026-11-22).

**Owner:** [Organization](design/ORGANIZATION.md#nested-components) for the
edges, [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest) for
the manifest and listing.

**Verification:** Kernel tests that notes cross `inlet.note` and
`outlet.note` and a source crosses `inlet.source` and `outlet.source` to a
companion outside, following a replacement; Bridge tests that official
components inside a component of objects follow a player, a track and keys
outside and hand the score out again, that a nested component set to show
its contents is a cell holding them, that the declarations are placed and an
`eq` takes its effects; Studio tests that encapsulation gives note and source
cords edge objects, that a file fills a nested component with its ports and
presentation and is followed when newer, and that a nested box shows its
official and nested components; Library tests of the listing. Browser
evidence: an effect, a panel, a part, an `eq` with a delay and a nested
component holding a roll that follows the player outside, with Arabesque
No. 1. The owner's manual checks cover linking a file in Studio and Library's
Mine section.

## DEC-090 — Whose style is shown is the author's choice, box by box and component by component

**Date / status:** 2026-11-22; accepted by the repository owner, who asked that
the user choose the priority, for example selecting every component and
having them follow the app's style. It refines DEC-088 rule 5.

**Problem:** under DEC-088 the nearest setting always won: a box's own style
over its component's theme, a component's theme over the app's. That is
right while a part is being designed and wrong when the whole is: an app
assembled from components that each bring a theme cannot be made one thing,
and a component cannot fall back to its theme without deleting every style a
box was given.

**Decision:**

1. **Each part chooses its style source.** A box, and a component, shows its
   `own` style or `inherit`s that of what holds it. `own` is the default and
   is the absence of a key, so every existing project and page is unchanged.
2. **A box.** `styling: 'inherit'` in a box's config sets its own `style`
   aside: an official component's Element and an interface object's box are
   written nothing of their own, and take the component's theme. A
   component's attributes stay; they are what it does.
3. **A component.** `styling="inherit"` on a defined component element, or
   `styling: 'inherit'` in `mountComponent`'s options, sets aside both the
   component's theme and every box's own style, so only what the page or app
   sets reaches it. `ComponentHandle.setStyling` and the attribute change it
   in place: nothing is rebuilt.
4. **Nothing is lost by choosing.** The style set aside stays in the project
   and in the editor's fields, shown and not in effect; choosing `own` again
   brings it back. Saving a component that inherits saves its own theme and
   styles as they were.
5. **A selection chooses at once.** Studio gives the choice to one box or to
   every styled box of a selection in one undo step; the Library gives it to
   one element or to every element of an app.

**Alternatives considered:** a number per level, which says more than there
is to say when there are two sources at each step; `!important` on the app's
rule, which a page cannot then undo; deleting a box's style to follow the
theme, which loses the work; a property of the project that makes it always
inherit, which is the app's choice and not the component's; and a `theme`
attribute, which `<audio-meter>` already uses for something else.

**Consequences:** `@webmusic/bridge/component` gains `styleSource`,
`withStyleSource`, `ownStyle` and the `StyleSource` type; `componentSettings`
returns no style for a box that inherits; `MountComponentOptions` gains
`styling`, `ComponentHandle` gains `setStyling`, and a defined element
observes `styling`. The config key `styling` is reserved in the records of
official components and interface objects. The Library writes no custom
properties on an element that follows the app; a graph-authored component in
an app will carry `styling="inherit"` when apps are made of them (STATUS
LAYER-01). An appearance attribute an Element has, such as a note colour, is
an attribute and stays while the box inherits.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#component-theme) and
the [Bridge API](../doc/src/content/docs/bridge/api/index.mdx).

**Verification:** Bridge tests that the choice is read and written and keeps
the style it sets aside; that one box follows the theme while the others
keep their own; that a mounted component inherits and takes its own style
back in place with the same elements, and saves its own theme either way;
and that a defined element follows its `styling` attribute. Browser evidence
in Studio: a dial switched to follow the theme takes its colour, keeps its
own in the record and gets it back; a whole selection follows at once and
one undo returns it. In the Library: an element set to the app's style loses
its own property on the canvas and in the code and gets it back, and every
element is set at once from the app.

## DEC-091 — An app is assembled in the same editor a component is, from the Library

**Date / status:** 2026-11-22; accepted by the repository owner, who asked for
the App page to work as the component editor does, its purpose being to bring
components together into a whole music app, with components added from a
menu that opens the Library. It carries out DEC-081's definition of an app.

**Problem:** DEC-074 and DEC-081 define an app as a project whose boxes are
all components, cabled together on one Session, and the packages can mount
and export one (DEC-084). The App page did not build one. It was the
Library: a catalogue of components, each with a page that composed one
element with the players it needs as nested markup. Nothing there could
place two components side by side, cable a view to a player, lay a page out,
keep the result or run it as one thing.

**Decision:**

1. **One editor, two documents.** An app is edited by the component editor's
   own code, told by its page that the document is an app. The canvas, the
   cords, the Inspector, undo, files, templates, export and the run as the
   exported element are the same. What differs is stated in one place:
   nothing but components is placed, and the files are the app's own.
2. **Only components.** A box an app holds is an official component, with
   its arguments, or one of the user's own components placed by reference.
   Typing an object's name places nothing and opens the Library; an object
   copied in the component editor is not pasted. The speakers remain, as in
   every project.
3. **The Library is where components come from.** The editor's Library
   button lists the official components and the user's own, and opens the
   Library — the catalogue, with each component's live demo, parameters,
   style and code — in place over the workbench. A component's page there
   has `Add to app`: it places that component with the type, attributes and
   tokens it was shown with, as the box's own settings (DEC-085). Opened on
   its own, the Library sends the choice to the editor with the visitor.
4. **A placed component is cabled when there is no choice to make.** A
   companion follows the app's one player through its `source` cord; a
   component that only listens hears the app's one sound source, as a send.
   With more than one candidate nothing is cabled, and the author does it.
5. **The layout is the app.** An app has no interface apart from its
   components: where a box is placed on the canvas is where the running app
   shows it. Its two pages are Design and Run; it has no Interface or Debug
   page and no Console.
6. **An app's files are its own.** They live in the same browser storage
   under their own names, with their own templates and window layout. The
   user's components are read where the component editor wrote them, and a
   component of the user's placed in an app is opened for editing there.

**Alternatives considered:** a second editor written for apps, which would
drift from the first in every detail of selection, cords and undo; a layout
tool with no cords, which cannot express a view following a player and so
is not the app DEC-081 defines; the catalogue rebuilt inside the editor,
which duplicates a page that already draws, searches and demonstrates every
component; adding a component with its defaults only, which discards what
was set while it was looked at; and letting an app hold objects, which makes
it a component by another name.

**Consequences:** the App tab's address is the editor, and the Library is a
page of that section, shown in place by the editor and still reachable on
its own. `keepComponentSessionPreloaded` asks again, up to twenty times a
tenth of a second apart, while a member's document is still being applied
(DEC-086), instead of reporting that moment as a failure: an editable view
added beside a player made it visible. A player typed by name has its music,
as one taken from the library has. A component whose Element no box places
(a rack part, an effect) cannot be added and says so. A parameter a box
takes as an argument (a keyboard's range) is not carried over from the
Library's page; it is set in the Inspector. Community components are still
not listed: there is no place that holds them. The application is in the
private repository (DEC-072); this entry records the product contract.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#components-outside-studio)
for what an app is; the private repository's README for the editor.

**Verification:** a Bridge test that a preload is asked again while a
document is not ready and that any other failure is reported. In the private
repository, tests of the rules (what text is a component, what project is an
app, the starter and templates, separate storage, a Library choice turned
into a box with only the settings a box may hold), of the Library panel
(shown on demand, a choice taken only from its own frame and origin) and of
placing a configured component in one undo step. Browser evidence: the
editor opens on a player, its roll and a meter, cabled and with music; a
spectrum meter and a sheet set in the Library are added with their settings
and cabled; a choice made in the Library opened on its own arrives in the
editor; an object's name typed on the canvas places nothing; Run shows the
app as the exported element; no error is logged.

## DEC-092 — An app is designed as a web page: boxes, text, images and components

**Date / status:** 2026-11-22; accepted by the repository owner, who rejected
DEC-091's editor on the day it was made: an app is not built by the logic of
Max, as a component is, but by that of a website builder — boxes laid out as
a web page is, holding text and images as well as components — so that a
whole music web app can be made. It supersedes DEC-091 rules 1, 2 and 5 and
refines DEC-081's definition of an app.

**Problem:** DEC-091 gave an app the component editor: boxes on a canvas and
cords between them. That is how a graph is built, and the person assembling
an app is laying out a page. A page needs containers that arrange what they
hold, headings, paragraphs and pictures; a canvas of absolutely placed boxes
has none of them, and DEC-081's rule that an app is made only of components
left no room for a title.

**Decision:**

1. **An app is a page.** It is a tree of boxes. A box lays out what it holds
   in a row or a column, with a gap, padding and alignment, as a flex
   container does; what it holds is other boxes, text (a heading or a
   paragraph), images and components. Nothing is positioned by coordinates.
2. **Only components make music.** The components of an app are a module
   project, as before: one graph on one Session, mounted by the packages.
   Text, images and boxes play nothing and are not modules. DEC-081's "an
   app is made only of components" now reads: only components run in it.
3. **Connections are chosen, not cabled.** What a component follows or hears
   is a choice in its inspector — `follows`, `hears`, `notes from`, one for
   each inlet — which writes the project's connection. A component added
   from the Library is connected when there is no choice to make (DEC-091
   rule 4, kept).
4. **The page is kept in the project.** `layout.page` holds the tree. Kernel
   keeps it as plain data under the project's limits and reads none of it;
   the host reads it as untrusted input. So an app is still one project
   document: one file, one history, one export.
5. **A node carries only what is safe to show.** Its style is drawn from a
   short list of CSS properties for layout, size, face and type, and `--wm-`
   tokens (so a box can theme what it holds, DEC-088); a value may not end
   its declaration or load anything. An image's address is a web address, a
   path of the site or a small image in the document. A component node
   names a module and nothing else.
6. **The exported app is a web page.** Its boxes, text and images are
   written as plain HTML with their styles inline, with an empty place for
   each component, and one script runs the project and puts each component
   in its place. For that, `mountComponent` takes `place`: given, it draws
   no frame, transport or stage of its own, puts each shown box's Element in
   the element the host returns for it, and writes the theme on the host.
7. **The editor has the page builder's three panes.** Layers (the tree), the
   page itself, and an inspector for the selection: a box's layout, a text's
   words and type, an image's address, a component's connections and its
   own settings. Design selects and arranges; Preview is the page, live.
   Components are added from the Library, as under DEC-091 rule 3.

**Alternatives considered:** free placement by coordinates, which is how a
canvas works and does not reflow to a phone; a grid of fixed cells, which is
simpler to draw and cannot nest; the page in a file of its own beside the
project, which doubles every path that saves, copies, undoes or exports an
app; text and images as modules of the project, which gives the graph boxes
that play nothing; cords drawn over the page, which brings the graph back;
and arbitrary CSS or HTML in a node, which makes a shared app a way to run
someone else's markup.

**Consequences:** Kernel's `ProjectLayout` gains `page`, an object kept
whole; a runtime older than this refuses a project that has one.
`MountComponentOptions` gains `place`. A project's module positions
(`layout.modules`) mean nothing to an app, which places by the page; a
project with no page, or one that does not read, is given a first page of
its name and its components. An image kept in the document is limited by the
project's 65 536-character strings, so photographs are linked, not embedded.
The exported page needs a published release that has `place`. The component
editor's app profile from DEC-091 is no longer reached by any page. The
application is in the private repository (DEC-072); this entry records the
product contract and the two public additions.

**Refinement (2026-12-24):** under
[DEC-220](#dec-220--an-app-holds-its-page-and-a-document-replaces-it-whole-or-not-at-all)
an app's root holds its page in its place, and a document replaces the open
app whole or not at all.

**Owner:** [Product](PRODUCT.md#objects-components-and-apps) for what an app
is, [Developer tools](design/DEVELOPER-TOOLS.md#components-outside-studio)
for `place`, and the private repository's README for the editor.

**Verification:** a Kernel test that `layout.page` round-trips, must be an
object and stays under the project's limits; a Bridge test that `place`
puts each box where the host says, draws no frame, leaves out a box given
no place, themes the host and takes its cells back on destroy. In the
private repository, tests of the page model (what a node may carry, reading
untrusted data, inserting, styling, moving and removing, agreeing with the
project) and of the export. Browser evidence: a box set to a row with a gap
and a background, text and an image inside it, a value that loads refused;
a roll set to follow nothing and then the player; a component moved into a
box and its Element kept; a component deleted and brought back by undo; a
spectrum meter added from the Library into the selected box and connected;
Preview live; the exported page holding the boxes, a place for each
component and the project without its page.

## DEC-093 — An app holds the user's own components as it holds official ones

**Date / status:** 2026-11-22; accepted by the repository owner, who asked
that apps be aligned with the layers after DEC-089 and DEC-092. It completes
DEC-081 rule 6 for apps under DEC-092.

**Problem:** DEC-092's App editor placed, listed and connected only official
components: its list of an app's components, the Inspector's connection
choices and the Library's "Add to app" all went through component manifests.
A component made of objects in Studio — which DEC-089 gave every port family,
a box of its own and a place in the listing — could not be put in an app,
though DEC-081 rule 6 says a component exported from Studio can be placed in
one, and DEC-092 names the components of an app as those chosen in the
Library, official or not.

**Decision:**

1. **A component is read by its ports, whoever made it.** Bridge
   `componentPorts(record)` gives an official component's ports from its
   manifest and a graph-authored component's — a `component` object — from
   the channel kinds its config lists, as `in<n>` and `out<n>`. A host that
   lists or connects an app's components uses it, so it treats both alike.
2. **The Library offers the user's own components to an app.** Its Mine
   section adds one to the app as its official cards do: shown in the App
   editor, the choice is handed to it; on its own, the Library opens the
   editor with it. The choice names the Studio file.
3. **In an app it is a linked nested component.** The App editor places it
   as Studio does under DEC-089: a `component` object filled from the file,
   showing what its presentation shows, following the file, and connected
   when there is no choice to make (DEC-091 rule 4). Opening the app brings
   it up to date with its file. Its inlets are chosen in the Inspector like
   any component's, and the exported page places it through `place` with
   the components it holds.

**Alternatives considered:** flattening a user's component into the app's
own graph, which loses the component boundary, its file and its ports;
listing it in the app without connections, which leaves its source or notes
unreachable; a second kind of page node for it, which the page builder does
not need, since a page node names a module and a nested component is one.

**Consequences:** Bridge `/component` gains `componentPorts`. The studio
site's shared listing gains `readUserComponent`, the Library's add message may
name a file instead of a tag, and the App editor reads Studio's component
files to place and refresh them. Community components follow when a place
holds them.

**Owner:** [Product](PRODUCT.md#objects-components-and-apps) for what an app
holds, [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest) for
`componentPorts`, and the private repository's README for the editor.

**Verification:** a Bridge test that `componentPorts` reads an official and a
graph-authored component and nothing else; Library tests that a user's file
is read with what it holds and that a user choice has no official placement;
the private suites. Browser evidence: a user's component added to an app from
the Library's add path, drawn on the page with its roll following the app's
player, its inlet offered in the Inspector, and, after its file changed,
brought up to date on reopening with its cord kept.

## DEC-094 — An Element a host places meets one contract, and the packages build and test as one

**Date / status:** 2026-11-23; accepted by the repository owner, who asked,
after Studio and the App editor were built on the packages, that every place
they had to work around a package be optimized, on its own branch. Delivered
on `package-optimizations` in eight rounds; rules 15–21 added in a ninth, after
Studio's workspace was rebuilt on the packages; rules 22–27 in a tenth, from
what building Studio and the App editor met in the packages themselves; not
merged.

**Problem:** placing the packages' Components in graphs and apps (DEC-081,
DEC-084, DEC-089, DEC-092) needed the Bridge and the editors to work around
the Elements. A host could not rely on hearing that an Element's `module`
changed: some Elements announced it with `webmusic:modulechange`, some only
with `webmusic:contextchange`, and the synth panel not at all. An insert
panel built its chain when it connected and said nothing, so the Bridge
polled it every frame. `<audio-view>.clip` named only a clip given to it, not
the one it drew. `<score-player>` was the one Component laid out inline, so a
width given to it was ignored.

**Decision:**

1. **An Element announces its `module`.** Every Element that exposes `module`
   dispatches `webmusic:modulechange` when that is another module. Kernel
   `observeElementModule(element, callback)` follows it for a host: the
   module now, then each new identity, from either event.
2. **An insert announces its chain.** `<score-synth-panel>` dispatches
   `webscore:chainchange` with its `input` and `output` when they are built,
   rebuilt on another context or torn down; a host wires the insert on it.
3. **What a view shows can be read.** `<audio-view>.resolvedClip` is the
   clip it draws: its own, what `src` loaded, or its player's.
4. **Every Component is a block.** `<score-player>` gets the
   zero-specificity `:where(tag:not([hidden])) { display: block; }` rule the
   views already have, once per document or shadow root, so a page's rule
   still wins.
5. **One object binding for a companion's player.** `<audio-view>`,
   `<audio-clip-view>` and `<audio-live-view>` take `.inputModule`, as the
   Score views and `<audio-meter>` do: `null` follows nothing, a module
   follows the Element that owns it, and `undefined` falls back to `input`,
   then containment. Kernel remembers which Element announced which module,
   and `moduleOwner(module)` finds it through any source relays, so an owner
   that connects later is found when it announces its module. The meter
   uses the owner of its assigned module for its readiness. The Bridge's
   `wave` is bound this way; DEC-089 rule 11's borrowed `AUDIO_PLAYER_OWNER`
   scope is retired. The analyzers keep tapping an assigned module as they
   do, with one subscription to it.
6. **The packages name their own choices.** Score exports
   `SCORE_EFFECT_TYPES` and `RACK_PART_SOUNDS`, Audio `AUDIO_EFFECT_TYPES`,
   each the values its Element accepts; a host that offers the choice, such
   as a component's manifest, reads them there instead of copying them.
7. **A declaration keeps its markup contract.** `<score-rack-part>` is a
   part of the desk it is written in, which is also where its companions get
   their scope; code that builds a desk without markup assigns the desk a
   Headless `Rack` through `.rack`, and an effect is bound in code through
   `.moduleTarget`. A host that places a part alone gives it a desk of its
   own, as the Bridge's `part` does.
8. **A runtime preloads the Session it owns.** `ModuleProjectRuntime` takes
   `preload`: it preloads the active graph's Session as members join and
   after a rebuild (DEC-069), asking again after a failure the host names
   `transient`. Kernel `keepProjectSessionPreloaded` does it for a runtime
   made without the option; the Bridge's `keepComponentSessionPreloaded`
   is that with the Score document's wait, and `mountComponent` uses the
   option.
9. **One helper puts a status over a surface.** UI Kit `mountStatusOver`
   lays an embedded status over what a host draws, in a layer that takes no
   pointer input and is removed with it. The Score views, `<audio-clip-view>`
   and `<audio-view>` use it for their waiting state. `<score-player>`
   without a score shows its transport, disabled, under it, as DEC-082 asks
   of every component.
10. **One checkout builds one way at a time.** `npm run build:packages` and
    `npm run check` take a lock for the checkout
    ([with-build-lock.mjs](../scripts/with-build-lock.mjs)); a second one
    waits rather than reading a `dist/` the first is rewriting, and the
    gate's own build inherits its lock. The export maps keep pointing at
    built files only, with no source or development condition: a consumer,
    a test and the private applications then resolve what is published,
    including the worker facades and bundled notices the build makes.
11. **The tests share one stand-in Web Audio graph.**
    [test/web-audio.ts](../test/web-audio.ts) is a context
    whose factories are spies making nodes that remember their
    connections and parameters; a test that only builds, cables and tears
    down a graph uses it instead of its own. A test that records something
    the shared one does not, such as a parameter's scheduled events, keeps
    its own.
12. **A host's layout is a default, never an inline style.** Kernel
    `adoptHostRule(element, key, rule)` gives a tag a zero-specificity rule
    in the root its Element is in. The player's block rule (rule 4) and the
    Audio views' `display: block; min-width: 0` use it, so `hidden`, a page's
    rule and a host's own inline style win. `<audio-view>`'s `width`
    attribute sets a private custom property that rule reads, outside the
    `--wm-` token names an Element may not write: like an
    `<img>`'s `width`, it no longer clears a width a host gave the Element.
13. **Long recordings cost what short ones do.** `computeSpectrogram` takes
    `maxFrames` and widens the hop to stay within it, never narrowing it
    below `hopSize`; the Bridge's spectrogram binding uses it in place of
    computing a hop itself.
14. **A desk has the strips its box asks for.** A manifest may give
    `portsFor(config)`, ports that follow the box's arguments, and Bridge
    `manifestFor(manifest, config)` applies it; `componentPorts`, the
    component plugins and `mountComponent` use it. `rack` and `mixer` take
    `inputs` (1–16, default 4) and have `in1`–`in<n>`; a changed count
    rebinds the box. A box's natural width stays 424 px, so more than four
    strips want a resized box.
15. **A component starts at the beginning.** A project keeps its Session's
    position so an editor reopens where it stopped (and once-only automation
    keeps its place); that is the editor's state. `mountComponent` restores a
    project at position 0 unless its host passes `keepPosition`, and
    `componentModuleSource` and `componentPageSource` write position 0.
16. **The frame of a component is named.** Bridge `COMPONENT_FRAME` gives the
    transport's height, the rule, the gutter, the least width and the height
    past which the stage scrolls; `componentFrame(boxes)` returns the frame,
    transport and stage `mountComponent` draws around boxes at those
    rectangles. `mountComponent` builds its own stylesheet and stage corner
    from them, so an editor that shows the exported frame cannot drift.
17. **A build never empties `dist/`.** Each package build overwrites its
    `dist/` in place and then prunes what it did not write
    ([clean-dist.mjs](../scripts/clean-dist.mjs) `--begin`, `--prune`): a
    consumer reading it meanwhile, such as the dev server of another
    checkout, finds the previous build until each file is replaced, never a
    missing package. This replaces the clean before tsup, and tsup's own.
18. **Many controls share one stylesheet when their host asks.** A UI Kit
    control's `stylesheet` option takes `'shared'`: the controls stylesheet
    is installed once in the document's head or the shadow root the host is
    in, marked `data-webmusic-shared`, and left there; a host outside any
    document gets its own copy. The default stays one node beside each
    mount, which travels with a detached or moved host. The Bridge's
    interface objects ask for the shared one.
19. **One module joins or leaves a graph without a rebuild.**
    `ModuleProjectRuntime.addModule(record, {assets?, layout?})` creates,
    prepares and activates one module in a context the project has;
    `removeModule(id, {layout?})` retires it with the cords, modulations,
    automation, mappings and layout entries that touch it. Every other
    instance, route and voice and the Session's state stay, and a signal
    probe follows the endpoint. A failed addition leaves the graph as it
    was. A module that owns a context or that a macro targets is refused:
    the host restores the edited project, as it does for a changed config.
20. **An Element says how it follows a box.** An Element that draws on a
    surface whose height it chooses declares the static `hostFit`: its
    `height` attribute, or a height token measured against its parts.
    Kernel `fitElementHeight(element, box?, options?)` applies it and
    `elementFitOf(element)` reads it, so any host fits any Element with one
    call. The nine views declare theirs; a manifest's `fit` remains only to
    override it, as `keys` does for the piano layout its box is held to, and
    Bridge `fitComponentElement` is Kernel's fit with a setting's height
    kept while the box is resized (DEC-085).

21. **A preload waits for a document; a start refuses it.** A Session
    participant may give `assertStartable`, called for each play before
    anything is prepared: what it throws rejects that play, and a preload
    does not ask. A Score module's `prepare` waits for a document revision
    being applied (`ScorePlayer.documentSettled()`, and `preload()` waits
    only while one is), so a Session preloads through an edit instead of
    failing and asking again; its `assertStartable` keeps a play during the
    edit refused at once, as `ScorePlayer.play()` is.

22. **An optional engine is imported by its literal name.** Audio reaches
    every optional peer through `import('name')` with the name written out,
    the four WASM decoders included, which were imported by a computed name:
    a bundler could not follow that, so an installed decoder was left out of
    the build and the browser was handed a bare specifier. With the manifest
    declaring each as an optional peer, a consumer's bundler needs no list of
    them: Vite stands in for a missing one from `peerDependenciesMeta`, the
    import rejects and the feature falls back or names the missing engine.
    The documentation site's list, stub plugin and externals are removed;
    Audio's browser bundles keep the engines external, as their imports were.
    A package's own dependency is imported one way: the realtime analyzer
    imports `pitchy` statically, as `trackPitch` does, and measures pitch
    from its first frame.
23. **The Bridge names a new box's assets.** `componentAssetRoles(manifest,
    {score, clip, entries})` returns the `assets` of a new box's module
    record from the manifest's `asset` and the project assets the host has,
    so a typed or dropped player has its music without each host repeating
    the manifest's roles.
24. **The shared roles are the UI Kit's list.** `THEME_TOKENS`, `themeToken`,
    `ThemeToken` and `ThemeTokenKind` are exported by `@webmusic/ui`, where
    the roles are implemented; `@webmusic/bridge/component` passes them on.
25. **A neutral fallback names both schemes.** A `--wm-` or `--wui-` token
    that ended in one grey now ends in its `light-dark()` pair, in the UI
    Kit, Score, Audio and the React surfaces: 138 fallbacks, with the light
    value unchanged. Text and marks already ended in pairs, so on a page
    that opted into a dark `color-scheme`, as an exported page does, a
    transport, a player and the analyzers kept a white card under light
    text. [test/style-fallbacks.ts](../test/style-fallbacks.ts)
    finds a `var(--wm-…, #grey)`, and each package's tests refuse one. A hue
    that means the same on both grounds stays one value.
26. **A canvas is given a resolved colour.** `<audio-clip-view>` read its
    waveform and line colours as the text of custom properties, which is
    `light-dark(…)` by default: a 2D context refuses that and kept its black,
    whatever the tokens said. The canvas now carries the two tokens as
    standard properties and paints with their computed values.
27. **A colour an attribute gives is set aside with the style.** For a box
    that inherits (DEC-090), `componentSettings` leaves out an attribute that
    gives the Element one colour of its own — `color`, or a name ending in
    `-color`, as `isColorAttribute` tells — with the box's `style`, and
    `setStyling` takes it off the Element and gives it back in place. An
    attribute that chooses a kind of colouring (`scheme`, `color-map`,
    `color-mode`, a meter's `theme`) is what the Element does and stays.
    This refines DEC-090 rule 2, under which every attribute stayed.

**Alternatives considered:** each host listening for both events and
comparing modules itself, which is what every host was doing; polling an
insert, which costs a frame loop per placed panel; an inline `display` on the
player, which a page's stylesheet could not override; a `development` export
condition pointing at source, which would let a dev server skip the build
but resolve files the packages do not ship and skip what the build adds;
splitting Bridge `/component` into manifests and mounting, deferred because
the manifests name each Element's `define`, so either entry loads the
Elements; dropping the position from the project schema, which would lose
an editor's place and once-only automation across a reload; building each
package into a second directory and swapping it in, which every build step
that names `dist/` would have to follow; one shared stylesheet as the
default for every presenter, which breaks a mount into a detached host and a
host moved between roots, and the tested contract that a presenter's
stylesheet sits beside it; one `height` attribute on every view meaning the
same thing, which is the cleaner contract but changes what `height` means
on Elements already published; reusing unchanged instances inside
`restore`, which cannot tell a config a plugin reads once from one it
follows; a list of the optional engines exported by Audio for each consumer's
bundler configuration, which is what both sites kept and which Vite does not
need, the manifest being the list for any other bundler; a catalog of every
Element's own tokens and attributes in the packages, which the documentation
site's parameter catalog and Styling tables hold today and which needs its
own design before it moves; saving an edited score as edits against its
asset, which is a tenth of the size and makes a saved edit depend on the
importer producing the same notes and IDs in every later version (DEC-087
keeps the whole score); pairing every colour literal in the packages, where
only a token's fallback is a default a theme falls through to; reading an
Element's colour attributes from a static it declares, which says no more
than the names already do.

**Consequences:** the Bridge follows Elements through `observeElementModule`
and wires inserts on `webscore:chainchange`; a component's manifest no longer
has an `owner` port binding, and a desk's ports depend on its config. A page
with a player or an Audio view gains one `<style data-webmusic-host>` per tag
in its head or shadow root. The changes are additive for code using the
packages, except that `<audio-view width>` no longer overrides a page's
`width` rule, and that a component mounted from a project saved mid-piece
now starts at the beginning. A build that fails leaves the previous `dist/`
with the files written so far, not an empty one. Studio still restores the
whole project for an added or removed box until it calls `addModule` and
`removeModule`, and still copies the frame's numbers until it reads
`COMPONENT_FRAME`; both are private follow-ups. A graph editor's canvas as
a UI Kit presenter is not decided here (STATUS LAYER-01). Under rules 22–27:
a page that declared a dark `color-scheme` now gets dark components where it
got light cards; a page that declared none is unchanged. `<audio-clip-view>`
draws its waveform in its token's colour, where it drew black. A consumer
whose bundler is not Vite marks the decoders it has not installed external,
as it already did for the analysis engines. A box that inherits no longer
shows a colour its attributes give. Studio and the Library still keep their
own copies of what rules 22–24 and 27 now provide (STATUS LAYER-01). Five
optional peers the manifest declares have no import in the source; whether
they stay declared is not decided here (STATUS DEP-02).

**Owner:** [Architecture](ARCHITECTURE.md) for the Element contract;
[Kernel API](../doc/src/content/docs/kernel/api/index.mdx) for
`observeElementModule`, `fitElementHeight` and the runtime's edits;
[Bridge API](../doc/src/content/docs/bridge/api/index.mdx) for the frame.

**Verification:** a Kernel test that `observeElementModule` reports the
module now and each new identity from either event, and nothing after
release; Score tests that the panel announces its chain and its module and
that a player is a block by one rule per document; an Audio test of
`resolvedClip` and of every listed effect type being accepted and an unknown
one refused, in both domains; Kernel tests that a preloader preloads as
members join, follows a rebuilt Session, retries a transient failure twenty
times before reporting it, and that a runtime made with `preload` preloads
and one without does not; a UI Kit test of `mountStatusOver` and a Score
test of a player without a score; an Audio test of a view following the owner of an assigned module
behind a relay, found when it announces it, and nothing for `null`; the
Bridge suite, whose `eq` is wired without polling and whose `wave` follows its
track through `.inputModule`. For rules 15–20: Bridge tests that a project
saved at 212 s mounts at 0 and at 212 with `keepPosition`, that exported
code carries position 0, and that `componentFrame` matches a mounted
component's stage; a script test that a build keeps its previous files
until it replaces them and loses only the stale ones; a UI Kit test of one
shared stylesheet per document and shadow root and an own copy for a
detached host; Kernel tests that a module is added beside a playing graph
with nothing else created, activated once, kept unresolved without its
plugin, discarded on failure, removed with everything that touches it, and
refused when it owns a context or a macro targets it; a Kernel test of
`fitElementHeight` by attribute and by token, and a Bridge test that each
of the nine views declares its fit and `keys` keeps its manifest's. For rule 21:
a Kernel test that a refused start prepares nothing and a preload does not
ask; Score tests that a preload waits for a revision, a superseding one
included, and that play is still refused meanwhile. For rules 22–27: an Audio
test that every dynamic import is a literal name the manifest declares an
optional peer, none computed, and no dependency imported both ways, which
fails on the previous sources; Audio tests of pitch in the first realtime
frame and of the clip view painting with the colours computed for its canvas
and never a token's text; Bridge tests of `componentAssetRoles` for a score,
a clip, a playlist and none, of a colour attribute set aside and returned in
place with the same Element, and that the Bridge's roles are the UI Kit's
list; a UI Kit test of the roles and, in the UI Kit, Score, Audio and the
Bridge, that no token ends in one grey; a UI Kit test that the playlist's
current-entry rule follows the rule it overrides. Browser evidence on the
documentation site with its sample theme removed and `color-scheme: dark`: a
contrast audit of the twenty-seven Component pages found text or icons
below 2.5:1 in eight Components before (the four Audio analyzers,
`<audio-player>`, `<audio-playlist>`, the synth panel's parameter rack and
`<score-view>`'s toolbar) and both players drawn as light cards, and none of
either after, with the light scheme unchanged; the clip view's canvas painted `rgb(0, 0, 0)` before
and its token's colour after, in both schemes; and with no list of engines
the dev server served Audio, `trackPitch` with a missing `pitchfinder` fell
back to `pitchy`, and an mp3 without its decoder named the missing peer.

## DEC-095 — The packages are what a component runs on; editors are tools built on them

**Date / status:** 2026-11-23; accepted by the repository owner, who decided
after a review of what the packages still lacked that graph, timeline, mapping
and parameter editors belong in Studio, that the public patch editor is
retired, that sequence data is controlled through Headless and API, and that
a component exported from Studio must run as it is. It refines DEC-074 and
DEC-078 and retires the presenter DEC-064 added.

**Problem:** the packages had begun to carry authoring tools. UI Kit shipped
`/patch-editor`, a graph editor with its own instructions, list and layout,
while Studio drew the same Kernel editor state with its own canvas; the two
would have grown apart. A timeline was missing altogether, and the question
of where a neutral timeline editor, a mapping matrix or an automatic
parameter panel should live had no answer that kept Kernel a foundation and
UI Kit free of Kernel. Meanwhile a component exported from Studio did not run
by itself: the exported module needed five packages installed, the exported
page loaded a version that is not published, assets stayed beside the page,
and a DSP processor had to be passed in by hand.

**Decision:**

1. **One test places a thing.** What an exported component or app needs
   while it runs belongs in the packages. What is used only while authoring
   belongs in an editor application such as Studio. A developer writes logic
   in code against the packages; a Studio user sets it out graphically, and
   the result runs on the same packages.
2. **Editors are not package surfaces.** UI Kit's `/patch-editor` entry,
   `mountPatchEditor` and its reference page are removed. Kernel
   `createProjectEditorBinding` stays: it is plain state with `connect`,
   `disconnect` and `moveModule` commands, which a program uses as well as an
   editor does. A timeline editor, a mapping matrix and an automatic
   parameter panel are Studio's to build on `SequenceDocument`,
   `ControlMappings` and `ParamSurface`; the packages add no Element for them.
3. **Sequences are Kernel data with a Headless player.** Kernel `/sequence`
   holds timed events on tracks as immutable JSON with pure edits, a
   `SequenceDocument` that owns committed content and bounded history, and a
   `SequencePlayer` that follows a borrowed transport and hands events to
   sinks with their exact time. `/objects` gains `seq`, which holds a
   sequence in a project, plays it on the graph's Session and lends its
   document to whatever edits it. [Sequences](design/SEQUENCES.md) owns the
   contract.
4. **A component leaves complete in one file.** Bridge gains
   `/component/global`, a browser bundle of `/component` with the five
   packages inside, exposing `WebMusicComponent`.
   `componentStandalonePageSource` and `componentStandaloneModuleSource` write
   one HTML page or one JavaScript module that carries that runtime, the
   project, its assets as `data:` URIs and its DSP processors as worklet
   text (`embeddedProcessorPlugin`). Such a file installs nothing and waits
   for no publication. The module and CDN page of DEC-078 remain for projects
   that install the packages.

**Alternatives considered:** registering neutral Elements in Kernel, which
would make Kernel depend on UI Kit and stop being a foundation every package
can require; a separate package of neutral Elements, which has no member
left once editors are tools; keeping the public patch editor beside Studio's
canvas, two editors of one state; a timeline private to Studio, which an
exported component could not play; making the export depend on publication
or on a hosted bundle, which is not a component's contract (DEC-074).

**Consequences:** `@webmusic/ui` loses `/patch-editor`; the modular
composition guide lists a project's routes and changes one with a command
instead of mounting an editor. Kernel gains `/sequence` and the `seq`
object; Bridge gains `/component/global`, `componentStandalonePageSource`,
`componentStandaloneModuleSource`, `componentAssetDataUri`,
`componentAssetMediaType`, `embeddedProcessorPlugin` and the `embedded`
option of `mountComponent`, a build configuration of its own and bundled
third-party notices. A project keeps its own asset URIs, which its schema
limits to 8 192 characters; carried bytes travel beside it and are read in
their place, by media type. The
browser bundle is about 2.7 MB before compression; optional audio engines
and SoundFont playback stay outside it and are imported by name only when
their feature is used. Still open (STATUS SEQ-01): tempo and meter that
change along a sequence, ramps between values, audio clips placed on tracks,
graph-wide delay compensation, and the timeline editor itself.

**Refinement (2026-12-24):** under
[DEC-195](#dec-195--what-follows-a-session-reads-the-passes-it-plays-and-a-message-acts-at-its-own-time)
the player reads the Session's loop pass by pass, `start` and `stop` take a
time, and `onEnd` comes in each pass that reaches the end. A sink may have
`retime` beside `invalidate`, to keep what sounds where playback goes on.
Ticks follow the Session's tempo map (DEC-143).

**Owner:** [Sequences](design/SEQUENCES.md) for sequence data, documents and
playback; [Developer tools](design/DEVELOPER-TOOLS.md#components-outside-studio)
for export; [Architecture](ARCHITECTURE.md) for entries.

**Verification:** Kernel tests for sequence edits, documents, the player and
`seq` in a project runtime; Bridge tests that run the code a complete export
writes, embed and reload an asset, and make a processor plugin from text;
the package checks evaluate the browser bundle and its declaration. A
component of a `seq`, an embedded reference processor and a `keys`
component, exported as one page and as one module, was loaded from a static
server in a browser with nothing installed: its notes left on the grid and
the processor's output carried a signal (2026-11-23; STATUS SEQ-01).
Audible output on a device, opening the file from `file://` and Studio's own
export sheet are not covered by these.

## DEC-096 — Score and Audio events carry their domain prefix; editing's open names are settled before 0.4.0

**Date / status:** 2026-11-23; made while preparing the shared `0.4.0`
release, when the repository owner asked for the choices STATUS EDIT-01 held
open "before the release commit" to be settled. The owner reviews it with the
release candidate. It refines DEC-053 and DEC-055.

**Problem:** editing was written after `0.2.0` and has never been published,
so its names can still change freely; after publication each becomes a
contract. Five events on the editing Elements had no domain prefix
(`editpreview`, `editcommit`, `editerror` on the two Score editing views,
`gridsettingschange`, `sheetsettingschange` and Audio's
`clipsettingschange`), while Audio's own edit events and every other Score
and Audio event had one. Both domains' document application errors declared a
`document-disposed` code that nothing raised. The 2026-10-21 review left
these, and three behavior questions, for a decision before release.

**Decision:**

1. **One rule for event names.** Every DOM event a Score or Audio source file
   dispatches is named `webscore:…` or `webaudio:…`; Kernel's shared events
   stay `webmusic:…`. The Score editing views dispatch
   `webscore:editpreview`, `webscore:editcommit` and `webscore:editerror`;
   the view settings events are `webscore:gridsettingschange`,
   `webscore:sheetsettingschange` and `webaudio:clipsettingschange`. Details
   are unchanged. `scripts/check-architecture.mjs` rejects an unprefixed name.
2. **An undeclared failure is not declared.** `document-disposed` leaves
   `ScoreDocumentApplicationError` and `AudioDocumentApplicationError`. A
   disposed editor is not an error: the binding returns to `empty` and the
   player reports `not-ready`, as before.
3. **Document state events stay.** `webscore:documentstatechange` and
   `webaudio:documentstatechange` each carry their player's
   `.documentBinding`; the two binding types differ because the documents
   do, and the event names and details are kept.
4. **A commit consumes its draft.** `commitDraft` keeps clearing the draft
   before it submits, in both domains; a rejected commit returns its failure
   and leaves no draft, so a surface never holds a draft whose base the
   failure has already invalidated.
5. **What publication does not fix stays open.** One slur-pairing rule shared
   by Score editing and the staff renderer, keyboard-accessible read-only
   piano-roll selection, an ID probe on `AudioAssetStore` and the choice
   between neutral UI presenters and the domain-owned editing renderers can
   each change after `0.4.0` without renaming or removing a published
   member. They remain in STATUS EDIT-01 and do not block the release.

**Alternatives considered:** leaving the Score edit events unprefixed, which
gives a page that hosts both editors two spellings of one idea; prefixing only
the three edit events, which keeps a second rule for settings events; raising
`document-disposed`, which would turn an ordinary lifetime step into an error
every borrower must handle; keeping the draft on a rejected commit, which
needs a joint Score/Audio recovery contract that no surface asks for.

**Consequences:** listeners written against the unpublished names change the
event type only. No published `0.2.0` member is renamed by this decision.
The Element pages, the parameter catalogs and
[Editing contracts](design/EDIT-COMPONENTS.md) use the new names.

**Owner:** [Editing contracts](design/EDIT-COMPONENTS.md); the owning Element
pages for each event's detail.

**Verification:** the Score grid and editing tests and the Audio clip view
test listen for the new names; the architecture check fails on an unprefixed
event in Score or Audio source; both packages typecheck without the removed
code.

## DEC-097 — The packages hold modules as Headless classes and API; an object is Studio's name for a module in a graph

**Date / status:** 2026-11-23; accepted by the repository owner while reviewing
the `0.4.0` candidate, with the instruction to apply it before that release
is published. It refines DEC-074, DEC-075, DEC-077, DEC-078, DEC-081 and
DEC-095, and replaces the form in which DEC-075 placed the object library in
Kernel.

**Problem:** the packages promise three forms — Components, Headless classes
and API with UI Kit presenters — and [Product](PRODUCT.md#objects-components-and-apps)
already names those as an object's counterpart in the packages. The tree had
grown a fourth form beside them. Kernel has an entry named `/objects` whose
members describe themselves as Max-style objects; an object's settings are a
line of argument text (`config.args`) that Kernel parses; most behaviors live
only inside a plugin factory, so a developer writing code cannot construct or
call them; Score and Audio add device and sampler objects the same way, and an
unfinished `webmusic.wavetable` plugin followed the pattern in Bridge. None
of it had been published. The reason it sat in the packages is sound and
stays: a component built in Studio must run on the public packages alone
(DEC-074, DEC-095). What was wrong is the form, not the place.

**Decision:**

1. **Three forms, no fourth.** Everything a package exports is a Component, a
   Headless class, or API (functions, data and types), with UI Kit presenters
   beside them. No entry, export, identifier, saved setting or reference page
   of the packages presents a thing as an object.
2. **One test places a member.** It belongs in a package only if a developer
   writing code, with no graph editor, has a use for it. This is the package
   counterpart of the test that separates an object from a component.
3. **A box is a module.** What a graph places is a module: a Headless instance
   with typed ports. Behavior that keeps time, state, resources or a lifetime
   is a Headless class a developer constructs with typed options and uses
   through its members as well as its ports. A pure computation is an API
   function on values; one Headless adapter gives any such function ports. A
   box that shows a control is a Headless value with a UI Kit presenter.
4. **Saving modules is API.** A project stores each module as a module type
   and structured options — the options its class or function takes — plus the
   state it exports. Each package registers how its own modules are restored.
   Restoring a project needs only public entries, so the component contract of
   DEC-074 and DEC-095 holds unchanged.
5. **The object language is Studio's.** Object names, typed argument text such
   as `metro 4n`, palette families and order, help text and the translation
   from that text to a module type and its options belong to Studio. A saved
   project holds no argument text, and the packages do not parse it. Messages
   remain a Kernel port family (DEC-075), and their text form remains an API
   codec.
6. **A module lives where its behavior belongs.** Each module sits in the
   package and capability that owns what it does, at an entry named for that
   capability. Kernel's `/objects` entry is retired, and module type
   identifiers name the module, not a layer.
7. **Before `0.4.0`.** None of this was published, so the packages carry no
   compatibility names for it. Studio migrates the files it saved in the
   earlier form.

**Alternatives considered:** keeping the object library public and describing
it as a runtime rather than a product form, which leaves a fourth form in
every entry list and reference; a separate public package for objects, which
moves the fourth form without removing it; moving object code into Studio,
which makes an exported component depend on Studio or requires an exporter
that compiles a graph into code; renaming `/objects` without changing its
shape, which keeps behaviors a developer cannot construct and settings only a
Max user can read.

**Consequences:** Kernel's object library, Score's MIDI device objects,
Audio's sampler objects and the Bridge's standard plugin set are rewritten as
Headless classes, API functions and restore registrations, with reference
pages in the Headless and API templates. The unfinished wavetable plugin
becomes a Score Headless module over any `Sound`. Studio gains the
translation from its object text to module options and a migration of saved
files. The `0.4.0` release waits for this (STATUS FORM-01, RELEASE-01), and
the owner's manual acceptance is taken after it. Design documents written for
DEC-075 to DEC-078 and DEC-095 describe the delivered tree until their
sections are rewritten.

**Settled on delivery (2026-11-24):** the owner chose a new Kernel `/message`
entry for message modules; role names for a module's fixed ports and numbered
names only for a side whose count follows the options; the official
components' manifest names kept in the Bridge; and one branch in each
repository, apart from the shared checkouts. `gate` and `switch` keep saved
state and became classes, not functions. A module exports the options it was
authored with and the state it keeps, not an operand an input stored. Kernel
documents its classes in its one API page; the acceptance scenario for
reference pages follows that.

**Owner:** [Package forms](design/PACKAGE-FORMS.md) for the contract, the
mapping of each module and the acceptance scenarios;
[Product](PRODUCT.md#objects-components-and-apps) for the layers; the
[dated plan](plans/2026-11-23-modules-in-package-forms.md) for the sequence.

**Verification:** an architecture check that fails on an `objects` entry, an
object-prefixed module type or argument-text parsing in package source; unit
tests that construct each module in code without a project; a project saved
with structured options restored through public entries alone; Studio's
migration of files saved in the earlier form; then the release gates.

## DEC-098 — A component draws no transport of its own and keeps no room round its contents; a strip of controls runs edge to edge

**Date / status:** 2026-11-30; accepted by the repository owner during manual
acceptance of the `0.4.0` candidate, with the instruction to apply it in the
packages, Studio and the website. It refines the frame of DEC-094 and the
visual language of DEC-059.

**Problem:** `mountComponent` drew a UI Kit transport over every component
and kept an 8 px gutter round its contents and a least width of 320 px. A
component that plays nothing by itself — a dial and a keyboard, a meter —
still carried a play button and a seek track; a component that held a player
showed two transports; and nothing its author placed could meet the frame or,
past the gutter, fill it. The transport presenter itself was a padded card:
0.6 rem round its controls and between its button, track and clock, where the
recorder and the desk's transport beside it run edge to edge. The gaps read as
layout errors in every strip that used it, in the documentation, in Studio
and on the website.

**Decision:**

1. `mountComponent` shows a project's presentation and nothing else. It draws
   no transport. `ComponentHandle.play()` and `pause()` stay for a host that
   starts a component in code.
2. A component that is played by hand places a player: `player` for a score,
   `track` for a recording, or the new `playbar`, which is the graph's
   Session transport alone — no score, no ports — and is enabled whatever the
   graph holds, a clock with nothing timed on it included.
3. `playbar` is `<score-player session="conduct">`; `transport` stays the
   word an editor gives the object that reads musical time. `conduct` is a new
   value of the player's `session` attribute: with no score of its own the
   player is, from the start, the transport of the Session it borrows or
   owns, instead of waiting for a score or for members to join. It registers
   no participant. A seek on a Session with no length does nothing. Without
   the attribute a source-free player behaves as before (DEC-063, DEC-082).
4. The frame keeps no room round its contents and has no least width. Its
   stage is the bounds of the placed boxes, from the box furthest up and left
   to the one furthest down and right, with the 1 px rule round it; a nested
   component's cell is laid out the same way. Two boxes placed edge to edge
   stay edge to edge, and a box at the edge of the presentation meets the
   rule. `COMPONENT_FRAME` is `{rule, maxStageHeight, controlSize}`;
   `barHeight`, `gutter` and `minWidth` are gone, and `componentFrame`
   returns no `bar`. Boxes are placed in pixels, so the frame sets
   `--wm-control-size` to `controlSize` (32) pixels under the component's
   theme: a strip is as high on a page with another root font size as where
   its author placed a box under it. A component that inherits its style
   takes the page's size.
5. A strip of controls runs edge to edge inside its frame. The transport
   presenter has no inset and no gap by default: the play button meets the
   frame and the track, and the clock is a cell with its own inline inset
   (`--wm-transport-time-padding`). `--wm-transport-surface-padding`,
   `--wm-component-padding`, `--wm-transport-gap`, `--wm-control-gap` and the
   legacy aliases still set an inset or a gap for an application that wants
   one. `<score-player>`, `<audio-player>` and the React `PlayerControls`
   follow; the audio player is one control high unless `--wap-height` asks
   for more, and the React controls take the shared control size.
6. An editor that shows a component as it will be exported draws the same
   frame, and lets its author bring boxes together: Studio's interface view
   snaps a dragged or resized box to the edges of the boxes beside it.

**Alternatives considered:** keeping the transport and hiding it with an
option leaves every exported component carrying a control most do not use,
and two transports wherever a player is placed. A new neutral transport
Element in the Bridge would be a second way to conduct a Session beside the
source-free player DEC-063 already defines, with its own tag, reference page
and policy entries. Letting a source-free player conduct whenever it borrows
a Session would change what a `player` box without an asset shows (DEC-082).
Keeping the gutter as an option keeps a gap no author asked for as the
default.

**Consequences:** a project saved before this decision that relied on the
frame's transport shows no play button until its author places one; Studio
adds a `playbar` to its templates and tutorials that need one. Exported
components are as large as their contents: a page that relied on the 320 px
least width sets a width itself. Application CSS that positioned a
transport's children by the old inset or gap sets the tokens above. The
change lands before `0.4.0` is published, so no published release carries
the earlier frame.

**Owner:** [Visual design](design/VISUAL-DESIGN.md) for strips and frames;
the [Bridge reference](../doc/src/content/docs/bridge/api/index.mdx) for
`mountComponent`, `COMPONENT_FRAME` and the `playbar` component; the
[`<score-player>` reference](../doc/src/content/docs/score/element/play/score-player.mdx)
for `session="conduct"`.

**Verification:** unit tests for the frame's measures and a mounted
component's stage, for boxes placed edge to edge, for a `playbar` box that
plays and pauses a Session with nothing timed on it, for `session="conduct"`
beside a waiting player, and for the transport's default inset and gap in UI
Kit, Score, Audio and React; then the owner's manual acceptance of the
rendered strips and of components in the runner.

## DEC-099 — A component shows all of itself in its box; only a declared scrolling surface scrolls, and a seek handle is muted

**Date / status:** 2026-12-01; accepted by the repository owner during manual
acceptance of the `0.4.0` candidate, with the instruction to fix it in the
packages and not in one application's styles. It refines the scrolling rule
of DEC-059, the box fit of DEC-080 and DEC-094, and the strips of DEC-098.

**Problem:** once strips ran edge to edge (DEC-098), a transport at its start
showed the ink seek handle against the ink play button as one black block.
And a component in a box could hide part of itself: a keyboard held each key
to a least width and scrolled sideways, the control rows of the signal
inspectors, the recorder, the playlist and the desk scrolled sideways without
a scrollbar, so that half an oscilloscope's controls were never seen at its
natural width, and a box resized below a component's least size cut it off.
A reader could not tell that anything was missing.

**Decision:**

1. A component shows all of itself in whatever box it is given. Nothing in
   it is reached by scrolling and nothing is cut off or drawn over another
   part. Its parts adapt inside it: keys and cells share the width, strips
   narrow, a row of controls too narrow for one row takes another.
2. The exception is declared, not incidental: a surface whose music is
   longer or wider than itself — notation, a piano roll, lanes of analysis
   over a score, a recording zoomed into — scrolls inside its own frame, as
   Scrolling surfaces in Visual design describes. A component of that kind
   says so in its manifest (`scrolls`). An application may still choose a
   least key or cell width for the keyboard (`--wm-note-key-min-width`,
   `--wm-note-cell-min-width`), which is then its own declaration; the
   default is none.
3. A host that gives a component a box applies Kernel's
   `fitElementHeight` with `contain`, as Bridge's `fitComponentElement`
   does: the part that draws follows the box (DEC-094), and a component that
   cannot be laid out as small as the box — its drawing is at its least
   height, it declares no fit and is taller, or what it holds is wider — is
   laid out as large as it needs, in the box's proportions, and scaled down
   to the box. A fit that names no part to measure accounts for the frame
   and tools the Element draws round the height it is given.
4. A seek handle is muted, not ink (`--wm-transport-thumb` falls back to
   `--wm-foreground-muted`), and the score player's volume handle follows
   it. A play button is the only ink fill in a transport at rest.

**Alternatives considered:** keeping sideways scrolling with a visible cue
needs a scrollbar or a fade the visual language excludes, and still hides
controls by default. Refusing a box smaller than a component's least size
moves the problem to the host, where a saved size could no longer be shown
and neighbours would be overlapped. Scaling every component instead of
adapting its parts makes text and targets small in boxes the parts could
have filled; scaling is the last step, after the parts have adapted. An
outline round the handle keeps two inks side by side.

**Consequences:** a keyboard shows its whole range at any width, with
narrower keys on a narrow host; an application that wants the earlier
behaviour sets `--wm-note-key-min-width: 2.25rem`. Control rows that
scrolled now wrap, so a narrow inspector, recorder, playlist or desk is
taller than before: the oscilloscope at its natural width shows two rows of
controls. Application CSS that relied on `flex-wrap: nowrap` in those rows,
or on a hairline drawn as the `border-left` of `.wui-analysis-row > * + *`,
follows the new rules. A theme that sets `--wm-foreground-muted` now colours
the seek handle; `--wm-transport-thumb` sets it alone. The change lands
before `0.4.0` is published.

**Owner:** [Visual design](design/VISUAL-DESIGN.md) for the rule and the
handle; the [Kernel API](../doc/src/content/docs/kernel/api/index.mdx) for
`fitElementHeight`; the [Bridge reference](../doc/src/content/docs/bridge/api/index.mdx)
for `fitComponentElement` and the manifest's `scrolls`; the presenter pages
for their tokens.

**Verification:** unit tests for the scale a fit writes and gives back, with
and without a declared fit; style tests that the keyboard, the control rows
and the desk declare no scrolling overflow; a manifest test of which
components declare `scrolls`; then a measurement in a browser of every
official component at its natural size and in small boxes, kept in the
private acceptance runner, and the owner's manual acceptance.

## DEC-100 — A parameter is a first-class endpoint; every module publishes one surface, and controls, bindings and code reach it the same way

**Date / status:** 2026-12-02; accepted by the repository owner as one of the
two development goals of `0.5.0` (the other, a foundation for style control,
is not decided here). It builds on DEC-063's parameter handles, DEC-073,
DEC-075, DEC-076, DEC-081, DEC-085, DEC-095 and DEC-097.

**Problem:** a person building a synthesizer could see its parameters in an
inspector and could not put them on controls. The editor state listed an
inlet only for a parameter that takes modulation, so six of the reference
synth's seven parameters could not be cabled although the runtime sets any
parameter from a message. A dial sent its own 0–127 and knew nothing of its
target's range, unit or scale, and did not move when a preset changed the
parameter. Official components in a graph offered no parameters; a component
made of modules could not publish any; switches and enumerations were options
that only an edit of the project changed; a mapping listened to MIDI and keys
only and was applied by the editor, so an exported component ignored it; and
an author's own DSP reached a graph only as a plugin a host supplied in code.

**Decision:**

1. **One contract.** Every module offers ports by family and one
   `ParamSurface`. Controls, bindings, presets, automation and export read
   only those and do not branch on a module's kind.
2. **Every parameter has an inlet.** A message sets any parameter; a control
   signal is summed only into one that takes modulation. The editor state
   says which of the two an inlet accepts.
3. **A control of a parameter is a view of it.** `ParameterControl` shows one
   parameter of a module beside it with that parameter's range, unit, scale
   and label, writes it, follows writes made elsewhere and holds no value.
4. **A component publishes its parameters.** A component made of modules
   names them with `PublishedParameter`; an official component names its
   Element's own surface in its manifest. An attribute becomes a live
   parameter only where the manifest marks it; every other setting stays a
   setting of DEC-085.
5. **Enumerations and switches are parameters** with a numeric value and a
   declared type. Lists, text and files stay options and assets.
6. **Bindings are project data the runtime applies.** A source — a device, a
   module's output, another parameter or an expression — drives a parameter
   through a range and a curve, in an editor and in an exported component
   alike. `mappings` stays valid as the device bindings.
7. **Authored code has three levels:** an expression in a binding, a script
   with declared parameters and timed output, and a processor restored from a
   definition in its options and worklet text in a project asset.
8. **Other people's code.** An editor opens another person's file only when
   its owner made it public, and then asks for no further consent to run the
   code it carries.
9. **Plugins.** The packages promise a component written as a Web Audio
   Module. VST3 and Audio Unit come later and outside the packages.
10. **Editors draw it.** Which inlets a box shows, making controls for a
    selection of parameters, a binding matrix, a publish switch and code
    editors belong to an editor application, under DEC-095.

**Alternatives considered:** a binding record for every knob, which stores a
second value and needs a cord back to follow a preset; a `scale` module
between each dial and its parameter, which is what `0.4.0` required and what
this replaces; publishing every inner parameter of a component, which makes
its implementation its interface; a second value type for enumerations, which
presets, automation and bindings would each have to learn; worklet text in a
module's options, which a project's string limit refuses; a consent prompt
for code in every opened file, which the owner replaced with the rule that
only public files open; compiling components to native plugins from the
packages, which a Web Audio graph does not allow.

**Consequences:** Kernel `/module` gains parameter inlets for every
parameter, `ProjectEditorPort.accepts`, `ParameterControl` and later
`PublishedParameter`, parameter types and `bindings`; Kernel `/message` and
`/processor` gain script parameters, timed script output and a processor
restored from a project; Bridge `/component` gains manifest `params`, a
component's own `params` and the Web Audio Module form. All of it is additive
to the published `0.4.0`; a project that carries `bindings` is not readable
by `0.4.0`. Studio gains the editing surfaces of rule 10. Delivery is in
twelve rounds on `parameter-framework` (STATUS PARAM-01).

**Owner:** [Parameters](design/PARAMETERS.md) for the contract, the
development sequence and the acceptance scenarios;
[Package forms](design/PACKAGE-FORMS.md) for the form of each new member.

**Verification:** Kernel tests that construct each class in code and through
a project; Bridge tests of a mounted and an exported component; Studio's own
checks; runner checks for what is seen and heard; then the release gates.

## DEC-101 — Every display part is declared; a style is tokens, rules and skins; and Visual design is the default theme

**Date / status:** 2026-12-02; accepted by the repository owner as one of the
two development goals of `0.5.0`, beside the parameter framework developed on
`parameter-framework`. The owner asked that every component and control be
styled from the bottom up — a theme for the whole, one box's own style over
it, and code under both — so that an author can give a synthesizer, an effect
or a plugin a look of its own with their own materials; that the packages
open the interfaces and ship no materials; and that an editor draw them. It
extends DEC-085, DEC-088 and DEC-090, refines DEC-059 and DEC-094, and keeps
DEC-095, DEC-097, DEC-098 and DEC-099.

**Problem:** DEC-088 gave every colour a shared role and a component a
theme, and stopped there. A theme is nineteen roles, twelve of them colours.
A box takes `--wm-` custom properties and nothing else, so a border, a
shadow, a gradient or the look of one state cannot be set. Which properties
a box has is not declared anywhere: an editor reads the stylesheets a
presenter installed, so what it lists follows how each presenter happens to
be written, and a knob, painted through SVG attributes, lists nothing. A
value may not load anything (DEC-085), so no image or font reaches a
component. The drawing of a control is constants in code. And Visual design
(DEC-059) was written as the rule for every visible UI, which read as a rule
for what authors make as well.

**Decision:**

1. **Every display part is declared.** Each presenter and each Element has a
   style contract, as data: its parts, their states, the tokens each reads
   with its fallback chain, the presenters it is made of, and for an Element
   the attributes that are style. A part's name is `<presenter>-<role>`,
   which no other presenter uses, beside the short token the node has always
   carried. Tests hold the rendered DOM to it: every painted node is a
   declared part or inside one, and every token read is declared. Hosts and
   editors read the contract and no longer read stylesheets.
2. **A style has three depths.** Tokens set a value wherever it is read;
   rules set declared properties of one part in one state; skins replace how
   a control is drawn. Code is a view of the same data: rules as CSS text, a
   skin as JSON.
3. **Tokens reach more than colour.** The shared roles gain line, shape,
   depth, fill, type, space and motion. Each new role falls back to the
   value in effect in `0.4.0`.
4. **Rules name a part and a state of the contract** and take properties
   from a declared vocabulary. The Bridge leaves out an unknown part, state
   or property and a value that loads. A rule compiles to one `[part~="…"]`
   selector of zero specificity for the part's own name, adopted in the root
   that holds the part, so one form serves light-DOM and shadow-DOM Elements
   and needs no ancestor to scope it.
5. **The order is fixed and a page still wins.** The presenter's stylesheet,
   the frame, the app's theme, the component's theme, the box's own; within
   one source a rule with a state after one without. A page's own selector
   wins over all of it (DEC-088 rule 5). `styling: 'inherit'` (DEC-090) sets
   aside rules and skins with the tokens.
6. **A skin replaces the drawing and nothing else.** The presenter keeps its
   root, name, value, gestures, keyboard and focus ring, and gives the skin a
   frame to paint. A skin in a project is layers of data — an image, a film
   strip, a rotation, a slide, a fill, a shape, text — driven by the
   control's value; a developer may write one in code. Controls with one
   value or one switch take skins in this delivery. A skin fits its box
   (DEC-099).
7. **A style loads only what the project declares.** An image or a font is a
   project asset, named by its ID; the Bridge resolves it and writes the
   address. This replaces "a value loads nothing" of DEC-085 for declared
   image and font assets and for nothing else.
8. **The packages ship no materials.** No skin, texture or font is built in.
   The default theme is the only look the packages carry.
9. **Visual design is the default theme and the rule for our own surfaces.**
   It governs what the packages draw while nothing is set, the documentation
   site and an editor's own interface. It does not bind a style an author
   gives a component or an app. Fitting the box (DEC-099) and keeping
   keyboard, focus and state feedback hold under any style.
10. **Every presenter's stylesheet has zero specificity and holds its
    static declarations,** as rule 5 needs: a rule that follows it wins
    whatever its selector was, and an inline declaration cannot be
    overridden. A property a presenter writes from its data is declared on
    the part as driven. The knob and the fader therefore keep static
    declarations in their stylesheets, and a host that mounts either with
    `stylesheet: false` installs the exported stylesheet.
11. **Editors draw it.** A theme panel, a list of parts and states, a skin
    editor, an asset list and a code view belong to an editor application
    (DEC-095). A rule names a part of a contract, not an editor's object
    name (DEC-097).

**Alternatives considered:** more tokens alone, which still cannot give one
state of one part a border or replace a drawing; `::part()` rules written
from outside, which do not pass through a nested shadow root and cannot name
a state the part does not export; cascade layers, which lose to the
presenters' unlayered stylesheets; arbitrary CSS text in a project, which
needs a sanitizer in the packages and makes a selector for private nodes a
contract; skins as code in a project, which runs an author's code in the
page of whoever opens the file; built-in skeuomorphic controls, which make
one taste part of the packages and add materials to every install; and
letting Visual design bind authors' themes, which is the limit the owner
asked to remove.

**Consequences:** the UI Kit's root entry gains the contract types, the
style vocabulary, every presenter's contract and layered skins, beside
`THEME_TOKENS`; skinnable
presenters gain a `skin` option; `THEME_TOKENS` and `ThemeTokenKind` grow.
Score and Audio Elements gain a static `styleContract`, and canvas surfaces
read paint roles and no literal colours. Kernel's `ProjectLayout` gains
`rules`, `skins` and `fonts` as plain data. Bridge `/component` validates,
compiles and applies them, resolves style assets and carries them in
exported components; a box's config reserves `rules` and `skin` beside
`attributes`, `style` and `styling`. A project that holds the new layout
keys is refused by `0.4.0`. Five changes are not additive: the wider
`ThemeTokenKind`; a knob or fader mounted with `stylesheet: false`; every
kit stylesheet at zero specificity, so a rule of a host or an Element that
lost to the kit's on specificity now applies, and a presenter that holds
another installs its stylesheet after it; and `part` attributes that carry
the unique name beside the short one, so a selector matches a token
(`[part~="…"]`, `::part()`) and not the whole attribute; and a token's value
that holds a backslash is no longer written, since an escape can spell the
name of a function that loads.
Studio's stylesheet reading is removed for the contract. A painter port for
canvas surfaces, CSS text accepted by the packages, a theme as its own file
and the packages' attribute catalog are left for later.

**Refinement (2026-12-24):** under
[DEC-219](#dec-219--a-projects-fonts-have-names-of-their-own-on-a-page) a
project's fonts have names of their own on a page, instead of faces that
components share. Under
[DEC-222](#dec-222--the-focus-has-one-outline-which-a-page-colours-or-replaces)
the focus has one outline, which `--wm-focus` colours and `--wm-focus-ring`
replaces.

**Owner:** [Styling](design/STYLING.md) for the contract, the development
sequence and the acceptance scenarios; [Visual design](design/VISUAL-DESIGN.md)
for the default theme; the [UI contracts](../packages/ui/README.md#6-styling-model)
for the token chain.

**Verification:** UI Kit tests that hold each presenter to its contract and
each new role to its `0.4.0` fallback; Score and Audio tests of each
Element's contract; Kernel tests of the schema; Bridge tests of validation,
order, inheritance, skins, assets and exported components; Studio's own
checks; runner checks for what is seen; then the release gates.

## DEC-102 — A component's presentation may hold text and media that play nothing

**Date / status:** 2026-12-03; accepted by the repository owner, who asked
that an author be able to add text, backgrounds, pictures, animated pictures
and other media of their own to a component to design it, and agreed to text
and media boxes of their own in a component. It extends DEC-101 and refines
DEC-092 and DEC-098; it keeps DEC-097.

**Problem:** DEC-101 lets an author style what a component shows: a rule
gives its frame a background, a skin draws a control from a picture. But
what a presentation holds is only the boxes of its modules. A title, a
caption or a picture had to be a control dressed as one — a message box
with its border taken off, a button drawn by a skin — which still takes the
focus, has a role and answers a press. DEC-092 gives text and images to an
app's page, not to a component.

**Decision:**

1. **A presentation may hold decorations.** A decoration is a text, a
   picture — still or animated — or a video, placed beside the boxes in the
   presentation's own coordinates, at a size its author gives it. It plays
   nothing: it is no module, has no ports, no parameters and no place in a
   graph, and it is not a control — it takes no focus and has no role.
2. **They are kept in the project.** `layout.decorations` is a list. Kernel
   keeps each item as plain data under the project's limits; Bridge
   `/component` reads it as untrusted input and shows only an item with a
   well-formed ID, a known kind, a place, a size, and the text or the
   asset's name its kind needs.
3. **Media are project assets.** A picture or a video is named by its
   asset's ID and resolved as a style's pictures are (DEC-101): only a
   declared image for a picture, only a declared video (MP4, or WebM by its
   media type) for a video. The packages ship none.
4. **A video is silent.** It is muted, loops, plays inline without
   controls, and does not start by itself where reduced motion is asked
   for. A component's sound comes from its graph alone.
5. **They are parts.** `component-text`, `component-picture` and
   `component-video` are parts of the frame's contract: a theme's rule
   styles every one, and a decoration's own `rules` that one alone.
6. **They are content, not style.** A component that inherits its style
   (DEC-090) still shows them, without their rules. `restyle` shows a
   changed list in place.
7. **A page a host lays out has its own.** With `place` (DEC-092) no
   decoration is drawn: the app's page holds text and pictures. A nested
   component's are not drawn in the component that holds it.
8. **Accessibility.** A picture or a video with `alt` is named by it;
   without, it is hidden from assistive technology. A text is read as text.

**Alternatives considered:** New official components (`label`, `picture`)
placed as modules: they would be modules that do nothing, with a plugin, a
record and a box in a graph, which DEC-097's test — useful to a developer
writing code — does not pass. Letting a component hold an app's page tree:
a component is laid out by coordinates and an app by flow, and one model in
both would undo DEC-092. Styled controls alone: they remain controls.

**Consequences:** Additive. A project of `0.4.0` has no decorations. A
project that carries them is refused by `0.4.0`, as one with rules is.
`StyleAssetKind` gains `video`. The frame of a component now reaches round
its decorations as round its boxes. An editor draws the tools that add and
place them; Studio lists and edits them and draws them when the component
runs.

**Owner:** [Styling](design/STYLING.md#text-and-media-in-a-presentation) for
the contract; the [Bridge API](../doc/src/content/docs/bridge/api/index.mdx) for
the functions.

**Verification:** Kernel tests of the schema; Bridge tests of what is read,
drawn, styled, changed in place and exported; runner checks for what is
seen.

## Recording the next decision

Add an identifier, date, status, problem, chosen contract, considered alternatives, consequences, owning document, and verification implications. A proposed choice does not change a public API. If a choice supersedes this register, retain its old identifier and point to the replacement; do not rewrite historical evidence as though the new choice always existed.

Open the entry with `**Date / status:**` and the day as YYYY-MM-DD. What
happens to it later is a dated paragraph before its owner line — a refinement,
or `**Delivered (YYYY-MM-DD):**` when it is built — and the older wording stays.

File each new identifier under one topic in `DECISION_TOPICS` in
[scripts/docs-catalog.mjs](../scripts/docs-catalog.mjs), then run
`npm run docs:sync`; both fail while a decision is unfiled or gives no date.
Keep verification totals and browser observations in a dated
[audit](audits/README.md) and link it from the entry, so the register states
the choice and its reason.

## DEC-103 — A placed component is shaped to the design it is placed in: a rule may take a part out, a canvas is painted from tokens, and a stage may be sized

**Date / status:** 2026-12-03; accepted by the repository owner, who built a
synthesizer from a `dsp` object and the official components, found that a
scope placed in it kept its readout, its faders and its own plot colours,
and asked that every component be controllable down to its parts so that it
fits the component it is placed in — to hide what a design does not want,
and to draw its display area in the design's own style. The owner also
asked for the faults that build turned up to be fixed. It extends DEC-101
and DEC-102 and refines DEC-098; it keeps DEC-097 and DEC-099.

**Problem:** DEC-101 names every part and lets a rule paint it, but leaves
`display` out of the vocabulary with everything else that changes what a
part is, so a part can be recoloured and never removed. A plot is a canvas:
a rule reaches its box and nothing it paints, and the oscilloscope read its
two inks once, from its root and its readout. DEC-098 makes a stage exactly
as large as what it holds, from the box furthest up and left, and scrolls it
past 640 pixels: a background drawn for a panel moves when a box does, and a
large panel scrolls inside its own frame. A layered skin has no layer that
grows with the value as the kit's own knob arc does. A dial shows a value
and no name. A box's rule is kept in its module's config, so setting one
rebuilt the whole graph. And a decoration written with an ID a reader
leaves out was kept and never drawn.

**Decision:**

1. **A rule may take any part out.** `display` joins the style vocabulary
   with one value, `none`, for every kind of part; `StyleProperty.values`
   says so as data. It is the one declaration a host writes `!important`,
   since a part that lays itself out must still go. A rule still cannot
   change what a part is or where it sits.
2. **A canvas is painted from tokens its contract declares.** Each is given
   to a property of the canvas and read back resolved, a colour that paints
   nothing leaves its lines or numbers out, and a change repaints. The
   oscilloscope declares its trace, the trace's width, its grid, its axis
   numbers and its cursor beside its plot background, and the spectrum
   analyzer the same with its held peaks. The meters, the waveform views and
   the piano roll already took every colour from tokens of their own.
3. **A presentation may size its stage.** `layout.stage` is a width and a
   height. The stage is then that size with its corner at the
   presentation's origin; it does not scroll and shows nothing outside it.
   Without one DEC-098 stands as it was.
4. **A layered skin may draw an arc** that grows with the value.
5. **A dial may show its name.** A box's `caption` is drawn under the dial
   as the part `dial-caption`; none is shown unasked.
6. **How a box looks changes without a rebuild.** Kernel's
   `updateModuleLook` changes keys of a module's saved config that only its
   host reads. The module is not told, so a key it reads is still `restore`'s.
7. **Writing says what reading leaves out.** `withComponentDecoration`
   refuses a decoration that would not be shown, with the reason.

**Alternatives considered:** Attributes on each Element to hide its parts
(`controls="off"`): one more setting for every part of every Element, where
a rule already names them all. A `hidden` list in a box's config: a second
vocabulary beside rules for the same parts. Letting a rule set any `display`
value: it would change how a presenter lays itself out, which the contract
does not describe. A painter port, so an author's code draws the plot:
still wanted and still open (STATUS STYLE-01); tokens cover what a design
most often changes without running anyone's code. A stage sized by padding
on the frame: it moves with the box furthest up and left.

**Consequences:** Additive. A project with `layout.stage` is refused by
`0.4.0`, as one with rules is; `caption` and a `display` rule are ignored
by it. `STYLE_PROPERTIES` gains a group, `show`, listed last.
`SKIN_LAYER_KINDS` gains `arc`. The oscilloscope's grid is now a colour of
its own at a quarter of the muted ink rather than the muted ink drawn at a
quarter strength, which looks the same. An editor may show a presentation's
frame, stage and decorations while it is edited; Studio does.

**What an audit of the official components added (same day):** every one
of the thirty was mounted in a sized box in a browser and checked for the
same faults. All of what each shows is a declared part, with one exception
that was fixed: a component drawn by the Element that holds it (`part`, by
its rack) now takes that Element's contract as well as its own. Three
faults of the height fit (DEC-094, DEC-099) were found and fixed in Kernel:
it follows the rows round a drawing, so one a rule takes out gives its room
to the drawing; it no longer takes an Element's own inline height off each
time it measures, which left a sheet of music as high as the whole piece
and scaled to a sliver; and an Element found larger than its box is scaled
only if it still is a quarter of a second later. The level and transient
analyzers declare a fit, so their plot follows a box. A live waveform is
painted in its canvas's own colour, where a browser painted black for
`currentColor`. Components that are a strip or a table of their own height
— transports, the mixer and the rack, the panel, the keyboard and analysis
views of a score — keep that height in a taller box, as DEC-099 has it.

## DEC-104 — A control shows what moves its parameter, an envelope is one curve that is dragged, and an LFO may run free of the Session

**Date / status:** 2026-12-03; accepted by the repository owner, who asked
whether the joined parameter and style frameworks could carry an instrument
of a commercial plugin's kind, had one built to find out, and chose from what
that build still lacked: no pages, and the display of modulation and curves
that are drawn. It extends DEC-100, DEC-101 and DEC-102; it keeps DEC-097.

**Problem:** DEC-100 lets a control signal move a parameter and reports how
far it can (`modulationRange`), but a control of that parameter shows its
base value alone: a dial under an LFO stands still. The sum of a parameter's
base and its modulation exists only as audio, which `effectiveReadback`
calls unavailable. An envelope is four parameters and so four dials, where
an instrument shows one curve. A layered skin (DEC-102) is drawn from one
number. And the `lfo` module is placed on the Session axis, so in an
instrument that is played and is on no timeline it never moves.

**Decision:**

1. **A parameter's modulated value can be listened to.** `ParamHandle.meter()`
   returns a `ParamMeter` while a control signal is connected: `read()` is
   the last sample of the parameter's own bus — base and every modulation,
   summed — and `release()` ends it. It is a sample for display, not a model:
   nothing schedules from it, and it reads nothing while the context is not
   running. `effectiveReadback` stays as it was.
2. **A control's module may say where its value is now.** `ModuleControl`
   gains an optional `live()`. `ParameterControl` adds `modulation` to its
   snapshot — the lowest and highest value the connected signals can carry
   the parameter to, inside the control's range — and answers `live()` from a
   meter it makes when first asked and releases with its target.
3. **A knob and a fader draw both.** `RangeState.modulation` and
   `RangeBinding.live()` are structural, like the rest of the binding. A dial
   or slider that is given a `modulation` draws its reach (`knob-modulation`,
   `fader-modulation`) and, where `live()` answers, a mark at the value now
   (`knob-modulated`, `fader-modulated`), each a declared part with tokens.
   It asks once a frame only while there is a modulation to follow.
4. **A skin's layer may follow the modulation.** A layer's `follows` is
   `'value'` (the default), `'modulated'` — drawn at the value now — or, for
   an `arc`, `'modulation'`: the part of the arc the modulation can reach.
5. **An envelope is a control of four parameters.** `ParameterEnvelope`
   (`webmusic.parameter-envelope`) follows the attack, decay, sustain and
   release parameters of a module beside it, named by ID. Like
   `ParameterControl` it holds no value: each range, unit and scale is its
   parameter's, a write goes to the parameter, and a write made elsewhere is
   shown. A component shows it with the UI Kit's envelope presenter, as the
   control kind `envelope`. Each time is drawn where its parameter's range
   and scale place it — a logarithmic time by its ratio, as a dial of it
   turns — through `place`, `valueAt` and `format` on the presenter's
   binding; without them the presenter draws seconds as it did.
6. **An LFO may run free.** `SessionLFO` takes `run: 'free'`: one looping
   source on the context's own clock from when it is made, untouched by the
   Session's transport, rate, seeks and loops. The `webmusic.lfo` module
   takes the same key. `'session'` stays the default.
7. **A modulation's depth is controlled where its parameter is.** A mapping
   may be connected under an `id`, and a project gives its modulation
   record's; `ParamHandle.modulations` lists a parameter's mappings.
   `ModulationDepth` (`webmusic.modulation-depth`) is a control of one
   mapping's depth, found through the parameter it carries: a dial, a slider
   or a number over the parameter's span either way, or a `span` of its own.
   Like the other two it holds no value; the depth is saved once, in the
   modulation record. `ModuleProjectRuntime.updateModulationDepth` is the
   same write for an editor, with nothing rebuilt.
8. **An LFO's waveform is a parameter.** `SessionLFO` and `webmusic.lfo`
   publish `waveform`, an `enum`, beside `frequency` and `phase`, so a menu
   chooses it; `frequency` is declared logarithmic, so a dial of it turns by
   ratio.
9. **An envelope's handles can be taken hold of at any size.** A handle is
   ten pixels across on screen whatever the plot's height; a press near a
   handle takes it; a press on the held level moves that level alone; and an
   editor that fills its box brings no frame of its own and keeps room
   inside its plot for the handles at its edges.

**Alternatives considered:** Computing the modulated value from the
modulators' own settings: right for one LFO of a known shape, wrong for any
authored or audio-rate signal, and a second model beside the audio. A
worklet that posts the value: a thread hop for a number an analyser already
holds. Reporting the meter through `effectiveReadback`: that field promises
a value something may act on. A curve editor of free points driving an
authored processor: it needs a message path into a processor that the graph
does not have, and is left open (STATUS PARAM-01). Pages of controls in one
component: declined by the owner. Starting the Session when a component
runs, so a Session LFO moves: it would move every score and recording placed
with it.

**Consequences:** Additive. A project with a `webmusic.parameter-envelope`
module is refused by `0.4.0`; `run` on an LFO is ignored by it, which then
runs on the Session. The `knob` and `fader` contracts gain two parts and four
tokens each; a control with no modulation draws neither. A free LFO is not
on the Session axis, so a render of the timeline does not reproduce its
phase: it is for an instrument that is played, and says so. Modulation an
authored processor makes inside itself is not a control signal, is not
known to the parameter, and is not shown.

**What the owner's first sitting added (same day):** points 7 to 9. The
instrument first built for this decision kept an oscillator inside its
processor, turned by its own dials, and showed a second one cabled from
outside: the marks on its dials were true to the cord and not to what was
heard, and no dial changed how far the cord reached. Its envelope curves
stood in boxes a third as high as the presenter's own plot, where a handle
drawn as a share of the plot's height was four pixels across and the
handles at the plot's edges were cut by the box. The instrument now has one
oscillator, the cabled one, with a dial for its rate, a menu for its
waveform and a depth for each parameter it moves. `ParamMapping.id`,
`ParamHandle.modulations` and `SessionLFO.shapeParam` are additions; an
envelope presenter mounted without `fill` looks as it did except that its
handles keep their size in a plot of another height.

**What the owner's second sitting added (same day):** three things, each
asked for by name.

10. **An LFO may run with a note.** `run: 'note'` is a free oscillator that
    is still until its `gate` is opened, starts from its `phase` each time,
    and is still again when the gate closes; its output comes up and goes
    over a few hundredths of a second, so what it moves does not jump. The
    `webmusic.lfo` module then has a note input, `notes`, and runs from the
    first note held to the last one let go.
11. **A depth is set by a drag on the control of what is modulated.** A
    mapping may say its `source`, and a project gives the source module's
    ID. One source at a time may be chosen in a context
    (`modulationEditOf`); `ModulationEdit` (`webmusic.modulation-edit`) is
    the switch that chooses one. While a source is chosen, a
    `ParameterControl` of a parameter it modulates says so in its snapshot
    (`modulation.depth`, `modulation.editing`) and takes `depth` as a
    message; a dial or a slider then reads a drag as moving the end of the
    reach and calls its binding's `setDepth`, leaving the value where it is.
    The choice is a mode of the interface and is not saved.
12. **The held level has a handle of its own.** The envelope presenter draws
    a fourth handle at the end of the held line, where release begins; it
    moves up and down alone. The handle of decay still moves both.

A drag sets the depth by where the end of the reach is on the control, so on
a logarithmic control the same drag is more hertz higher up, as it is for
the value. A parameter the chosen source does not modulate keeps its control
as it was: a drag makes no modulation where there is none.

## DEC-105 — What a player draws is a control: a curve of points, two parameters as a point on a pad, and a table position as its wave

**Date / status:** 2026-12-03; built at the repository owner's request — to
enrich the UI Kit's interactions with what a synthesizer of the Serum kind
draws beside its dials, an envelope and an LFO shape and a wave display, to
say what else of that kind belongs there, and to put them on the instrument
built for DEC-103 and DEC-104. Which three, and their contracts, are the
implementer's choice and stand until the owner changes them. It extends
DEC-100 and DEC-104; it keeps DEC-095, DEC-097 and DEC-101.

**Problem:** DEC-104 made an envelope one curve and showed what moves a
parameter on its dial, and left three things an instrument of that kind
still shows as rows of dials or not at all. A shape that is drawn by hand —
the cycle of an LFO — had no data, no control and nowhere to go: DEC-104
left it open for want of a message path. Two parameters that are worked
together, a filter's cutoff and resonance or two table positions, were two
dials. And a position in a table of waves was a number, where an instrument
shows the wave it stands for.

**Decision:**

1. **A drawn thing a player works is a control, and so the packages'.**
   DEC-095 keeps editors out of the packages by one test: what an exported
   component needs while it runs is theirs. A curve the person playing the
   instrument redraws passes it, as the envelope curve of DEC-104 does. A
   tool that is used only while a component is being built does not, and
   none is added.
2. **A curve is data.** Kernel `/module` has `CurvePoint` — a place on the
   unit square and a `bend` from −1 to 1 for the segment that leaves it —
   with `normalizeCurve`, `curveValueAt`, `sampleCurve`, `curveToList` and
   `curveFromList`. A curve has its first point at 0 and its last at 1, at
   most 64 points, and two points at one place are a step. As a message it
   is a list of `x y bend` for each point.
3. **`Curve` holds one.** Kernel `/message` has the module `webmusic.curve`,
   a value with a control like the others there: a list at its input is
   stored and sent on, `set` stores it silently, a bang sends it, and
   `point`, `bend`, `add` and `remove` change one point. What takes the list
   says what the curve is of.
4. **An LFO plays a drawn cycle.** `SessionLFO` takes the waveform `custom`
   and a `shape`; `setShape` gives another, and an oscillator that runs free
   keeps its phase through it, so a shape is heard as it is drawn. The
   `webmusic.lfo` module has a message input `shape`: a curve that arrives is
   kept, saved with the module, and played from then on — drawing one is
   choosing it; `set` before the list keeps it without choosing it.
5. **A pad is a control of two parameters.** `ParameterPad`
   (`webmusic.parameter-pad`) follows two parameters of a module beside it,
   the first along and the second up. Like `ParameterControl` it holds no
   value. It may say that the two are a filter's cutoff and resonance —
   `response`, or `type`, a third parameter that chooses among `responses` —
   so that a presenter draws that filter's response under the point. It
   reports the reach of each direction's modulation and the two values now.
6. **A wavetable is a control of a table position.** `ParameterWavetable`
   (`webmusic.parameter-wavetable`) follows the position's parameter and,
   optionally, one that chooses among several tables. The tables are its own
   options — frames of one cycle each — because what the module it points at
   plays is that module's business. It holds no value, reports the reach of
   the position's modulation and the position now.
7. **Each has a presenter and a control kind.** UI Kit `/controls` gains
   `mountCurve`, `mountPad` and `mountWavetable`, over structural bindings
   like the rest, each with a style contract. The Bridge shows the three
   modules as the control kinds `curve`, `pad` and `wavetable`, and draws a
   pad's response with `padResponseTrace`: a picture of a second-order
   filter of that kind, not a measurement of the module behind the pad.

**Alternatives considered:** Leaving a drawn LFO shape until an authored
processor can take messages: the oscillator the packages already have plays
one buffer a cycle, which a curve fills, so the shape needs no processor.
Drawing the tables from the processor's own memory: a control would then
reach into another module's audio thread; the author who writes the tables
writes them twice instead, and the two may disagree, which the control's
reference says. A filter display that measures the filter: Kernel has no
response for an authored processor. An XY pad as two controls laid over each
other: one drag would be two undo steps and two messages. A grid and snap
kept in the curve module: they are how a presenter helps a hand, not data.

**Consequences:** Additive. A project with `webmusic.curve`,
`webmusic.parameter-pad` or `webmusic.parameter-wavetable` is refused by
`0.4.0`, and so is an LFO whose waveform is `custom`. `webmusic.lfo` gains
one inlet; its `waveform` parameter counts five choices where it counted
four. The `controls` stylesheet grows by the three presenters. The cursor a
curve presenter can draw where its cycle is has no source yet: an LFO does
not report its phase to a control. A table drawn by hand into an authored
processor, a matrix of sources against targets and a range of two handles
are not here; STATUS PARAM-01 lists them.

**Owner:** [Parameters](design/PARAMETERS.md#what-is-drawn) for the
contract and the acceptance scenarios; the
[controls reference](../doc/src/content/docs/uikit/values.mdx)
for the presenters.

## DEC-106 — A modulation matrix is a control of depths, and a module may ask its project for one more modulation

**Date / status:** 2026-12-03; built at the repository owner's request — of
the candidates DEC-105 left, the matrix of modulation sources against
targets first. Its contract, that a depth of zero keeps its modulation, and
the capability a project lends are the implementer's choice and stand until
the owner changes them. It extends DEC-100, DEC-104 and DEC-105; it keeps
DEC-095, DEC-097 and DEC-101.

**Problem:** DEC-104 gave each modulation a depth dial and let a drag on a
parameter's own dial set it. Both set a modulation that is there. Which
source moves which parameter was decided where the graph is built — a cord
in an editor, a record in a project — so the person playing an exported
instrument could turn a modulation down and never route one. And an
instrument with two sources and five parameters shows ten dials, where an
instrument of that kind shows one grid.

**Decision:**

1. **A matrix is a control of depths and holds none.** `ModulationMatrix`
   (`webmusic.modulation-matrix`, Kernel `/module`) has a row for each
   source — a module that makes a control signal — and a column for each
   parameter of a module beside it. A cell is the depth of that source's
   first modulation of that parameter, in the parameter's unit, over a span
   either way that is the column's own: the one it was given, or the width
   of the range a control of the parameter shows. Like `ModulationDepth` it
   is a view: a write goes to the mapping, a depth set anywhere else is
   shown and sent on, and a project saves each depth once, in its
   modulation record. A column whose parameter is not there or takes no
   modulation, and a row whose module is not there, are disabled.
2. **A module may ask for one more modulation.** A context may lend
   `MODULATION_ROUTES`: `connect` takes a source's outlet, a parameter and
   a depth, and returns the mapping, borrowed. `ModuleProjectRuntime` lends
   it to every module of its project, and what is asked for is then the
   project's — a modulation record under an ID nothing has, connected at
   once with nothing rebuilt, saved and exported like one that was cabled.
   Asked about an end that is not there, it changes nothing. A matrix asks
   when a cell nothing is connected in is given a depth that is not zero.
   Without a lender such a cell stays empty.
3. **Zero keeps the modulation.** A depth of zero leaves its modulation
   connected, as a depth dial at zero does: a drag through zero is not two
   edits of the graph, and a cord an author drew is not taken away by the
   person playing. Whoever owns the project disconnects one.
4. **It has a presenter and a control kind.** UI Kit `/controls` gains
   `mountModulationMatrix`, over a structural binding like the rest, with
   the style contract `modmatrix`: names over the columns and before the
   rows, and in each cell a bar from its middle — to the right above zero,
   to the left below. The Bridge shows the module as the control kind
   `modmatrix`, draws each cell as its part of its column's span and reads
   it out in the parameter's unit.

**Alternatives considered:** Routing by the boolean `Matrix` that is there
and a row of depth dials: two controls for one decision, and a cell that is
on at no depth. Giving the matrix the modulations to own, saved in its
options: a project would then hold a modulation twice, and an editor's cord
and the matrix's cell could disagree. Letting the module connect the signal
itself, outside the project: what a person routed would not be saved.
Disconnecting at zero: see 3. A list of rows to which a person adds a
source and a target from menus, as some instruments have: it needs the
names of every source and parameter of a graph at run time, which a
component's author chooses and its player need not see; the grid of what
the author named is the smaller control, and the list can be built on the
same capability.

**Consequences:** Additive. A project with `webmusic.modulation-matrix` is
refused by `0.4.0`. A modulation a matrix made is in the project's
`modulations` like any other: an editor draws it as a cord and may delete
it, and a restore connects it. The capability makes one more thing a module
can do to its project; it is lent by the runtime alone, makes nothing but a
modulation record, and a host that wants none of it lends a context without
it. `ProjectRuntime.connectModulation` is unchanged. The `controls`
stylesheet grows by one presenter. A matrix does not show the level of a
source or where a parameter is now: a source does not report itself to a
control (STATUS PARAM-01).

**Owner:** [Parameters](design/PARAMETERS.md#a-matrix-of-modulation-depths)
for the contract and the acceptance scenarios; the
[controls reference](../doc/src/content/docs/uikit/values.mdx)
for the presenter.

## DEC-107 — Every layout of the note input is a box, and a pitch view and a chord analysis take notes

**Date / status:** 2026-12-03; built at the repository owner's request, after
a review of what the official components cover found two things a graph could
not reach. The names of the two boxes, the notes a pad grid starts with and
the rule between a source and notes are the implementer's choice and stand
until the owner changes them. It extends DEC-081, DEC-089 and DEC-098; it
keeps DEC-047, DEC-063 and DEC-097.

**Problem:** A manifest holds a box to what its size and ports need. `keys`
is held to the piano layout of `<score-note-input>`, so its grid and its
chord buttons could be placed on a page and not in a graph or an app. And of
the official components only `recorder` had a note input: a `pitch` or a
`chords` box followed a player's source alone, so what was played on a
`keys` box could not be shown on a staff or named as a chord without a
player between them — which a page does with `input="#keys"`.

**Decision:**

1. **One Element may be more than one box.** `playbar` beside `player` and
   `eq` beside `panel` already are. `<score-note-input>` is three: `keys`,
   `pads` (`layout="grid"`) and `chordpad` (`layout="chords"`), each with the
   `notes` output and the published `velocity` of `keys`, and with `layout`
   and `routing` locked. Their plugins are
   `webmusic.component.score-note-input-grid` and
   `webmusic.component.score-note-input-chords`.
2. **A pad grid starts with every pad playing.** The Element plays only the
   cells its `map` names. The manifest gives `pads` all thirty, a semitone
   apart from C2 at the bottom left, where a General MIDI drum kit begins; a
   setting may give another `map`. A chord pad starts with the Element's own
   chords.
3. **Neither follows a box's height.** A grid and a row of chord buttons have
   a height per cell, not one of their own, so the two declare no fit: each
   keeps its height, and a box too small shows it scaled down (DEC-099).
4. **Notes held are a playback source.** The module a note input hands to
   `inputModule` keeps its `notes` output and gains a `source` port of the
   `webmusic.score` schema. It publishes one Score playback source whose
   active notes are the notes held on the box's input: ready, with no score
   and no position, and read as playing, since a follower shows the notes of
   a source that plays. An Element that follows a player therefore follows
   notes with the members it has, and the packages are unchanged.
5. **`pitch` and `chords` take notes.** Each has a `notes` input beside its
   `source` input, both bound through `inputModule`. Such a box follows its
   source while a cord brings one, and the notes cabled to it otherwise. With
   no cord of either kind it follows nothing, as it did: the box's note
   input says when a cord reaches it, and its notes are followed only then.
6. **A note input may name attributes.** They are the Element's while its
   notes are what it follows, and a setting for one waits until then.
   `chords` names `mode="live"`: notes have no score to lay out in lanes, so
   the box names the chord held. With a source cabled, `mode` is the
   setting's again.

**Alternatives considered:** Unlocking `layout` on `keys` as a box argument:
the box's fit, width and starting attributes are the piano's, so one box
would branch on its layout. A box argument for the lowest pad: a `map`
setting already says which cells play and what, and one more way to say it
would have to win or lose against it. Teaching the Score Elements to follow
a module's note output: a change of the packages' companion contract for
something the existing source contract already carries. A second box for the
chord held, as `playbar` is for the player: two boxes named for chords, where
the cord cabled in already says which reading is meant. Mixing a source's
notes with the notes cabled in: one Element follows one source, and which of
two sets of notes it showed would not be visible.

**Consequences:** Additive. A project that places `pads` or `chordpad`, or
cables a note cord to a `pitch` or a `chords` box, is not read by `0.4.0`. A
`pitch` and a `chords` box each have one more inlet. A `chords` box with
notes cabled and no source shows live mode whatever its `mode` setting says.
A host that lists the official components by name — an icon for each, a
fixed order — has two more to draw. The other views and analyses take a
source only: a staff, a piano roll and the interval, rhythm and scale lanes
read a score, which notes held are not. The same review's other findings —
the microphone as a signal a graph's analyzers can hear, a tempo and
metronome component, a parameter panel in Audio and a component of the
Bridge's own — are not decided here.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest)
for the manifest contract and acceptance scenarios LAYER-A8 and A9; the
[Bridge reference](../doc/src/content/docs/bridge/api/index.mdx) for the boxes.

## DEC-108 — The microphone, a metronome, Audio's own panel and a score rendered to audio are official components

**Date / status:** 2026-12-03; built at the repository owner's request, after
the review of official component coverage behind DEC-107 named four more
gaps and the owner asked for all of them. Which four components, their names
and their contracts are the implementer's choice and stand until the owner
changes them. It extends DEC-063, DEC-077, DEC-081 and DEC-089; it keeps
DEC-035–037, DEC-074 and DEC-097. Item 5, the `render` box of item 6 and its
buffer kind `rendered` are withdrawn by DEC-111.

**Problem:** A graph could hear the microphone only through the Studio object
`adc`, which an app cannot hold, and a page only while `<audio-recorder>` was
recording. Nothing showed or changed the Session's tempo, so an app had no
metronome and no way to set one; Score's `Metronome` and `TempoController` drive
an interactive player and play nothing. An insert on an Audio player was edited
only by Score's `<score-synth-panel>`, so an Audio page needed the Score package.
And the Bridge had no component: the review listed its synchronisation,
rendering and transcription as reachable only through Headless and API.

**Decision:**

1. **`<audio-microphone>`** (Audio Play) opens the microphone from one button
   and shows its level. While it is open its `.module` is the existing
   `MicrophoneInput`, whose audio port `output` follows no default route, so
   any tool that taps a module hears it (`input="#mic"`, `.inputModule`) and
   nothing plays it through the speakers. Inside a scope it opens in the
   scope's context; alone, in one of its own.
2. **`<score-metronome>`** (Score Play) clicks on every beat, scheduled ahead
   on the audio clock, and takes a typed or tapped tempo. Alone it keeps its
   own `bpm` and `beats`. In a scope that lends `MUSICAL_TIME` it follows the
   Session — its beats while it plays, its tempo and meter — and a tempo set
   on it is the Session's.
3. **A module may change the Session's tempo.** `MusicalTimeSource` gains an
   optional `setTempo`, and a project runtime lends one that is its
   `updateTempo`, so the tempo is saved with the project. A source without it
   only reads; the metronome then disables its field and tap.
4. **`<audio-panel>`** (Audio Play) shows, as the UI Kit's grouped parameter
   rack, the parameters of its target and of each instance on the target's
   `InsertChain`, found as `<audio-effect>` finds its target. It writes the
   handles themselves and keeps no value.
5. **`<score-render>`** (Score Play) renders a score — its own, a followed
   player's or its `src` — offline with the oscillator synth, offers the
   `AudioBuffer` as `.buffer` and `webscore:rendered`, and saves it as WAV.
6. **The four are boxes.** `mic` binds its output through a new port binding,
   `source`: the host sends the named port of the Element's module into a bus
   with no default route. `metronome` and `audio-panel` use the bindings that
   exist. `render` writes each render to a named shared buffer through a new
   buffer kind, `rendered`.
7. **The Bridge's three tasks.** Synchronising a score with a recording was
   already a composition — a `<score-player>` and an `<audio-player>` nested
   in one Session on a page, a `player` and a `track` in a graph — and needs
   no component of its own. Rendering is `<score-render>`, which needs only
   Score: an `AudioBuffer` is Web Audio's, and a graph's buffers hold one.
   Transcription stays an API: its engine is an optional model of about ten
   megabytes, which a component would download unasked. The Bridge therefore
   still has no Element of its own; it is the host every component runs in.

**Alternatives considered:** A monitoring mode on `<audio-recorder>`: the
recorder's button records, and a second meaning would change a component
pages already use. Opening the microphone in each analyzer that names it:
Analyze components borrow a source and own none (DEC-035). A metronome that
starts the Session: it would be a second transport (DEC-098). A metronome in
Kernel: Kernel holds no Element. Extracting `<score-synth-panel>` into a
domain-neutral package: the panel's sound, envelope and LFO sections are
Score's. A Bridge Element for rendering: it would need a new public entry for
something one domain already does. A transcription component that works only
when the model is installed: its documentation demo could not run.

**Consequences:** Additive. A project that places `mic`, `metronome`,
`audio-panel` or `render` is not read by `0.4.0`. `ComponentPortBinding`
gains the `source` binding and `ComponentParameter.buffer` the `rendered`
kind; a host that switches on either has one more case. The packages ship two
more Play Components each, with their reference pages, catalog entries and
style contracts; `defineAllAudioElements` and `defineAllElements` register
them. The metronome's clicks are an oscillator, not a sample. Transcription
has no component.

**Owner:** [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest)
for the boxes and acceptance scenario LAYER-A10; [Score Play](design/PLAY-COMPONENTS.md)
and [Audio Play](design/AUDIO-PLAY-COMPONENTS.md) for the components; the
[Kernel reference](../doc/src/content/docs/kernel/api/index.mdx) for `setTempo`.

## DEC-109 — A processor takes and sends messages of a graph, and a slider has two handles or fills from an origin

**Date / status:** 2026-12-03; built at the repository owner's request — the
remaining candidates of DEC-105: a table drawn by hand that becomes the
sound, a slider with two handles and a bipolar slider. The port names, the
shape a message crosses in and the contracts of the two sliders are the
implementer's choice and stand until the owner changes them. It extends
DEC-073, DEC-100 and DEC-105; it keeps DEC-095, DEC-097 and DEC-101.

**Problem:** DEC-105 made a curve a control and left it nowhere to go but
an LFO: an authored processor takes audio, notes and parameters, and a
drawn cycle is none of them, so a wavetable that is drawn could be shown and
not heard. The table a wavetable control shows was its author's copy of what
the processor plays, and nothing held the two together. And two things an
instrument sets had no control: a part of a range — the keys or the
velocities something answers to — and a value that is read from zero to
either side.

**Decision:**

1. **A processor may take messages.** A `ProcessorDefinition` with
   `messageInput` gives its module a message input, `messages`. A message
   that arrives is posted to the audio thread as a `ProcessorGraphMessage`,
   `{selector, values}`, and reaches the implementation's `message`
   callback, by the path `configure(data)` already had. It is
   configuration: cloned between threads and applied between blocks, with
   no place on the audio clock. Per-block control stays a parameter.
2. **A processor may send them.** With `messageOutput` the module has a
   message output, `reports`; a `ProcessorGraphMessage` the processor hands
   to `setup.report` is sent from it. Every report still reaches
   `onReport`.
3. **A curve is read where it is played.** The worklet entry exports the
   curve functions of DEC-105, so a processor that is sent a curve samples
   it as the module that drew it does.
4. **A wavetable control takes a table.** `ParameterWavetable.setTable`,
   and the message `frames table count samples…`, give it another table in
   place of one or after the last, saved with it. A processor that makes a
   table reports its picture, and the display shows what is played: the
   copy an author wrote by hand becomes the starting picture.
5. **A part of a range is a value of two ends.** `SpanValue`
   (`webmusic.span`, Kernel `/message`) holds a lower and an upper end that
   never cross and sends each and the pair; UI Kit `mountRangeSlider` shows
   it as one track with two handles, the control kind `range`.
6. **A slider may fill from an origin.** `RangeState.origin`, and
   `NumberValue`'s option of the same name, is where the fill starts: the
   fill runs from there to the value, to either side. A `ModulationDepth`
   says 0, so a depth slider is bipolar without being told.

**Alternatives considered:** A table as an asset the processor loads: a
drawn wave changes under the hand, and an asset is a file. A parameter for
each sample: 1,024 parameters for one cycle. A shared buffer the control
writes: the page must be able to share memory, and the processor would read
a table half drawn. Keeping the message on the audio clock, as a note is: a
table is not an event at a frame, and a processor that needs one uses
parameters. A separate bipolar slider presenter: it is the slider with one
more number. Two sliders laid over each other for a range: two focus rings
on one track that can cross.

**Consequences:** Additive. A definition without the two flags is as it
was; `processorSignature` does not include them, since the audio thread's
side is the same class either way. A processor with `messageInput` whose
`message` does long work is heard as a gap: the reference says to spread
it over blocks. What a processor was sent is not saved by the processor:
the module that holds the value sends it again when the graph loads. A
project with `webmusic.span`, or a processor definition with either flag,
is refused by `0.4.0`. The `controls` stylesheet grows by one presenter,
and the fader writes one more property.

**Owner:** [Parameters](design/PARAMETERS.md#messages-into-a-processor)
for the contract and the acceptance scenarios;
[Processor modules](design/PROCESSOR-MODULES.md) for the processor's side;
the [controls reference](../doc/src/content/docs/uikit/values.mdx)
for the presenters.

## DEC-110 — The UI Kit holds objects; a component's interface is its author's, and a family of objects is shown in one canvas

**Date / status:** 2026-12-03; accepted by the repository owner while
reviewing the UI Kit documentation. The owner asked that the UI Kit hold only
object-level presenters, that the interface of a component be written by
whoever writes the component, that a demo show no state to adjust and put the
objects of one kind in one canvas, and that every component-level presenter
be broken into objects. This decision records the direction and delivers its
first stage, the documentation; STATUS UIKIT-01 owns the rest. It refines
DEC-071, DEC-081 and DEC-097 and keeps DEC-101.

**Problem:** DEC-081 names UI Kit presenters as a package counterpart of the
object layer, but the kit grew both kinds. Of its 26 entries, six draw what
an object draws: a value, a drawn control or a read-out bound to one binding
(`/controls`, `/envelope`, `/eq`, `/timeline`, `/pitch`, `/harmony`). Twenty
draw the whole interface of a component — a transport strip, a mixer desk, a
recorder, a playlist, an analyzer with its toolbar, a workbench — or the
layout and feedback round one. The documentation listed all 26 in six classes
that mixed the two, so a developer looking for the parts to build a component
from found other components' interfaces, already composed, beside them. Each
page also carried a live demo with a State and an Options strip, one
presenter per canvas, and copied the presenter's tokens and parts into tables
that the style contract (DEC-101) already holds as data.

**Decision:**

1. **The UI Kit holds objects.** A presenter belongs in it only if it draws
   one object: one value, one drawn control or one read-out, over one
   binding. A strip of several controls, a toolbar over a drawing, a layout
   and its loading or failure feedback are a component's interface, not the
   kit's.
2. **A component's interface is its author's.** An official Component
   composes its interface from UI Kit objects in its own Element code, in its
   own domain package; a developer's component does the same in their code;
   a component built in Studio is a graph of objects (DEC-081 rule 2).
3. **The objects are shown by family, not by entry.** Today's objects are
   grouped as **Values** (button, toggle, number, slider, range, dial,
   message, menu, tabs, multislider, matrix, preset grid), **Drawn controls**
   (curve, pad, nodes, wavetable, modulation matrix, envelope, EQ) and
   **Readouts** (timeline; keyboard, staff and fretboard; flow lane,
   nameplate, chip strip and wheel). A family's page holds them whichever
   entry exports them; the import path stays the entry's.
4. **The twenty component-level entries are deprecated:** `/analysis`,
   `/level-analyzer`, `/lfo`, `/macro`, `/meter`, `/minimap`, `/mixer`,
   `/note`, `/oscilloscope`, `/panel`, `/parameter`, `/playlist`,
   `/recorder`, `/spectrum-analyzer`, `/stage`, `/status`, `/track-list`,
   `/transient-analyzer`, `/transport` and `/workbench`. They stay exported
   and unchanged while the official Components compose them, and leave the
   public entries in the minor release after the last official Component no
   longer does. Their reference pages are withdrawn: the `@webmusic/ui` page
   lists each with what it draws, the Components that still use it and what
   replaces it. Their style contracts stay in `STYLE_CONTRACTS`, because the
   Elements' contracts name them in `uses`.
5. **Breaking a component's interface into objects.** Each deprecated entry
   is either made of objects that exist (a transport is a toggle, a slider
   and a number; a parameter rack, a macro and an LFO are dials, sliders and
   tabs over a wavetable picture), or yields a new object the kit lacks — a
   list with one current row, a keyboard that is played, a level meter, a
   scope plot, a spectrum plot and a history plot — or is not an object at
   all: `/panel` and `/workbench` lay out, `/stage` hosts a caller's canvas
   and stays as API, `/status` is a part every object and component shows,
   and `/analysis` renders reports for its domain's Analyze views. The new
   objects are named when they are built; the graph's component names
   `keys`, `scope`, `meter`, `spectrum` and `roll` keep their meaning
   (DEC-081 rule 3).
6. **A UI Kit demo is one canvas per family.** Every object of the family is
   mounted with its defaults over one caller-owned store and works through
   its own gestures, each in a card of its own that carries its name; every
   card has the same width and height, on every family page, and an object
   that has no size of its own fills its card. There is no State or Options
   strip, markup readout, Copy or Reset — DEC-071's rule for Component and
   Headless demos now holds for the UI Kit too. The Readouts canvas follows
   Arabesque No. 1 on a visual clock that plays no sound.
7. **A family page documents, the data styles.** A family page holds its
   canvas, then each object's import, binding, options and handle, and its
   style contract as `STYLE_CONTRACTS` renders it; tokens and parts are not
   copied into hand-written tables. Theming and styling — the shared roles,
   style contracts, skins and tooltips — are guides of their own, and the
   `@webmusic/ui` page keeps the entry list, the shared presenter shape and
   the release boundary.

**Alternatives considered:** changing the documentation alone and leaving
the component-level entries public for good, which keeps two kinds in one
package and tells developers the opposite of rule 2; a second "Components"
group inside the UI Kit, which documents the same twenty under a new name;
removing the twenty now, which breaks `0.4.0` users and every official
Component in one step; a separate package for them, which moves the second
kind without removing it, as DEC-097 rejected for objects.

**Consequences:** Three stages. First this decision and the documentation:
three family pages with one canvas each, Theming and Styling guides, the
`@webmusic/ui` page with the deprecated entries, and the twenty reference
pages, the Catalog page and their demos withdrawn; Element pages link a
deprecated entry's row. Second the missing objects, each with its Kernel
module where a graph places it, unit tests and runner checks. Third the
official Components rewritten to compose objects, each Element's style
contract updated with its new parts and Studio's saved rules migrated, then
the deprecated entries removed. Score and Audio each keep the small
composition they need, such as a transport strip, because neither depends on
the other. The UI Kit page template, the site plan and the documentation and
architecture checks follow the families.

**Owner:** [UI Kit page template](docs/UIKIT-PAGE-TEMPLATE.md) for the page
and demo shape; the [site plan](docs/DOCS-SITE-PLAN.md) for the routes;
STATUS UIKIT-01 for the stages; the
[`@webmusic/ui` reference](../doc/src/content/docs/uikit/api.mdx) for the
deprecated entries.

**Verification:** the architecture check fails when a published presenter
entry is neither in a family nor listed as deprecated, or a family names an
object its entry does not export; the documentation check fails when a family
has no page or the navigation does not list the families; the site builds;
the three canvases are checked in a browser.

## DEC-111 — Rendering a score to audio is API, not a component

**Date / status:** 2026-12-04; accepted at the repository owner's request
("`<score-render>` should be headless; as a component it means nothing"). It
withdraws item 5 of DEC-108, the `render` box of its item 6 and the buffer
kind `rendered`, and applies DEC-097's test for a package member.

**Problem:** DEC-108 made rendering a score an official component: a strip
with a render button, a length readout and a save button over
`renderScoreToBuffer`. Nobody plays a render: it is a computation that runs
once on a score and gives back an `AudioBuffer`. Its only interface was a
button a host page draws as easily itself, and alone on a page it did nothing
a reader could hear. A graph box for it wrote each render into a shared
buffer, which a program does with one call.

**Decision:**

1. **Rendering is Score's API.** `renderScoreToBuffer`, `renderScoreToWav` and
   `bufferToWav` in `@webmusic/score/play` are the way to render a score;
   [Score Play API](../doc/src/content/docs/score/api/play.mdx) documents them
   with its Arabesque example. Under DEC-097 a computation on values is an API
   function, not a Headless class, so no class is added around it.
2. **`<score-render>` is withdrawn** with its reference page, demo, parameter
   catalog entry and style contract. `ScoreRenderElement`,
   `defineScoreRenderElement`, `ScoreRenderedDetail` and `ScoreRenderEventMap`
   are no longer exported, and `defineAllElements` registers eight Score Play
   Components.
3. **The `render` box is withdrawn,** and with it `ComponentParameter.buffer`'s
   kind `rendered`. A graph that needs a score as audio is a program's work
   until a module that renders is asked for; Studio's graph places none.

**Alternatives considered:** A Headless `ScoreRenderer` class holding the last
buffer and whether a render runs: it would hold no state worth keeping beyond
the promise the function returns, which DEC-097 does not allow as a reason for
a member. Keeping the box alone: a box is a component in a graph (DEC-081),
so it needs the Element this decision withdraws.

**Consequences:** Nothing published changes: `<score-render>` and the
`render` box were built after `0.4.0` and never released. A project saved
with a `render` box since DEC-108 is restored with that box unresolved. The
render itself keeps the change made with it: it schedules a long score a
window ahead of the frame it has rendered, so voices not yet due are not
processed.

**Owner:** [Score Play API](../doc/src/content/docs/score/api/play.mdx) for
rendering; [Developer tools](design/DEVELOPER-TOOLS.md#component-manifest) for
the boxes.

**Verification:** Score's registration test lists eight Components and finds
no `ScoreRenderElement`; Bridge's tests find no `render` manifest; the offline
render's test checks the windowed scheduling.

## DEC-112 — Score's Analyze tags take Play's pattern: the domain and the subject

**Date / status:** 2026-12-04; accepted at the repository owner's request to
align the Analyze tags with Play's. It applies DEC-045's rename rules and
changes four tags it chose.

**Problem:** Score Play names a Component by its domain and its subject —
`score-player`, `score-metronome`, `score-effect` — while the four Analyze
Components carried a suffix besides: `score-chord-analysis`,
`score-interval-analysis`, `score-scale-analysis` and
`score-rhythm-analysis`. The family is already in the page's section and the
import entry, `@webmusic/score/analyze/element`; the suffix repeated it.

**Decision:**

1. **The tags are `score-chord`, `score-interval`, `score-scale` and
   `score-rhythm`.** `defineAllAnalysisElements`, `defineAllElements` and the
   default argument of each `define…Element` register these, and no old tag
   stays registered as an alias.
2. **What follows the tag changes with it.** The reference pages move to the
   tag-named routes and the old routes redirect to them; the part an Element
   names after its tag is `score-chord-root` (and so on), and the short part
   `root` is unchanged; the style contracts are keyed by the new tags.
3. **What DEC-045 kept stable stays.** The classes and `define…Element`
   functions keep their names (`ChordAnalysisElement`,
   `defineChordAnalysisElement` and the others), as do the events, attributes
   and Headless and API names. A host that wants an old tag registers the
   class under it: `defineChordAnalysisElement('score-chord-analysis')`.
4. **Saved projects keep loading.** The graph boxes `chords`, `intervals`,
   `rhythm` and `degrees` keep their plugin identifiers
   (`webmusic.component.score-chord-analysis` and the others), which saved
   projects hold; the identifier names a module, not a tag.

**Alternatives considered:** Keeping the old tags as registered aliases:
DEC-045 rejected aliases, and a class registers under one tag only, so each
would need a subclass to keep. New plugin identifiers with a restore alias:
it would need an alias mechanism the project format does not have, for no
gain a reader sees. Renaming Audio's `-analyzer` tags at the same time: the
owner asked for Score's.

**Consequences:** Breaking for markup, CSS and selectors written for `0.4.0`:
`<score-chord-analysis>` and the others are not defined unless a host
registers them under those names, and `::part(score-chord-analysis-root)`
becomes `::part(score-chord-root)`. The [0.5.0 notes](release/0.5.0.md) list
it for hosts upgrading from `0.4.0`.

**Owner:** [Analyze components](design/ANALYZE-COMPONENTS.md) for the four
tags; the [Score Components](../doc/src/content/docs/score/element/index.mdx)
inventory for the pages.

**Verification:** Score's registration test lists the four new tags and finds
none of the old ones; the style-contract tests hold each Element to its
`score-…-root` part; the documentation check finds every page at its tag's
route and the redirects for the old routes.

## DEC-113 — Score's Analyze tools draw on a canvas, each in several types

**Date / status:** 2026-12-04; accepted at the repository owner's request to
give each Score Analyze tool several drawings, as `audio-meter` has its
meters (DEC-051), and to drop the lanes they shared. It replaces the
presentation DEC-048 and DEC-034 gave the four tools; DEC-047's musical
rules and DEC-112's tags stay.

**Problem:** the four tools drew the same thing — a large label over a lane of
text bands, from the same `flow-lane`, `nameplate` and `workbench`
presenters — so a chord, an interval, a scale and a rhythm looked alike, and
none showed the shape of its subject the way music software does: a chord's
place on the circle of fifths, a pitch-class spectrum, a rhythm as a
necklace.

**Decision:**

1. **One tag per question, `type` per drawing.** Each tag keeps its musical
   question and attributes, and `type` chooses the drawing; the first type is
   the default and an unknown value draws it and warns once. Changing `type`
   keeps the score, the followed player, the position and the memoised
   analysis. The types delivered so far: `score-chord` `name`, `track`,
   `wheel` and `tonnetz`, `score-interval` `clock`, `ladder` and `contour`,
   `score-scale` `chroma`,
   `necklace` and `keyscape`, `score-rhythm` `necklace`, `grid` and `radar`. STATUS ANALYZE-03 lists those still to come.
2. **One shell, displays that paint.** A shared Element shell owns the
   source (`src`, `.score`, the followed player's), the playhead predicted
   between the player's cursors, the notes it holds, the frame, the palette,
   the UI Kit's canvas stage and a frame loop that runs only while something
   moves. A display paints one frame from one state. The analysis is
   memoised per score and musical attribute in DOM-free timelines that a
   frame queries by binary search.
3. **The default theme draws them.** Each display is a canvas in one frame,
   coloured from the palette roles read through a hidden probe;
   `theme="color"` adds a hue per pitch class, neighbours on the circle of
   fifths sharing a family of hues. The frame follows the width at the type's
   proportions up to the 216px surface tier, keeping a least height its type
   reads at, or takes `height` exactly; each type rearranges itself for the
   frame it gets (a reading beside its figure or above it, a timeline window
   that narrows with the width, text left out below 8px). Nothing
   scrolls, so the Bridge boxes no longer declare a scrolling surface and gain
   a `type` parameter.
4. **A time axis is the playhead's slider.** A display with one (`track`,
   `keyscape`, `contour`, `grid`) is
   the UI Kit's surface slider: arrow keys move one beat, Home and End go to
   the ends and a click seeks; seeks go to the followed player as before and
   dispatch `webscore:seek`. The stage is an image named by the type and its
   current reading.
5. **What the lanes had is withdrawn.** `.selection`, `.analysis`,
   `selectRegion()`, `clearSelection()`, `selectNotes()`,
   `webscore:analysisselect`, and the attributes `density`, `scheme`,
   `motion`, `window` and `alternates`. Detailed evidence stays in the API and
   Headless projections. `.chord` now names the chord under the playhead in
   score mode as well as the held chord in live mode.
6. **No key is inferred to fill context.** A display that needs a key or
   tonic — degrees, the fifths line — takes the explicit one and otherwise
   draws without it (pitch classes from C, the first chord's root as the
   fifths reference). A display whose subject is a key estimate shows it as
   its reading, never as a filled-in setting.

**Alternatives considered:** Keeping the lanes and adding a second drawing
beside them: the owner asked for the old interface to go, and two shells
would double the binding code. A tag per drawing: it multiplies the same
binding and lifecycle, as DEC-051 found for the meters. SVG instead of
canvas: the displays redraw every frame while the playhead moves.

**Consequences:** Breaking for code written against `0.4.0`'s Analyze
surfaces: the lane, nameplate and evidence markup, the light-DOM parts
(`root`, `presentation`, `surface`, `content`, `index`, `lane`…) and the
`score-…-root` part are gone; the Elements render in an open shadow root with
the parts `frame`, `score-…-frame`, `score-…-palette` and `score-…-stage`.
The `@webmusic/ui` presenters `analysis`, `harmony` and `workbench` stay
published but no official Component composes them. The [0.5.0
notes](release/0.5.0.md) list the change.

**Owner:** [Analyze components](design/ANALYZE-COMPONENTS.md) and the four
reference pages under
[Score Components](../doc/src/content/docs/score/element/index.mdx#analyze).

**Verification:** Score's display tests hold the timelines, what each display
paints, type switching and its single warning, following a player, the
track's seek and live mode; the style-contract tests hold each tag's frame,
probe and tokens; the architecture check holds the Elements to the stage
presenter. Unit tests do not establish how the displays look or read: they
are checked in a browser with Arabesque No. 1 and in the private runner.

## DEC-114 — The objects the kit lacked: a list, a keyboard that is played and four read-outs of a signal

**Date / status:** 2026-12-03; built at the repository owner's request as
stage 2 of DEC-110. The names, the entry, the families and the bindings are
the implementer's choice and stand until the owner changes them. It extends
DEC-110 and DEC-101; it keeps DEC-081, DEC-097 and DEC-099.

**Problem:** DEC-110 rule 5 found six objects the component-level presenters
are made of and the kit did not have: a list with one current row (the track
list, the playlist), a keyboard that is played (the note surface), a level
meter (the meter, the recorder), a plot of a wave (the oscilloscope), a plot
of a spectrum (the spectrum analyzer) and a plot of recent values (the level
and transient analyzers). Until they exist, a component's interface cannot
be written from objects alone.

**Decision:**

1. **A list is the third view of a choice.** `mountList` in
   `@webmusic/ui/controls` draws a `ChoiceState` as a column of rows, one
   control height each, the current one inverted: a `listbox` that is a
   declared scrolling surface past `--wm-list-height` or its host's height.
   Kernel's `Choice` and `ParameterControl` take `control: 'list'`, the
   Bridge has the control kind `list`, and Studio's word is `list`.
2. **The read-out keyboard is played.** `mountKeyboard` in `/pitch` takes an
   optional `setNote(midi, on)` in its binding. With it the keyboard takes
   the pointer — presses, glissandi and several pointers through the kit's
   `PointerSurface`, now internal and still exported by `/note` — and focus:
   the arrow keys mark a key, Space or Enter holds it. Without it the
   keyboard is the read-out it was. A graph keeps placing `keys` for a
   played keyboard; no module is added.
3. **Four read-outs of a signal are a new entry,** `@webmusic/ui/signal`:
   `mountLevel` (a bar per channel with a held peak), `mountTrace` (samples
   on −1…1), `mountSpectroscope` (magnitudes on a log or linear frequency
   axis) and `mountHistory` (recent values as columns, with a threshold).
   Each pulls `read()` once per animation frame, or on `redraw()`, on the
   caller's 0…1 scale, and owns no audio. They are named apart from the
   graph's `meter`, `scope` and `spectrum`, which stay official components
   (DEC-081 rule 3); a graph places those, so no module is added.
4. **Families.** The list joins Values, the keyboard stays in Readouts, and
   the four signal objects are a fourth family, **Signals**, whose canvas
   reads the opening of Arabesque No. 1's recording on a visual clock that
   plays no sound, its spectrum from `computeSpectrogram`.

**Alternatives considered:** a list as the deprecated track list renamed,
which carries its row details and its own binding; a new playable keyboard
beside the read-out, which draws the same keys twice; one plot object with a
`kind` option, which gives four drawings one binding that fits none; naming
the plots `meter`, `scope` and `spectrum`, which would give one word two
layers; graph modules for each new object, which the graph does not need
while `keys`, `meter`, `scope` and `spectrum` are placed as components.

**Consequences:** Additive. `@webmusic/ui` gains the entry `/signal` and
the members `mountList`, `KeyboardBinding.setNote` and
`KeyboardOptions.keyName`; the style contracts gain `list`, `level`,
`trace`, `spectroscope` and `history`, and the keyboard's the states `held`
and `focus` and the token `--wm-pitch-key-held`. A project that uses
`control: 'list'` is refused by `0.4.0`. Stage 3 composes the official
Components from these objects.

**Refinement (2026-12-24):** under
[DEC-223](#dec-223--a-control-belongs-to-the-hand-on-it-until-that-lets-go) a
press belongs to the pointer that began it, and a played keyboard follows a
finger on each key.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx),
[Readouts](../doc/src/content/docs/uikit/readouts.mdx) and
[Signals](../doc/src/content/docs/uikit/signals.mdx) pages for the objects;
STATUS UIKIT-01 for the stages.

**Verification:** unit tests of each object, of the list kind in Kernel and
the Bridge, and of the contracts; the four family canvases in a browser; the
runner's checks for the list in a component, the played keyboard and the
signal objects.

## DEC-115 — The players' transports are strips of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Start with transport") as the first step of DEC-110 stage 3. The names,
the options and the strip's parts are the implementer's choice and stand
until the owner changes them. It applies DEC-110 and keeps DEC-081, DEC-098,
DEC-099 and DEC-101.

**Problem:** `<score-player>`, `<audio-player>`, the Score transports that
`mountPresetPlayer`, `mountRackPlayer` and `mountControllerPlayer` mount and
the Session transport of a modular `<score-player>` drew their interface with
the deprecated `@webmusic/ui/transport`, a component-level presenter. Under
DEC-110 a component's interface is its author's, written from objects; the
kit's toggle could only draw a cross, and its slider sent a value on every
move, so a seek bar built from them would restart the piece as it was dragged.

**Decision:**

1. **Each player's transport is a strip of objects that its package owns:**
   a toggle that plays and pauses, a slider that seeks, the clock as text,
   and for Score a slider or a dial for the volume when `volume-control`
   asks. Score and Audio each have their own strip, as the two packages stay
   independent; Studio's bottom bar and the documentation's Bridge demo
   compose the same two objects themselves.
2. **The toggle takes `glyph` and `labels`.** `glyph: 'play'` draws a play
   glyph while off and a pause glyph while on. `labels: {off, on}` names it
   for what a press does and sets no `aria-pressed`; the root's `data-on`,
   the contract's `on` state, says whether it is on either way.
3. **The slider takes `commit` and `valueText`.** `commit: 'release'` shows a
   drag as it goes and sends one `setValue` when it is let go, holding the
   shown value against repaints meanwhile; keys still send at once. The
   fader under it takes the same as `commitOn`. `valueText` is what the
   slider speaks, such as `0:12 of 1:30`. The dial takes `readout: false`,
   the knob alone, for a strip whose value is read elsewhere.
4. **A strip paints only through its own parts and the objects' tokens.**
   Its stylesheet is installed once in the document or the shadow root,
   after the objects', at zero specificity. Score's parts are
   `score-player-strip`, `-play`, `-seek`, `-time`, `-elapsed`, `-total` and
   `-volume`; Audio's are the same under `audio-player-`. Every documented
   token stays: `--webscore-play-*`, `--wap-*` and
   `--wm-audio-player-surface-*`, each falling back through the
   `--wm-transport-*` token it read before, which the Elements' contracts now
   declare, then the shared roles. The objects keep their own focus and
   disabled feedback.
5. **The players keep their handles.** `PresetPlayerHandle` keeps `element`,
   `button`, `progress` and `progressFill`, now the toggle's button, the
   slider's track and its fill; `<audio-player>`'s protected
   `createTransportBinding()` and `mountTransportUI()` keep their shape,
   typed structurally. `createPlayerIcon`, which no player draws with any
   more, is deprecated and leaves with `/transport`.

**Alternatives considered:** a transport strip as a kit object, which is a
component's interface by DEC-110's test; one strip in the Bridge for both
players, which neither player depends on; seeking on every move, as the
audio player's native range did, which restarts scheduling once per pointer
event; keeping the old part names on the objects' nodes, which would put a
retired presenter's parts on another presenter's nodes.

**Consequences:** `@webmusic/score`, `@webmusic/audio` and Studio no longer
import `@webmusic/ui/transport`. A seek by drag now happens once, on release,
in every player. The players draw the kit's stroked play and pause glyphs.
The transport presenter's parts no longer appear inside a player
(`transport-*`, and `<audio-player>`'s `wrap`, `play`, `bar`, `fill` and
`time`); a saved style rule on one of them is left out, as any rule on an
undeclared part is, and its selectors move to the strip's parts or the
objects'. `<audio-player>`'s seek is a slider, no longer a range input.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page for
the options; the [`<score-player>`](../doc/src/content/docs/score/element/play/score-player.mdx)
and [`<audio-player>`](../doc/src/content/docs/audio/element/play/audio-player.mdx)
pages for the strips; STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the toggle, slider, fader and dial options;
the Score and Audio player suites and the Elements' contract tests against
the new DOM; the players, the Bridge demo and Studio's bar played and
dragged in a browser; runner checks K5–K7.

## DEC-116 — The recorders are strips of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Recorder next") as the second step of DEC-110 stage 3. The names, the
options and the strips' parts are the implementer's choice and stand until
the owner changes them. It follows DEC-115 and keeps DEC-101 and DEC-114.

**Problem:** `<score-recorder>` and `<audio-recorder>` drew their interface
with the deprecated `@webmusic/ui/recorder`. A toggle could draw only a cross
or play and pause, and a button only its bang, so the record and stop, play
and stop, and download marks of a recorder had no object to draw them.

**Decision:**

1. **Each recorder is a strip of objects that its package owns:** a toggle
   that records and stops, the time recorded as text while it records, a
   toggle that plays the take, the input level from `/signal` while the
   binding reports one, a button for each export format, and the status line
   — announced, and drawn only as an error. Score and Audio each have their
   own; Score's reports no level and no time, so it shows neither.
2. **A toggle draws any glyph pair.** Its `glyph` takes `{off, on}` of
   `ControlGlyph` names — `bang`, `cross`, `play`, `pause`, `stop`, `record`,
   `previous`, `next`, `download`, `reset`, `clear`, `freeze` and `hold` — and
   a state left out draws nothing; `'play'` stays the pair play and pause.
3. **A button draws a named glyph and a few characters after it.** `glyph`
   defaults to `bang`; `text` adds the part `button-text`, for the eye only,
   and widens the button.
4. **The strips paint through their parts and the objects' tokens.** The
   buttons are a toolbar's: no face or frame until hovered or on. Recording
   colours the record toggle and the level through `--wm-recorder-accent`
   and `--wm-recording`. Every documented token stays — the `--wm-recorder-*`
   tokens, the surface tokens and the legacy `--rec-*` and `--war-*` aliases,
   which come first as they did — and each Element's contract declares the
   ones it reads. The parts are `score-recorder-*` and `audio-recorder-*`:
   `strip`, `record`, `time`, `play`, `meter`, `exports`, `export`, `status`
   and `status-text`.
5. **`<audio-recorder>` keeps its hooks.** `createRecorderBinding()` and
   `mountRecorderUI()` keep their shape, typed structurally.

**Alternatives considered:** a record toggle and a play toggle as new kit
objects, which are toggles with other glyphs; an icon option taking SVG
markup, which would let a binding inject markup into the kit's nodes; the
elapsed time inside the record button, which a toggle's cell does not hold;
one strip shared by both packages, which neither may depend on for the other.

**Consequences:** `@webmusic/score` and `@webmusic/audio` no longer import
`@webmusic/ui/recorder`. `ControlGlyph`, the toggle's glyph pairs and the
button's `glyph` and `text` are added to `/controls`; the button's contract
gains `button-text`. The recorder presenter's parts no longer appear inside a
recorder (`recorder-*`, and `::part(root)`, `record`, `play`, `meter`, `level`,
`exports`, `export` and `status`); a saved style rule on one is left out, and
its selectors move to the strips' parts or the objects'. The record and play
toggles are named for what a press does and set no `aria-pressed`; each
root's `data-on` says whether it records or plays.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page for
the options; the [`<score-recorder>`](../doc/src/content/docs/score/element/play/score-recorder.mdx)
and [`<audio-recorder>`](../doc/src/content/docs/audio/element/play/audio-recorder.mdx)
pages for the strips; STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the glyph pairs and the button's glyph and
text; the recorder suites and the Elements' contract tests against the new
DOM; both recorders recorded, played and exported in a browser; runner checks
K8 and K9.

## DEC-117 — The mixing desks are strips of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Mixer next") as the third step of DEC-110 stage 3. The names, the option
and the desks' parts are the implementer's choice and stand until the owner
changes them. It follows DEC-115 and DEC-116 and keeps DEC-099 and DEC-101.

**Problem:** `<score-rack-control>` and `<audio-mixer>` drew their desks with
the deprecated `@webmusic/ui/mixer`. Its mute and solo buttons show letters,
which no toggle could draw, and an upright slider kept the 6rem minimum width
of a level one, so a strip of objects could not be as narrow as a fader.

**Decision:**

1. **Each desk is a row of strips of objects that its package owns:** for
   each strip an upright slider and the strip's name, and for each channel
   toggles to mute and to solo it; the master strip first unless `master` is
   off; buttons to play, pause and stop above them where the binding has
   those commands; and the status, shown alone while there is nothing to mix.
   Strips are kept and repainted in place, so a drag or the focus on one
   survives the repaint its command causes. Score and Audio each have their
   own.
2. **A toggle shows text.** `text` adds the part `toggle-text` after any
   glyph, for the eye only; with text and no `glyph` it draws no glyph. A
   mute is `{label: 'Mute Piano', text: 'M'}` and says it is on with
   `aria-pressed` and its inverted cell.
3. **An upright slider is as wide as its fader:** the slider's root drops the
   minimum width a level slider keeps.
4. **The desks paint through their parts and the objects' tokens.** The
   toggles and buttons are a toolbar's; an engaged mute or solo is inverted
   through the desk's on colour. Every documented token stays — the
   `--wm-mixer-*` tokens, the surface tokens and the legacy `--rc-*` and
   `--wam-*` aliases, which come first as they did — and each Element's
   contract declares the ones it reads. The parts are `score-rack-control-*`
   and `audio-mixer-*`: `desk`, `transport`, `play`, `pause`, `stop`, `board`,
   `master`, `channels`, `strip`, `channel`, `fader`, `label`, `actions`,
   `mute`, `solo` and `status`.
5. **The Elements keep their hooks.** `createMixerBinding()` and
   `mountMixerUI()` keep their shape, typed structurally.

**Alternatives considered:** a mute and a solo glyph, which no icon set draws
as clearly as the letters a desk has always shown; a channel strip as a kit
object, which is a component's interface by DEC-110's test; keeping the
channels row focusable, which the Element layer may not do and which nothing
needs now that it does not scroll.

**Consequences:** `@webmusic/score` and `@webmusic/audio` no longer import
`@webmusic/ui/mixer`. The mixer presenter's parts no longer appear inside a
desk (`mixer-*`, and the `rack-control-root`, `rack-control-fader`,
`rack-control-input` and `rack-control-label` tokens given to it); a saved
style rule on one is left out, and a rule for a Rack part's box names the
desk's parts instead. The channels row is no longer a tab stop; each slider
and toggle in it is.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page for
the options; the [`<score-rack-control>`](../doc/src/content/docs/score/element/play/score-rack-control.mdx)
and [`<audio-mixer>`](../doc/src/content/docs/audio/element/play/audio-mixer.mdx)
pages for the desks; STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the toggle's text; the mixer and Rack suites,
the Bridge's rules for a Rack part's box and the Elements' contract tests
against the new DOM; both desks muted, soloed and faded in a browser; runner
checks K10 and K11.

## DEC-118 — The playlist is a queue of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Playlist next") as the fourth step of DEC-110 stage 3. The names, the
options and the queue's parts are the implementer's choice and stand until
the owner changes them. It follows DEC-115–117 and keeps DEC-099 and DEC-101.

**Problem:** `<audio-playlist>` drew its queue with the deprecated
`@webmusic/ui/playlist`. Its rows show a number, a name, a duration and, while
an entry loads or after it failed, a mark in the duration's place. The list
object of DEC-114 drew a row's text only, and its arrow keys chose the row
they moved to, which for a queue loads and plays every entry passed over.

**Decision:**

1. **The queue is the package's own composition of objects:** buttons with
   the glyphs `previous` and `next`, a toggle with `glyph: 'play'`, a slider
   that seeks in the current entry with `commit: 'release'`, then a list of
   the entries and the status. Linked to a player it shows the list and the
   status only; the player shows the transport. Audio alone has a queue.
2. **A list row can say more than its text.** An item may be a `ListItem`
   `{label, detail?, mark?}`: `detail` is short mono text at the row's end;
   `mark` `loading` puts the loading squares in its place and dims the row,
   and `error` a cross in the danger colour. Both are said in the row's
   name; a marked row can still be chosen. `numbered` starts each row with
   its number. The rows are rebuilt only when their labels change; a detail
   or a mark is written onto the same row, so the focus stays on it.
3. **A list can leave choosing to a press.** With `followFocus: false` the
   arrow keys, Home and End move the focus and the tab stop only, and a
   click, Enter or Space chooses. Leaving the list hands the tab stop back to
   the current row. The default is unchanged.
4. **The queue paints through its parts and the objects' tokens.** The
   buttons and the toggle are a toolbar's; the rows sit on the surface with
   no frame, the current one inverted ink. Every documented token stays —
   the `--wm-playlist-*` tokens, the surface tokens and the legacy `--wapl-*`
   aliases, which come first as they did — and the Element's contract
   declares the ones it reads. The parts are `audio-playlist-queue`,
   `-transport`, `-previous`, `-play`, `-next`, `-seek`, `-entries` and
   `-status`; the list adds `list-number`, `list-label`, `list-detail`,
   `list-mark` and `list-mark-square`, and the states `loading` and `failed`.

**Alternatives considered:** each entry as a toggle with its name as text,
which would say "pressed" for the current entry where a list says
"selected"; status objects inside the rows, which would put a block inside a
row's button; a playlist row as a kit object, which is a component's
interface by DEC-110's test; keeping the list's arrows choosing, which loads
each entry passed over.

**Consequences:** `@webmusic/audio` no longer imports `@webmusic/ui/playlist`.
The playlist presenter's parts no longer appear inside `<audio-playlist>`
(`playlist-*`); a saved style rule on one is left out. A row says it is
current with `aria-selected`, not `aria-current`, and is marked with
`data-mark`, not `data-status`. Rows are no longer each a tab stop: the list
is one, and the arrow keys move inside it. The tokens `--wm-playlist-button`,
`-button-border`, `-button-text` and `-primary-background`, `-border` and
`-foreground`, which the Element set and nothing drew with, are no longer
declared. A row shows the current entry's length from its player when its
clip does not know it yet, and no duration rather than `0:00` until one does. The desks of DEC-117 now place each strip
before its objects mount, as the queue does, so the objects in one root
share its one stylesheet instead of each carrying a copy.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page for
the list's options; the [`<audio-playlist>`](../doc/src/content/docs/audio/element/play/audio-playlist.mdx)
page for the queue; STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the list's numbers, details, marks and focus;
the playlist suite and the Element's contract tests against the new DOM; the
queue played, stepped, sought and chosen in a browser, linked and alone;
runner check K12.

## DEC-119 — The live analysers are panels of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Analyzers next") as the fifth step of DEC-110 stage 3. The names, the
options and the panels' parts are the implementer's choice and stand until
the owner changes them. It follows DEC-115–118 and keeps DEC-099, DEC-101 and
DEC-103. The meter that `<audio-view>` draws is not part of it.

**Problem:** `<audio-level-analyzer>`, `<audio-transient-analyzer>`,
`<audio-oscilloscope>` and `<audio-spectrum-analyzer>` drew themselves with
the deprecated `@webmusic/ui/level-analyzer`, `/transient-analyzer`,
`/oscilloscope` and `/spectrum-analyzer`. The signal objects of DEC-114 drew
one series each: no sample peak over an RMS column, no hit among the frames,
no trigger level, no held spectrum and no cursor to inspect a time or a
frequency. The slider moved a twentieth of its range at each arrow key, where
the analysers' sliders moved one decibel or one per cent.

**Decision:**

1. **Each analyser is a panel its package owns**, in one frame the four
   share: readouts of numbers, the place of the drawing, a row of controls —
   toggles and buttons in groups, sliders between their name and their value,
   tabs — and the status. The level and transient analysers draw a history,
   the oscilloscope a trace, the spectrum analyser a spectroscope. Each panel
   takes the binding and the state the presenter it replaces took, so the
   Elements change only in what they mount.
2. **A trace and a spectroscope can carry a cursor.** A frame's `cursor` —
   a fraction of the width on a trace, hertz on a spectroscope — is drawn
   dashed. With `setCursor` on the binding the object is a slider over its
   drawing: a press or a drag puts the cursor under the pointer, the arrow
   keys move it a hundredth of the width, Page Up and Down a tenth, Home and
   End to the ends; the caller hands the new place back and says it in
   `cursorText`.
3. **The signal objects draw more of a signal.** A trace's frame may carry a
   `level`, drawn dashed, and the trace may be ruled into `divisions`; a
   spectroscope's may carry `held` magnitudes, drawn dashed; a history's may
   carry `peaks`, a tick across each column, and `marks`, columns drawn in the
   mark ink. Each paint has its token: `--wm-trace-level`, `-cursor`,
   `--wm-spectroscope-held`, `-cursor`, `--wm-history-peak`, `-mark`.
4. **A slider takes a `keyStep`**, how far an arrow key moves it in its own
   units. Without it the step stays a twentieth of the range.
5. **The panels paint through their parts and the objects' tokens.** Every
   token the analysers documented stays — the `--wm-level-analyzer-*`,
   `--wm-transient-analyzer-*`, `--wm-oscilloscope-*` and `--wm-spectrum-*`
   tokens, `--wm-analysis-control-height` and the surface tokens — and each
   Element's contract declares the ones it reads. The surface is the panel's
   stylesheet, no longer inline style on its root. The parts are the
   Element's own, such as `audio-oscilloscope-root`, `-plot`, `-time`,
   `-freeze`, `-timebase` and `-trigger-edge`.

**Alternatives considered:** a slider beside the drawing to move the cursor,
which takes a row the plot did not need and parts the inspection from what it
inspects; a slider laid over the drawing, a box over another; keeping the
probe that followed the pointer without a press, which a slider does not do
and a touch screen cannot; keeping the numbers the old scope and spectrum
drew inside their canvas, which the readouts already give in words; a dial
for the timebase, where the analysers have always had a row of sliders.

**Consequences:** `@webmusic/audio` no longer imports the four presenters.
Their parts no longer appear in the Elements (`level-analyzer-*`,
`transient-analyzer-*`, `oscilloscope-*`, `spectrum-analyzer-*`, and the bare
`root`, `surface`, `plot`, `header`, `readout`, `toolbar`, `controls`,
`freeze`, `reset`, `clear`, `threshold`, `sensitivity`, `timebase`,
`trigger-level`, `trigger-edge`, `peak-hold`, `reset-peaks` and `status`); a
saved style rule on one is left out, and the Elements' `hostFit` names the
new root and plot. The probes move only while pressed. The trigger edge is a
radio group of three cells in place of three pressed buttons, and its cells
are named Rising, Falling and Off. The old presenters' own surface tokens
(`--wm-level-analyzer-background`, `-foreground`, `-padding`, the
transient analyser's alike), which the Elements' inline surface always
overrode, are no longer read. The trace and the spectroscope draw no axis
numbers. The level and transient histories draw on a canvas.

**Owner:** the [Signals](../doc/src/content/docs/uikit/signals.mdx) page
for the cursor and the new frame members, the
[Values](../doc/src/content/docs/uikit/values.mdx) page for `keyStep`; the
four analysers' pages under `doc/src/content/docs/audio/element/analyze/`;
STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the cursor, the level line, the graticule,
held magnitudes, peaks, marks and the key step; the analyser suites and the
Elements' contract tests against the new DOM; the Bridge's host-fit test;
the four panels checked in a browser; runner checks K13–K16.

## DEC-120 — The meter is a level object

**Date / status:** 2026-12-04; built at the repository owner's request
("Meter next") as the sixth step of DEC-110 stage 3. The choice of drawing
stands until the owner changes it. It follows DEC-115–119.

**Problem:** `renderLoudnessMeter` — the drawing of `<audio-view
type="meter">` and a public function of `@webmusic/audio/view/render` — drew
with the deprecated `@webmusic/ui/meter`: a bar across with a peak tick, or a
row of upright bars for a spectrum. `<audio-meter>` draws on a canvas stage
and never used it.

**Decision:**

1. **The meter is the level object of `/signal`.** In `level` mode it is one
   channel laid across the surface, filled to the RMS level, with a line at
   its held peak; in `spectrum` mode it is a channel for each of the `bars`
   bands, standing side by side. The level object owns its frame loop; the
   controller is still borrowed and disposed with the drawing.
2. **The options and tokens keep their meaning.** `color`, `peakColor` and
   `backgroundColor` become the level's fill, peak and track on the meter's
   own box; omitted, they follow `--wm-meter-fill`, `--wm-meter-peak`,
   `--wm-meter-track` and `--wm-meter-gap`, each after its legacy
   `--wameter-*` alias, as before. `mode`, `bars` and `height` are unchanged.
3. **`<audio-view>` declares what it reads**: the level object among the
   contracts it uses, and the four meter tokens.

**Alternatives considered:** a spectroscope for the spectrum mode, which
would drop `bars` and turn a bar graph into a curve; a history, whose columns
are times, not bands.

**Consequences:** `@webmusic/audio` no longer imports `@webmusic/ui/meter`.
The meter's parts are the level's — `level-root`, `level-channel`,
`level-fill`, `level-peak` — in place of `meter-*` and the `.wui-meter*`
classes, and its inline `--wui-meter-*` and `--wm-meter-surface-*`
properties are gone. The peak line is one line width, not two pixels. A
spectrum is a `meter` valued at its loudest band.

**Owner:** the [View API](../doc/src/content/docs/audio/api/view.mdx) page
for `renderLoudnessMeter`; the [`<audio-view>`](../doc/src/content/docs/audio/element/view/audio-view.mdx)
page for the meter type; STATUS UIKIT-01 for stage 3.

**Verification:** the renderer's tests against the level object, the View
suite and `<audio-view>`'s contract test; both modes checked in a browser;
runner check K17.

## DEC-121 — The synth panel is a panel of objects

**Date / status:** 2026-12-04; built at the repository owner's request
("Synth panel next") as the seventh step of DEC-110 stage 3. The names, the
options and the panel's parts are the implementer's choice and stand until
the owner changes them. It follows DEC-115–120.

**Problem:** `<score-synth-panel>` laid out its sections with the deprecated
`@webmusic/ui/panel` and drew its parameters, its macros and its LFO with
`/parameter`, `/macro` and `/lfo`. The dial object could not say a value in
its unit or a choice by its name, and moved a twentieth of its range at each
arrow key where a parameter moves one step.

**Decision:**

1. **The panel lays out its own sections**, each with the slot that holds
   what it shows, and the sections inside a section for a shared envelope or
   LFO; a section's explanation is for assistive technology only.
2. **Each parameter is a dial** with its name as its caption and its value
   below the knob — the number with the unit a reader needs, or the choice's
   name — in groups divided by a hairline. Each macro is a dial, `0…100%`,
   beside the value it gives each target. The dials are kept while the
   parameters keep their ids, names and groups.
3. **The LFO is a toggle to run it, tabs for its shape, dials for its rate
   (0.05–12 Hz) and depth, and a trace** of one cycle at its depth with its
   phase as the cursor; the wave carries `data-phase`. The
   `mountSynthLfoUI(host, binding)` seam keeps its shape.
4. **A dial takes `valueText` and `keyStep`**, as the slider does: what it
   shows and says for a value, and how far an arrow key turns it in its own
   units.
5. **Every token the panel documented stays** — `--wm-panel-*`,
   `--wm-parameter-*`, `--wm-macro-*`, the LFO's wave, head and foreground
   tokens and the legacy `--synth-*` aliases — handed to the objects through
   their tokens, and the Element's contract declares them.

**Alternatives considered:** a menu or tabs for a parameter with choices,
which would set those parameters apart from the dials beside them; a
wavetable as the LFO's picture, which is a control one draws on, where the
LFO's wave is only read; sliders for the rate and the depth, where every
other value of the panel is a dial.

**Consequences:** `@webmusic/score` no longer imports `/panel`,
`/parameter`, `/macro` or `/lfo`. Their parts and classes no longer appear in
the panel (`section-panel-*`, `parameter-rack-*`, `macro-*`, `lfo-*`,
`.wui-*`), nor the LFO's legacy classes (`.lfo-row`, `.shape`, `.rate`,
`.depth`, `.val`, `.wave`, `.lfo-curve`, `.head`, `.run`); a rule on one is
left out. A parameter's name is under its dial, not above it. The LFO's shape
is a radio group named Sine, Triangle, Square and Saw, its rate and depth
dials rather than range inputs, and its box, chip, track and thumb tokens
(`--wm-lfo-surface-*`, `--wm-lfo-chip-*`, `--wm-lfo-track`, `--wm-lfo-thumb`,
`--wm-lfo-button-*`, `--wm-lfo-label`) are no longer read.

**Owner:** the [`<score-synth-panel>`](../doc/src/content/docs/score/element/play/score-synth-panel.mdx)
page for the panel; the [Values](../doc/src/content/docs/uikit/values.mdx)
page for the dial's options; STATUS UIKIT-01 for stage 3.

**Verification:** unit tests of the dial's value text and key step; the
synth panel, LFO, envelope, modulation and preload suites and the Element's
contract test against the new DOM; the panel checked in a browser; runner
check K18.

## DEC-122 — The note input is a keyboard and held buttons

**Date / status:** 2026-12-04; built at the repository owner's request
("Note input next") as the eighth step of DEC-110 stage 3. The names, the
options and the surface's parts are the implementer's choice and stand until
the owner changes them. It follows DEC-115–121.

**Problem:** `<score-note-input>` drew its piano, grid and chords with the
deprecated `@webmusic/ui/note`, which held its own piano geometry, pointer
surface, chord holding and QWERTY typing in one presenter. The keyboard of
`/pitch` could be played (DEC-114) but not show a key typed elsewhere or the
letter that types it, nor let go of everything it held; a button could only
be clicked, not held as a pad is.

**Decision:**

1. **The piano is the keyboard of `/pitch` played through `setNote`**, fit to
   the width, its keys named in note names. Its state takes `held`, keys held
   elsewhere drawn as a key held under the pointer is, and `keyLabels`, a name
   printed on a key whatever `labels` says; its handle takes `release()`,
   which lets go every key it holds.
2. **Each pad and each chord is a held button**: a button whose binding has
   `release()` presses when a pointer goes down or Space or Enter is pressed
   on it and releases when that pointer lifts or is lost, the key is let go or
   it loses focus. A pad shows its address and a chord its name as `text`,
   with no glyph; a pad with no note is disabled.
3. **Musical typing is Score's**: with `keyboard`, a toolbar holds a toggle
   with the keyboard glyph, on while focus is in the surface, and the octave
   typing plays. Typing, Z and X for the octave, Escape to leave and the
   letters on the keys stay as they were; a chord's button does not type.
4. **The surface counts what holds each note**, so a note typed and held
   under the pointer, or shared by two chords, sounds once and is let go when
   the last of them lets go. An octave shift lets every note go and repaints
   the same objects.
5. **Every `--wm-note-*` token the surface read stays** where it still has a
   meaning, with the legacy `--note-input-*` aliases, handed to the objects
   through their tokens; the Element's contract declares them.

**Alternatives considered:** a matrix for the grid, whose cells switch on a
click where a pad sounds while it is held; tabs for the chords, which choose
one where several chords can be held at once; keeping the piano's own
geometry beside the keyboard object, a second drawing of one thing.

**Consequences:** `@webmusic/score` no longer imports `/note`. Its parts and
classes no longer appear in the note input (`note-surface-*`, `.wui-note*`);
a rule on one is left out. The surface's parts are `score-note-input-*`
beside the objects' own. A held piano key shows a bar along its front edge,
as on every played keyboard, rather than a filled key. Pads are no longer
played by sliding a pointer across them. The piano no longer scrolls inside a
viewport: `--wm-note-key-min-width`, `--wm-note-key-alt-border`,
`--wm-note-focus` and `::part(viewport)` are no longer read, and Left and Right no longer scroll it but move the marked key once it
has focus.

**Refinement (2026-12-24):** under
[DEC-223](#dec-223--a-control-belongs-to-the-hand-on-it-until-that-lets-go) a
held button tells one press from the first finger, key or screen reader's
press on it to the end of the last.

**Owner:** the [`<score-note-input>`](../doc/src/content/docs/score/element/play/score-note-input.mdx)
page for the surface; the [Values](../doc/src/content/docs/uikit/values.mdx)
page for the held button and the [Readouts](../doc/src/content/docs/uikit/readouts.mdx)
page for the keyboard's `held`, `keyLabels` and `release()`; STATUS UIKIT-01
for stage 3.

**Verification:** unit tests of the held button, the text-only button and
the keyboard's held keys, names and release; the note-input composition,
routing, recording and module suites and the Element's contract test against
the new DOM; the surface checked in a browser; runner check K19.

## DEC-123 — The workbench and the report presenters have no Component left

**Date / status:** 2026-12-04; built at the repository owner's request
("Workbench next", then: continue from what has landed) as the ninth step of
DEC-110 stage 3, after `dev`'s DEC-112 and DEC-113 rebuilt Score's Analyze
tools. It follows DEC-115–122.

**Problem:** `/workbench` and `/analysis` were drawn by the four Score
analysis Elements. DEC-113 replaced those with `<score-chord>`,
`<score-interval>`, `<score-scale>` and `<score-rhythm>`, which draw on a
canvas through `/stage` and use neither. One use was left: the report demo
of the Score API page drew `createScoreReport`, `distributions` and
`rhythmPatterns` with `/analysis`'s summary card, histogram and pattern
list.

**Decision:**

1. **Nothing is rebuilt for the workbench.** Its layout of tabs, a stage,
   docks and a status bar was the old analysis Elements', and no official
   Component composes it now.
2. **The report demo draws the data each call returns** in the page's own
   markup: a report's facts as a table, a distribution as labelled bars and
   patterns as a numbered list, in the page's monochrome type. Report
   rendering is not a UI Kit object (DEC-110): a reader's own page draws the
   data as it needs.
3. **`/analysis`, `/workbench` and `/harmony` name no consumer** in the
   documentation's catalogue, which had kept the old Elements' new tags.

**Alternatives considered:** composing the report from the list object,
whose rows are a choice where a report's facts are read, not chosen; the
history of `/signal` for a histogram, which draws columns without the names
a distribution needs; rebuilding the old analysis Elements from objects on
this branch, which DEC-113 had already removed.

**Consequences:** No package imports `/workbench` or `/analysis`, and the
documentation no longer does. The report demo shows the same data; its
drawing no longer carries `/analysis`'s parts, classes or tokens.

**Owner:** the [Score Analyze API](../doc/src/content/docs/score/api/analyze.mdx)
page for the demo; the [`@webmusic/ui`](../doc/src/content/docs/uikit/api.mdx)
page for the deprecated entries; STATUS UIKIT-01 for stage 3.

**Verification:** the demo checked in a browser for each report; the
documentation checks.

## DEC-124 — Audio's panel is dials

**Date / status:** 2026-12-04; built at the repository owner's request
("先做 audio-panel") as the tenth step of DEC-110 stage 3. The names and the
panel's parts are the implementer's choice and stand until the owner changes
them. It follows DEC-121 and keeps DEC-108.

**Problem:** `<audio-panel>`, added under DEC-108, drew the parameters of its
target and of each insert with the deprecated `@webmusic/ui/parameter` rack,
the last official Component that composed it.

**Decision:**

1. **Each parameter is a dial**, named and captioned by its label, its value
   below the knob as the number with the unit a reader needs or the choice's
   name, an arrow key moving it one step of the parameter — as in
   `<score-synth-panel>` (DEC-121).
2. **The dials sit in a group for the target and one for each insert**, each
   under its name, divided by hairlines, in the panel's one frame. They are
   kept while the parameters keep their ids, names and groups.
3. **Audio keeps its own copy of the layout** in
   `play/element/internal/parameter-dials.ts`: Score's synth panel has the
   same, and neither package depends on the other.
4. **The rack's `--wm-parameter-*` tokens stay**, handed to the dials through
   their tokens, and the Element's contract declares them.

**Alternatives considered:** sliders, where every other panel of parameters
is dials; sharing Score's composition, which would make Audio depend on Score.

**Consequences:** `@webmusic/audio` no longer imports `/parameter`, and no
official Component does. The rack's parts (`parameter-rack-*`) no longer
appear in the panel; a rule on one is left out. The parts are
`audio-panel-*` beside the dials' own. Studio's inspector still draws with
`/parameter` and `/panel` (STATUS UIKIT-01).

**Owner:** the [`<audio-panel>`](../doc/src/content/docs/audio/element/play/audio-panel.mdx)
page; STATUS UIKIT-01 for stage 3.

**Verification:** the panel's suite against the new DOM and the Element's
contract test; the panel checked in a browser; runner check K20.

## DEC-125 — The kit's glyphs stand alone, and Studio's inspector is dials in its own sections

**Date / status:** 2026-12-04; built at the repository owner's request
("播放图标和 inspector") as the eleventh step of DEC-110 stage 3. The name
`createControlGlyph` and the inspector's layout are the implementer's choice
and stand until the owner changes them. It follows DEC-115 and DEC-124.

**Problem:** Two uses of deprecated entries were left besides `/status` and
`/stage`. Score's `createPlayerIcon`, a deprecated helper kept for source
compatibility, drew its glyph with `@webmusic/ui/transport`. Studio's
inspector laid out its sections with `/panel` and drew its live parameters
with the `/parameter` rack.

**Decision:**

1. **`createControlGlyph(document, glyph)` in `/controls`** returns the glyph
   a button or a toggle draws as an SVG of its own — 16 px, stroked in
   `currentColor`, hidden from assistive technology — for a control a caller
   draws itself.
2. **`createPlayerIcon` draws the play toggle's glyph** through it: the
   stroked play triangle and pause bars the players show, in place of the
   filled ones of `/transport`. It stays deprecated.
3. **Studio's inspector lays out its own sections**, a caption over rows in
   one column, keeping `part="section"`, `data-section` and `data-slot`, and
   draws **a dial of the kit for each live parameter**, on the knob position
   it used for a logarithmic one, with the value in the parameter's units.
   The mapping outlines find each dial's place as they found a rack item.

**Alternatives considered:** keeping `createPlayerIcon` on `/transport` until
both leave together, which would leave an entry the packages still import;
drawing the glyph in Score's Element layer, which may not create SVG; a
slider for each parameter in the inspector, where every other panel of
parameters is dials.

**Consequences:** No package, page or Studio code imports `/transport`,
`/panel` or `/parameter`. `createPlayerIcon`'s glyph is stroked rather than
filled. The inspector's sections no longer carry the section panel's classes
or parts (`wui-section-panel*`, `section-panel-*`); Studio's own stylesheet
moved to `pt-inspector__section` and `pt-inspector__slot`.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page for
`createControlGlyph`; Studio's README for the inspector; STATUS UIKIT-01 for
stage 3.

**Verification:** unit tests of the glyph and of `createPlayerIcon`; Studio's
inspector suite with its parameters as dials; the inspector checked in a
browser; runner check K21.

## DEC-126 — `/status` is the kit's shared status part, not a deprecated entry

**Date / status:** 2026-12-04; chosen by the repository owner ("做 /status",
then "保留为共享部件") among keeping it as a shared part, moving it into
`/controls` and building a status into every object. It refines DEC-110 rule 4
for one entry.

**Problem:** DEC-110 listed `/status` among the twenty deprecated
component-level entries, and its rule 5 said `/status` is no object but "a part
every object and component shows". Every official Component shows it, and
Studio does, so it could not be broken into objects and then removed as the
other entries are.

**Decision:**

1. **`@webmusic/ui/status` is a shared entry**, neither an object of a family
   nor deprecated: the one way the kit and its Components say that something
   loads, waits, has nothing to show or failed. Its API —
   `mountStatus`, `mountStatusOver`, `StatusState`, `StatusKind` and
   `statusStyle` — and its parts and tokens are unchanged.
2. **A third level, `shared`,** joins `object` and `component` in the
   documentation's presenter catalogue and the architecture check's entry
   policy. A shared entry is documented among the shared exports of the
   `@webmusic/ui` page, not on a family page, and needs no replacement.
3. **Nineteen entries remain deprecated** and leave in a later minor
   release, as DEC-110 said.

**Alternatives considered:** moving the status into `/controls` and keeping
`/status` as a deprecated alias, which moves seventeen imports for no change
of behaviour and files a part that is no control among the controls;
building a status into every object's state, which changes every object's
API and the look of every Component for what one part already does.

**Consequences:** The packages, the documentation and Studio keep importing
`/status`. The catalogue, the generated component index and the agent context
call it a shared part. `/stage` is the one entry left whose place is open:
DEC-110 says it stays as API (STATUS UIKIT-01).

**Owner:** the [`@webmusic/ui`](../doc/src/content/docs/uikit/api.mdx#the-status-part)
page for the status part; STATUS UIKIT-01 for stage 3.

**Verification:** the architecture check's entry policy and the documentation
checks with the new level; the `@webmusic/ui` page read in a browser.

## DEC-127 — `/stage` is the API a drawing is hosted in, not a deprecated entry

**Date / status:** 2026-12-04; decided at the repository owner's request
("定 /stage") as the last step of DEC-110 stage 3, the same way DEC-126 kept
`/status`. It refines DEC-110 rule 4 for one entry and carries out its rule 5,
which said `/stage` "hosts a caller's canvas and stays as API".

**Problem:** DEC-110 listed `/stage` among the deprecated entries while saying
it stays as API. The kit's own slider and dial are built on it, and so are the
views of Score and Audio and Score's Analyze displays (DEC-113), so it could
not be broken into objects and then removed.

**Decision:**

1. **`@webmusic/ui/stage` is a shared entry**, as `/status` is: neither an
   object of a family nor deprecated, the API a drawing that is the caller's
   own is hosted in. `mountStage`, `mountCanvasStage`, `mountSurfaceSlider`,
   `mountScrollRegion`, `stageStyle`, their types, parts and tokens are
   unchanged.
2. **The `shared` level names what every object and component builds on**:
   the status part and the stage. Both are documented among the shared
   exports of the `@webmusic/ui` page.
3. **Eighteen entries remain deprecated** and leave in a later minor release.
   Stage 3 has no entry left to break into objects.

**Alternatives considered:** moving the stage into `/signal` or `/controls`,
whose objects are what a page places, while a stage holds a drawing that is
the caller's; a separate `api` level beside `shared`, a second name for the
same thing — an entry the packages build on that a page places no object of.

**Consequences:** The packages keep importing `/stage`. Every entry of the
UI Kit is now an object entry, one of the two shared entries, or a
deprecated entry that no official Component, documentation page or Studio
code imports. What remains of DEC-110 is the owner's acceptance, whether
saved rules on retired parts are migrated, the merge into `dev`, and the
removal of the eighteen entries in the next minor release (STATUS UIKIT-01).

**Owner:** the [`@webmusic/ui`](../doc/src/content/docs/uikit/api.mdx#the-stage)
page for the stage; STATUS UIKIT-01 for what is left.

**Verification:** the architecture check's entry policy and the documentation
checks; the stage's example compiled against the built declarations; the
`@webmusic/ui` page read in a browser.

## DEC-128 — Score's View tags take Play's pattern too

**Date / status:** 2026-12-04; accepted at the repository owner's request to
name the View Components as Play and Analyze (DEC-112) are named. It applies
DEC-112's rules to three tags. (DEC-114 to DEC-127 are taken by the
`uikit-objects` branch.)

**Problem:** three View Components carried the family as a suffix —
`score-grid-view`, `score-pitch-view`, `score-sheet-view` — while Play and
Analyze name a Component by its domain and its subject.

**Decision:** the tags are `score-grid`, `score-pitch` and `score-sheet`.
`score-view` keeps its name: its subject is the view itself, drawn as a piano
roll, staff or waterfall, as `audio-view` is Audio's. As under DEC-112, the
parts named after a tag follow it (`score-grid-toolbar`,
`score-sheet-page`…), the reference pages move and the old routes redirect,
no old tag stays registered, the classes, `define…Element` functions, events
and attributes keep their names, and the graph boxes keep their plugin
identifiers so saved projects load.

**Consequences:** breaking for markup, selectors and `::part()` rules written
for `0.4.0`; the [0.5.0 notes](release/0.5.0.md) list it. A host that keeps
an old tag registers the class under it, such as
`defineScoreGridViewElement('score-grid-view')`.

**Owner:** [View families](design/VIEW-COMPONENTS.md) and the
[Score Components](../doc/src/content/docs/score/element/index.mdx) inventory.

**Verification:** Score's View registration test finds the three new tags and
none of the old; the style-contract tests hold each Element to its renamed
parts; the documentation check finds every page at its route and the old
routes redirect.


## DEC-129 — A score is arranged for guitar once, and the pitch view reads it

**Date / status:** 2026-12-04; accepted at the repository owner's request
that `<score-pitch>` show the real notation and the way a guitar is really
played, and that `<score-view>` gain guitar tablature. (DEC-114 to DEC-127
are taken by the `uikit-objects` branch.)

**Problem:** the pitch view's staff drew every sounding note as a whole note,
and its fretboard placed each instant's notes on their own, so an arpeggio
became one note at a time and every other string was marked; a guitarist
holds a shape and plucks within it.

**Decision:**

1. **Arranging is View core.** `arrangeForGuitar(score, {tuning, frets,
   foldOctaves})` in `@webmusic/score/view` gives every note one string and
   fret: notes struck together take one shape (one note to a string, the
   fretted notes within four frets, open strings where they serve), and a
   path through the piece keeps the hand's four-fret window still — a shift
   costs most, for moving at all and per fret, so a passage holds a position
   and crosses strings rather than climbing one — and never cuts off a note
   still ringing on its string unless it must. Notes beyond
   the guitar move by octaves; what six strings cannot hold at once is
   reported, the bass and the top kept first. Runs played without moving the
   hand within one bar are its shapes. A tie is one held note: all its parts
   have the string and fret it was struck on, and a part the hand cannot hold
   on to is let go. `soundingAt` of the arrangement says what sounds, one place
   to a string, the last struck, for the tablature and the fretboard alike.
2. **The pitch view reads the score it follows.** When the followed player
   names its sounding notes and score, the staff draws each as written —
   value, dots, spelling, staff and voice, two voices stemmed apart — on a
   staff of one width whose chord never moves; the fretboard shows the
   arrangement's shape at the playhead, held notes faint and the ones
   sounding full, and nothing on strings the hand does not use. A MIDI-only
   source keeps its readout spelling, and its fretboard keeps each held note
   where it was put.
3. **Tablature follows the same arrangement.** `<score-view type="tab">`
   (and `renderTabVisualizer`) draws the fret of each note on its string,
   bars at a fixed scale with room for two-digit frets, the rhythm of the
   attacks below the strings (stems, beams within a beat, dots, triplet
   numbers) and the string names and TAB sign held at the left; it scrolls
   with the playhead like the staff, and a sounding fret is inverted, not
   only recoloured. `tuning` and `frets` reach the arrangement, so the neck
   and the tab never disagree. Guitar techniques and their symbols are a
   later step in STATUS VIEW-02.

**Alternatives considered:** fingering each instant alone (what the
fretboard did); one fixed position for the whole piece, which most music
cannot keep; a full fingering model with finger numbers, which no
component here draws.

**Owner:** [View families](design/VIEW-COMPONENTS.md) and the
[`<score-pitch>`](../doc/src/content/docs/score/element/view/score-pitch.mdx)
and [View API](../doc/src/content/docs/score/api/view.mdx) references.

**Verification:** the arrangement's tests hold the open C chord to x32010,
an arpeggio to one shape whose returning notes keep their strings, octave
folding and the six-string limit, and all of Arabesque No. 1 to strings
that never carry two struck notes and shapes within reach; a quick rising
arpeggio to one position across four strings, and Arabesque's shapes and
hand travel to bounds the earlier weights broke; the pitch view's
tests hold written values and voices, a fixed width and head position, the
held shape and the live note kept in place; the tablature's tests hold its
rhythm values, its bars and columns, its frets on their strings, the notes
lit at a time and its scrolling. How it reads to a guitarist is
the owner's to accept.

## DEC-130 — A note carries how a guitarist plays it, and the tablature writes it

**Date / status:** 2026-12-04; accepted at the repository owner's request
that guitar tablature carry the symbols of guitar music. (DEC-114 to DEC-127
are taken by the `uikit-objects` branch.)

**Problem:** tablature has signs of its own — hammer-ons, pull-offs, slides,
bends, vibrato, harmonics, palm muting, let ring — and a written string and
fret. The note model held none of them, MusicXML's `<technical>` marks were
dropped on import, and `<score-view type="tab">` could only draw a note where
the arrangement put it, struck plainly.

**Decision:**

1. **The note holds the technique.** `Note.guitar` is a `GuitarTechnique`:
   `string` (1 the highest), `fret`, `from` (`hammer-on`, `pull-off` or
   `slide`: reached from the note before it on its string), `bend`
   (`semitones`, `preBend`, `release`), `vibrato`, `harmonic` (`natural` or
   `artificial`), `palmMute` and `letRing`. It is validated and frozen at
   construction, kept by JSON and by editing; a sheet edit that changes the
   pitch drops the fret, which no longer matches.
2. **MusicXML reads and writes it.** Import takes `<technical>` string, fret,
   hammer-on and pull-off stops, bends, harmonics and `other-technical` P.M.
   or let ring; `<slide>` and `<glissando>` stops; `<wavy-line>` spans as
   vibrato; and P.M. or let ring written as words, alone or with a dashed
   line, on the notes they hold for, without reporting the line as an
   unsupported direction. Export writes the same marks, the start of a
   hammer-on, pull-off or slide on the note it leaves.
3. **The arrangement follows the score.** A note whose technique names a
   string is played there and never left out unless another note struck with
   it holds that string; a note reached by a hammer-on, pull-off or slide is
   kept on the string of the note before it. A slur joining two single notes
   of a voice that the arrangement puts on one string, legato and within four
   frets, is read as a hammer-on going up or a pull-off coming down — the
   only technique the arrangement adds, as a guitarist plays a slur. It is not
   read so when another voice strikes that string between the two notes.
4. **The tablature writes the signs.** An arc with `H` or `P`, a slide's line
   with `sl.`, a bend's arrow with its amount and a release's arrow back, a
   wavy line, a natural harmonic's fret in angle brackets and `A.H.`, P.M. and
   let ring with a dashed line; the rows over the strings grow only when a
   score has bends, vibrato, P.M. or let ring.

**Alternatives considered:** a list of technique words, as articulations
are, which cannot carry a string, a fret or a bend's amount; drawing P.M.
and let ring from the score's text alone, which does not say which notes they
hold for; reading every slur as legato whatever the strings, which no
guitarist can play.

**Owner:** the [Score API reference](../doc/src/content/docs/score/api/index.mdx)
for `Note.guitar`, the [I/O reference](../doc/src/content/docs/score/api/io.mdx),
the [View API](../doc/src/content/docs/score/api/view.mdx) for the arrangement
and [`<score-view>`](../doc/src/content/docs/score/element/view/score-view.mdx)
for the tablature.

**Verification:** a MusicXML fixture marked with every technique is read,
written and read again and kept through JSON; invalid techniques reject; the
arrangement's tests hold a written place, a placed note out of the hand's
reach, a hammered note on its predecessor's string and slurs read as
hammer-ons and pull-offs only when legato on one string; the tablature's
tests hold each sign where the fixture marks it and the rows over the strings
only when needed. Dead notes, tapping, slides into or out of no note, and
tremolo picking are not represented.

## DEC-131 — The metronome and the microphone are strips of objects, and the kit gains the steps of a cycle

**Date / status:** 2026-12-05; accepted at the repository owner's request,
after a review found five official Components still drawing controls of
their own, that every component's interface be broken into objects
(DEC-110). It is the first of those five steps.

**Problem:** `<score-metronome>` and `<audio-microphone>` (DEC-108) drew
their buttons, their beat cells and their level bar themselves, from a
`render/strip.ts` in each package. They imported no deprecated entry, so
stage 3 of UIKIT-01, which went entry by entry, never reached them; but
DEC-110's second rule asks every official Component to compose its
interface from the kit's objects. The kit had no object for a row of steps
with one lit, and no glyph for a microphone or a tap.

**Decision:**

1. **The kit gains the steps of a cycle.** `mountSteps` in
   `@webmusic/ui/signal` draws a cell per step, the `current` one inverted
   and the `accents` shaded, from what `read()` returns; it shares the
   signal objects' options and handle, is an `img` named by its label, the
   step and the count, and is documented with the Readouts, whose canvas
   shows the beats of the Arabesque bar playing. Its contract is `steps`.
2. **The kit gains two glyphs.** `ControlGlyph` adds `microphone` and
   `tap`, for a toggle, a button or `createControlGlyph`.
3. **`<score-metronome>` is a strip of objects:** a toggle with the play and
   stop glyphs and the names "Start the metronome" and "Stop the
   metronome", the steps of the bar, the tempo's number and a button with
   the tap glyph. **`<audio-microphone>`** is a toggle with the microphone
   glyph and the names "Open the microphone" and "Close the microphone",
   then a cell of the level object and the status. Each strip is its
   Element's own; `render/strip.ts` is gone from both packages.
4. **What changes for a page:** the parts `score-metronome-beat`,
   `audio-microphone-track` and the old meaning of `audio-microphone-level`
   are retired; the toggle, tap, beats and level parts now name the places
   the objects sit in, and the objects are styled through their own
   contracts. As with every toggle that has names for its two states, the
   toggles say what a press does and set no `aria-pressed`.

**Alternatives considered:** keeping the beat cells as the metronome's own
picture, which leaves a control-like row outside the kit for the next
component to copy; a matrix or tabs for the beats, which take input a beat
display must not; one glyph set in each package, which the kit's glyphs
already replace.

**Owner:** the [Readouts](../doc/src/content/docs/uikit/readouts.mdx) and
[Values](../doc/src/content/docs/uikit/values.mdx) pages, and the
[`<score-metronome>`](../doc/src/content/docs/score/element/play/score-metronome.mdx)
and [`<audio-microphone>`](../doc/src/content/docs/audio/element/play/audio-microphone.mdx)
references; STATUS UIKIT-01.

**Verification:** the steps object's tests hold its cells, current and
accented steps, its name and its count; the glyph test holds the two new
glyphs on a toggle and a button; each Element's tests hold its strip of
objects, no control of its own, and its behaviour as before; the style
contract tests hold both Elements and the new object.

## DEC-132 — The audio clip editor's toolbar, cards and gain HUD are objects, and the kit draws the editors' glyphs

**Date / status:** 2026-12-05; accepted at the repository owner's request
that every part of a component's interface be an object imported from the
UI Kit (DEC-110). It is the second of the five steps DEC-131 began.

**Problem:** `<audio-clip-view>` drew its toolbar of some thirty icon
buttons, its tempo field, its gain HUD and the buttons and fields of its
cards itself, with an icon table of its own. None of it came from the kit,
and the kit had no glyph for an editor's tools.

**Decision:**

1. **The kit draws the editors' glyphs.** `ControlGlyph` gains `select`,
   `razor`, `points`, `cut`, `copy`, `paste`, `delete`, `trim`, `silence`,
   `fade-in`, `fade-out`, `marker`, `process`, `snap`, `lines`, `undo`,
   `redo`, `zoom-out`, `zoom-in`, `fit`, `values`, `grid`, `grid-edit`,
   `downbeat`, `earlier`, `later`, `widen`, `narrow`, `double`, `half` and
   `grid-clear`, each one meaning; the clip view keeps no icon of its own.
2. **Each control is an object of the kit, in a place named for its
   action** (`data-clip-action`): a mode or a view switch is a toggle, an
   action a button (`×2` and `×½` with their text), the fade curve and the
   beats per bar a menu whose card opens over the clip view, the tempo a
   number, and the gain HUD a dial. A drag of the tempo or the dial is one
   edit, made when it is let go; a dial's arrow key applies a decibel at
   once.
3. **The process and values cards keep their shell** — scrim, frame,
   caption — which is the clip view's layout; their close, choices, fields
   and actions are a button, buttons, numbers and buttons of the kit.
4. **What changes for a page:** the part `audio-clip-view-tool-button` is
   now `audio-clip-view-tool`, the place of an object;
   `audio-clip-view-tool-readout` is gone; the fade curve and beats-per-bar
   cards are the kit's menu cards. A selector for a native button or input
   in the clip view finds it inside the object.

**Alternatives considered:** a glyph the caller draws, passed to the kit,
which leaves each editor carrying its own pictures; a kit object for a
whole card, which DEC-110 keeps the component's.

**Owner:** the [`<audio-clip-view>`](../doc/src/content/docs/audio/element/view/audio-clip.mdx)
reference and the [Values](../doc/src/content/docs/uikit/values.mdx) page;
STATUS UIKIT-01.

**Verification:** the clip view's tests hold every control of its toolbar,
cards and HUD inside an object and every icon inside an object, and its
editing, Grid Edit, cards and gain HUD as before through the objects; the
style contract test holds the parts and the objects it uses.

## DEC-133 — The kit gains a field of text

**Date / status:** 2026-12-05; accepted with DEC-131's work, at the
repository owner's request that every control of a component come from the
UI Kit.

**Problem:** `<score-grid>`'s note form takes an onset and a length in
quarters as fractions such as `3/2`, which no number box can hold. The kit
had a number box and a message box, and no field of text, so the editor drew
its own input.

**Decision:** `mountText(host, binding, options?)` in `@webmusic/ui/controls`
is a field of one line of text bound to `{value, placeholder?, disabled?}`.
What is typed is the field's own until Enter or leaving it sends it to
`setValue`, one value per entry; Escape gives back the bound text. Whether
the text is allowed, and what it means, is the binding's. It is shown with
the Values and styled through its contract `text`. It is not yet a control
kind of the Kernel or an object Studio places; that waits for a graph that
needs one.

**Alternatives considered:** a number box that also takes fractions, which
gives one object two meanings; a `type` option on the number box for text,
which would make its drag and arrow keys mean nothing for a name.

**Owner:** the [Values](../doc/src/content/docs/uikit/values.mdx) page;
STATUS UIKIT-01.

**Verification:** the object's test holds what is typed until Enter or
leaving sends it, Escape giving the bound text back and a blur with nothing
typed sending nothing; the style contract test holds its parts; the Values
canvas holds its card.

## DEC-134 — The note grid's toolbar and values card are objects

**Date / status:** 2026-12-05; accepted with DEC-131's work, at the
repository owner's request that every control of a component come from the
UI Kit. It is the fourth of the five steps DEC-131 began.

**Problem:** `<score-grid>` drew its toolbar of icon buttons, its card of
snap values and its form of note values — a list of existing notes, fields
for the onset, length, pitch and velocity, a list of parts and the Insert
and Apply buttons — with native controls and an icon table of its own.

**Decision:**

1. **Each control is an object of the kit, in a place named for its tool**
   (`data-grid-tool`): the select and draw tools, the velocity lane and the
   values card are toggles; zoom, delete, undo, redo and a card's close are
   buttons; the snap is a menu whose card opens over the grid. The kit gains
   the glyphs `draw`, `velocity`, `rows-shorter` and `rows-taller`; the grid
   keeps no icon of its own.
2. **The values card is a form of objects.** The existing note and the part
   are menus, the onset and the length text fields (DEC-133) that take a
   quarter count or a fraction, the pitch and the velocity numbers, and
   Insert and Apply buttons (`data-grid-action`). Each field's caption is the
   part `score-grid-caption`. Enter in a field and Apply both apply the
   values, as before; a read-only grid disables every object.
3. **`/view/render` composes the kit.** The grid renderer imports
   `@webmusic/ui/controls`, so Score's `/view/render` entry, and the React
   entry that imports it, need the optional peer `@webmusic/ui`, as Audio's
   `/view/render` already does for its meter.
4. **What changes for a page:** the parts `score-grid-snap-value`,
   `score-grid-snap-options`, `score-grid-snap-option`, `score-grid-snap-blank`
   and `score-grid-select` are gone; `score-grid-tool-button`,
   `-snap`, `-lane-toggle`, `-zoom-button`, `-delete-button`,
   `-history-button`, `-values-toggle`, `-card-close`, `-input` and `-action`
   now name the place of an object, and carry no state of their own; the
   snap card is the kit's menu card (`menu-card`). A selector for a native
   button, input or select in the grid finds it inside the object.

**Alternatives considered:** loading the controls with a dynamic import so
`/view/render` stays free of the peer, which would build the toolbar a turn
after the grid and leave a renderer half-drawn; keeping native inputs in the
form, which leaves the grid the one editor whose fields are not the kit's.

**Owner:** the [`<score-grid>`](../doc/src/content/docs/score/element/view/score-grid.mdx)
reference; STATUS UIKIT-01.

**Verification:** the grid's tests hold every control of its toolbar and
values card inside an object and every icon inside an object, and its snap,
note picker, form and history as before through the objects; the style
contract test holds the parts and the objects it uses; the architecture
check allows the peer on `/view/render` and `/react` only.

## DEC-135 — The notation sheet's toolbar is objects, and the kit's menu shows glyphs

**Date / status:** 2026-12-05; accepted with DEC-131's work, at the
repository owner's request that every control of a component come from the
UI Kit. It is the last of the five steps DEC-131 began.

**Problem:** `<score-sheet>` drew its toolbar — select and note input, the
note value, dot and rest, the accidentals, tie, delete, undo, redo, zoom and
the page and continuous views — and a card of the seven note values with
native buttons and an icon table of its own. The kit had no glyph for
notation, and its menu showed only text, while a note value is read from its
picture.

**Decision:**

1. **The kit draws notation's glyphs.** `ControlGlyph` gains `dot`, `rest`,
   `flat`, `natural`, `sharp`, `tie`, `page`, `flow`, `larger`, `smaller`
   and the note values `note-whole`, `note-half`, `note-quarter`,
   `note-eighth`, `note-16th`, `note-32nd` and `note-64th`, whose black
   heads are filled. `larger` and `smaller` scale a whole view, where
   `zoom-in` and `zoom-out` widen and narrow time.
2. **A menu may show glyphs.** `MenuOptions.glyphs` gives a glyph for each
   item: the menu shows the current item's glyph in place of its text and the
   card each choice's glyph before its text, the part `menu-glyph`; the item
   text stays the name, so the trigger still reads `Note value: Quarter note`.
3. **Each control of the sheet is an object of the kit, in a place named for
   its action** (`data-sheet-action`): the modes, the dot and the two views
   are toggles, the rest, accidentals, tie, delete, undo, redo and zoom
   buttons, and the note value a menu of glyphs whose card opens over the
   sheet. The sheet keeps no icon and no card of its own.
4. **What changes for a page:** the parts `score-sheet-overlay`, `-card`,
   `-card-header`, `-card-title`, `-card-close`, `-duration-options` and
   `-duration-option` are gone, and with them the token
   `--wm-score-sheet-scrim`; the note-value card is the kit's menu card,
   whose backdrop is `--wm-control-scrim`, then `--wm-scrim`.
   `score-sheet-tool-button` and `-duration-button` now name the place of an
   object, with no state of their own.

**Alternatives considered:** a menu of text such as the grid's snap, which
gives up the pictures a notation program is read by; a button with the
current glyph that opens a card of toggles, which makes the sheet keep a
card of its own and a button that changes its glyph.

**Owner:** the [`<score-sheet>`](../doc/src/content/docs/score/element/view/score-sheet.mdx)
reference and the [Values](../doc/src/content/docs/uikit/values.mdx) page;
STATUS UIKIT-01.

**Verification:** the sheet's tests hold every control of its toolbar inside
an object and every icon inside an object, the modes, dot and views pressed
as the settings say, and the note value chosen through the menu's card; the
kit's tests hold each notation glyph its own and the glyph menu's cell, card
and choice; the style contract tests hold the parts and the objects used.

## DEC-136 — A check keeps every control of the packages' Components an object of the UI Kit

**Date / status:** 2026-12-05; accepted at the repository owner's request
that every control of every component be an object imported from the UI Kit.
It closes the work DEC-131 began.

**Problem:** UIKIT-01 had measured its progress by the deprecated
component-level entries a Component imported, so five Components that never
imported one kept controls of their own until DEC-131–135, and the review
that found them was by hand. Score's React `PlayerControls` also drew its own
play button, icons and seek track. Nothing kept a new hand-built control out.

**Decision:**

1. **`PlayerControls` composes the kit.** Score's React strip mounts the UI
   Kit's play toggle (`glyph: 'play'`, named Play or Pause) and seek slider
   (`commit: 'release'`, read as `0:12 of 1:30`), as `<score-player>`'s strip
   does. Its `--webscore-react-*` sizes and colours still apply, through the
   objects' tokens; the arrow keys now step the slider by a twentieth, where
   they moved a second.
2. **`check:architecture` rejects a control of a Component's own.** The
   policy `scripts/component-controls-policy.mjs` scans Score, Audio and
   Bridge source, comments aside, for a native `button`, `input`, `select` or
   `textarea` created or written as markup, a widget role (`slider`,
   `button`, `switch`, `option` and the rest) given to a node of their own,
   an icon drawn on the kit's 24-unit grid, and a node made editable as text.
   The UI Kit, where objects are made, and the Kernel are not scanned.
3. **A musical surface is listed with its reason.** A surface that is the
   music itself, which a click or a key acts on, is not a control an object
   could stand in for. The one listed is Audio React's `WaveformView`, whose
   waveform takes the `slider` role while it seeks a player; a row that
   matches nothing any more fails the check, so a stale row hides nothing.

**Alternatives considered:** counting deprecated imports, which is how the
five were missed; a lint rule per package, which would need a configuration
in each and would not read JSX and HTML strings alike.

**Owner:** [Architecture's executable policy](ARCHITECTURE.md#executable-policy-and-documentation-authority),
[Visual design: Toolbars](design/VISUAL-DESIGN.md#toolbars) and the
[Score React](../doc/src/content/docs/score/api/react.mdx) reference;
STATUS UIKIT-01.

**Verification:** the policy's tests find each kind of control in TypeScript,
JSX and HTML strings, leave the kit's objects, role reads and drawings alone,
skip comments and hold the exemption to its source, rule and detail; run on
the sources before DEC-131 it finds every hand-built control the five
Components and `PlayerControls` had. `PlayerControls`' tests hold its toggle
and slider inside the kit's objects and its seeking on the transport's axis.

## DEC-137 — The note grid's key column is the UI Kit's keyboard, one row per pitch

**Date / status:** 2026-12-05; accepted at the repository owner's request
that every official Score Component take the UI Kit's objects rather than
draw its own, with the owner's choice to move the grid's keys, ruler and the
pitch view's staff into the kit and keep the domain drawings in Score.

**Problem:** `<score-grid>` drew its column of piano keys itself, as SVG
rectangles one row per pitch beside its note rows. The kit's keyboard draws a
piano — white keys of one breadth, raised keys narrower between them — whose
keys cannot line up with a piano roll's equal rows.

**Decision:** `KeyboardOptions.layout` takes `'rows'`: every key, white or
raised, is one equal row of the pitch axis, so key `n` lines up with a
roll's row `n`; a raised key keeps its shorter depth, and `whiteKeyWidth`
sets a row's breadth. The default `'piano'` is unchanged. The grid's
`score-grid-keys` place holds a read-out kit keyboard, `direction: 'right'`,
filling the rows, with the octave names on each C as `keyLabels`. The grid's
part `score-grid-keys` is now a box, the place of the keyboard; the key
rectangles and their `data-key` are gone.

**Alternatives considered:** a fitted piano keyboard beside the rows, whose
keys would not meet the rows they name; a piano-roll object in the kit, which
would move the roll itself out of Score.

**Owner:** the [Readouts](../doc/src/content/docs/uikit/readouts.mdx) page
and the [`<score-grid>`](../doc/src/content/docs/score/element/view/score-grid.mdx)
reference; STATUS UIKIT-01.

**Verification:** the kit's test holds each key one row, pitch rising, a
raised key centred on its own row, and the piano layout unchanged; the grid's
test holds its key column a rows keyboard with a key per row and names on C;
in a browser each note of Arabesque sits on its key's row.

## DEC-138 — The note grid's ruler is the UI Kit's timeline, drawn alone

**Date / status:** 2026-12-05; accepted with DEC-137.

**Problem:** `<score-grid>` drew its ruler of bars and beats itself, while the
kit's timeline draws a ruler only above a lane of regions and a seek range.

**Decision:** `TimelineOptions.lane: false` draws the ruler alone — no lane,
regions, selection, loop or seek range, with the playhead running down the
ruler — and `surface: 'none'` leaves the frame to the view that holds it. The
grid's ruler row holds such a timeline in its new place
`score-grid-ruler-track`, given a tick at each bar line named by its number
and, once beats have room, a minor tick named `bar.beat`, and the playhead in
quarters. The grid keeps its own playhead line through the rows, as every
view of the score does.

**Alternatives considered:** the timeline with its lane hidden by the grid's
stylesheet, which would leave a seek range to the keyboard and screen reader
under a ruler that seeks nothing.

**Owner:** the [Readouts](../doc/src/content/docs/uikit/readouts.mdx) page
and the [`<score-grid>`](../doc/src/content/docs/score/element/view/score-grid.mdx)
reference; STATUS UIKIT-01.

**Verification:** the kit's test holds the ruler alone with its playhead and
no seek range; the grid's test holds its ruler a lane-less timeline naming
its bars; in a browser the bar ticks meet the bar lines and the playhead on
the ruler meets the one through the rows.

## DEC-139 — The UI Kit's staff draws written values, and the pitch view's staff is that staff

**Date / status:** 2026-12-05; accepted with DEC-137. The kit's written
values began as another session's uncommitted draft on the `uikit-objects`
branch, numbered DEC-131 there; at the owner's instruction it was taken over
here and renumbered.

**Problem:** under DEC-129 `<score-pitch type="staff">` engraved its chord
with VexFlow in Score, because the kit's staff drew filled heads without
stems, so the pitch view drew a staff of its own while the kit had one.

**Decision:**

1. **The kit's staff draws written values.** A `StaffMark` may carry `value`
   (`'whole'` … `'sixty-fourth'`), `dots`, `voice` and `staff`: a whole or
   half note's head is hollow, a half note and shorter has a stem shared by
   its voice's chord on its staff, an eighth and shorter flags, and two
   voices on one staff stem apart. `fit: 'content'` draws the staff only as
   wide as it needs, keeping room for five accidentals and for a stem above
   and below the lines, so it holds its size as notes come and go.
2. **The pitch view's staff is the kit's.** Score's core gains
   `writtenStaffMarks`, which writes the sounding notes as the score writes
   them — spelling, value, dots, staff, and voice, the highest chord of a
   staff stemmed up and the others down — and `<score-pitch>` hands them to
   `mountStaff` with the clefs. A MIDI-only source draws whole notes in the
   readout spelling. `view/render/pitch-staff.ts` is gone; VexFlow stays in
   the staff renderers of `<score-view>` and `<score-sheet>`.
3. **What changes for a page:** the parts `score-pitch-staff` and
   `score-pitch-staff-svg` and the tokens `--wm-score-pitch-staff-*` are gone;
   the staff is styled through the kit staff's parts and tokens.

**Alternatives considered:** keeping VexFlow in the pitch view, which leaves a
Score Component drawing an object the kit has; building the values here
apart from the draft, which would have made two of them to merge.

**Owner:** the [Readouts](../doc/src/content/docs/uikit/readouts.mdx) page
and the [`<score-pitch>`](../doc/src/content/docs/score/element/view/score-pitch.mdx)
reference; STATUS UIKIT-01.

**Verification:** the kit's tests hold stems, flags, dots, two voices and the
fitted width; Score's tests hold the written marks and the pitch view's staff
— values, dots, stems apart, one flag on an eighth — at one size whatever
sounds; in a browser Arabesque's chords keep one width.

## DEC-140 — Audio Analyze reads a mix: hits, bars, notes, chords, stereo and sections are API

**Date / status:** 2026-12-05; accepted at the repository owner's request
that a developer who draws a recording should write its page, not the
analysis under it. (DEC-114 to DEC-127 are taken by the `uikit-objects`
branch and DEC-131 to DEC-139 by `uikit-objects-editors`.)

**Problem:** the owner measured the packages against a player that draws one
track in sixty ways — instruments, scenes and whole-track prints. Its
pictures share about a dozen facts about the recording. The Analyze API
supplied the raw ones (peaks, spectrum, loudness, onset times, tempo, key, a
pitch track); for the rest a developer had to write signal processing: telling
kick from snare from hat, finding the first beat of the bar, following a bass
line under drums, reading the notes and the chord that sound now, measuring
width and where a register sits between the channels, and finding where the
recording changes. A first attempt at each showed how much judgment they
hold: a low-band onset detector doubled every kick where its tail beat
against the bass, and a chroma made by folding FFT bins read a piano piece in
E major as A major. Two defects were found on the way: `detectTempo` reported
120 BPM for every signal, and `extractFeatures` threw on `spectralFlux` and
returned zeros for the spectra.

**Decision:**

1. **These estimates are functions of `@webmusic/audio/analyze`**, stateless
   and DOM-free like the rest of the entry: `detectDrumHits`,
   `detectOnsetEvents` (and a band on `detectOnsets`), `detectDownbeats`,
   `segmentPitchNotes` (and a register on `trackPitch`),
   `computeChromaFrames`, `chromaFromSpectrum`, `chordFromChroma`,
   `detectAudioChords`, `measureStereo`, `trackStereo`, `measureStereoBands`
   and `detectSections`. Each returns plain data with seconds as its time
   axis. They add no Element: DEC-035 to DEC-037 keep whole-clip results in
   API and Headless, and what a page draws from them is the application's.
2. **Each states what it assumes.** A drum hit is a register and a shape of
   rise, not a separated source; the number of beats in a bar is given, not
   detected; a chord is a root and a quality from energy; a section's role
   describes its level and place, not musical form. Every result that is a
   choice among candidates carries a confidence or the candidates' scores, so
   an application can show or override it.
3. **The bar is read from the grid.** `detectDownbeats` returns the given
   `BeatGrid` with its downbeats, and `BeatGrid.positionAt` reads bar, beat
   and phase with the fields of Kernel's `tempoGridPosition`. Kernel still
   knows no `BeatGrid`.
4. **The key histogram counts spectral peaks.** `computeChromagram`, and so
   `detectAudioKey`, adds each partial to the class of its own refined
   frequency instead of folding every bin. This changes their results; the
   options and defaults stay.
5. **The session and the Worker run them as tasks** (`drums`, `downbeats`,
   `notes`, `chords`, `sections`, `stereo`), each computing the input it
   needs, and a result that crossed the Worker boundary gets its `BeatGrid`
   instances back.
6. **Filters are designed in the root.** `designBiquad` joins `applyBiquad`
   there, as pure arithmetic shared by analysis and metering.
7. **Audio names chords without Score.** The triad templates are in Audio,
   as the key profiles are; inversions, spelling and Roman numerals stay with
   `@webmusic/score/analyze`, which reads notes.
8. **A recording is read as it is played: out of silence.** A rise needs a
   frame to rise from, so `detectOnsets`, `detectOnsetEvents` and
   `detectDrumHits` lead the signal in from silence and report sound on its
   first sample — the downbeat a loop is cut on — at `0`. `detectDrumHits`
   fades the first 3 ms in and asks an opening hit to fall back, so the step
   of a recording cut inside a sound is not a hit. `fromSilence: false` reads
   an excerpt of a longer signal, which is how a session reads the window it
   recomputes around an edit.

**Alternatives considered:** leaving these as recipes in the documentation,
which is what the owner's review rejected: a recipe is still the developer's
algorithm to maintain. One `analyzeTrack` that returns everything, which
hides which estimate costs what and couples their options. Source separation
or a learned transcriber as the default, which would put a model download
behind a groove readout; `transcribe` keeps that path, as an optional peer.
Elements for hits, bars or sections, which DEC-035 retired once already.

**Consequences:** the entry grows by twelve functions and their types, the
result of `detectAudioKey` changes for recordings whose low partials the old
folding smeared, and `detectOnsets` reports one more onset, at `0`, for a
channel that sounds from its first sample. The estimates are heuristics with stated limits, and
their accuracy on real music is unmeasured (STATUS AUDIO-ANALYZE-02, beside
ANALYZE-01). Not decided here: detecting the metre, a live tempo tracker,
gated loudness and true peak for a live signal, and telling a sustained part
from a melodic one.

**Owner:** the [Audio Analyze API](../doc/src/content/docs/audio/api/analyze.mdx),
the [Audio API](../doc/src/content/docs/audio/api/index.mdx) for
`BeatGrid.positionAt` and `designBiquad`, and the
[session](../doc/src/content/docs/audio/headless/analyze/audio-analysis-session.mdx)
and [realtime analyzer](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx)
pages for the tasks and the banded transient detector.

**Verification:** a synthetic stereo mix with a known ground truth — kick,
snare, hat, a gliding bass, a lead, a detuned pad, four sections in D major —
is read by every function, at two sample rates for the drum hits; each test
states the failure it guards (the swell of a kick tail against the bass, a
chord's implied fundamental, a beat that leans toward a related chord, a
chord change in a sparse intro read as a section). The tempo, feature and key
tests were run against the unfixed source and fail there. One real recording,
Arabesque No. 1, was read once by hand: E major, chords of E major, and in a
piece without drums one false snare, one false hat and 26 low struck notes
read as kicks. No test measures accuracy on real music.

## DEC-141 — An app chooses and a component computes: streams, values and events, the Session and an app's own values

**Date / status:** 2026-12-05; accepted by the repository owner, who asked
that a person be able to build music software of application grade in Studio
through a clear interface — interaction on the beat, a workstation, audio
computation — reviewed the proposal written for it and took its
recommendation on every open choice. It refines DEC-091 rule 2 and DEC-092
rules 2 and 3. (DEC-131 to DEC-139 are taken by `uikit-objects-editors` and
DEC-140 by the Audio Analyze change.) Nothing is implemented.

**Problem:** DEC-092 made an app a page whose components are connected by
choice, and the editor that followed offers three choices: what a component
follows, hears and takes notes from. Software needs more than streams. A
score must reach a text, a press must start the Session, a judge's result
must drive a counter, and the app must hold a value of its own. With no way
to choose these, the only route was to build the whole of an app inside one
component, which is the graph DEC-092 took out of the App editor.

**Decision:**

1. **An app chooses; a component computes.** An app holds no object, no cord
   and no script. A count, a comparison of many things, a loop or code is a
   component, built in the Component editor.
2. **Three kinds of endpoint.** A stream is a `source`, `audio` or `note`
   port. A value is a parameter: one a component publishes, one of the app's
   own, or one of the Session's. An event is a `message` port, a gesture on a
   page node, or an event of the Session.
3. **Three kinds of choice.** *Follows* joins a stream to an inlet as a
   connection, or a value to a value as a binding (DEC-100). *When … do …*
   joins an event to actions. *Shown while* joins a value to whether a node
   is shown. A choice between two components is project data the Kernel
   runtime applies, so it holds when the project is mounted without its page;
   a choice the page takes part in is page data.
4. **A `when` decides little.** It may filter by the event's word and compare
   its first number once. It holds no other logic.
5. **The Session is an endpoint of every app.** A Kernel Headless class,
   `SessionControl`, takes commands by message (`play`, `pause`, `stop`,
   `toggle`, `seek`, `loop`, `tempo`) and sends `beat`, `bar`, `start`,
   `stop`, `end` and `loop` with the times they sound. An app's project holds
   one, as it holds the speakers; the page does not place it.
6. **An app has values of its own.** They are the parameters its project
   publishes at its own level, with DEC-100's types. So an app's project
   holds its components, the speakers, the Session's control and the app's
   values, and none of the last three is on the page.

**Alternatives considered:** cords over the page, which DEC-092 rejected;
a script or an expression at the level of the app, which begins a second
logic system beside the graph; an app's values kept in the page, which a
binding cannot target and a host cannot read through `params`; a button
component for every Session command, which makes the commonest action of an
app the most laborious.

**Consequences:** Kernel gains `SessionControl`. The App editor binds the
`message` family and bindings, and reads a component's face by name
(DEC-147). The work is ordered interaction on the beat, then computation,
then the workstation, in ten phases of the dated plan. Members named are
targets.

**Delivered (2026-12-08):** the App and Component layers are built and merged
into `dev`, so "nothing is implemented" above and "none yet" below, here and in
DEC-142 to DEC-148, speak of the day of the decision. Kernel's and Bridge's
tests cover APPS-A1 to APPS-A3. The owner's acceptance is open, and
[STATUS](STATUS.md#apps-01-accepted-and-not-built) lists what these decisions
accept and is not built.

**Owner:** [App layer](design/APP-LAYER.md); delivery in
[STATUS](STATUS.md), APPS-01; the application in the private repository
(DEC-072).

**Verification:** none yet. The contract's scenarios APPS-A1 to APPS-A3 name
the tests the first phase adds.

## DEC-142 — An app's page shows values, takes gestures and changes scene, and its schema and runtime are public

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
It extends DEC-092, whose rules 1 and 5 hold, and closes what STATUS LAYER-01
left open as a public schema for an app's `layout.page`. Nothing is
implemented.

**Problem:** DEC-092's page holds boxes, text and images that say nothing of
the music: a text cannot show a score, a box cannot be pressed, a page has
one view and a row or a column for a layout. And the page is read and
written only by the private editor, so an exported app can carry no behavior
of its page without carrying a copy of private code.

**Decision:**

1. **Text shows values.** A text node may hold fields that show a value, or
   the last number or word of an event, each with a format. A field writes no
   markup.
2. **Any node may be pressed.** `press` and `release` are events with the
   gesture's time on the audio clock (DEC-143); the page may name keys of the
   computer keyboard as events. A pressable node is a button to assistive
   technology.
3. **Actions.** A `when` sends a message to a component's inlet, sets, steps
   or toggles a value, commands the Session or goes to a scene, in order, at
   once or on the next beat or bar.
4. **A node is shown while a value is in a state.** A hidden node's
   components keep running.
5. **Scenes.** The page's first-level boxes may be scenes, one shown at a
   time by the app's `scene` value; the address follows it and the Session
   does not stop.
6. **Motion from a value.** A node's opacity, scale, rotation and tokens may
   follow a value, read each frame from the Session's clock, and stop for
   `prefers-reduced-motion`.
7. **Layout.** A box is a row, a column, a grid or a stack of layers; it may
   pin to an edge or be a stage of a fixed proportion; a style may have a
   second set for a narrow page. Nothing is positioned by coordinates.
8. **The page is a public contract.** A new Bridge entry,
   `@webmusic/bridge/app`, holds `parseAppPage`, `mountApp` and the page
   sources. The page carries a `version`: 1 is DEC-092's, read unchanged, and
   2 adds this decision. The App editor's Preview and its export use
   `mountApp`.

**Alternatives considered:** gestures only on components, which makes every
button a component; the page's runtime kept private, with each export
carrying a copy; the page inside `/component`, which gives a component's
entry an app's schema; free placement by coordinates, which does not reflow.

**Consequences:** Bridge gains an entry and a schema it must keep readable.
What a node may carry stays a short list that loads and runs nothing.

**Delivered (2026-12-08):** with DEC-141, as Bridge `/app`, whose tests cover
APPS-A4 to APPS-A6. DEC-155, DEC-183 and DEC-184 add to the page.

**Refinement (2026-12-24):**
[DEC-220](#dec-220--an-app-holds-its-page-and-a-document-replaces-it-whole-or-not-at-all)
says how an app's root holds its page and when the actions after a document
action are done, and
[DEC-210](#dec-210--a-key-for-what-has-the-focus-is-its-own-wherever-the-focus-is)
which keys the page leaves to what has the focus.

**Additions (2026-12-25):** a key the page names is a press in the app
wherever the focus is, so it starts the audio and opens the project's
microphone. The app and its address follow each other. One address names one
scene, so a second app on a page is mounted with `address: false`. A scene
with a condition is shown while it is the current scene and the condition
holds. A pressable node without a label is called by what it shows.

**Owner:** [App layer](design/APP-LAYER.md); delivery in STATUS APPS-01.

**Verification:** none yet; scenarios APPS-A4 to APPS-A6.

## DEC-143 — Time for interaction: a gesture has a time, commands land on the grid, a tempo has a downbeat and changes, and a judge grades

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
It takes on what DEC-077 and the shared-clock design left as later work: a
tempo with changes and commands quantized to the beat. Nothing is
implemented.

**Problem:** the Session schedules sound exactly, and nothing places a person
against it. A pointer or a key carries no time; a MIDI note carries a time on
`performance-seconds` that nothing maps to the audio clock; no latency is
read or calibrated. `seek` and `setLoop` take no time. The Session has one
tempo with no downbeat. And no module compares what was played with what was
expected.

**Decision:**

1. **A gesture has a time.** Kernel maps `performance.now()` and an event's
   `timeStamp` to the audio clock through the context's output timestamp and
   holds one calibration offset for the device. Messages from UI Kit controls
   and page gestures carry that time. The offset is device data a host
   keeps, and an official component measures it.
2. **Commands land on the grid.** `seek`, `setLoop` and `setRate` take
   `when`, as `play` does; a `Quantizer` passes a message on at the next grid
   line with its time.
3. **A tempo has a downbeat and changes.** The Session's tempo gains an
   anchor and optional changes; `MusicalTimeSource` answers through them, and
   an app chooses what the tempo follows: a number, a player's score or the
   beat analysis of a recording.
4. **A judge grades.** Kernel adds `judgeTiming` and `TimingJudge`: expected
   notes scheduled ahead, played notes, a timed result with the error and a
   grade, and `score`, `combo` and `accuracy` as values.
5. **A score's notes are a stream.** Score adds a Headless source that emits
   a score's notes on the Session ahead of their time.
6. **A chart is a score.** The lane view is `<score-view type="waterfall">`
   with a `lanes` attribute and an input for what was played; a chart is
   edited in the roll and saved with the project (DEC-086, DEC-087).

**Alternatives considered:** judging by when a handler runs, which measures
the main thread; a tempo map inside the Session's clock, which DEC-077
rejected and which this keeps out of the clock's affine math; a neutral lane
view over a Kernel sequence, which would need a second editor and a second
player for what a score already is.

**Consequences:** the tempo change touches every consumer of musical time
and has a phase of its own, with one tempo as the unchanged default.
Browsers report output latency unevenly, so acceptance is on a device.

**Delivered (2026-12-08):** with DEC-141. Kernel's tests cover APPS-A7 to
APPS-A10, and Bridge's a tempo that follows a score.

**Refinement (2026-12-24):** under
[DEC-195](#dec-195--what-follows-a-session-reads-the-passes-it-plays-and-a-message-acts-at-its-own-time)
`pause` takes a `when` that has passed or comes within 0.1 s, and `seek` one
that comes within 0.1 s, as a message brings them; `play` takes any time
ahead, and `setRate` and `setLoop` take none. A `Quantizer`, like an action
with `at`, waits for the line and not for the clock time the line had when it
was given.
[DEC-209](#dec-209--what-a-browser-says-is-heard-has-one-reading-in-kernel)
gives part 1 one reading of the browsers' output timestamps.
[DEC-208](#dec-208--a-judge-grades-a-press-by-when-it-was-made-and-waits-while-its-note-may-still-come)
says when the judge of part 4 answers, what it waits for and what it forgets.

**Owner:** [App layer](design/APP-LAYER.md#p7-time-for-interaction) and, for
the clock, the [shared-clock design](design/SHARED-CLOCK-INJECTION.md);
delivery in STATUS APPS-01.

**Verification:** none yet; scenarios APPS-A7 to APPS-A10.

## DEC-144 — Measurements leave their analyzers

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
Nothing is implemented.

**Problem:** an analyzer draws what it measures and sends it nowhere. No
manifest of an analysis component has an output, so a level cannot move a
picture, an onset cannot fire an action, and the result of an offline
analysis cannot reach a graph or an app.

**Decision:**

1. **Every analyzer has outputs.** Its module sends what it measures as
   timed messages at a bounded rate — level, pitch, onset, bands, and
   Score's chord, key and degree — and its manifest lists them.
2. **An offline analysis is a job with a result.** Audio adds a Headless job
   over its Analyze API (DEC-140): a named buffer and a kind in, one message
   out.
3. **Two converters in Bridge.** A beat analysis becomes the Session's tempo
   (DEC-143); onsets become a note track.
4. **A script may read and write a named buffer** through functions its host
   offers, as copies under a size limit.
5. **A `plot` control** draws a list of numbers as a line, bars or a map.

**Alternatives considered:** measured values as parameters, which are set
and not measured; a new analysis in this decision, which DEC-140 already
owns; shared memory handed to a script, which a sandbox does not lend.

**Consequences:** manifests of the analysis components gain `message` ports.
The rate of an output is a contract, so a page that follows one is not
flooded.

**Refinement (2026-12-05):** a job also sends what it found, one message an
item and before its result, from an outlet `found`: `beat <seconds>` for a
tempo, `onset <seconds> <strength>` for onsets, with the strengths of
DEC-140's onset events kept in the result. A graph then places each onset of
a recording on its own time with no converter; Studio's Flower field opens a
flower at each. The live `onset` outlet stays as it is: polled twenty times a
second, it misses most attacks of a soft piano recording, which an analysis of
every sample does not. A job also finds `notes`: Analyze's `detectNoteOnsets`,
an onset function on log-compressed semitone bands that, on Arabesque No. 1's
recording aligned to its MIDI, finds 69% of the onsets against the bin-wise
detector's 45% at the same precision, and reads at each the note most likely
beginning (`note <seconds> <midi> <strength>`). It adds a detector to DEC-140's
Analyze API and changes none. A live `pitch` is sent only within the piano's
range: on a pedalled chord the pitch detector locks onto a low common period
with full clarity, and only one reading in ten was a note sounding.

**Delivered (2026-12-08):** with DEC-141. Audio's and Bridge's tests cover
APPS-A11.

**Refinement (2026-12-24):** under
[DEC-225](#dec-225--a-broken-sample-is-silence-and-an-analysis-reports-only-what-it-found)
a job sends no item for what it did not find, and its result says zeros or
`none`.

**Owner:** [App layer](design/APP-LAYER.md#p8-measurements-leave-their-analyzers);
delivery in STATUS APPS-01.

**Verification:** none yet; scenario APPS-A11.

## DEC-145 — An arrangement is a component

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
It refines DEC-095, which leaves the timeline editor to Studio. Nothing is
implemented.

**Problem:** a workstation is clips on tracks along one Session, and an app
holds only components. With the timeline editor a tool of Studio, an
exported app could never hold an arrangement.

**Decision:**

1. **Clip tracks are sequence data.** Kernel `/sequence` gains a track kind
   whose events are regions of something else: an asset or a named buffer
   with its offset, gain and fades, or a score with its range.
2. **Each domain plays its own regions.** Audio and Score register sinks
   that schedule on the Session's borrowed anchor.
3. **The timeline is a neutral presenter.** The UI Kit draws a ruler on the
   tempo, lanes, regions and a playhead, and takes move, trim, split and
   snap.
4. **The component is composed in Bridge.** Each track has an audio output
   for a desk; lanes below a track edit the project's `automation`; a lane at
   the top edits the tempo. A finished take or recording becomes a region.
5. **The line DEC-095 drew moves by one step.** The graph editor stays a
   tool. An arrangement with editing is a View, as the piano roll and the
   clip editor are (DEC-055).

**Alternatives considered:** an arrangement for Audio alone, which leaves
note clips out of a workstation; the timeline kept in Studio, which leaves
workstations out of apps; a domain's own timeline presenter, which the UI
Kit's rule against domain types forbids.

**Consequences:** it waits for the tempo of DEC-143. Graph-wide delay
compensation stays open in STATUS SEQ-01.

**Delivered (2026-12-08):** with DEC-141, as Bridge's `Arrangement` and
`<arrangement-view>`. Kernel's and Bridge's tests cover APPS-A12.

**Refinement (2026-12-24):** under
[DEC-195](#dec-195--what-follows-a-session-reads-the-passes-it-plays-and-a-message-acts-at-its-own-time)
an arrangement that is lent its time reads the passes the Session plays, and
under
[DEC-223](#dec-223--a-control-belongs-to-the-hand-on-it-until-that-lets-go) a
region keeps its button, and with it a drag and the focus, while it is in the
lane.

**Owner:** [App layer](design/APP-LAYER.md#p9-an-arrangement-is-a-component);
delivery in STATUS APPS-01.

**Verification:** none yet; scenario APPS-A12.

## DEC-146 — An app keeps a document, and a picture may be drawn by code

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
Nothing is implemented.

**Problem:** what the user of an exported app makes — an edited score, a
take, a value — is lost when the page closes, and nothing bounces what an
app plays. And a picture no component draws has no form an app can hold.

**Decision:**

1. **An app's document** is what its user made. `AppHandle.save()` returns
   it; `mountApp` takes a store; the page's actions gain `save`, `open`,
   `new` and `export audio`, which renders the project to a WAV file and says
   what it could not include. Undo stays with each editor (DEC-001, DEC-053).
2. **A drawing module** runs an author's `draw` function in a Worker on an
   `OffscreenCanvas`, with messages, declared parameters and the Session's
   time for each frame. It is the last phase: a page already moves on the
   beat without code (DEC-142).

**Alternatives considered:** one history for a whole app, which no editor
owns; drawing on the main thread, which gives another person's code the page.

**Consequences:** a store is an option a host supplies; the packages keep no
account.

**Refined during phase 8 (2026-12-05), for the owner's review with APPS-01:**
`export audio` plays the app from its start in real time and records its
whole output, rather than rendering it offline through `renderModuleGraph`.
An app's sounds come from its components' Elements and from schedulers on the
page's message clock, which an offline context does not drive; a real-time
recording is exactly what played, a microphone included, at the cost of
taking as long as the music.

**Refined after phase 9 (2026-12-05), for the owner's review with APPS-01:**
a drawing's frame is the Session as heard. While it plays, its position, and
the bar, beat, phase and tempo at that position, are those leaving the
speakers: what was scheduled the output's latency ago, as the context's input
clock of DEC-143 reckons it, the device's measured offset included and at most
half a second. A picture that follows the music then moves with what is heard,
not ahead of it.

**Delivered (2026-12-08):** with DEC-141. Bridge's tests cover APPS-A13 as phase
8 refined it, and Kernel's the drawing.

**Refinement (2026-12-24):** under
[DEC-220](#dec-220--an-app-holds-its-page-and-a-document-replaces-it-whole-or-not-at-all)
a document is a transaction, which replaces the open app whole or not at all.
Under
[DEC-213](#dec-213--a-message-reaches-only-what-the-author-wrote-and-a-drawing-that-does-not-return-is-stopped)
a drawing that does not return is stopped, and under
[DEC-223](#dec-223--a-control-belongs-to-the-hand-on-it-until-that-lets-go) it
is a button that hears every finger where it takes a pointer.

**Owner:** [App layer](design/APP-LAYER.md); delivery in STATUS APPS-01.

**Verification:** none yet; scenario APPS-A13.

## DEC-147 — A component has four parts, a face declared by name, and a bench it is proven on

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141,
after a review of the Component editor against it. It extends DEC-076,
DEC-089 and DEC-100. Nothing is implemented.

**Problem:** an app picks from what a component publishes, and the Component
editor has no place for that. Inlets and outlets are numbered boxes, an
unnamed nested box reads `component`, and published parameters are found
object by object. Nothing feeds an inlet or reads an outlet from outside, so
a component made for an app is tried by adding test objects to it. The tempo
in the bottom bar reads as the component's, and an app does not take it.

**Decision:**

1. **Four parts, each with one home.** Logic on the Logic page; the
   interface on the Interface page; the face — what it publishes — in a
   Published section; the trial on the Debug page and the run. The trial is
   the file's and no part of what an app receives.
2. **The face is declared, named and stable.** A stream or an event is
   declared by an edge module at the component's own level and carries a
   name, a description and, for messages, the words it takes or sends. A
   port keeps its ID when it is renamed or moved. `projectManifest` and
   `componentPorts` return the names; a boundary channel is a kind, or an
   object with them. A component has a one-line summary.
3. **A component is proven through its face.** The editor lends the runtime
   a `boundary` and feeds and reads it: the bench. What the bench feeds and
   the summary are kept with Studio's file, outside the project.
4. **The Session it is tried on is not the component's.** Tempo, meter, loop
   and position are named as the trial's.
5. **Each editor owns its own.** The App editor shows no graph field, and
   the Component editor carries no profile for apps. The stage, text and
   media of an interface are edited on the Interface page, not in Theme.

**Alternatives considered:** names kept on the shell alone, which the inside
of a nested component cannot read; test objects inside the component, which
an app then receives; the bench's settings in the project's layout, which
every host would carry.

**Consequences:** a boundary channel gains a wider shape that older Kernels
refuse only when a name is given. The bench needs nothing new from the
packages: it is built on the boundary a Web Audio Module already uses.

**Delivered (2026-12-08):** with DEC-141. Kernel's and Bridge's tests cover
COMP-A1 to COMP-A3 and COMP-A6, and those of the private repository the bench
in the editor.

**Owner:** [Component layer](design/COMPONENT-LAYER.md); delivery in STATUS
APPS-01; the application in the private repository (DEC-072).

**Verification:** none yet; scenarios COMP-A1 to COMP-A3 and COMP-A6 to
COMP-A8.

## DEC-148 — One set of commands: every command that builds is an operation, and an operation may be called from outside the page

**Date / status:** 2026-12-05; accepted by the repository owner with DEC-141.
Nothing is implemented.

**Problem:** an editor's assistant acts through operations, and a person
through tools; the two lists have drifted. A person can place one of their
own component files, keep a snippet or edit a skin, and the assistant cannot.
The Console drives the editor with a second vocabulary. The assistant cannot
tell silence from sound. Nothing outside the page can call an operation, so
an external agent and an automated test have no way in. And the App editor's
assistant cannot make the component an app needs.

**Decision:**

1. **Parity.** Whatever builds a component or an app is a command of the one
   controller, and every such command is an operation. A test holds the two
   lists together. Watches and breaks stay a person's.
2. **It can check what it cannot perceive.** An operation returns what a
   person would hear or see as numbers: an outlet's level, what an outlet
   last sent, where boxes overlap.
3. **One vocabulary.** The Console's script line calls the operations.
4. **A way in for tools.** With a development setting on, a page lists and
   calls the operations through the same gateway and record.
5. **The two assistants hand work over.** The App editor's assistant asks
   for a component with a brief; the Component editor opens a new file with
   it; the finished file returns as a choice to add.

**Alternatives considered:** operations reached only by the built-in
assistant, which keeps automated tests on a private path; the Console's
vocabulary kept beside the operations, which doubles every command's
contract.

**Consequences:** a new command is not done until its operation is. The
gateway's record covers a caller from outside as it covers the assistant.

**Delivered (2026-12-08):** with DEC-141, in the editors of the private
repository, whose tests cover COMP-A4.

**Owner:** [Component layer](design/COMPONENT-LAYER.md#operations); delivery
in STATUS APPS-01; the applications in the private repository (DEC-072).

**Verification:** none yet; scenarios COMP-A4 and COMP-A5.

## DEC-151 — Audio Analyze reads each frequency band's level over time

**Date / status:** 2026-12-05; accepted under the owner's rule that the
packages gain analysis any developer who draws a recording would otherwise
write. (DEC-141 to DEC-148 are taken by the `app-layer` branch and DEC-149
and DEC-150 by `uikit-objects-editors`.)

**Problem:** after DEC-140 a page could ask a recording for its hits, bars,
notes, chords, stereo field and sections, but not for the commonest fact a
picture of a recording draws: how loud each register is from moment to
moment — the lanes, rings, columns of lights and mountain rows that most
visualizers are made of. `computeSpectrogram` gives every bin, which for a
whole recording is large and leaves the developer to choose bands, sum bins,
take the window's energy out and pick a unit. `projectSpectrum` in View
projects one live analyser frame, not a recording. `measureStereoBands`
gives each band's share of the energy over one stretch, not a level per
frame.

**Decision:**

1. **`computeBandEnvelopes(input, sampleRate, options?)` is a function of
   `@webmusic/audio/analyze`**, stateless and DOM-free like the rest of the
   entry. It reads any number of bands — `count` log-spaced bands between
   `minFreq` and `maxFreq` (eight from 40 Hz to 16 kHz by default), or
   `[minFreq, maxFreq]` pairs of the caller's — at a hop in seconds (fifty
   frames a second by default), and returns the bands as read, frame centre
   times, row-major levels, the frame count and the hop.
2. **A level is a calibrated unit.** It is the mean square of the signal
   inside the band, estimated from the bins whose centre frequency falls in
   it with the Hann window's energy taken out (Parseval), in decibels relative
   to a full-scale sine: a full-scale sine in a band reads 0 dB at any window
   size, half its amplitude −6 dB, and silence the floor
   `BAND_FLOOR_DECIBELS` (−120). Normalizing for a picture stays the page's.
3. **Every band is read.** Adjacent bands share no bin; a band too narrow to
   hold a bin centre reads the bin nearest its middle instead of reading
   nothing, and a band above the Nyquist frequency is cut there or refused
   when it starts above it.
4. **The session and the Worker run it as the task `bands`**, with
   `AudioAnalysisOptions.bands` for its options, recomputed in full after an
   edit as the other tasks that read a whole mix are.

**Alternatives considered:** a mel or third-octave filterbank as the only
band layout, which fixes a choice a picture should make; levels normalized
to the recording's own maximum, which hides how loud a part is between two
recordings and changes when the recording is cut; returning the spectrogram
and a helper that sums it, which keeps the memory cost of every bin; a
filter bank in the time domain, which costs a filter per band and smears
low bands differently from high ones.

**Consequences:** the entry grows by one function, one constant and two
types, and `AudioAnalysisTask` by `bands`, so code that switches over every
task handles one more. The levels are of the mix, not of sources: a band two
instruments share reports their sum. Not decided here: which parts are
sounding over time (STATUS AUDIO-ANALYZE-02).

**Owner:** the [Audio Analyze API](../doc/src/content/docs/audio/api/analyze.mdx#band-envelopes)
and the [session](../doc/src/content/docs/audio/headless/analyze/audio-analysis-session.mdx)
page for the task.

**Verification:** unit tests read sines of known level — 0 dB and −6 dB at
three window sizes, a tone that moves from one band to another, silence, a
stereo pair in and out of phase, a band too narrow for a bin — and the
synthetic mix of DEC-140, whose lowest band rises by more than 10 dB at the
first kick, through `analyzeAudioClip`, the session and a Worker. No test
reads real music.

## DEC-154 — Audio Analyze reads which parts of a mix are sounding

**Date / status:** 2026-12-05; accepted under the owner's rule that the
packages gain analysis any developer who draws a recording would otherwise
write. (DEC-141 to DEC-148 are taken by the `app-layer` branch and DEC-149
to DEC-153 by `uikit-objects-editors`.)

**Problem:** after DEC-140 and DEC-151 a page could ask a recording for its
drum hits, bass notes, chords, sections and band levels, but not for the
question a map of a recording asks first: what is playing here — are the
drums in, has the bass dropped out, is this passage held chords or a moving
line. STATUS AUDIO-ANALYZE-02 listed "telling a sustained part from a
melodic one" as not delivered. Each answer needs two or three detectors read
together over a window, which every developer drawing such a map would
otherwise write.

**Decision:**

1. **`trackParts(input, sampleRate, options?)` is a function of
   `@webmusic/audio/analyze`**, async because the pitch tracker it reads is,
   and DOM-free like the rest of the entry. It reads six parts —
   `PART_NAMES`: kick, snare, hat, bass, sustained and melodic — on a grid of
   frames (`hopSeconds`, 0.1 by default), each frame looking over a window
   centred on it (`windowSeconds`, 1 by default), and returns the parts, the
   frame times and a row-major activity from 0 (not sounding) to 1.
2. **Each part has one documented cue.** Kick, snare and hat: the strongest
   hit of that kind in the window (`detectDrumHits`, or hits passed in).
   Bass: the share of the window's frames in which `trackPitch` voices the
   bass register (30 to 130 Hz), weighed by that register's level against its
   loudest window, 24 dB under it reading 0. Sustained: the highest level any
   of eight bands between 120 Hz and 4 kHz holds through the whole window,
   against the most lasting window, 30 dB under it reading 0. Melodic: new
   notes in the melody register (200 Hz to 2 kHz) — a rise of 9 dB in 0.1 s
   in semitone bands that fold into one or two pitch classes, as one note's
   harmonics do, read per channel and at least 80 ms apart — two a second
   reading 1.
3. **The session and the Worker run it as the task `parts`**, with
   `AudioAnalysisOptions.parts` for its options; it reads the drum hits the
   task `drums` detected when both are asked for, and is recomputed in full
   after an edit as the other tasks that read a whole mix are.

**Alternatives considered:** source separation, which needs a model download
the packages do not carry; the pitch tracker's voicing for the melodic part,
which on the synthetic mix voiced 5 to 12 % of the frames where a lead
played over a pad, because a pitch tracker expects one voice; counting the
semitone bands a rise spans instead of folding them into pitch classes,
which could not tell one note's harmonics from a struck three-note chord;
reading the bands of a mono mix, in which two detuned copies of a held note
beat and the beat rises like a new note.

**Consequences:** the entry grows by one function, one constant and three
types, and `AudioAnalysisTask` by `parts`, so code that switches over every
task handles one more. The cues read a mix, not sources: two instruments in
one register read as one part, a melody note held through the window reads as
sustained, a struck chord is not melodic, and a bass line above the bass
register is missed. Not decided here: the number of beats in a bar, a live
tempo tracker.

**Owner:** the [Audio Analyze API](../doc/src/content/docs/audio/api/analyze.mdx#parts)
and the [session](../doc/src/content/docs/audio/headless/analyze/audio-analysis-session.mdx)
page for the task.

**Verification:** unit tests read the synthetic mix of DEC-140, whose intro
holds a pad, a quiet lead and hats, whose main part adds bass, kick and
snare, and whose break holds the pad and the bass only: each part's mean
activity is high where the part plays and low where it does not (melodic
0.42 in the intro, 0.84 in the main part, 0.17 in the break). Silence reads
nothing, passed-in hits are used, and bad grids are refused; the task runs
through `analyzeAudioClip`, the session and a Worker. No test reads real
music.

## DEC-155 — An app's page is laid out and styled as a web page

**Date / status:** 2026-12-05; made at the owner's request for free layout and
CSS in an app's page, for the owner's review with APPS-01. It refines DEC-142,
whose page lays out in flows and carries a short list of properties.

**Problem:** an app is music software made as a web page, but its page could
only flow: a box held a column, a row, a grid or a stack, and a node carried
about forty properties. A canvas could not fill the screen behind a caption,
nothing could stand over anything else, and there was no hover, keyframe or
media query. A component's face kept the pixel size of its presentation.

**Decision:**

1. **More of CSS on a node.** A node may carry a box's `display` and grid
   template, its own place in a grid and its order, where it stands
   (`position`, `inset`, the four sides, `z-index`), how it is turned, and its
   effects, transitions and animations. A value still loads nothing. The
   app's root contains its layout, so a fixed node stays in the app.
2. **A style sheet of the page's own.** A page may hold `css`: rules by class,
   by `[data-node]` or by element, with states, keyframes and media,
   container and supports queries, and fonts the device has. Its rules are
   written nested inside the app's root, so they reach nothing outside it.
   Nothing in it may fetch, import or escape: no `url()` and the like, no
   `@import`, no `<` and no `\` escape; braces pair and strings end. A sheet
   that breaks this is left out.
3. **Classes.** Any node may carry up to eight class names.
4. **A face that fills its node.** A component node may `fit: 'fill'`: an
   official component draws as large as the node, and one made of objects
   places its boxes in proportion to it.
5. **Every component runs.** A component the page does not show still plays
   and computes on the app's Session, in a holder that is not shown: the page
   chooses what is seen, not what runs, so every component of an app keeps to
   its one clock. In Studio the Session bar is that clock while the page is
   previewed as while it is designed.

**Alternatives considered:** the page as HTML its author writes, which is
markup and code from anyone; positions in pixels on a stage, which DEC-142's
stage already gives and which does not follow a screen; a style sheet kept in
a shadow root, which a page's components and its exported markup do not share.

**Consequences:** Studio's App editor edits classes, a node's place and
effects, a component's fill and the page's style sheet, and its assistant
gains them. The Flower field template is laid out this way. A page laid out
by DEC-142 reads and draws as before.

**Refinement (2026-12-24):** under
[DEC-220](#dec-220--an-app-holds-its-page-and-a-document-replaces-it-whole-or-not-at-all)
the root contains the page, and one reader checks and writes the page's style
sheet, which is refused whole where it cannot be placed.

**Owner:** [App layer](design/APP-LAYER.md); delivery in STATUS APPS-01; the
editor in the private repository (DEC-072).

**Verification:** Bridge tests of the page's data, its markup and a filled
place; Studio tests of the template.

## DEC-156 — Score draws only its domain views, listed with what they draw

**Date / status:** 2026-12-05; accepted at the repository owner's request,
with the owner's choice to keep the analysis displays of DEC-113 and the
notation, tablature, piano roll and waterfall in Score. Numbered DEC-141 on
its branch; renumbered DEC-156 when the branch was merged into `dev`
(2026-12-10), past the decisions `dev` had accepted meanwhile (DEC-140–148,
DEC-151, DEC-154 and DEC-155).

**Problem:** DEC-136's check rejects a control a Component builds, but not a
generic part drawn as SVG or canvas — a keyboard, a ruler, a staff — which is
how the grid's keys and ruler and the pitch view's staff stayed Score's own.

**Decision:** `scripts/component-controls-policy.mjs` lists the Score sources
that draw — the analysis displays, the staff, tablature, piano-roll and
waterfall renderers, expression marks, the thumbnail, the grid's note surface
and the SVG hosts of the views — each with what it draws. A Score element,
render or React source that creates an SVG node or a canvas, paints a 2D
context, writes SVG markup or engraves with VexFlow and is not listed fails
`check:architecture`, as does a row whose source draws no longer. A drawing
added to Score is either composed from the kit or listed with its reason.

**Alternatives considered:** a list of forbidden shapes, which cannot tell a
hand-drawn keyboard from a note; scanning every layer, which reads MusicXML's
element names as drawings.

**Consequences:** the rule is per file: a generic part drawn inside a listed
file is still found only by review. Audio and Bridge are not yet listed.

**Owner:** [Architecture's executable policy](ARCHITECTURE.md#executable-policy-and-documentation-authority);
STATUS UIKIT-01.

**Verification:** the policy's tests find each kind of drawing, leave kit
imports, an audio context and comments alone, read only the drawing layers,
and give every row a reason; on the sources before DEC-139 it finds the
pitch view's own staff.

## DEC-157 — The UI Kit's staff is engraved by VexFlow, as a score is

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"uikit和test的五线谱的样式还是和<score-pitch>的不一样，直接使用staff的渲染方式"
(the UI Kit's and the runner's staves still look unlike `<score-pitch>`'s; use
the staff's rendering directly) — refining DEC-139. Numbered DEC-149 on its
branch; it and the branch's next eighteen decisions (DEC-150–167 there) were
renumbered DEC-157–175 when the branch was merged into `dev` (2026-12-10),
past the decisions `dev` had accepted meanwhile (DEC-140–148, DEC-151,
DEC-154 and DEC-155).

**Problem:** DEC-139 made `<score-pitch type="staff">` the kit's staff, and
the kit drew its staff itself: ellipse heads, stroked accidentals, a drawn
brace and clefs as text characters in the page's font. Beside a score —
and beside the staff `<score-pitch>` had engraved with VexFlow before — it
looked like a sketch, and a head without a role took the grey of the role
`other` while its stem and flag were ink.

**Decision:**

1. **The kit's staff engraves with VexFlow and Bravura.** `@webmusic/ui`
   depends on `vexflow` 4.2.5, the version Score's staff renderers use, and
   `mountStaff` draws through it: the staves, clefs, brace and barlines with
   VexFlow's `Stave` and `StaveConnector`; each column of each staff as one
   `StaveNote` per voice, so VexFlow sets the seconds, unisons, accidentals,
   dots, stems, flags and ledger lines as it does in a score; the key
   signature as Bravura's accidentals at the caller's steps. Every mark is an
   outline; no text node is drawn.
2. **The kit keeps the layout that is its own.** Columns, the reel that
   follows, the two stems a staff writes (a third voice joins the second),
   `fit`, the fading, `data-when`, roles and `note(column, diatonic)` keep
   their contracts. A column of a staff is engraved again only when what it
   holds changes; a role, an age or the distance from now is an attribute
   write on the nodes already drawn. A column dims as one, its stems and
   ledgers with its heads.
3. **Ink unless the caller gives a role.** A head, its accidental and its
   dots are `currentColor` without a role, and take the role's colour with
   one; stems and flags are ink.
4. **Clefs are engraved.** Each staff shows its own clef unless `clefs` says
   otherwise: `false` shows none, an object only the slots it names. The
   strings are no longer drawn, so Score and the Readouts canvas pass none.
5. **Parts.** The contract adds `staff-lines`, `staff-barline`,
   `staff-chords` (a column of a staff) and `staff-chord` (one voice's
   chord); `--wm-pitch-staff-line` colours the whole system; a flag is one
   Bravura glyph in its stem, which says how many flags it stands for in
   `data-flags`.
6. **The Readouts canvas shows what `<score-pitch>` shows.** Score's
   `@webmusic/score/view` exports `writtenStaffMarks` and
   `writtenStaffValue`, which DEC-139 described, and the canvas engraves
   Arabesque's written notes as they sound, fitted to its content.

**Alternatives considered:** redrawing Bravura's outlines and VexFlow's
proportions in the kit without VexFlow, which looks alike today and drifts
from the score the first time either changes, and carries the font's
outlines into the package's own source; moving the staff back into Score,
which leaves the kit's staff unlike a score's.

**Consequences:** `@webmusic/ui` has its first runtime dependency, and a page
importing `@webmusic/ui/pitch` or the root entry loads VexFlow with Bravura
(about a megabyte before compression); the other entries do not. A caller
that passed no `clefs` now gets clefs.

**Refinement (2026-12-24):** the engraving is loaded only where notation is
drawn. The keyboard and the fretboard have entries of their own, `/keyboard`
and `/fretboard`; `/pitch` holds them too, beside the staff.

**Owner:** the [Readouts](../doc/src/content/docs/uikit/readouts.mdx) page,
the [`<score-pitch>`](../doc/src/content/docs/score/element/view/score-pitch.mdx)
reference and the [View API](../doc/src/content/docs/score/api/view.mdx);
STATUS UIKIT-01.

**Verification:** the kit's tests hold the engraved clefs and their slots,
no text node, ledgers and accidentals with their note, ink without a role,
reuse of the drawn head when only a role changes, accidentals that never
cover one another, the key signature's gutter, the fitted and the
frame-wide width, the columns dimming as one, values, dots, flags and two
voices; in a browser the Readouts canvas, `<score-pitch>` and the runner's
staves are one engraving.

## DEC-158 — The effects both families insert are Kernel's

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"下一步开始开发audio，先从play开始，确认与score一致 … <audio-effect>和<score-effect>相比type少了好多"
(start Audio with Play, consistent with Score; `<audio-effect>` has far fewer
types than `<score-effect>`) and "Start phase 1".

**Problem:** each family built its insert effects from Web Audio nodes on its
own: Score eleven (`Effect.gain()` … `Effect.bitcrusher()`), Audio four
(`gain`, `filter`, `delay`, `compressor`). `<audio-effect>` therefore offered
four types to `<score-effect>`'s eleven, and the four they shared differed: Audio
exposed a filter's gain, a delay's dry level and a compressor's knee, attack
and release where Score did not; Audio's gain swept to 2 and Score's to 1;
Score titled an insert by its type and Audio by its recipe's label; Score's
multi-node graphs left their internal edges connected on disposal. Kernel
already held the shared `Effect` contract and `InsertChain`, but no recipe.

**Decision:**

1. **Kernel holds the eleven recipes.** `@webmusic/kernel/effect` exports
   `gainEffect`, `pannerEffect`, `filterEffect`, `delayEffect`,
   `reverbEffect`, `compressorEffect`, `limiterEffect`, `tremoloEffect`,
   `chorusEffect`, `distortionEffect` and `bitcrusherEffect`, their option
   types, `EFFECT_TYPES`, `EFFECT_ATTRIBUTES`, `EFFECT_FILTER_TYPES` and the
   curves. Each is lazy, carries a label and the parameters a panel sweeps,
   and a graph of more than one node takes down only its own edges and stops
   its oscillators on `dispose()`. Where the families differed, the fuller
   form wins: a filter exposes its gain, a delay its dry level, a compressor
   all five settings, and a gain stage sweeps 0–2.
2. **Both families are those recipes.** Score's `Effect` factories and
   Audio's effect functions return them under their existing names and option
   types; Audio gains `panner`, `reverb`, `limiter`, `tremolo`, `chorus`,
   `distortion` and `bitcrusher`. Score's analyser tap, `Effect.chain`,
   `Effect.custom` and Audio's `chainEffects` and `customEffect` stay their own.
3. **Both declarations read one way.** `<score-effect>` and `<audio-effect>`
   read `type` and attributes through `effectFromAttributes`: the same eleven
   types (`SCORE_EFFECT_TYPES` and `AUDIO_EFFECT_TYPES` are `EFFECT_TYPES`),
   the insert titled by its type, and each parameter's range the recipe's
   sweep widened to hold a declared value. Bridge's `webmusic.effect` project
   module and the Studio graph's `audio-effect` box offer all eleven.
4. **Each domain keeps its panel.** `<audio-effect>`'s demo and reference use
   `<audio-panel>`, so an Audio page needs no Score package to edit an insert.

**Alternatives considered:** copying Score's seven missing builders into
Audio, which leaves two implementations to drift apart again; moving the
recipes into Bridge, which would make an Audio-only page depend on Score.

**Consequences:** Score's `Effect.gain()` sweeps to 2 and its filter, delay
and compressor expose the parameters Audio's did; a panel shows them. Score's
factories now carry labels (`'Reverb'`). Audio's inserts are titled by their
type (`filter`) rather than `Filter`.

**Owner:** the [Kernel API](../doc/src/content/docs/kernel/api/effect.mdx#the-effects-both-families-insert),
[`<audio-effect>`](../doc/src/content/docs/audio/element/play/audio-effect.mdx) and
[`<score-effect>`](../doc/src/content/docs/score/element/play/score-effect.mdx)
references; STATUS UIKIT-01.

**Verification:** Kernel's tests build every type with the parameters it
describes, take down only its own edges and read declarations; Audio's test
realizes all eleven `<audio-effect>` types; a Bridge test finds `<score-effect>`
and `<audio-effect>` building identical inserts — title, parameters, units,
ranges and values — for every type, and the project module restoring each.

## DEC-159 — Score's and Audio's players take the same words

**Date / status:** 2026-12-05; accepted at the repository owner's request —
phase 2 of "确认与score一致" (Audio's Play consistent with Score's), and
"全部实现我再一起验证，继续" (implement every phase; the owner verifies them
together). The default clock is the implementer's choice and stands until the
owner changes it.

**Problem:** `<score-player>` took `time-control` (`off`/`simple`/`full`,
default `off`) and `volume-control` (`off`/`fader`/`knob`); `<audio-player>`
always showed the whole clock and had no volume control. `controls="hide"`
hid Score's transport but not a standalone Audio player's, which read only the
false words, while Score read no false word. Score's `volume`, `rate`, `pan`
and `loop` were properties that, once assigned, won over their attributes;
Audio's were attributes alone. Score announced a stop command
(`webscore:stop`) and said in each `timeupdate` whether it played; Audio did
neither.

**Decision:**

1. **Kernel reads the words.** `@webmusic/kernel/element` exports
   `playerControlsAttr`, `timeControlAttr` and `volumeControlAttr` with the
   types `PlayerControls`, `PlayerTimeControl` and `PlayerVolumeControl`.
   `controls` is `show`, `hide` (or `false`/`0`/`no`/`off`) or else `auto`;
   `time-control` is `full`, `simple` or `off`, default `full`;
   `volume-control` is `off`, `fader` or `knob`, default `off`. A word a player
   does not know reads as the default. Both players read through them.
2. **Both strips show the same chrome.** Audio's strip gains Score's volume
   control — a kit slider or dial in the part `audio-player-volume`, sized by
   `--wm-transport-volume-width` — and both show and hide the clock and swap
   the volume control in place. Moving the control sets the volume without
   pinning it, and a volume set from code moves the control — Score's kept
   showing the value it last set itself.
3. **The clock shows by default on both.** A transport's clock is what a
   listener reads first; Audio always showed it, and Score's demos mostly asked
   for it. `time-control="off"` gives Score's former look.
4. **Audio's live settings are properties too.** `.volume`, `.rate`, `.pan`
   and `.loop` apply live and, once assigned, win over their attributes; a
   region loop stays an attribute (`loop="2,6"`).
5. **Audio announces what Score announces.** `.stop()` dispatches
   `webaudio:stop`, and `webaudio:timeupdate` carries `playing`.
6. **Kept apart deliberately:** an Audio player's programmatic `seek()` stays
   silent, because `<audio-view>` dispatches its own seek and then drives the
   player, and an announcement would echo back at it; the domains' own
   settings (`sound-font`; `engine`, `preserves-pitch`) and event payloads
   (nominal and transport seconds; clip seconds and regions) stay their own.

**Alternatives:** keeping each default (`off` for Score, the clock for Audio)
leaves the same markup drawing two transports; defaulting both to `off` hides
the clock on every Audio page; moving the strip into the UI Kit contradicts
DEC-110 and DEC-115, under which each package writes its interface from
objects.

**Consequences:** every `<score-player>` without `time-control` now shows
`0:00 / 3:37` after its seek bar; Studio's tests and documentation that relied
on the former default change with it. The documentation scanner reads both
players' attributes as before.

**Verification:** Kernel's test reads every word of the three attributes;
Audio's tests show the clock by default, in part and not at all, mount either
volume control in place, keep a property's value over the attribute and not
the control's, hide the transport for every hide word and announce a stop; a
Bridge test gives both players the same words and finds the same clock,
volume control and volume, the control following a volume set from code, and
a stop announced by each.

## DEC-160 — Both panels read a module's parameters through Kernel

**Date / status:** 2026-12-05; accepted at the repository owner's request —
phase 3 of "确认与score一致" and "<audio-panel>有没有留的必要" (whether
`<audio-panel>` is worth keeping), then "全部实现我再一起验证，继续".
`<audio-panel>` stays; the owner verifies every phase together.

**Problem:** `<audio-panel>` and the effects section of `<score-synth-panel>`
edit the same thing for one effect — its parameters — and drew it from two
copies of the same code: two groupings (Audio's `parameterGroupsOf`, Score's
own list of inserts, titled by `slotId` without a label and keeping
triggers), two projections of a handle onto a dial (Score widened the sweep to
hold the value, hid a `native` unit and drew a modulation range; Audio did
none of these), and two copies of the value formatter, which DEC-158 had to
fix twice.

**Decision:**

1. **`<audio-panel>` stays.** An Audio page edits a player's inserts without
   the Score package, and an Audio player's own parameters are no
   instrument's, which the Synth Panel's other sections are for.
2. **Kernel reads a module's parameters for a panel.** `@webmusic/kernel/module`
   owns `parameterGroupsOf`, `watchParameterGroups` and `ParameterGroup`
   (moved from Audio's Headless entry, which re-exports them),
   `panelParameterOf` with `PanelParameter`, and `formatPanelValue`.
3. **Both panels go through them.** `<audio-panel>` shows the groups with
   each dial as `panelParameterOf` reads it; the Synth Panel's attached
   effects section shows the insert groups — or an effect's own — and every
   attached section's dials read the same projection; both print values with
   `formatPanelValue`. Audio's dials now draw a modulation range, as Score's do.
4. **Each package keeps its own dial layout and parts** (`audio-panel-*`,
   `score-synth-panel-*`), as DEC-121 and DEC-124 decided.

**Alternatives:** retiring `<audio-panel>` for `<score-synth-panel
sections="effects">` makes every Audio page load Score; moving the dial rack
into the UI Kit contradicts DEC-110.

**Consequences:** a Score insert without a label is captioned `Insert 1`, …
rather than by its slot ID, and a trigger parameter no longer appears as a dial
in the Synth Panel's effects section. An Audio panel's dial sweeps a range
widened to hold a value outside the display range and prints no `native` unit.

**Verification:** Kernel's tests group a module and its chain, watch them,
project a handle and format values; a Bridge test finds `<score-synth-panel
sections="effects">` and `<audio-panel>` drawing the same dials — names, values,
sweeps and spoken values — for every effect type.

## DEC-161 — The recorders and the mixing desks take the same words

**Date / status:** 2026-12-05; accepted at the repository owner's request —
phase 4 of "确认与score一致" (the remaining Play pairs), and
"全部实现我再一起验证，继续". Which differences stay is the implementer's
reading below and stands until the owner changes it.

**Problem:** the two recorders did the same things under different names:
Score's `record()` and `recordingActive`, Audio's `start()`, `toggle()`,
`recording`, `playing`, `playTake()`, `stopPlayback()`, `togglePlayback()` and
`downloadTake()`; only Audio announced a take starting. The two desks gave
`solo` two meanings — on `<score-rack-control>` whether the solo toggles are
drawn, on `<audio-mixer>` which member to solo — and only Score's took
`master` and `mute`, only Audio's `master-volume` and `.masterVolume`.

**Decision:**

1. **The recorders answer to one set of commands.** `<score-recorder>` gains
   `toggle()`, `.recording`, `.playing`, public `playTake()`, `stopPlayback()`
   and `togglePlayback()`, `downloadTake(fileName = 'recording.mid')` — a
   `.musicxml` or `.xml` name is MusicXML — and `webscore:recordingstart`;
   `<audio-recorder>` gains `record()`, its `start()` under Score's name. Each
   keeps its take's own kind (a `Score`, an `AudioClip`) and its own input
   (notes, a microphone).
2. **Both desks read `solo` through Kernel.** `@webmusic/kernel/element`
   exports `mixerSoloAttr` and `MixerSolo`: absent, bare or `true` draws the
   solo toggles and solos nothing; a false word removes them; any other value
   names the channel to solo — on Score's desk by its part's id, applied when
   that part arrives.
3. **Both desks take `master`, `mute` and `master-volume`.** `<audio-mixer>`
   gains `master="false"` and `mute="false"`; `<score-rack-control>` gains
   `master-volume` and `.masterVolume`, with Audio's precedence: a present
   attribute wins when a Rack is bound.
4. **Kept apart deliberately:** `<score-metronome>` stays Score's — its clicks
   follow musical time, the beats a Session lends — and `<audio-playlist>`
   Audio's, a queue of recordings; `<score-note-input>` and
   `<audio-microphone>` are different inputs, notes and sound, not a pair;
   `<audio-mixer>`'s `autoplay`, `.seek()`, `.add()` and `.remove()` drive the
   stems it owns, where Score's desk mixes the parts its player plays.

**Alternatives:** renaming either recorder's members breaks code written
against them; an `<audio-metronome>` would copy Score's click engine into
Audio, the duplication DEC-158 removed for effects.

**Consequences:** `<score-rack-control solo="piano">` now solos the part
`piano` where it only showed the toggles; `<audio-mixer solo="true">` solos
nothing where it named a member `true`.

**Verification:** Kernel's test reads every word of `solo`; a Bridge test gives
both desks the same `master`, `mute` and `solo` and finds the same strips and
toggles, solos the channel named, clears it, and sets the master level from the
attribute and the property; it finds the recorders' shared commands and state on
both, and a Score recorder announcing a take and toggling as its button does.

## DEC-162 — Audio's Analyze tags take the same pattern: the domain and the subject

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"把名字也改成audio-xxx对齐score你已经做的修复" (rename them to `audio-…`,
aligned with what was done for Score). It applies DEC-112's rules to the three
Audio tags DEC-112 left for this request.

**Problem:** Score names its Analyze Components by the domain and the subject
(`score-chord`, `score-scale`, DEC-112), as both families name Play's. Three of
Audio's five carried a suffix the section and the import entry already say:
`audio-level-analyzer`, `audio-spectrum-analyzer` and
`audio-transient-analyzer`. `audio-meter` and `audio-oscilloscope` name their
subject or instrument with no such suffix.

**Decision:**

1. **The tags are `audio-level`, `audio-spectrum` and `audio-transient`.**
   `defineAllAudioElements` and the default argument of each
   `define…Element` register these, and no former tag stays registered.
   `audio-meter` and `audio-oscilloscope` keep their names.
2. **What follows the tag changes with it.** The reference pages move to the
   tag-named routes, and the former routes redirect; every part and token
   named after the tag takes the new name (`audio-level-root`,
   `audio-level-threshold`, `--wm-audio-level-surface-background` and the
   others); the style contracts are keyed by the new tags; the source files
   take the tags' names.
3. **What DEC-112 kept stable stays.** The classes and `define…Element`
   functions keep their names (`AudioLevelAnalyzerElement`,
   `defineAudioLevelAnalyzerElement` and the others), as do the events,
   attributes, Headless and API names and `--wm-level-analyzer-height`. A
   host that wants a former tag registers the class under it instead:
   `defineAudioLevelAnalyzerElement('audio-level-analyzer')`.
4. **Saved projects keep loading.** The graph boxes `level` and `transients`
   keep their plugin identifiers (`webmusic.component.audio-level-analyzer`,
   `webmusic.component.audio-transient-analyzer`), and `spectrum` keeps
   `webmusic.surface.spectrum`; an identifier names a module, not a tag.

**Alternatives considered:** registered aliases, rejected for the reasons
DEC-112 gives; renaming `audio-oscilloscope` to a subject (`audio-wave`): it
names an instrument as `audio-meter` does and repeats nothing.

**Consequences:** Breaking for markup, CSS and selectors written for `0.4.0`:
`<audio-level-analyzer>` and the two others are not defined unless a host
registers them under those names, and `::part(audio-level-analyzer-root)`
and `--wm-audio-level-analyzer-surface-*` become `::part(audio-level-root)`
and `--wm-audio-level-surface-*`. The [0.5.0 notes](release/0.5.0.md) list it.

**Owner:** [Audio Analyze components](design/AUDIO-ANALYZE-COMPONENTS.md) and
the [Audio Components](../doc/src/content/docs/audio/element/index.mdx)
inventory.

**Verification:** Audio's registration test finds the five tags and none of
the former three; the style-contract tests hold each Element to its renamed
parts; the documentation check finds every page at its tag's route; the Bridge
tests place the boxes under their kept identifiers.

## DEC-163 — Each meter display lays itself out in the frame it gets

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"现在<audio-meter>里，VU没有上下剧中，弧形表很靠下Loudness页没有做好自适应，元素全记在左边，为我做好全部type的设计和自适应"
(the VU dial is not centred and sits too low; the loudness display does not
adapt and keeps everything at the left; design and adapt every type). The
layouts are the implementer's and stand until the owner changes them.

**Problem:** `<audio-meter>`'s painters drew at fixed offsets from the
frame's edges. The VU dial's radius followed the height with its pivot
placed below the frame, so the arc sat in the lower half of a wide frame
under an empty band; the loudness display put its scale, two narrow upright
bars and the reading in the first hundred pixels of any frame; the spectrum
painted its frequency labels under its own fill; the stereometer centred its
diamond in the frame less the correlation bar, which stayed at the right
edge, far from it in a wide frame.

**Decision:**

1. **The VU dial is fitted, then centred.** Its radius is the largest that
   both the frame's height — from the outer labels to the lowest inner label
   — and its width allow; the dial sits in the middle both ways and the pivot
   lies below it. A dial too small for the inner percentage scale draws the
   VU scale alone; one with the inner scale names it `VU` under it.
2. **Loudness has two layouts.** A frame at least 1.4 times as wide as it is
   tall and 180px wide reads the value large at the left, in a column a
   quarter of the width, and runs the peak and loudness bars, captioned `PK`
   and the mode's letter, across the rest, with the scale under them from
   -50 at the left to 0 at the right; any other frame puts the reading at the
   top and stands the bars upright in the middle. A scale label that would
   touch its neighbour is left out.
3. **The spectrum keeps a label strip.** Below a 40px frame there are no
   labels; otherwise they sit under a hairline below the plot.
4. **The stereometer is one group.** The diamond and the correlation bar,
   now as tall as the diamond, are centred together.
5. **Every display keeps one inset in proportion to its height**, and the
   spectrogram outlines its labels in the surface colour so they read over
   any cell. Waveform and oscilloscope already fill their frame.

**Consequences:** Pixel positions of every display except the waveform and
oscilloscope change; a page that matched a screenshot of the former layout
sees a different one. Nothing in the element's attributes, tokens or events
changes.

**Refinement (2026-12-24):** under
[DEC-224](#dec-224--a-small-display-says-less-instead-of-cutting-its-words) a
display leaves out a word that has no place in its frame, and the loudness
display draws its bars beside the reading only where at least 72 px is left
for them.

**Verification:** The painter tests hold every VU label inside frames from
160×80 to 900×144 with the label band in the middle, the loudness bars across
a wide frame and centred in a tall one, the stereometer group in the middle and
the spectrum labels under the plot; the documentation page and runner check B6
show every type at several widths.

## DEC-164 — The meter reads peaks, loudness over time and pitch, and the stereometer fills its rectangle

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"为我加上，并且优化Stereometer的设计，实现现在长方形的优化" (add the peak,
loudness-history and tuner types proposed after DEC-163, and redesign the
stereometer for the rectangle it is drawn in). The layouts, scales and
constants are the implementer's and stand until the owner changes them.

**Problem:** `<audio-meter>` had no per-channel peak meter — the meter a DAW
puts on every channel —, no view of loudness over time with the integrated
loudness and loudness range a delivery is checked against, and no tuner,
though Audio already tracks pitch. The stereometer drew a square diamond in
frames two to four times wider than tall and left the rest empty.

**Decision:**

1. **`peak`.** One bar per channel — `L` and `R` from the stereo branch, `M`
   without it — on a 0 to -60 dBFS scale: instant attack and a release of
   20 dB in 1.7 s (IEC 60268-18), the highest peak of the last 1.5 s held,
   a clip lamp lit for 2 s by a sample at full scale, and the held value
   printed. In `color` the bar takes green, amber from -18 dBFS and red from
   -6. Across a wide frame, upright in a tall one.
2. **`history`.** Momentary and short-term loudness over `window-seconds`,
   with integrated loudness gated as ITU-R BS.1770-4 (a 400 ms block every
   100 ms, the -70 LUFS absolute gate, a relative gate 10 LU under) and
   loudness range as EBU Tech 3342 (short-term readings every 100 ms, a gate
   20 LU under, the 10th to 95th percentile), since the type was chosen or
   the source replaced. `LoudnessHistogram` keeps the readings on a 0.1 LU
   grid, so any programme length is gated in bounded memory.
3. **`tuner`.** One voice's fundamental by the McLeod pitch method — the
   `pitchy` dependency Audio's Analyze already uses, called directly since
   View does not import Analyze — with clarity at least 0.85 between 27.5 Hz
   and 4.2 kHz, the nearest equal-tempered note, its cents smoothed over
   60 ms and snapping on a new note, held 400 ms after the voice stops.
4. **The stereometer fills its rectangle.** Its snapshot adds `balance`,
   `width` and a history of the correlation and balance, all optional for
   snapshots built by hand. A frame at least 1.9 times as wide as tall puts
   the diamond at the left and the correlation, balance and width bars with,
   room permitting, the correlation's history across the rest; a frame near
   square keeps DEC-163's diamond and upright bar; a tall frame puts the
   correlation and balance bars under the diamond. Its adaptive aspect becomes
   2.6:1, as the dial's.
5. **The catalog order groups the displays:** `vu`, `peak`, `loudness`,
   `history`, `waveform`, `oscilloscope`, `spectrum`, `spectrogram`,
   `stereometer`, `tuner`. `peak` and `history` read the stereo branch.

**Alternatives considered:** a tag per meter, rejected by DEC-051 for the same
reasons; true-peak (oversampled) reading for `peak`, which a polled analyser
window cannot give honestly; importing Analyze's pitch tracker into View,
which the capability rules forbid.

**Consequences:** Additive, except that `AUDIO_METER_DISPLAY_TYPES` lists ten
types in a new order and an adaptive stereometer is wider and shorter. The
readings remain meter-grade estimates from polled windows, not certified
measurements.

**Refinement (2026-12-24):** under
[DEC-227](#dec-227--the-tuner-listens-through-a-window-of-its-own) the tuner
listens through a window of its own, which holds at least 80 ms.

**Verification:** Audio's Headless tests hold the peak ballistics, hold and
clip lamp, the histogram's gates and percentiles, the history's integrated
loudness, the tuner's note, cents, hold and release, and the stereo field;
the painter tests hold every label inside wide and tall frames, the peak
bars' two layouts, the history's readings and the tuner's needle colour, and
the stereometer's three layouts; runner check B6 shows every type.

## DEC-165 — The meter keeps no display of an Analyze tool's, and reads PPM and band levels

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"把 PPM 和 RTA 也加上，确保现有的meter的所有type都不和analyze的其他几个元素冲突"
(add PPM and RTA, and make sure no meter type conflicts with the other
Analyze elements). Which types go and the new scales are the implementer's
reading and stand until the owner changes them.

**Problem:** two of `<audio-meter>`'s types drew what an Analyze tool is
for, under the tool's own name: `type="spectrum"` an FFT curve with its peak
named, as `<audio-spectrum>` does with a probe and a freeze, and
`type="oscilloscope"` a triggered window, as `<audio-oscilloscope>` does with
a timebase and a probe. A reader choosing between them found two answers to
one question. The meter also had no programme peak meter and no band levels,
the two meters a broadcast or live engineer reads beside VU.

**Decision:**

1. **The meter is to glance at; the tools are to inspect with.** No meter type
   draws a display an Analyze tool owns: `spectrum` and `oscilloscope` leave
   the meter, with the attributes only they read (`bars`, `timebase-ms`,
   `trigger`), their snapshots and their painters. A former type name reads
   as any unknown word, `vu`; the legacy `mode="spectrum"` maps to `rta`. The
   reference page says which questions each answers.
2. **`ppm`.** A quasi-peak programme meter after EBU/BBC Type IIa: an attack
   that brings a 10 ms burst within 2 dB and a return of 24 dB in 2.8 s, per
   channel, on a dial marked 1 to 7, 4 dB apart with mark 4 at
   `reference-dbfs`, fitted and centred as the VU dial is; L in ink and R
   muted, red and green in `color`.
3. **`rta`.** Band levels in thirds of an octave (ISO 266 centres, 25 Hz to
   20 kHz) or, with `bands="octave"`, octaves (31.5 Hz to 16 kHz): the power of
   the FFT bins in each band, averaged over 125 ms, held 1.5 s and then
   falling 12 dB/s, on a 60 dB scale under the analyser's ceiling. A band
   narrower than a bin is estimated from its nearest bin.
4. **What stays where it is:** `waveform` (a scrolling envelope, where the
   oscilloscope is a triggered window), `peak` and `loudness` (meter readings,
   where `<audio-level>` samples, thresholds and freezes) and `spectrogram`.
   `<audio-transient>` has no meter counterpart.

**Alternatives considered:** keeping both and documenting the difference,
which leaves one question with two answers; replacing the Analyze tools with
the meter's types, which would lose their probes, freeze and thresholds.

**Consequences:** Breaking for code written against `0.4.0`:
`<audio-meter type="spectrum">` and `type="oscilloscope"` draw the VU dial,
`bars`, `timebase-ms` and `trigger` do nothing, and
`AudioMeterOscilloscopeSnapshot`, `AudioMeterSpectrumSnapshot`,
`AudioMeterSpectrumPeak`, the options `timebaseMs`, `trigger` and `bars`,
`paintOscilloscopeTrace` and `paintSpectrumFrame` are gone. The [0.5.0
notes](release/0.5.0.md) say what to use instead.

**Verification:** Audio's Headless tests read a reference tone at PPM mark 4
and one 8 dB under at mark 2, the return, a 10 ms burst within 2 dB, octave
and third bands with their average and hold, and refuse the former types;
the painter tests draw the PPM's marks and needles and a bar and a held mark
per band with the centres under them; the element tests map the legacy mode
and read `bands`.

## DEC-166 — The four Analyze tools are frames of a chart or a readout, with no control in them

**Date / status:** 2026-12-05; accepted at the repository owner's request —
"为我优化其他几个audio-component，audio-level，audio-spectrum，audio-oscilloscope，audio-transient，全部都优化成之前的思路，取消可以控制的按钮保持整洁，用户如果需要可以改代码接ui kit，读数最好也取消，可以分成多个type一个图表版一读数版供用户使用，面板设计和type逻辑都向meter看齐"
(make the other four Analyze Components follow the earlier approach: drop the
controls to keep them clean, let a user who needs one wire a UI Kit control in
code, drop the readouts too, split each into types — a chart and a readout —
and align panel design and type logic with the meter). The type names, what
each readout reads and the colours of `color` are the implementer's reading
and stand until the owner changes them.

**Problem:** after DEC-119 `<audio-level>`, `<audio-spectrum>`,
`<audio-oscilloscope>` and `<audio-transient>` were each a panel of UI Kit
objects: a row of readouts, a drawing, a row of toggles, buttons, sliders and
tabs, and a status line, in light DOM. Beside `<audio-meter>` — one frame,
one canvas, a display chosen by `type`, sized by a preset — they looked like
small applications rather than components, took more room than their drawing
needed, and fixed one arrangement of controls a page could not leave out
without part rules. Two of them answered pointer gestures (a frequency and a
time probe) that the drawing alone does not need.

**Decision:**

1. **One frame, as the meter's.** Each tool renders in an open shadow root
   one frame, `part="frame audio-<tool>-frame"`, round the UI Kit's canvas
   stage, `part="audio-<tool>-stage"`, with a hidden palette probe. It takes
   the meter's `theme` (`mono`, `color`), `size` (`sm`, `md`, `lg`: the
   kit's surface tiers), `width` and `height`; without a height the frame
   keeps the display's aspect under the preset's cap, and every display lays
   itself out in the frame it gets (DEC-163). The host fit is the `height`
   attribute. Status is the stage's: the shared waiting and loading signal,
   a failure in words, nothing while reading.
2. **`type`: a chart and a readout.**
   - `<audio-level>`: `history` (default) — RMS columns with a tick at each
     sample peak, the threshold dashed, solid while over; `readout` — RMS,
     the held peak with an over lamp, and the crest.
   - `<audio-spectrum>`: `curve` (default) — the FFT on a logarithmic axis
     with held peaks dashed; `readout` — the strongest frequency in range,
     refined between neighbouring bins, its level and the spectral centroid.
   - `<audio-oscilloscope>`: `trace` (default) — the trigger-aligned window
     on a graticule, the trigger level dashed and the span labelled;
     `readout` — the analyser window's frequency from its rising crossings,
     peak to peak and RMS.
   - `<audio-transient>`: `timeline` (default) — attack strength with hits
     marked and the threshold dashed; `readout` — strength, hits with a lamp
     that lights for about 150 ms on each, and the last interval.
   A chart labels only its scale; a readout draws names, numbers and units
   and nothing else. The current reading follows the stage's accessible name.
3. **No control in the frame.** No toggle, button, slider, tab, readout row
   or pointer probe: what a tool measures is its attributes and properties,
   which every display reads — `threshold-dbfs`, `frozen` and `resetHold()`;
   `frozen`, `peak-hold`, the frequency range and `resetPeaks()`; `frozen`,
   `timebase-ms`, `trigger-level` and `trigger-edge`; `sensitivity`,
   `min-interval-ms`, `frozen` and `reset()`. `frozen` is now a reflected
   attribute on all four. Each reference page shows a UI Kit control bound
   to them in code.
4. **What is kept:** each tool's input resolution, sampling, freeze, hold,
   trigger and detection behaviour, its events (`webaudio:levelchange`,
   `webaudio:transient`, `webaudio:error`), its read-only state and its
   colour tokens, now read by the probe; the older height tokens are read
   after `--wm-audio-<tool>-height`.

**Alternatives considered:** keeping the panels and hiding their rows by
default, which keeps two layouts to maintain; folding the four tools into the
meter's types, which DEC-165 declined; keeping the pointer probes as the one
gesture, which leaves a drawing that is also a control.

**Consequences:** Breaking for code written against `0.4.0`: the tools render
in a shadow root; their panel parts (`-root`, `-readouts`, `-plot`,
`-controls`, the toggles, buttons, sliders, tabs and status parts) and the
tokens only those read (`--wm-analysis-control-height`, the plot backgrounds,
cursors, trace widths and selected backgrounds) are gone;
`selectedFrequency`, `selectedTimeMs`, `webaudio:spectrumprobe`,
`webaudio:oscilloscopeprobe`, `AudioSpectrumProbeDetail` and
`AudioOscilloscopeProbeDetail` are gone; `hostFit` is the height attribute.
The UI Kit's signal objects remain for a page that composes its own panel.
The [0.5.0 notes](release/0.5.0.md) say what to use instead.

**Refinement (2026-12-24):** under
[DEC-224](#dec-224--a-small-display-says-less-instead-of-cutting-its-words) a
readout uses a short name where the whole one has no room, and keeps the first
readings where not all fit.

**Verification:** the Audio element tests draw both displays of each tool on
a recording canvas, set threshold, freeze, hold, trigger and sensitivity from
code, read the readouts' numbers (a 100 Hz sine reads 100 Hz, 1.90 peak to
peak and 0.71 RMS) and the frame's size; the style contract tests hold the
frames, probes and tokens; Bridge's component tests read the attribute fit;
the runner's K13–K16 mount each tool with its types, themes and boxes and the
page's own controls, and X1 and X4 restyle the frames by rule and token.

## DEC-167 — The meter is Analyze's, reads only standard meters, and draws in the tools' frame

**Date / status:** 2026-12-06; accepted at the repository owner's request. The
owner asked whether `<audio-level>`, `<audio-spectrum>`, `<audio-oscilloscope>`,
`<audio-transient>` and `<audio-meter>` conflicted in how they are divided —
"现在audio-component，audio-level，audio-spectrum，audio-oscilloscope，audio-transient和audio-meter在分类上有没有冲突，合不合理"
— and, on the five changes proposed in answer, said "全部照建议改" (make all
the proposed changes). The names below are the implementer's and stand until
the owner changes them.

**Problem:** after DEC-165 and DEC-166 the five live Analyze Components still
overlapped in four places. `type="history"` meant K-weighted loudness on the
meter and RMS columns on `<audio-level>`, whose chart was the same kind of
drawing as `<audio-transient>`'s `timeline` under another name. The meter's
`peak` and `loudness` types read what `<audio-level>`'s readout reads, so the
tool's own role — a level for a page's code, with a threshold, the crest and
an event per reading — was not written anywhere. The meter's `waveform` and
`spectrogram` were scrolling histories of the signal, which
`<audio-live-view>` already draws, rather than meters. The oscilloscope's
readout and the meter's tuner both gave a frequency, by different methods,
without saying which one reads a note. And the meter was cataloged as Analyze
while its Element, Headless classes and painters lived in View, with a second
implementation of the frame, box and palette the four tools share.

**Decision:**

1. **`<audio-level>`'s chart is `timeline`**, as `<audio-transient>`'s, and
   no longer shares the meter's `history`. Its types are `timeline` (default)
   and `readout`; an unknown value, `history` included, reads as `timeline`.
2. **`<audio-level>` is the level a page's code reads**: sampled RMS and
   sample peak about twenty times a second, a held peak, the crest, a
   threshold the page sets and `webaudio:levelchange` for each reading. The
   meter's types are the levels an operator reads by a standard — VU, PPM,
   peak, loudness and loudness history. The meter's and the tool's pages say
   which to choose.
3. **The meter has eight types**, each a meter read by a standard: `vu`,
   `ppm`, `peak`, `loudness`, `history`, `rta`, `stereometer` and `tuner`.
   `waveform` and `spectrogram` are retired with the `scale` attribute,
   `AudioMeterWaveformSnapshot`, `AudioMeterSpectrogramSnapshot`, the
   `scale` and `spectrogramRows` options, `paintWaveformHistory`,
   `paintSpectrogramHistory` and `meterRampColor`; they read as `vu`. A
   scrolling waveform or spectrogram of a live signal is `<audio-live-view>`'s.
4. **The oscilloscope's frequency is a period count.** Its readout counts the
   window's upward crossings of its mean, as a scope's counter does; its page
   says it reads a single tone exactly and reads high on harmonics, chords and
   noise, and that the meter's `tuner` reads the note.
5. **The meter's source is Analyze's.** `<audio-meter>` is
   `analyze/element/audio-meter.ts`; `AudioMeterController` and
   `AudioMeterDisplay` are exported from `@webmusic/audio/analyze/headless`;
   the painters and palette helpers from a new entry,
   `@webmusic/audio/analyze/render`. View keeps every name through four
   re-export files that `scripts/package-policy.mjs` lists as reviewed
   capability aliases: each may re-export its one Analyze target and contain
   nothing else, and `check:architecture` holds them to it. View's own
   `renderLoudnessMeter` reads Kernel's `AnalyserMeter`, so View depends on
   no Analyze code; `LiveScrollBuffer`, which both keep, is in the package
   core. The meter draws in the four tools' frame: one module builds the
   frame's CSS from each Element's token chains, applies the box (aspect,
   preset cap, a fixed height that also lowers the 3rem floor, the host's
   width) and caches the palette; one palette module reads the probe for all
   five; one module of drawing helpers gives them their type sizes, insets
   and lamps, and the `color` theme's level zones are one green, amber and
   red.

**Alternatives considered:** folding `<audio-level>` into the meter as a type
with a threshold, which DEC-165 and DEC-166 declined and which would give the
meter the first control-like attribute; keeping `waveform` and `spectrogram`
on the meter as a glance, which leaves two Components drawing the same
history; moving the meter without a new entry, which would leave its painters
public only through View; letting View depend on Analyze instead of listing
aliases, which opens every View file to Analyze imports.

**Consequences:** Breaking for code written against `0.4.0` or this branch:
`<audio-meter type="waveform">` and `type="spectrogram"` draw the VU dial; the
`scale` attribute, the two snapshot types, the two options, the two painters
and `meterRampColor` are gone; `<audio-level type="history">` draws the
timeline. The meter's frame now sets `--wui-analyze-*` rather than
`--wui-meter-*` (both internal) and a fixed `height` under 3rem is honoured;
its probe reads the warning colour from `border-bottom-color`; `color`'s green
zone is `hsl(140 60% 40%)` on the tools as on the meter. Every View import of
the meter keeps working. The [0.5.0 notes](release/0.5.0.md) list the
changes.

**Verification:** the Audio tests pin the eight types and the retired ones
reading as `vu`, `<audio-level>`'s `timeline`, the meter's box with the
shared frame (the `--wui-analyze-*` properties and the 0px floor of a fixed
height), the style contracts against the generated CSS, and that the View
entries' meter values are Analyze's own; `check:architecture` holds the four
aliases; the runner's K13 and B6 checks name the new types.

## DEC-168 — Score's and Audio's Analyze components draw in one display frame

**Date / status:** 2026-12-06; accepted at the repository owner's request. The
owner asked whether Audio's Analyze was aligned with Score's —
"现在audio的analyze和score的analyze是对齐的吗" — and, on the five changes
proposed in answer, said "全部照建议改" (make all the proposed changes). The
names below are the implementer's and stand until the owner changes them.

**Problem:** after DEC-113 and DEC-166–167 both families drew one reading per
tag on a canvas in a shadow-root frame, chose the drawing with `type`, read
their colours through a hidden probe and followed a source through `input`,
`port` and `.inputModule`. They differed in five places. Score's four tags
took only `height`, an aspect of 2, a cap of 216px, a floor of 4rem and a
least height of 48px; Audio's five took `size`, `width` and `height`, a cap
of 144px by default, a floor of 3rem and 32px. Score's frame tokens were
`--wm-<tag>-background`, `-border`, `-padding` and `-radius`; Audio's were
`--wm-<tag>-surface-*` with the older `--wm-analysis-*`, `--wm-meter-*` and
`--wameter-*` chains. Score's colours were six roles under each tag
(`foreground`, `active`, `muted`, `line`, `raised`, `playhead`); Audio's were
named per tool under prefixes from before DEC-162 (`--wm-level-analyzer-peak`,
`--wm-oscilloscope-trace`, `--wm-meter-fill`). Score's tags said a failure
only on the console, where Score's Play components and Audio's tools
dispatch an error event. And the meter alone among Audio's tags had neither
`frozen` nor `resetHold()`. Each family kept its own copy of the frame, the
box and the palette reader.

**Decision:**

1. **The frame is the UI Kit's.** `@webmusic/ui/stage` exports
   `mountDisplayFrame(root, {tag})`, `displayFrameStyle`,
   `displayFrameStyleContract`, `defaultDisplayPalette`, `parseDisplayColor`,
   `DISPLAY_ROLES`, `DISPLAY_SIZES`, `DISPLAY_FRAME_LEAST` and their types. A
   frame is the box round a canvas stage with the parts `frame`,
   `<tag>-frame` and `<tag>-palette`; the stage inside it is
   `<tag>-stage`. Score's four tags, Audio's four tools and `<audio-meter>`
   mount it, and each family's own copy is gone.
2. **One box.** Every tag observes `size` (`sm`, `md` default, `lg`: the
   surface tiers of 72, 144 and 216px), `width` and `height`. Without a
   height the frame follows the width at the display's aspect up to the
   cap; a display may give a floor below which it cannot be read (Score's
   types give 120 to 180px), which wins over the cap; without one the floor
   is 3rem. A fixed height is the frame's however small. The least height a
   host gives any of them is 32px.
3. **One set of tokens.** The frame's are `--wm-<tag>-height`, `-min-height`,
   `-background`, `-border`, `-padding` and `-radius`, falling back to the
   shared `--wm-component-*`. The probe reads eight colour roles,
   `--wm-<tag>-foreground`, `-muted`, `-line`, `-active`, `-raised`,
   `-playhead`, `-warning` and `-danger`, each falling back to a shared role,
   into the UI Kit's `DisplayPalette`. Every frame reads all eight; a
   painter uses the ones its drawing needs. Score's displays paint the first
   six; Audio's paint `foreground`, `muted`, `line`, `warning` and `danger`.
   Audio's history bodies, thresholds, trigger levels and held peaks, which
   had their own tokens defaulting to the muted role, are `muted`.
4. **Score says its failures as `webscore:error`**, with
   `AnalysisErrorDetail` `{operation, error}`: `src` did not load, or the
   canvas or a seek failed; `operation` is the tag.
5. **The meter freezes and lets go of its holds** as the tools do: `frozen`
   paints the last snapshot and reads nothing until it is removed, and a new
   source removes it; `resetHold()` calls the Headless
   `AudioMeterDisplay.resetHolds()`, which restarts the VU and level holds,
   the lamps, each channel's peak hold and the band maxima from the level
   now, and leaves history, smoothing and loudness integration running.

A reading still differs where the material does: Score reads a score
(`src`, `format`, `.score`), follows its playhead and seeks; Audio reads a
live signal and can be frozen. Neither family gained the other's readout
types; Score's types stay drawings.

**Alternatives considered:** a frame module in each family kept alike by a
test, which leaves two copies to drift and cannot be shared without Score
and Audio importing each other; Kernel as the frame's home, which is
domain-neutral but has no DOM presenters; declaring only the roles a family
paints, which keeps contracts shorter but gives the two families different
token sets; keeping Score's 216px cap as its default, which would give the
two families different default boxes.

**Consequences:** Breaking for code written against `0.4.0` or this branch.
Audio's Analyze tokens are renamed: `--wm-<tag>-surface-*` →
`--wm-<tag>-*`; `--wm-level-analyzer-*`, `--wm-transient-analyzer-*`,
`--wm-oscilloscope-*`, `--wm-spectrum-*` and, for `<audio-meter>`,
`--wm-meter-*` and `--wameter-*` → the eight roles under the tag; the
`--wm-analysis-*` fallbacks are gone. (The UI Kit's own meter, oscilloscope
and spectrum presenters keep their tokens.) `AudioMeterPalette` is the UI
Kit's `DisplayPalette`: `ink` → `foreground`, `grid` → `line`,
`fontFamily` → `mono`, and `series` and `marker` → `muted`. `<audio-meter>`'s
stage part is `audio-meter-stage`, no longer `wrap`, and its bars default to
the foreground rather than `--wm-accent`. Score's tags default to the `md`
cap of 144px, so a type whose floor is higher stands at its floor, and their
least height is 32px. `@webmusic/audio/analyze/render` may import
`@webmusic/ui` (`staticOptionalPeerEntries`). The [0.5.0
notes](release/0.5.0.md) list the changes.

**Refinement (2026-12-24):** the frame measures itself, as soon as its box is
set and whenever its size changes. Its default vertical padding gives way to
the drawing at any small height, in pixels or per cent, and a padding that a
page sets still wins. The drawing fills a grid cell, which Safari needs to fit
a display without a height.

**Verification:** the UI Kit's tests pin the frame's parts, its chains
against its contract, the box rules, the host width it writes and removes,
and the palette read and cached from the probe; a Bridge test holds Score's
four and Audio's five tags to the same tokens, parts, style attributes,
least height and box; Score's tests pin `size`, `width`, the floor and
`webscore:error`; Audio's pin the meter's frame tokens, `frozen`,
`resetHold()` and `resetHolds()`; the style contract checks hold every tag
to the generated CSS. The runner's A7 shows the nine side by side.

## DEC-169 — Audio View draws recordings and live signals along time under audio names

**Date / status:** 2026-12-08; accepted at the repository owner's request. The
owner asked whether Audio View's design was sound, aligned with Score's and in
need of more components — "检查audio/view，你觉得现在的设计合理吗，有没有跟score对齐，需不需要加组件" —
and, on the changes proposed in answer, said "全部照建议改，并且名字也对齐其他组件，按照audio-xxx改"
(make all the proposed changes, and align the names with the other components
as `audio-xxx`). The names of attributes and functions below are the
implementer's and stand until the owner changes them.

**Problem:** Audio View split its tags as Score View does — one tag per kind of
data and lifetime, a `type` per drawing, editors apart — but differed in four
places. `<audio-view type="meter">` drew a live level with no time axis, the
reading Analyze's `<audio-meter>` makes since DEC-165 and DEC-167, with its own
`mode`, `bars`, `color` and `peak-color` and View's `renderLoudnessMeter`.
Score's four View tags take `port`; none of Audio's three did, and
`<audio-live-view>` also lacked `width`. Score draws notes on a pitch axis in
its piano roll and in `<score-pitch>`, while Audio could show a recording's
amplitude and spectrum but not which note sounds or how true it is. And two
tags carried a `-view` suffix that no other Audio tag, nor Score's editors and
`<score-pitch>`, have.

**Decision:**

1. **View draws along time.** `<audio-view>` draws a recording's `waveform`,
   `spectrogram` or `pitch`; `<audio-live>` a live signal's `waveform`,
   `spectrogram` or `pitch`; `<audio-clip>` edits a clip. A reading of what
   sounds now is a measurement, Analyze's: the `meter` type, its `mode`,
   `bars`, `color` and `peak-color`, `renderLoudnessMeter`,
   `MeterRenderOptions` and View's `AnalyserSource` are gone, and
   `type="meter"` falls back to the waveform. Score's `<score-pitch>` has no
   Audio View counterpart for that reason: a score states its notes, a
   recording's must be measured.
2. **Audio names.** `<audio-live-view>` is `<audio-live>` (`AudioLiveElement`,
   `defineAudioLiveElement`, `AudioLiveType`) and `<audio-clip-view>` is
   `<audio-clip>` (`AudioClipElement`, `defineAudioClipElement`; the element
   entry exports `AUDIO_CLIP_FEATURES` in place of `AUDIO_CLIP_VIEW_FEATURES`).
   Their parts and tokens follow: `audio-clip-view-<part>` → `audio-clip-<part>`,
   the editor's root part `clip audio-clip-view-clip` → `root audio-clip-root`,
   and `--wm-audio-live-view-surface-*` → `--wm-audio-live-surface-*`. Only the
   family's main stage, `<audio-view>`, keeps `-view`, as `<score-view>` does.
3. **`port` on every View tag**, naming a port of the input module of the kind
   the tag reads. On `<audio-view>` and `<audio-clip>` it is a source port, as
   on Score's view tags: the module found through `.inputModule`, `input` or
   containment lends that port's `webmusic.audio-clip`, its loading and its
   failure; the module's owner lends time. On `<audio-live>` it is an audio
   output tapped as an Analyze tool taps it; the element owns that tap.
   `<audio-live>` gains `width`, a default the element removes only if it
   wrote it.
4. **A pitch drawing.** `renderPitchVisualizer` places each pitched frame at its
   time and MIDI pitch, joins frames within a step and a half, and draws a line
   at each C, on a rasterized time surface it shares with the spectrogram
   (`mountTimeRaster`, internal). It reads `PitchContourData`
   `{times, frequencies, confidences?}`, the shape of Analyze's `trackPitch`.
   Without `.pitch`, `<audio-view>` tracks the clip it draws with
   `computePitchContour` (channels averaged, a 2048-sample window, a
   1024-sample hop), yielding every 256 frames and aborting when the clip
   changes; the frame loop moves to the package core, where Analyze's
   `trackPitch` also runs it, so View reads no Analyze code. `min-pitch` and
   `max-pitch` set the range, as on `<score-view>`; without them it is fitted
   to the contour (`fitPitchRange`). `<audio-live type="pitch">` reads each
   frame with the McLeod method into a `pitchColumn` of MIDI pitch and clarity,
   between C2 and C6 by default. Their colours are `pitch-color`,
   `--wm-audio-view-pitch` / `--wm-audio-live-pitch` and `-guide`, falling back
   to `--wm-foreground` and `--wm-border`.

**Alternatives considered:** keeping the meter type beside `<audio-meter>`,
which leaves two live meters with different contracts in two capabilities; an
`<audio-pitch>` tag, which would be a fourth View tag for one more drawing of
the same recording, where Audio's present is Analyze's; tracking pitch in
Analyze's worker, which a View may not import; defining `port` on
`<audio-view>` as an audio tap, which only the retired meter would read;
keeping the `-view` names for compatibility, which the owner's naming request
rules out.

**Consequences:** Breaking for code written against `0.4.0`: the tag, class,
function, type, part and token renames above; `type="meter"` and its four
attributes; `renderLoudnessMeter`, `MeterRenderOptions` and `AnalyserSource`
from `/view` and `/view/render`; `audio-view`'s style contract no longer
lists `level` or the `--wm-meter-*` tokens. `.inputModule` without `port`
still follows the module's owner element. Earlier decisions and dated records
keep the old names. The Bridge component manifest's boxes, Studio and the
runner use the new tags. The [0.5.0 notes](release/0.5.0.md) list the
changes.

**Verification:** Audio's tests pin the core pitch frames and that Analyze's
`trackPitch` returns the same; the contour, the fitted range and an octave
error ignored; the renderer's lines at each C, its runs and gaps and its
viewport; the live pitch column and painter; `port` on all three tags,
following a published clip, its loading and failure, and a tap released; the
live strip's `width`; the meter type's fallback; the style contracts read
from the shared time raster. The runner's R group shows the three tags
against Arabesque No. 1.

## DEC-170 — Score View draws live notes as they are played in `<score-live>`

**Date / status:** 2026-12-08; accepted at the repository owner's request. After
DEC-169 gave Audio View `<audio-live>`, the owner asked for the same in Score —
"给Score也可以加上实时输入滚动显示" (give Score a real-time input display that
scrolls too). The tag, attribute and function names below are the
implementer's and stand until the owner changes them.

**Problem:** Score View drew a score that exists (`<score-view>`, `<score-grid>`,
`<score-sheet>`) and the pitches sounding this instant (`<score-pitch>`), but
nothing drew what had just been played. A keyboard played into
`<score-note-input>`, a MIDI controller or a player's notes left no trace once
released; `<audio-live>` had no Score counterpart, and DEC-169's alignment table
showed the gap.

**Decision:**

1. **`<score-live>`** (`ScoreLiveElement`, `defineScoreLiveElement`,
   `ScoreLiveType`) draws the notes heard in a sliding window, `window-seconds`
   long (5 by default): a note appears when it begins, grows while it is held
   and slides away once released. `defineAllViewElements()` registers it.
2. **Two drawings under `type`.** Live notes have no rhythm yet, so only the
   drawings whose time axis is continuous apply: `piano-roll` (default), a row
   per pitch with the newest moment at the right edge, and `waterfall`, a
   column per pitch laid out as `<score-view type="waterfall">` lays its keys,
   with the newest moment at the bottom edge, so a note grows up from its key.
   Notation of what was played is `<score-recorder>`'s take drawn by
   `<score-view>`. Held notes take `--wm-score-view-active-note`, released ones
   `--wm-score-view-note` (`active-note-color`, `note-color`), and a line in
   `--wm-score-live-guide` (then `--wm-border`) marks each C. `min-pitch` and
   `max-pitch` fix the range; without them it spans C3–C6 and widens by whole
   octaves to hold what was played.
3. **It follows what `<score-pitch>` follows**, through the same binding: the
   enclosing player or Rack part, `input` naming a player or an element that
   dispatches `webscore:noteon` / `webscore:noteoff`, or `.inputModule` and
   `port` naming a `webmusic.score` source port. `port` keeps Score View's
   meaning — a source port — because Score's live notes reach a view as a
   source, as Bridge's note cords already do for `pitch`; `<audio-live>`'s
   `port` names an audio tap because what it reads is audio.
4. **No clock of its own.** Each note is stamped with the page's clock when it
   arrives and each frame is drawn at that clock, so the drawing scrolls in real
   time whatever the source's tempo or rate. A stop, a seek, a new score or the
   end ends the notes held and keeps what was played; a new source starts an
   empty window. The element draws a frame only while notes are in its window.
5. **Headless and render.** `createLiveNoteView()` in `/view/headless` keeps the
   window (`noteOn`, `noteOff`, `releaseAll`, `clear`, `snapshot(now)`); it
   reads no clock and draws nothing. `paintLiveNotes()` and `liveNotesRange()`
   in `/view/render` paint a snapshot onto a 2D context.
6. **In a graph** it is the official component `played`, with `source` and
   `notes` inputs bound to `inputModule` as `pitch` has. The same change adds
   `pitch` to the `live` and `wave` boxes' types, which DEC-169 gave their
   Elements.

**Alternatives considered:** a `live` attribute on `<score-view>`, which would
mix a score's fixed timeline with real time in one element and one set of
attributes; `staff` and `tab` types, which need a rhythm live notes do not have;
stamping notes with the source's own time, which a note source such as
`<score-note-input>` does not report and which stops while a player pauses;
`port` naming a note output port, as on `<score-recorder>`, which would give
Score View's `port` two meanings.

**Consequences:** Additive. Score View has five Elements; the Bridge manifest
gains `played`. Notes scheduled ahead on an audio-context axis are drawn when
they arrive, not when they sound. A waterfall lines up with a `<score-pitch>`
keyboard only when both are given the same range and width and their
presenters drop their insets, as `<score-view>`'s aligned waterfall does. Studio's
Library lists it with the notation components.

**Verification:** Score's tests pin the window — release order, a stop, the
window's edge and range — the two drawings' geometry and colours, and the
Element following a note source, a stop, a source port and a new source, with
its size defaults and its style contract. Bridge's tests place `played`. The
runner's group L shows it against a keyboard and a player of Arabesque No. 1.

## DEC-171 — A player's source port publishes its own load, and `controls="hide"` hides all its chrome

**Date / status:** 2026-12-08; accepted at the repository owner's request. The
two gaps DEC-169 and DEC-170 recorded were put to the owner, who answered
"修复" (fix them). The member names below are the implementer's and stand until
the owner changes them.

**Problem:** `<audio-player>` fetches and decodes its own `src` outside its
Headless `AudioPlayer`, so while it loaded, or after the load failed, the
player's `source` port still said `ready` with the clip it had. A view
following that port (`<audio-view port="source">`, `<audio-clip
port="source">`) drew the old clip; DEC-169 made the views read the owner
element's state first, which only works when the port's owner is such an
element. Separately, `<score-player>` without a score showed a disabled
transport with the waiting indicator in place of one whatever its `controls`
said, so `controls="hide"` hid a mounted transport but not that one.

**Decision:**

1. **`AudioPlayer.setPreparation(state | undefined)`** (Headless,
   `AudioPlayerPreparation` `{loading?, error?}`) reports the owner preparing
   the next source outside the facade. While it lasts `loading`, `loadError`,
   `loadstatechange` and the `source` port say so — `loading`, then the
   failure — and the selected clip stays selected and playable. Committing a
   clip or a transport ends it, the same clip included, and so does
   `undefined`; an equal state publishes nothing.
2. **`<audio-player>` reports what it prepares itself**: its own `src` or
   `load()` input and a caller's `loading` attribute, on every change of its
   load feedback and to a player it attaches. Its `source` port therefore
   publishes its loading and failure, as Score's player publishes `loading` on
   its playback source.
3. **The port is the one authority on the port path.** `<audio-view>` and
   `<audio-clip>` following a source port read its loading and failure only,
   no longer the owner element's; without `port` they read the owner element as
   before.
4. **`controls="hide"` hides all of a `<score-player>`'s own chrome**: the
   waiting, loading or failure chrome shown in place of a transport too, as
   `<audio-player>`'s does (DEC-159). An outermost player without `controls`
   still shows it; a nested one hides it, as it hides its transport. A caller's
   `loading` attribute keeps its own status.

**Alternatives considered:** keeping the views' owner-element fallback, which
leaves a port that misreports and a rule only Elements can meet; moving the
element's fetch and decode into the Headless player, a larger change of
ownership with its own cancellation contract; a `loading` and `loadError`
setter pair, which splits one state into two writes that can disagree; hiding
the waiting transport through CSS on the documented part, which leaves the
attribute meaning less than its words.

**Consequences:** Behavioural, on unpublished work and on `0.4.0` code that read
the port: a source port of an `<audio-player>` says `loading` or `error` while
the element loads, where it said `ready`. A page that showed a source-free
`<score-player controls="hide">`'s waiting transport no longer sees it. The
runner's R3 and L1 read the published state and the hidden chrome directly.

**Verification:** Audio's tests pin `setPreparation` — loading, failure,
withdrawal, the same and a new clip ending it, and the events — the element's
`src` load, failure and next clip on its port and a caller's `loading`, and the
views reading the port alone; Score's test pins a source-free player hiding its
waiting chrome with `controls`. The runner's R3 and L1 show both.

## DEC-172 — Audio's API and Headless follow Score's: an `io` entry, functions in the API, objects in Headless, names in pairs

**Date / status:** 2026-12-08; accepted at the repository owner's request. The
owner asked whether Audio's Headless and API were aligned —
"为我查看audio的headless和api有没有对齐" — and, on the six differences found,
answered "Apply all". The entry and member names below are the implementer's
and stand until the owner changes them.

**Problem:** Audio's Headless and API differed from Score's in six ways. Audio
had no `io` entry: decoding, WAV and the decode worker lived in `/play`, so
`<audio-view>`, `<audio-clip>` and the clip editor loaded files through Play,
where Score's View and Analyze load through `@webmusic/score/io`. Stateless
functions sat in Headless in both packages — Audio's peaks, pitch contour,
live columns and some twenty meter functions; Score's analysis projections and
three offline renderers that `/play` also exported. View still carried every
name of `<audio-meter>` from before DEC-167, and its `defineAllAudioElements()`
registered the meter. Audio's analysis worker client and its worker-side
handler were API exports, where Score's client is Headless and its handler only
a worker entry's. Paired names differed: Score's `createAnalysisSession`,
`detectKey` and `createLiveNoteView` beside Audio's `createAudioAnalysisSession`,
`detectAudioKey` and `createLiveViewController`; Score's
`createScorePlayerFromUrl` had no Audio counterpart. And `<audio-view>` had no
code-only view behind it, as `createScoreView` is behind `<score-view>`.

**Decision:**

1. **`@webmusic/audio/io`** reads and writes audio: `loadClip`,
   `loadClipFromUrl`, `detectAudioFormat`, `formatFromExtension`,
   `decodeAudio`, `decodeAudioChunked`, `parseWav`, `serializeWav`,
   `clipToWav`, `clipToBlob` and the resource limits. The decode worker moves
   with it: `/io/worker-client`, `/io/worker-protocol` and `/io/worker`
   replace the `/play/worker-*` entries; the worker resolves from any file of
   the package to `dist/io/worker.js`, and its protocol identifier is
   `@webmusic/audio/io/decode-worker`. `/play` keeps playback, offline render
   and transport helpers. Every capability that reads a file imports `io`.
2. **A stateless function is the API's; Headless holds objects.** Audio's
   `computeClipPeaks`, `peaksDuration`, `fitWaveformColumns`,
   `computePitchContour`, `fitPitchRange`, `pitchColumn`, `timeDomainColumn`,
   `frequencyColumn` and `PITCH_CLARITY` move to `/view`; the meter's
   arithmetic (`calculateLevelMeter`, `calculateSpectrumBars`,
   `vuDeflection`, `bandLevels`, `PPM_MARKS`, `AUDIO_METER_DISPLAY_TYPES` and
   the rest) to `/analyze`. Score's analysis projections (`projectNameplate`,
   `projectBasicInspection`, `projectRhythmPatternFlow` and the rest) move to
   `/analyze`, and `renderScoreToBuffer`, `renderScoreToWav` and `bufferToWav`
   leave `/play/headless`, which only repeated `/play`. Architecture states the
   rule.
3. **View carries no meter.** `/view/headless`, `/view/render`,
   `/view/element`, `/view/auto` and `/view/global` no longer export or
   register `<audio-meter>`'s names; the package policy's capability aliases
   are gone.
4. **Worker clients are Headless.** Audio's `createAnalysisWorker` and
   `configureAnalysisWorkerScriptUrl` move from `/analyze` to
   `/analyze/headless` (and `/analyze/worker-client`), as Score's are;
   `handleAnalyzeRequest` and `createAnalysisWorkerState` stay only in
   `/analyze/worker-protocol`. `createRequestTracker`, Kernel's, is no longer
   re-exported by `/play` or `/analyze`.
5. **Paired names.** Score's session and key detection carry the domain as
   Audio's do: `createScoreAnalysisSession`, `ScoreAnalysisSession`,
   `ScoreAnalysisSessionOptions`, `ScoreAnalysisResult`, `detectScoreKey`,
   `ScoreKeyResult`. Audio's live view is `LiveAudioView`,
   `createLiveAudioView`, `LiveAudioViewOptions`, beside Score's
   `LiveNoteView`. Audio gains `createAudioPlayerFromUrl(url, options)`, which
   loads through `io` with the player's context, as
   `createScorePlayerFromUrl` loads through Score's. The editor's render
   becomes Play's `renderAudioDocument(document)`, named for what it renders
   rather than read as a drawing.
6. **`createAudioView(clip?, options?)`** in `/view/headless` is the view
   behind `<audio-view>`: its type, its clip, the peaks it draws (given, or the
   clip's once per clip), a spectrogram given to it, the pitch contour it
   tracks itself — aborted when the clip changes, announced when ready or
   failed — and an `AudioTimeline` over the duration. `<audio-view>` derives
   its peaks and pitch through it. The element's render-option bag is
   `AudioViewRenderOptions`, as Score's is `ScoreViewRenderOptions`.

**Alternatives considered:** keeping decoding in Play, which leaves View and
Analyze depending on Play to read a file; keeping Audio's names and prefixing
nothing, which keeps a page that imports both packages from reading them in
parallel; unprefixing Audio's names, which collides when both are imported;
moving only Audio's helpers, which leaves the rule broken in Score; a
`createAudioView` that also owns the Element's timeline and player binding,
a larger rewrite of `<audio-view>` than the alignment needs.

**Consequences:** Breaking for `0.4.0` code: imports of the moved functions,
the `/play/worker-*` entries, the meter names on View's entries, Score's
renamed session and key names, Audio's `LiveViewController` and
`renderAudioClipEditor`, and the element's `AudioViewOptions` type. The
[0.5.0 notes](release/0.5.0.md) list each. The documentation gains
`/audio/api/io/`; the Headless page for the peaks functions is retired into
the View API page, with a redirect. Score's `rateFromDurations` stays beside
the transport clock it serves.

**Verification:** Audio's tests pin each entry's contents — I/O at `io`, the
worker client Headless, View's reductions in its API and objects in Headless,
no meter in View, the meter's arithmetic in Analyze's API — the decoder worker
URL, `createAudioPlayerFromUrl` and `createAudioView`'s peaks, pitch tracking,
abort and timeline. Score's tests pin the projections in the API, the renamed
names and the renders only in `/play`.


## DEC-173 — Score and Audio offer the same entries: functions in the API, bundles and renderers in both, shared drivers, and React in one shape

**Date / status:** 2026-12-08; accepted at the repository owner's request. The
owner asked whether Score's Headless and API were aligned and whether the two
packages were aligned with each other and with the architecture —
"Score的headless和api也对齐了吗，现在整个score包和audio包是否相互对齐以及符合webmusic设计架构"
— and, on the differences found, answered "Apply all". The entry and member
names below are the implementer's and stand until the owner changes them.

**Problem:** After DEC-172 the dependency direction held in both packages, but
their entries still differed in nine ways. Score's `/play/headless` exported
stateless functions — tap tempo, LFO waves, the equalizer's scales, MIDI
bytes, sample-zone choice and recording to a score — `createScoreReport` and
`rateFromDurations` were Analyze Headless's, both document-playback
predicates were View Headless's, and Audio's `clipOfBuffer` sat in Play
Headless and repeated `loadClip(buffer)`. Element entries repeated API
functions: Score Play's note-surface mappings, `lfoWave`, `formatTime` and
`pianoKeys`, Audio Play's `formatTime` and `parseLoopAttr`.
`@webmusic/score/play/demos` published demo elements and `sampleScore` /
`sampleRack`, notes built by hand, against the Arabesque-only rule and
DEC-097's test for a package member. Score had `/auto` and `/global` for Play
alone and drew its Analyze displays only inside its elements, where Audio has
both bundles for every capability and `/analyze/render`. The register-all
functions were Score's `defineAllElements`, `defineAllViewElements` and
`defineAllAnalysisElements` beside three identical `defineAllAudioElements`.
Audio's I/O threw untyped errors and had no `/io/load` or `/io/formats`, which
Score's has. Score's `/play/drivers` had no Audio counterpart, though nothing
in it is Score's. Audio's React entry had four hooks and one view, its player
hook on `AudioClipPlayer` rather than `AudioPlayer`, where Score's has a
provider, hooks, three views, controls, analysis and presets, whose shared
names lacked Score's prefix. Score's entry map omitted `<score-live>`,
`<score-effect>`, `<score-metronome>` and `<score-rack-part>`.

**Decision:**

1. **Every stateless function is the API's** (DEC-172, extended). Score's
   `appendTap`, `tapBpm`, `TAP_RESET_GAP`, `TAP_WINDOW`, `lfoWave`,
   `LFO_SHAPES`, `eqFrequencyToX`, `eqXToFrequency`, `eqGainToY`,
   `eqYToGain`, `DEFAULT_EQ_BANDS`, the `EQ_*` constants, `midiBytes`,
   `sendSysex`, `MIDI_CLOCK_PPQ`, `chooseZone`, `playbackRateFor`,
   `recordedNotesToScore`, `recorderNow`, `SCORE_RECORDER_VOICE`,
   `formatTime` and `pianoKeys` are `/play`'s; `createScoreReport` and
   `rateFromDurations` are `/analyze`'s, superseding DEC-172's note that the
   rate stays beside its clock; `scoreDocumentPlaybackCompatible` and
   `audioDocumentPlaybackCompatible` are each `/view`'s. Their code lives in
   each capability's core, so Headless computes with it without depending on
   the API. Audio's `clipOfBuffer` becomes I/O's `clipFromAudioBuffer`, the
   synchronous form of `loadClip(buffer)` under the same limits. Effect
   recipes and their resolution
   (`Effect`, `resolveEffect`, `insertEffect`, Audio's `gain()` and the rest)
   stay Headless: they make objects that build audio graphs, as factories do.
2. **An Element entry repeats no API function.** It exports its elements,
   their registration, their types and the words their attributes take.
3. **`@webmusic/score/play/demos` is retired**, with its elements and sample
   builders.
4. **Score has Audio's entries.** `/view/auto`, `/view/global`
   (`WebMusicScoreView`), `/analyze/auto` and `/analyze/global`
   (`WebMusicScoreAnalyze`) join Play's pair; the three bundles load on one
   page, each registering its own tags once. `/analyze/render` publishes the
   four tools' displays — `createChordDisplay`, `createIntervalDisplay`,
   `createScaleDisplay`, `createRhythmDisplay` and their types — with
   `createChordSource`, `createIntervalSource`, `createScaleSource` and
   `createRhythmSource`, which make from options the data the tags make from
   attributes. The tags compose them as before.
5. **Register-all functions name the domain and the capability:**
   `defineAllScorePlayElements`, `defineAllScoreViewElements`,
   `defineAllScoreAnalyzeElements`, `defineAllAudioPlayElements`,
   `defineAllAudioViewElements` and `defineAllAudioAnalyzeElements`.
6. **Audio's I/O fails with types**, as Score's does: `AudioInputLimitError`,
   `AudioDecodeLimitError`, `AudioLoadTimeoutError` and `AudioLoadAbortError`,
   each with a stable `code`; an invalid option stays `TypeError` or
   `RangeError`. `/io/load` holds the loader, its limits and these errors,
   `/io/formats` decoding and the WAV codec.
7. **The drivers are Kernel's.** `@webmusic/kernel/drivers` holds
   `bindScroll`, `bindPointer`, `bindOrientation`, `bindValue` and
   `PlaybackTransport`, which reads `playing` as Kernel's `StatefulPlayerLike`
   does; `@webmusic/score/play/drivers` and the new
   `@webmusic/audio/play/drivers` carry them. `ScorePlayer` gains the
   `playing` getter; `ScorePlayer` and `AudioPlayer` are pinned to the
   transport at the type level.
8. **React takes one shape.** Audio's entry gains `AudioProvider` (one
   `AudioPlayer` for one clip), `useAudioClip`, `useOptionalAudioClip`,
   `useAudioPlayer`, `useAudioCursor`, `WaveformView`, `SpectrogramView`,
   `PitchView`, `AudioPlayerControls`, `AudioAnalysisSummary`, a
   context-aware `useAudioAnalysis` returning `{result, pending, error}`, and
   the `Simple*` presets; `useClipFromUrl` replaces the loading
   `useAudioClip(src)`, `useAudioClipPlayer` and the re-exported model types
   go. Score's names take its prefix — `useScorePlayer`, `useScoreCursor`,
   `ScorePlayerControls`, `ScoreAnalysisSummary` — and it gains
   `useScoreFromUrl` and `useScoreRecorder`. `useSessionSnapshot` and
   `useModulePorts` move to `@webmusic/kernel/react`, with React as Kernel's
   optional peer, and both families' React entries carry them. Kernel's root
   re-exports `/drivers` with every other entry, but not `/react`, so the root
   never requires React.
9. **The entry map is complete:** Score's lists every element its entries
   register.

**Alternatives considered:** keeping the repeated element exports and an
alias for each moved or renamed member, which keeps two homes for one thing;
one register-all name per package, which collides when Score and Audio are
imported together; copying the drivers and the two module hooks into Audio,
which leaves the same code in two packages; keeping Audio's React hooks
hook-based beside Score's provider; and unifying how effects are built —
Score's `Effect.gain()` against Audio's `gain()` — which DEC-158 kept per
family and the owner was not asked to reverse.

**Consequences:** Breaking for `0.4.0` code: imports of every moved member
from its former Headless or Element entry, the six register-all names,
`/play/demos`, `clipOfBuffer`, Audio's React hooks and Score's four renamed
React names; Audio's I/O failures change class but keep their messages.
Audio's Play Headless keeps re-exporting Kernel's `parameterGroupsOf` and
`watchParameterGroups`, as DEC-160 decided: `<audio-panel>` reads them there. The
[0.5.0 notes](release/0.5.0.md) list each. Kernel gains its first optional
peer, React, for `/react` alone. Three differences remain and are recorded in
STATUS: effect construction (above); Score's imperative player mounters
(`mountPresetPlayer`, `mountControllerPlayer`, `mountRackPlayer`) and
`createPlayerIcon` in its Play element entry, with no Audio counterpart; and
Audio View and Analyze depending on Play where Score's capabilities depend on
`core` and `io` alone.

**Verification:** Score's tests pin the helpers in `/play`, the report and
the rate in `/analyze`, the predicate in `/view`, the element facades without
the mappings or `lfoWave`, `/analyze/render`'s displays and sources painting
without an element, and `useScoreFromUrl` and `useScoreRecorder`; Audio's pin
the typed failures, `/io/load`, `/io/formats`, `clipFromAudioBuffer` and the
React entry's provider, views, controls, analysis, summary and presets;
Kernel's pin the drivers. The package export check loads each of Score's
three bundles and all three together on one page. Type-level pins hold
`ScorePlayer` and `AudioPlayer` to `PlaybackTransport` and Kernel's tiers.

## DEC-174 — Kernel and Bridge organize their entries by concern, each with its own reference, and Bridge's component runtime splits into data and page

**Date / status:** 2026-12-09; accepted at the repository owner's request. The
owner asked whether Bridge and Kernel were aligned and said their
documentation held little — "再为我查看Bridge和Kernel有没有对齐，现在文档里面的信息也比较少"
— and, on the five suggestions that followed, answered "Apply all". The entry,
member and page names below are the implementer's and stand until the owner
changes them.

**Problem:** Kernel and Bridge had drifted from what they ship and from the
families. Current guidance was stale: the Kernel overview said Kernel had no
peer dependencies after DEC-173 gave it React; ARCHITECTURE listed the retired
`/objects` entry, omitted `/message`, `/drivers` and `/react`, and named only
Score Play's browser global; the platform ledger kept the removed `/sync` row
and had no row for `/processor`, `/processor-worklet`, `/sequence` or
`/message`; `bridges/README.md` still described the 0.2 master/follower
design; the Bridge reference called a table "every export of the root" and
mixed `/component` into it. Kernel's seventeen entries shared one 2,555-line
page, no Kernel object had a Headless page, 26 exported values were never
named — among them the whole module-context discovery group,
`dedicatedWorkerScope`, `MAX_TIMER_DELAY_MS`, seventeen of `/module` and six
of `/processor` — and 47 values and about 140 public members had no JSDoc.
Bridge's `/component` mixed a component as data with its page: every manifest
held a `define` hook importing its family Element, so reading a manifest
reached the UI Kit and all 32 Element modules, and no build script, server or
document model could use it without a DOM. Kernel named limits `*_MOST_*`
where the families say `MAX_*`, its three error classes carried no stable
code where the families' do, and Score and Audio each kept their own
`formatTime`.

**Decision:**

1. **The platform packages organize their entries by concern.** Score and
   Audio organize theirs by capability and layer (`/play`, `/play/headless`,
   `/play/element`); Kernel and Bridge organize theirs by concern: each entry
   is one contract an application imports alone, and an entry that touches
   the DOM is separate from one that does not. ARCHITECTURE records the rule.
2. **Bridge's component runtime is two entries.** `@webmusic/bridge/component`
   holds a component as data — manifests, settings, themes, decorations, style
   assets, saved scores, devices, plugins, surfaces and the code an exporter
   writes — and touches no DOM, Element or UI Kit module.
   `@webmusic/bridge/component/element` puts it on a page: `mountComponent`,
   `defineComponentElement`, `createComponentWam`, the views, controls, rules
   and skins, `componentSettings`, `settableAttributes`,
   `applyComponentStyle`, `loadStyleFonts`, the UI Kit's `THEME_TOKENS`, and a
   registry — `defineManifestElement(manifest)`, `defineComponentElements()`
   and `OFFICIAL_ELEMENT_TAGS` — that registers the Element a manifest's tag
   names. `ComponentManifest` and its `container` lose `define`. Exported code
   imports `/component/element`, whose jsDelivr build is the default module
   URL; `/component/global` carries both entries as `WebMusicComponent`. The
   package policy holds `/component` DOM-free and away from the page modules,
   and lets only `/component/element` import the UI Kit.
3. **Limits are `MAX_*`.** `MAX_WAVETABLE_TABLES`, `MAX_WAVETABLE_FRAMES`,
   `MAX_WAVETABLE_SAMPLES`, `MAX_CURVE_POINTS`, `MAX_MODULATION_MATRIX_SOURCES`
   and `MAX_MODULATION_MATRIX_TARGETS` replace `WAVETABLE_MOST_TABLES`,
   `CURVE_MOST_POINTS` and the other `*_MOST_*` names.
4. **Kernel's errors carry stable codes:** `MessageStackOverflowError`
   (`kernel-message-stack-overflow`), `ProjectModuleUnavailableError`
   (`kernel-project-module-unavailable`) and `ProcessorUnavailableError`
   (`kernel-processor-unavailable`).
5. **`formatTime` is Kernel's.** `@webmusic/kernel/transport` exports it;
   Score's and Audio's `/play` re-export it, so every readout writes time
   alike.
6. **Every entry of Kernel and Bridge has its own reference page**, titled with
   its path, whose API Reference names every value its barrel exports; the
   documentation check enforces both. Kernel's main objects have Headless
   pages under `/kernel/headless/`, with a demo where the object can be heard
   at work (`InsertChain`, `AnalyserMeter` and `SessionTransport`, on
   Arabesque No. 1) and none where it cannot. Bridge gains a Components guide
   with an Arabesque demo. Every Kernel value has JSDoc. `bridges/README.md`
   states the current contracts; the 0.2 design moves to
   `dev/plans/bridge-sync-design-0.2.md`.

**Alternatives considered:** keeping one Kernel reference with a section per
entry, which no reader could scan and no check could hold per entry; giving
Kernel a `/headless` subpath, which would organize a platform package by
layer; keeping `/component` whole with the UI Kit as an optional peer, which
still reaches the UI Kit and every Element from a manifest read; and making
each manifest's `define` a dynamic import, which hides the same dependency
from the policy and from bundlers without removing it.

**Consequences:** Breaking for `0.4.x` code: `mountComponent`,
`defineComponentElement`, `createComponentWam`, `componentSettings`,
`settableAttributes`, `applyComponentStyle`, `loadStyleFonts`,
`THEME_TOKENS`, `themeToken`, the views, controls, rules and skins move from
`@webmusic/bridge/component` to `/component/element`; `manifest.define()`
becomes `defineManifestElement(manifest)`; the renamed limits; and code that
generated pages with the old module URL. Studio, the runner and the Bridge
tests import from both entries. `@webmusic/bridge/component` now imports in
Node with no DOM. The [0.5.0 notes](release/0.5.0.md) list each change.
A manifest names its Element by tag, so a host may add manifests of its
own: `createComponentElement` registers the packages' Elements and creates
any other tag as it is, for its host to define — an Element made before its
definition is upgraded — while `defineManifestElement` still refuses a tag
the packages do not register (added when the branch was merged into `dev`,
2026-12-10, for Studio's Pro looks).

**Verification:** the Bridge component suite runs against both entries; the
architecture check holds `@webmusic/bridge` and `/component` DOM-free and
`/component` away from the page modules, and its identifier rule no longer
mistakes a destructured property name for a DOM global; the documentation
check requires a page per Kernel and Bridge entry and every value named in
its API Reference, and its policy tests cover a Kernel object page without a
demo; Kernel's tests pin `formatTime`; Studio's and the runner's type checks
and tests pass on the split.

## DEC-175 — Every Kernel and Bridge type has a row, a component's layout is data, and tap tempo and time as text are Kernel's

**Date / status:** 2026-12-09; accepted at the repository owner's request.
After DEC-174 the owner asked for what STATUS ALIGN-02 still listed as open
to be fixed — "把 ALIGN-02 里剩下的问题也修掉". The member and page names below
are the implementer's and stand until the owner changes them.

**Problem:** DEC-174 left four things open. Kernel's reference pages named
their types in one closing paragraph and Bridge's under "Other types", so no
type said what it was for, and 223 of the 438 types Kernel and Bridge export
had no documentation at all. `componentStage` and `withComponentStage` read
and write a project, and `COMPONENT_FRAME`, `componentFrame`,
`componentContents`, `CONTROL_KINDS`, `controlKindOf`, `controlSize`,
`controlCaption` and `keepComponentSessionPreloaded` compute without a page,
and `componentRules`, `withComponentRules`, `ownRules`, `withOwnRules` and
`withStyleRule` only read and write the rules a project keeps, yet all of them
were `/component/element`'s, so an editor's model that only lays a component
out or edits its rules imported the page entry and the UI Kit behind it. Tap
tempo was computed twice: Kernel's `tapTempo` read the median interval of the
latest run and Audio's beat grid used it, while Score's `tapBpm` read the
rounded mean of a window for `<score-metronome>` and `TempoController`, so
the same taps gave the families different tempos and one late press moved
Score's. Audio's clip editor kept a `formatTime` of its own for its
millisecond readouts, which rounded `59.9996` up to `0:60.000`, though
DEC-174 said every readout wrote time with Kernel's. And the demos and
Studio's export had been checked by the runner's groups but never measured
for sound.

**Decision:**

1. **Every type has a row.** Each Kernel and Bridge API Reference has a
   `Values` table and a `Types` table with one row per exported type and the
   first sentence of its JSDoc; every exported type has JSDoc. The
   documentation check requires every type an entry exports to be named in
   its API Reference, as it requires every value. Bridge's grouped value rows
   keep their prose; the types leave them for their own rows.
2. **A component's layout is data.** `@webmusic/bridge/component` holds
   `CONTROL_KINDS`, `controlKindOf`, `controlSize`, `controlCaption`,
   `componentContents` and `ComponentContent`, `COMPONENT_FRAME`,
   `componentFrame`, `ComponentFrameRect` and `ComponentFrameLayout`,
   `componentStage`, `withComponentStage` and
   `keepComponentSessionPreloaded`, and, beside the theme, the rules a
   project keeps: `componentRules`, `withComponentRules`, `ownRules`,
   `withOwnRules` and `withStyleRule`. `/component/element` keeps what draws
   and what reads the UI Kit: `mountModuleControl`, `padResponseTrace`,
   mounting, the rule checks and the stylesheet (`styleRules`,
   `compileStyleRules`, `isRuleDeclaration`, `adoptStyleRules`), the skins and
   the style contracts. No name is exported by both entries, and a test holds
   that.
3. **Tap tempo is Kernel's.** `@webmusic/kernel/transport` adds
   `appendTap(taps, time, resetGap?, windowSize?)`, `TAP_RESET_GAP` (2 s) and
   `TAP_WINDOW` (6 intervals) beside `tapTempo(taps, resetGap?)`, whose second
   parameter is renamed `resetGap` and defaults to `TAP_RESET_GAP`. Score's
   `/play` re-exports the four, as it does `formatTime`, and `tapBpm` is gone.
   `TempoController` and `<score-metronome>` round `tapTempo`; Audio's beat
   grid keeps its decimals and a window of fifteen intervals.
4. **`formatTime(seconds, step = 1)`.** A `step` below 1 adds a decimal for
   each tenth, to three. Time is cut, never rounded up, and a non-finite time
   reads as zero. Audio's clip editor writes its selection, cursor and
   lengths with it, to the millisecond, and keeps no copy of its own.
5. **What sounds is measured before the owner listens.** The Kernel and
   Bridge demos and the runner's component checks are played in a browser
   with a level meter on the output: there is sound while they play and none
   once paused. Listening stays the owner's manual acceptance.

**Alternatives considered:** describing each type beside the value that
takes it, as the families' Headless pages do, which leaves a type that no
value names undescribed and gives the check nothing to hold; leaving the
layout in `/component/element` and re-exporting it from `/component`, which
gives a name two homes and the global bundle a collision; moving the rules
and skins too, which read the UI Kit's style contracts that `/component`
must not reach; keeping Score's mean, which one late press moves; and making
`tapTempo` round, which takes the decimals a beat grid needs.

**Consequences:** The layout and rule-keeping names never left `/component`
for a `0.4.x` host; code written against DEC-174's split imports them from
`/component` again. `tapBpm(taps)` becomes `tapTempo(taps)`, rounded, with `undefined`
for `null`, and a caller naming `tapTempo`'s second argument calls it
`resetGap`. Score's metronome reads the median: a run with one late press
reads the tempo of the others. Audio's readouts no longer round up past a
second or a minute. The [0.5.0 notes](release/0.5.0.md) list each change.

**Verification:** Kernel's tests pin `appendTap`, `tapTempo` and
`formatTime`'s steps; Score's pin the median in `TempoController` and the
metronome's tap button on a set clock; Audio's pin its beat grid's tapped
tempo and its millisecond readout; Bridge's lay a component out from
`/component` in Node with no DOM, keep rules there, and hold that the two
entries share no name;
the documentation check fails on a type without a row. The demos were
measured in Chromium with a level meter on each AudioContext's output.

## DEC-176 — The UI Kit's component-level entries are removed in 0.5.0, and every UI Kit export has a row

**Date / status:** 2026-12-10; accepted at the repository owner's request —
"把 uikit、start 和 Agent 页面也对齐" (align the UI Kit, Start and Agent pages
too), after a review found the UI Kit short of what DEC-174 and DEC-175 gave
Kernel and Bridge. Applies DEC-110 rule 4. The owner confirmed the removal
in `0.5.0` rather than `0.6.0` on 2026-12-11 ("0.5.0 就删").

**Problem:** DEC-110 deprecated the eighteen entries that drew a component's
interface, to leave the public entries in the minor release after the last
official Component stopped composing them. By the merge of 2026-12-10 none did
— no Component, documentation page, Studio or runner imported one — so `0.5.0`
would have shipped eighteen entries, their style contracts and tests that only
`0.4.0` users could reach. The UI Kit also documented its exports unevenly:
no page had an API Reference, the check only asked that each entry path be
named, and 174 of its 315 exports had no JSDoc, where every Kernel and Bridge
value and type has both.

**Decision:**

1. `@webmusic/ui` loses `/analysis`, `/level-analyzer`, `/lfo`, `/macro`,
   `/meter`, `/minimap`, `/mixer`, `/note`, `/oscilloscope`, `/panel`,
   `/parameter`, `/playlist`, `/recorder`, `/spectrum-analyzer`,
   `/track-list`, `/transient-analyzer`, `/transport` and `/workbench`, with
   their sources, tests, style contracts and the root's re-exports. The kit
   is its nine entries: seven object entries and the shared `/status` and
   `/stage`. The `0.5.0` notes say which objects replace each removed entry.
2. Every value and type the kit exports has JSDoc and a row of its own, with
   its kind and the first sentence of that JSDoc, in an `## API Reference`:
   an object entry's on the family pages of its objects (`/controls` between
   Values and Drawn controls, `/signal` between Signals and Readouts), a
   shared entry's and what only the root exports on the `@webmusic/ui` page.
   The family pages stay the only pages of their objects (DEC-110); there is
   no page per entry. The documentation check holds every entry to them.

**Alternatives considered:** keeping the eighteen through `0.5.0` and removing
them in `0.6.0`, as the `0.5.0` notes had planned, which ships code nothing in
the repository exercises; a reference page per UI entry as Kernel and Bridge
have, which brings back the per-entry tree DEC-110 withdrew and splits an
object's documentation from its canvas.

**Consequences:** Breaking for `0.4.0` code that imports a removed entry or
reads one of their style contracts from `STYLE_CONTRACTS`; Element contracts
named none of them. `UI_PRESENTER_CATALOG` has `object` and `shared` levels
only. The family pages grow an API Reference at their end. Score keeps a test
of its note input's escaping; the UI tests of the removed presenters go with
them.

**Refinement (2026-12-24):** the kit has eleven entries, nine of objects and
the two shared ones, `/status` and `/stage`. The keyboard and the fretboard
have their own beside `/pitch`, so that a page without notation loads no
engraving. Each Element of Score and Audio, and each renderer of a Score view,
is built as a file of its own, which publishes nothing, and the packages'
tests bound what each Element brings.

**Owner:** the UI Kit's [family pages](../doc/src/content/docs/uikit/index.mdx)
and [`@webmusic/ui` page](../doc/src/content/docs/uikit/api.mdx), the
[UI page template](docs/UIKIT-PAGE-TEMPLATE.md); STATUS UIKIT-01.

**Verification:** the UI, Score and Studio suites pass on the nine entries;
the architecture check reconciles the entries, the catalog and the families;
the documentation check fails on a UI export without a row.

## DEC-177 — Drawn controls share one plot language: a dotted grid, one ink line, square handles and a value tag

**Date / status:** 2026-12-11; accepted at the repository owner's request —
"uikit里Drawn controls的这一套组件太生硬了，而且不是很美观，为我优化，需要更有设计感"
(the UI Kit's Drawn controls are stiff and not attractive; refine them with
more sense of design). The owner then asked the same day that the envelope,
the EQ and the modulation matrix show no figures — "Envelop和EQ，Modulation
matrix不要度数，用户需要度数回自己加" (no readouts; a user who wants them adds
their own). Refines DEC-105 and DEC-106 within DEC-101's default theme;
changes no binding, command or keyboard contract.

**Problem:** the seven drawn objects had grown apart. Grid lines were solid
and as dark as the frame, and stopped short of it; area fills were flat grey
blocks; handles were round dots of different sizes, filled at rest, so a
taken handle looked like every other; the nodes' circles were drawn in a
stretched SVG and became ellipses; the wavetable laid its frames over one
another at one strength; the matrix drew full-height blocks; the envelope's
grid lines fell at arbitrary places and the EQ's readout wrapped into a
sentence. Nothing showed the value of the handle being moved except the
site's tooltip, which named the handle instead.

**Decision:**

1. One plot language for all seven, recorded in
   [Visual design](design/VISUAL-DESIGN.md#drawn-controls): a dotted grid in
   the line colour, the data as one 1.5px ink line over a 5–8% ink shade,
   handles as 9px squares — open at rest, filled while pointed at, dragged or
   focused — with a muted diamond for a bend, a filled square for a pad's or
   the nodes' position and a 5px square where something plays.
2. The handle that is taken shows its value in an ink tag beside it (the
   `*-tag` parts), the curve's with dotted guides to the plot's left and
   bottom. A handle with a tag is marked `data-value-tag`, and
   `tooltipContent` gives it no box outside help mode.
3. Per object: the wavetable stands the table at nine evenly spaced
   positions in a receding stack, with the cycle at its depth and a square on
   the depth line; nodes are rings as wide as their reach, kept round in an
   HTML layer, shaded by their share and joined to the cursor by a line as
   opaque; the matrix draws slim centred bars and a tick for zero, and
   raises a cell pointed at or dragged; the envelope draws level lines at
   quarters and a line where each stage ends; the EQ draws a log grid by
   decade and 6 dB and shades the response against 0 dB.
5. The envelope, the EQ and the modulation matrix show no figures. Their
   values reach assistive technology through their ranges' and cells'
   `aria-valuetext`; a page that wants them on screen reads the binding and
   draws its own readout. The envelope's readout, the EQ's readout and its
   `formatFrequency` option go. Without a readout to size it, the EQ gains
   `fill`, as the envelope has, so it can take a box its host sizes.
4. `keepSvgCirclesRound` also keeps a `rect` square, placed by its `data-cx`
   and `data-cy`; the envelope's and the EQ's handles are such rects.

**Alternatives considered:** keeping each object's drawing and only lightening
colours, which leaves seven dialects; colour for the active handle, which the
monochrome palette does not allow; drawing the wavetable as a 3D surface,
which hides the wave being played behind the others.

**Consequences:** the style contracts of the seven declare new parts (`*-tag`,
`curve-guide`, `curve-head`, `pad-grid`, `nodes-grid`, `nodes-link`,
`nodes-nodes`, `nodes-point`, `wavetable-depth`, `wavetable-head`,
`envelope-divider`). `nodes-node` is an HTML ring, not an SVG circle; the
envelope's and the EQ's handles are `rect`s placed by `data-cx`/`data-cy`;
the envelope's and EQ's fill tokens end in an ink shade instead of
`--wm-surface-muted`. Breaking for `0.4.0` code: the parts
`envelope-readout` and `eq-readout`, the `readout` keys of their
`classNames` and `parts`, the token `--wm-envelope-text` and
`EqOptions.formatFrequency` are removed; `EnvelopeBinding.format` now words
only `aria-valuetext`. `<score-synth-panel>` draws its envelope and EQ the
same way. Code that read those nodes as circles or the readouts' text must
change; none in the repository did beyond the tests.

**Owner:** [`controls.ts`](../packages/ui/src/controls.ts),
[`envelope.ts`](../packages/ui/src/envelope.ts),
[`eq.ts`](../packages/ui/src/eq.ts), the
[Drawn controls page](../doc/src/content/docs/uikit/drawn.mdx) and
[Visual design](design/VISUAL-DESIGN.md#drawn-controls).

**Verification:** the UI suite checks the tag, guides and head of the curve,
the stack's geometry, the rings' shares and links, the square handles' size
and placing, and that the envelope, the EQ and the matrix draw no figures; the style-contract
suite renders every new part. Looked at in a browser on the Drawn controls
page; the private runner holds the manual check.

## DEC-178 — The envelope bends its stages, the EQ adds and removes bands, and the plots' grids recede

**Date / status:** 2026-12-11; accepted at the repository owner's request —
"Envelop应该可以添加弧线，EQ应该可以添加删除点，并且背景太抢眼了" (the envelope
should take curves, the EQ should add and remove points, and the background
is too loud). Extends DEC-177 for the envelope and the EQ.

**Problem:** the envelope drew its attack, decay and release as straight
lines, where an instrument's envelope is usually bent — a quick rise, falls
that slow as they go — and nothing on it could bend them. The EQ drew only
the bands it was given; a user could not add a band where the response needed
one, or take one out. And the plots' dotted grids, dense on the EQ (eight
frequency lines and four gain lines), drew the eye away from the curve.

**Decision:**

1. `EnvelopeState` gains an optional `curve` — `EnvelopeCurve`, how the
   attack, decay and release bend, each −1 to 1 with the same shape as the
   drawn curve's bend (`curveBend`). A binding that plays bent stages gives
   it; the envelope then draws each timed stage bent and a small muted
   diamond (`envelope-bend`) in its middle. Up bulges a stage up, down the
   other way, a double-click straightens it, and three more clipped ranges —
   Attack curve, Decay curve, Release curve — bend them from the keyboard. Without
   `curve` nothing changes: straight stages, no diamonds, no bend ranges and
   no `curve` in a command.
2. `EqBinding` gains optional `addBand(band)` and `removeBand(index)`. A
   double-click on an empty place in the plot adds a band there; a
   double-click on a point takes its band out; Enter on a band's field adds
   one halfway, by ratio, to the next, and Delete takes the focused band out.
   The binding places a new band among its own. Without the commands the EQ
   has the bands it is given.
3. The grids recede: sparse dots (`1 4`) at 70% of the line colour on every
   drawn plot, the crosshairs of the pad and the nodes in the line colour,
   and the EQ's grid at the decades and ±12 dB only.
4. A double-click after a press is found by where it is, not by its target:
   the press captured the pointer for a drag, so the double-click reaches
   the plot.

**Alternatives considered:** a curve per stage as a separate control beside
the envelope, which splits one picture into two; adding EQ bands from a
toolbar button, which the plot itself makes unnecessary and VISUAL-DESIGN's
no-text rule would leave unnamed; removing the grids, which loses the
reference a drag needs.

**Consequences:** additive for bindings; `keepSvgCirclesRound` also turns a
`rect` marked `data-diamond` and sizes an element by its own `data-radius`.
The sound engines that compose the envelope — `<score-synth-panel>` and the
Bridge envelope module — give no `curve`, so they show no diamonds until they
play bent stages; the synth panel's EQ, whose bands are its filters, gives no
`addBand` or `removeBand`.

**Owner:** [`envelope.ts`](../packages/ui/src/envelope.ts),
[`eq.ts`](../packages/ui/src/eq.ts), the
[Drawn controls page](../doc/src/content/docs/uikit/drawn.mdx) and
[Visual design](design/VISUAL-DESIGN.md#drawn-controls).

**Verification:** the UI suite checks the bent stages, their diamonds, drag,
double-click and keys, and bands added and taken out by pointer and keys,
including double-clicks that reach the plot; looked at in a browser on the
Drawn controls page; runner check K28.


## DEC-179 — The value objects draw in the plot language, and a slider fills its width

**Date / status:** 2026-12-11; accepted at the repository owner's request —
"让Values的组件更有设计感，并且Slider没有居中" (make the Values objects more
designed; and the slider is not centred). Extends DEC-177 to the value
objects.

**Problem:** the value objects were drawn as blocks: a slider and a range
were a light grey bar a row tall with a grey fill and a black block handle,
a dial a thick grey arc with a hand from its centre, a multislider black bars
packed on a grey ground, a matrix cell that was on a solid black square of the
whole cell. Beside the drawn controls (DEC-177), which draw a line over a
quiet grid with square handles, they read as another kit. And a slider's
object took its row's width while its fader kept its own 4.5rem, so the
fader sat at the object's start, not in its middle.

**Decision:**

1. A fader draws a slim groove in the line colour across the middle of its
   box, which stays a row tall so it is as easy to take; the value is an ink
   line along the groove, from its start or its origin; the handle is a
   filled ink square, 12px, as the drawn controls' position is, since a press
   anywhere on the fader sets it. A range draws the same, its track inset by
   half a handle so a handle at either end is whole.
2. A slider on its side is as long as its object: the fader grows to the
   object's width, and the object centres what it holds.
3. A dial is a slim ring in the line colour with the value in ink along it,
   and its pointer a short bar across the ring at the value — its handle on
   the ring — not a hand from the centre.
4. A multislider draws each value as a faint shade with an ink line at it; a
   matrix's cell that is on holds an ink square; a stored preset slot has a
   short line under its number; a number box has a small triangle at its
   start, which says it is dragged; a menu's chevron is muted until the menu
   is pointed at or open.
5. Two tokens keep a filled track where a strip wants one:
   `--wm-fader-track-thickness` (2px) and `--wm-fader-thumb-thickness` (the
   handle's size), set to `100%` by the players' seek bars and volume
   sliders, the playlist, the mixer and the rack desks and the React
   players, which look as they did.

**Alternatives considered:** leaving the fader alone and drawing the groove
only in the Values page's demo, which would make a page's slider and an
app's differ; changing the transports and desks too, which the owner did not
ask for and whose filled track is the seek bar's own idiom (DEC-099); an open
square handle that fills when taken, which the drawn controls use for
handles that are taken one at a time, not for a value set by a press anywhere.

**Consequences:** the fader's and the knob's defaults change for every
object drawn with them that does not set its own: the fill and the dial's arc
fall back through `--wm-accent` to ink, the track and the ring through the
line colour, the handle is 12px, the ring 3 wide and the pointer 6. The
parameter dials of `<score-synth-panel>` and `<audio-panel>` keep their
colours and take the slim ring; their track falls back to the line colour so
it is still seen. The documentation site no longer sets `--wm-fader-fill` and
`--wm-knob-arc` to its grey for every object.

**Owner:** [`fader.ts`](../packages/ui/src/fader.ts),
[`knob.ts`](../packages/ui/src/knob.ts),
[`controls.ts`](../packages/ui/src/controls.ts), the
[Values page](../doc/src/content/docs/uikit/values.mdx) and
[Visual design](design/VISUAL-DESIGN.md#controls).

**Verification:** the UI suite checks the style contracts' new chains and
tokens, that a slider on its side grows to its object and is centred while an
upright one keeps its width, and the dial's pointer from inside the ring to
the rim; looked at in a browser on the Values page, the transport and the
synth panel; runner check K29.

## DEC-180 — The read-outs share one way of drawing, a timeline's grid stands at its ruler's ticks, and the wheel draws no words

**Date / status:** 2026-12-12; accepted at the repository owner's request —
"让Readouts的组件更有设计感，现在Timeline的网格没有对齐，Keyboard太长了只需要一个八度，Chip
Strip的方块不要被长度撑的乱动，NamePlace要默认居中，Wheel不要有多余的文字" (make the read-outs more
designed; the timeline's grid is not aligned, the keyboard is too long and
needs one octave, the chip strip's blocks must not be moved about by the
length of what they say, the nameplate is centred by default, and the wheel
has no superfluous text). Extends DEC-177 and DEC-179 to the read-outs.

**Problem:** the timeline's lane drew a line every 2rem, whatever its ruler
said, so the two met only by chance, and it stood in three frames, one inside
another. A chip was as wide as its text, so a strip moved as the music did. A
name stood at its plate's left edge. The wheel printed its conclusion under
the ring, and kept two empty lines there when it was given none. Adjacent
white keys drew two lines between them, and frets as dark as the notes on
them.

**Decision:**

1. A span of time — a timeline's region, a step, a chip — is a faint block
   with a line over it, and the one that is now or selected is filled with
   ink. Where something plays is a 1px line with a 5px square at its head.
2. A timeline's lane draws a line for each tick of its ruler, at the same
   place and level: the parts `timeline-grid` and `timeline-line` replace the
   background of `--wm-timeline-grid-size`, which is removed. One frame
   surrounds the timeline and a hairline divides ruler from lane. A tick
   whose label is shown runs the ruler's height; one without is short.
3. The chips of a strip share its width evenly, as many to a row as fit at
   `--wm-harmony-chip-width` (5rem), and a longer text is cut short. The line
   over a chip is its meter.
4. A nameplate centres its name and its rows. With `stableLayout` the name
   stays in the middle of a plate of one height, with or without a caption.
5. The wheel draws no words: `WheelState.centre` is removed with its parts,
   and `needle.label` is announced when it changes, as an unseen status. Its
   needle is a square inside a slimmer ring, its segment in ink, the others
   shaded by weight in one ink; `trail` is joined by a line, and `spread` is
   shaded behind the square.
6. Two white keys share one hairline and a framed keyboard leaves its edges
   to the frame; a raised key fades into its own black, not through itself.
   Frets and inlays take the line colour.
7. The Readouts canvas shows one octave, with a note of any octave on its key
   there. The range a keyboard draws when it is given none stays 48 to 84:
   which keys a caller's notes need is the caller's.

**Alternatives considered:** a grid size derived from the ruler's step, which
serves an even ruler and not the uneven ticks of a tempo map; drawing `centre`
only when it is given, which keeps a second way to say what the needle's
label says; measuring the widest chip and giving every chip its width, which
still moves the strip when a longer name comes.

**Consequences:** `WheelState.centre`, the parts `wheel-centre`,
`wheel-primary` and `wheel-secondary` and `--wm-timeline-grid-size` are
removed in 0.5.0. `--wm-timeline-region-border` colours the line over a region
and falls back to ink, `--wm-timeline-ruler-background` is transparent,
`--wm-timeline-playhead-width` is 1px, the timeline's surface has no padding,
and `--wm-pitch-fret-wire` and `--wm-pitch-fret-inlay` fall back to the line
colour. `<score-metronome>`, the piano roll's ruler, the arrangement view,
`<score-pitch>` and `<score-note-input>` are drawn with these objects and
follow.

**Owner:** [`timeline.ts`](../packages/ui/src/timeline.ts),
[`harmony.ts`](../packages/ui/src/harmony.ts),
[`pitch.ts`](../packages/ui/src/pitch.ts),
[`signal.ts`](../packages/ui/src/signal.ts), the
[Readouts page](../doc/src/content/docs/uikit/readouts.mdx) and
[Visual design](design/VISUAL-DESIGN.md#read-outs).

**Verification:** the UI suite checks that the lane's lines stand at the
ruler's ticks, the owner's and the derived ones, that a chip's text changes no
column or height, that the name and its rows are centred and a stable plate
keeps as much above the name as below, that the wheel shows no text and
announces its label, and the keyboard's single hairlines; looked at in a
browser on the Readouts page and the pages of the components that use these
objects; runner check K30.

## DEC-181 — The signal objects draw in the plot language, and a spectrum keeps its peaks

**Date / status:** 2026-12-12; accepted at the repository owner's request —
"下一步，让Signals的组件更有设计感" (next, make the Signals components more
designed). Extends DEC-177, DEC-179 and DEC-180 to the signal objects, and
changes how DEC-114 and DEC-119 draw.

**Problem:** the four were drawn on grey slabs without a frame: a level as two
solid blocks, a history as a wall of solid columns in which a marked one could
not be told from the rest, a trace as a line on an empty ground. The
spectroscope read one point for each pixel, so at high frequencies, where many
bins fall on one, a narrow peak was drawn or missed by chance and flickered;
at low frequencies, where a bin spans many pixels, it drew straight lines
between bins as if the spectrum had corners. A trace of more than two samples
to a pixel was drawn as a staircase.

**Decision:**

1. One hairline frame on the surface colour round each, and `surface: 'none'`
   for a host that frames it: an option of every signal object, as the steps
   had. A shade is 8% of the ink, the grid is sparse dots in the line colour.
2. A level is a ladder of thin rungs lit up to its level. The same ladder
   serves a meter that fills a box and the slim one of a recorder's strip;
   `--wm-level-rung` and `--wm-level-rung-gap` set it, and a gap of 0 makes a
   solid bar. A held peak is drawn while it stands clear of the level.
3. A trace shades the wave to its centre, and `divisions` is 4 by default. It
   draws every sample up to eight to a pixel, and each column's extremes past
   that.
4. A spectroscope draws the highest bin of those that fall on a pixel, and a
   monotone curve through the bins where they are further apart, which never
   passes the values it joins. A peak hold is a hairline: dashes over narrow
   peaks fall apart.
5. A history's column is a shade with a line at its value, fainter the older
   it is and muted while it is under the threshold; a marked one is filled, so
   hits stand out; the newest carries a square.
6. A cursor is a dotted line with a square where it meets the drawing.

**Alternatives considered:** solid bars with a gradient, which Visual design
rules out; rungs snapped to the level with CSS `round()`, which would leave an
older browser with no bar at all; smoothing the spectrum over a fraction of an
octave, which is analysis and the caller's.

**Consequences:** additive for bindings. The tokens `--wm-trace-fill`,
`--wm-history-fill`, a `-border` for each object, `--wm-level-background`,
`--wm-steps-background` and the two of the ladder are added; a plot's
background falls back to the surface colour, and `--wm-history-peak` to the
muted ink. The recorders, the microphone and the synth panel's LFO are drawn
with these objects and follow. The Audio Analyze displays draw their own
canvases and are unchanged.

**Owner:** [`signal.ts`](../packages/ui/src/signal.ts), the
[Signals page](../doc/src/content/docs/uikit/signals.mdx) and
[Visual design](design/VISUAL-DESIGN.md#signals).

**Verification:** the UI suite checks the ladder and when a peak shows, the
trace's shade and grid, that a lone bin among twenty to a pixel is drawn at
its height and a sparse spectrum stays between its values, the history's muted,
fading and marked columns and the cursor's square; looked at in a browser on
the Signals page, the recorders, the microphone and the synth panel's LFO;
runner check K3.

## DEC-182 — Every canvas and every fader of the packages draws in the plot language

**Date / status:** 2026-12-12; accepted at the repository owner's request —
"为我全部对齐" (align all of it for me), after an audit of the 28 component
pages found which drew apart from the UI Kit. Extends DEC-177 and DEC-179 to
DEC-181 from the kit's objects to Score's and Audio's own drawings, and
refines DEC-099 and DEC-179 for transports.

**Problem:** the kit's objects had one plot language and the components made
round them did not. Score's and Audio's Analyze displays and views drew solid
grids, solid bars in outlined boxes and bare 1.5 or 2px playheads; a piano roll
rounded its notes; a transport's seek bar, a playlist's and a desk's faders
were filled blocks beside sliders that are a groove with a square on it. The
canvases each kept their own copy of a grid, a column and a playhead, so they
could only drift. The audit also found three places where a drawing was wrong:
the two chords before the current one were set at the same point, the
keyscape's playhead crossed the key's name at the start of a piece, and a
contour's interval names stood on the lines they name.

**Decision:**

1. The marks are one implementation in the UI Kit, exported by
   `@webmusic/ui/stage`: `drawPlotGrid`, `drawPlotColumn`, `drawPlotRungs`,
   `drawPlotHead`, `drawPlayhead` and `monotoneBetween` take a 2D context and
   resolved colours and keep nothing; `stylePlayhead` gives a DOM box the same
   playhead. The kit's signal objects, both Analyze families and both families
   of views draw through them. They qualify as package members under DEC-097:
   a developer who draws a canvas of their own in the display frame has a use
   for them without any editor.
2. A scale or a grid is sparse dots wherever it stands: a meter's, a
   graticule, barlines and beats, a circle of pitch classes, a piano roll and
   a clip's tempo grid. Steps that differ in rank differ in strength.
3. A level is a ladder of rungs: the peak and loudness meters, each rung in
   its own zone's colour in the `color` theme. A band, a column of a history or
   a pitch class is a shade with a line at its value. A signed value is a
   groove with a square. The VU and the PPM keep the needle of the instruments
   they are.
4. A span is a faint block with a line over it, filled while it sounds: a
   chord on the track, an attack on the rhythm grid, a band of the chroma
   meter. An attack runs from where it is struck to the end of its division or
   the next attack, so a triplet is seen against the columns it falls between.
5. A playhead is a hairline with a 5px square at its top, on a canvas, an SVG
   and a DOM layer alike. Over a picture of many shades it has a hair of the
   surface colour each side. A cursor in an editor is a dotted line with a
   square.
6. No playhead, name or line lands on another. The chord display names one
   chord each side; the chord wheel draws its way through the hub, where it
   crosses no name; the keyscape's playhead runs from the triangle's edge to
   its foot; a contour names a move only where its name is clear of every line
   and name, and the move just made always, at its left.
7. A transport's seek bar and volume, a playlist's seek bar, a desk's faders,
   the React controls and the parameter dials are the kit's slider and dial as
   it draws them alone. The seek bar's groove is set in from the ends of its
   cell by `--wm-transport-seek-padding` (`--wm-playlist-seek-padding`,
   `--webscore-react-progress-padding`, `--webaudio-react-progress-padding`),
   .75rem, so its square stands clear of the play button. That is what item 4
   of DEC-099 asked of a muted handle, so the handle is ink again, and the
   play button remains the only ink block of a transport at rest.
8. A spectrogram's colours, notation, tablature and a waveform's body are
   content, not chrome, and keep their drawing.

**Alternatives considered:** a copy of the marks in each package, which is how
they came apart; `@webmusic/kernel` as their home, which holds no drawing;
keeping filled faders for a transport as a role of its own (DEC-179), which
left two kinds of slider on one page; a muted handle on the slim groove, which
the inset makes unnecessary.

**Consequences:** additive exports. Changed defaults: the transport, mixer and
playlist track fall back to `--wm-control-border` → `--wm-border` and not to
`--wm-surface-muted`, their fill and handle to ink, their handle is 12px, and
`--wm-mixer-track-border` to `transparent`. An author who wants the filled bar
sets `--wm-fader-track-thickness` and `--wm-fader-thumb-thickness` to `100%`
and the seek padding to `0`; the strips no longer set the two, so they inherit
from a page. The documentation site sets no colour of its own for any of them.

**Owner:** [`plot-marks.ts`](../packages/ui/src/internal/plot-marks.ts) for
the marks, each family's `render/` for its drawings, the strips under each
`play/element/internal/`, and [Visual design](design/VISUAL-DESIGN.md).

**Verification:** the UI suite holds the marks; the Audio suite the ladders,
bands, grooves and the newest point's square; the Score suite that the chords
beside the current one, the keyscape's playhead and a contour's names land on
nothing, and that each timeline carries one playhead over a dotted grid; both
style-contract suites the new tokens and fallbacks. Every component page was
looked at in a browser after the change, in the light and the dark scheme;
runner checks K5 to K7, K10 to K16, K26 and group A.

## DEC-183 — A page can read one argument of an event

**Date / status:** 2026-12-14, implemented for review.

**Problem:** DEC-144 sends several readings in one message. Under DEC-142
the page could drive motion from the first band but could only display the
others as part of the entire message.

**Decision:** An event used as an `AppSource` may select a zero-based
argument by `index`. A selection reads a number or a symbol. An absent
argument or a compound value clears the reading. A motion with no number
relinquishes the property. Triggers and filters retain their semantics.

**Alternatives considered:** Giving every measurement its own outlet would
change existing component interfaces and split one observation across events.

**Consequences:** Existing pages retain their defaults. The page chooses
a reading. Components continue to compute it.

**Owner:** [App layer](design/APP-LAYER.md) and the
[Bridge App reference](../doc/src/content/docs/bridge/api/app.mdx).

**Verification:** Bridge App tests cover parsing, formatting, conditions,
motion, shorter messages and the original unindexed defaults.

## DEC-184 — Drawings borrow a recording's analysis

**Date / status:** 2026-12-15, implemented for review.

**Problem:** Repeating a recording's measurements as messages duplicates
the data, leaves stale values on replacement and makes seeking depend on
history that may never have played.

**Decision:** Audio computes time-indexed columns once per clip and set of
options while readers hold them. Jobs can request the analysis tasks of the
Audio API. A live reader and a recording can use the same filter ranges in Hz.
Bridge resolves the drawing's declared recording and lends its Worker a
copy of the columns. Kernel knows only about data, time and declared
resources. A drawing may expose named regions to an editor, which can also
hold a frame at a specified Session position. The editor can change the
track and all its associated drawing roles as one project revision.

DEC-183 event sources can select fields and array members and transform
numbers. The page maps these readings to styles including hue, blur, size,
stroke width and inset clipping. A host may supply the browser runtime
and declared asset bytes for a standalone App page.

**Alternatives considered:** An independent analysis clock per view would
need separate seeking and looping rules. Computing every task for every
recording would waste work and delay a first drawing.

**Consequences:** The project retains recipes and asset references. Leases
end with the reader, including after an aborted restore. A Drawing that
needs repeatable seeks must derive its picture from the supplied time and
data. Drawing statistics cover actual Worker acknowledgements.

**Owner:** [App layer](design/APP-LAYER.md), [Audio analysis](../doc/src/content/docs/audio/api/analyze.mdx)
and [Kernel messages](../doc/src/content/docs/kernel/api/message.mdx).

**Verification:** Audio lease and job tests, Kernel Worker tests, Bridge
project replacement, App motion and offline source tests, and manual
checks P9, P12 and P15 in the private runner.

## DEC-185 — Drawings receive notes from a typed input

**Date / status:** 2026-12-15, implemented for review.

**Problem:** A recording's estimated pitch cannot identify which notes a
player held, released or cancelled, particularly when pitches overlap.

**Decision:** The drawing of DEC-146 accepts a `notes` input after
`control`. Its Worker can define `noteEvent(event)` to receive each
validated Kernel note with its gate, identity, pitch, velocity, time axis,
time and epoch. The author handles scheduled gates on the producer's axis.

**Alternatives considered:** Converting notes to control messages would
need a second representation and rules for handling overlapping notes.

**Consequences:** Existing drawings can omit the handler. A connected
output supplies events, while the recording timeline of DEC-184 still
provides measurements on seek. The project saves neither event history
nor device access.

**Refinement (2026-12-24):** an event reaches `noteEvent` with its time on the
audio clock, where `frame.time` and `messagetime` are, whatever axis its
producer named
([DEC-192](#dec-192--a-note-names-the-clock-its-time-is-on-a-scheduled-one-the-audio-clock-and-its-epoch-a-live-one-the-pages)).
An axis of a producer's own that cannot be placed there arrives as it was
sent.

**Owner:** [Kernel messages](../doc/src/content/docs/kernel/api/message.mdx)
and [module ports](../doc/src/content/docs/kernel/api/module.mdx).

**Verification:** Kernel Worker tests cover overlapping notes, future
releases, cancellation on disconnect, event validation and disposal.

## DEC-186 — A running graph is edited in place, a drawing is read where it is drawn, and an offline render can be played

**Recorded:** 2026-12-15; amended 2026-12-24

**Context:** Studio's assistant and its Batch Test work on a component without
eyes, ears or hands. Changing one processor's source rebuilt the whole graph,
so steps set in another module and keys held were lost; what a drawing wrote
could not be read, and nothing of it could be told on a hidden page; and an
offline render took no events while it ran and left timed messages to the
page's timers.

**Decision:**

1. `ModuleProjectRuntime.update(project, {from?})` makes again only the
   modules whose records or assets the edit changed, adds the new, lets go of
   the gone, and connects what touches them. It is one transaction. What is
   new is made and loaded beside the graph that plays, unheard and out of
   reach, and the graph takes it in in one step. A failure lets go of what was
   made and leaves the graph, its position, its voices and everything changed
   meanwhile.

   One rule holds for every value: what the document says otherwise than
   `from` is the edit's, and everything else stays as it runs. `from` is the
   document the edit was made from. Left out, it is the last whole one that
   the host gave (`restore`, `update`) or took (`exportProject`). A snapshot
   is none, and a project of another `id` is taken as it is written. A module
   that refuses what it keeps of the running project is made as its author
   wrote it, and the host is told; a file that cannot be loaded is no refusal,
   and fails the edit.

   Each outlet then delivers in the document's order. Values may be changed
   while an edit loads. A second edit of the structure is refused, and
   `restore` and `dispose` end the first with an `AbortError`. `update`
   resolves with `undefined`, having changed nothing, where the edit reaches a
   context, a macro, the Session's rate, loop or tempo, or a module that owns
   a context or that a macro turns: `restore` is for those. `addModule` and
   `connect` are such transactions too.

   The step is not to be heard. The audio connections change in one burst,
   from the sources down, each new one followed at once by the cut of the one
   it replaces. What the parameters of a new module follow is attached before
   it is heard. A component's box hands over the nodes its Element plays into
   and listens to, and a Rack hands a module's channel to the one made in its
   place.

   What exists only once, such as an Element, a buffer's name or a device's
   clock, belongs to the module that plays until the step, and to the one in
   its place from then on. A take that the former graph was still recording
   under a name the new one declares is dropped, and a script reads and writes
   buffers only once its module has begun. A plugin takes what others find by
   a name in `takeOver`. That is called for every new module before the former
   ones leave and before anything of the graph acts, when a project is opened
   as when it is edited. What else acts outside its graph a plugin does in
   `activate`.

2. `DrawingSurface.read()` answers from the drawing's own thread: the words
   that show (DEC-213), the frames drawn, and a number that changes with the
   picture. The author's code is not asked for anything.
3. An offline environment has `onStep`, called at 0 and at each step while the
   render stands still. Its message clocks are moved by the render, so a timed
   message is delivered in rendered time. What a render waits for, and when it
   is refused, is DEC-207.
4. `TextField` takes a text a person types, pastes or opens from a file and
   sends it whole; it offers a file a graph made, as a text or bytes, which is
   saved only when the person presses it. The kit draws it with
   `mountDocumentField`.

**Alternatives considered:** a diff in Studio over `addModule` and
`removeModule`, which commits a graph without the module between the two and
drops its bindings; asking an author to describe a drawing in a second
function, which the drawings already made do not have; finding out which
document an edit was made from by the identity of its records or by the
distance between documents, where a wrong guess loses work without a word;
comparing with what runs, which takes every step set by hand for an edit;
opening the former document again after a failure, which needs its files a
second time and loses the position; reconnecting a whole outlet to put its
cords in order, which lets go of held notes; a crossfade at the step, which
needs lasting nodes and is not exact; handing over the place of a module in
every scope of a host, whose own books would see an arrival without a
departure; handing a buffer's name over when its last owner lets go, which
leaves out a name that another graph of the page goes on having.

**Consequences:** additive. `read` is optional in `DrawingSurface`, so a
surface made elsewhere stays valid.

**Owner:**
[`project-runtime.ts`](../packages/kernel/src/module/project-runtime.ts),
[`drawing.ts`](../packages/kernel/src/message/drawing.ts),
[`sinks.ts`](../packages/kernel/src/module/sinks.ts).

**Verification:** Kernel's `project-update`, `module-project`,
`module-audio-port`, `drawing` and `offline-module-graph` suites; Audio's
`buffer-modules` suite; Bridge's `component-edit`, `project` and `arrangement`
suites.

## DEC-187 — A worker wakes the message clocks, and a project's tempo stands over a saved dial

**Recorded:** 2026-12-15

**Context:** `AudioMessageClock` was polled by an interval of the page. A
browser slows a hidden page's timers to as little as one a minute while its
audio goes on, so a metro, a sequence or a note maker fell silent behind
another tab. Separately, a Session object saves its tempo as a parameter. An
edit of the project's tempo rebuilt that object with the old value, which it
wrote to the Session while the project was being restored, and the edit was
refused.

**Decision:**

1. Message clocks are woken by the worker tick of `tick.ts`. Every clock of one
   cadence shares one worker, which rests while nothing waits. Where no worker
   can be made, each clock has the page's interval as before.
2. A timed message to a parameter keeps the page's timer, which is the more
   exact while the page is shown, and is delivered by a clock that falls due at
   the same time where that timer is held back. The first of the two delivers.
3. While a module is given its saved parameters, what it asks of the Session's
   tempo is not an edit. The project's `session.tempo` stands, and the Session
   object's dial shows it once the module is active.

**Alternatives considered:** a worker per clock, which an AudioContext that is
only dropped would leave running; leaving the Session object's tempo out of
the saved parameters, which a project saved before would still hold.

**Consequences:** no public name is added. A page whose policy forbids `blob:`
workers keeps the former behaviour.

**Owner:** [`wake.ts`](../packages/kernel/src/wake.ts),
[`message.ts`](../packages/kernel/src/module/message.ts),
[`project-runtime.ts`](../packages/kernel/src/module/project-runtime.ts).

**Verification:** Kernel's `wake` and `structure-modules` suites.

## DEC-188 — A drawing takes a pointer, a pad says it is held, and a script takes notes

**Recorded:** 2026-12-15

**Context:** A component could draw its own instrument but not play it: a
canvas took no pointer, a pad reported where it was and not whether it was
held, and a note cord could not enter a script. A sound made only while a
hand is down could not be built from what a graph has.

**Decision:**

1. A drawing whose code has `pointer(event)` is handed what a mouse, a finger
   or a pen does on its canvas, in the CSS pixels `draw` uses and with the
   gesture's time on the audio clock (DEC-143). Its control's snapshot says
   `pointer: true`; the presenter listens, and keeps a touch from scrolling,
   only then.
2. `ParameterPad` has a second output, `press`: 1 after the point has moved to
   where it was pressed, 0 when it is let go. Space held on the pad is a press
   too. It is not saved.
3. `ScriptModule` has a note input, `notes`, after its message inputs. A gate
   calls `noteEvent(event)`, the function of DEC-185, and no message handler.

**Alternatives considered:** pointer messages into the drawing's `control`
input, which any sender could write and which every drawing's `anything` would
have received; a gate as a third value of a pad's list, which would change
what existing cords carry; notes turned into messages, for the reasons DEC-185
gives.

**Consequences:** additive. `DrawingSurface.pointer` and
`PadBinding.setPressed` are optional.

**Refinement (2026-12-24):** a script's `noteEvent` gets the time on the audio
clock as a drawing's does
([DEC-192](#dec-192--a-note-names-the-clock-its-time-is-on-a-scheduled-one-the-audio-clock-and-its-epoch-a-live-one-the-pages)).
Under
[DEC-223](#dec-223--a-control-belongs-to-the-hand-on-it-until-that-lets-go) a
drawing that takes a pointer is a button, hears every finger and tells them
apart by `id`, and its keys and a screen reader press under `id` -1.
[DEC-213](#dec-213--a-message-reaches-only-what-the-author-wrote-and-a-drawing-that-does-not-return-is-stopped)
says which functions of a script or a drawing a message reaches.

**Owner:** [`drawing.ts`](../packages/kernel/src/message/drawing.ts),
[`script-module.ts`](../packages/kernel/src/message/script-module.ts),
[`parameter-pad.ts`](../packages/kernel/src/module/parameter-pad.ts) and
[`controls.ts`](../packages/ui/src/controls.ts).

**Verification:** Kernel's `drawing`, `script` and `parameter-pad` suites and
the UI Kit's `controls` suite.

## DEC-189 — A judge waits until its window is over as heard, and long work yields without a timer

**Recorded:** 2026-12-15

**Context:** A message clock delivers 50 ms ahead, so that what it starts is
in time. A judge used it to end a window, and so ended it 50 ms early; a
gesture is also placed against what was heard (DEC-143), which left the
context some time before, and is handled some time after it was made. With
`good` at 100 ms a note 70 ms late was a miss and one 100 ms early a hit.
Separately, analysis gave way to the page with a `setTimeout` of 0, which a
browser holds back to a second or more in a hidden page (DEC-187): a timeline
of 2 s took 46 s.

**Decision:**

1. `TimingJudge` calls a miss when a gesture made at the end of the widest
   window, by the input clock, has had 30 ms to reach the page. The miss
   keeps the time the window ended. In an offline render it is called at that
   time, and on a clock a host lends that is no audio clock, when it says so.
2. `nextTask()` of `@webmusic/kernel/tick` resolves on a message, which is not
   held back. Audio's timeline, notes, pitch, clip analysis, range processing
   and sequence rendering yield with it.
3. `DrawingSurface.read({image: true})` adds the drawing's picture to what it
   reads (DEC-186). A hidden page's canvas element stays blank, since the
   browser presents nothing there, and a picture of the page taken then would
   show an empty drawing.

**Alternatives considered:** a judge widening its window by the lookahead,
which is right for no output latency; a worker for the analysis, which would
copy every recording to it and be refused by some pages' policies.

**Consequences:** a miss is heard of some 80 ms and an output latency later
than before. `nextTask` and the picture of a reading are additive.

**Refinement (2026-12-24):** under
[DEC-208](#dec-208--a-judge-grades-a-press-by-when-it-was-made-and-waits-while-its-note-may-still-come)
a judge learns from its message clock which audio it keeps time for, so rule 1
holds in a project and in a mounted component as in code, and an `extra` waits
for its window as a miss does.

**Owner:** [`timing.ts`](../packages/kernel/src/message/timing.ts),
[`tick.ts`](../packages/kernel/src/tick.ts) and
[`drawing.ts`](../packages/kernel/src/message/drawing.ts).

**Verification:** Kernel's `timing`, `tick-source` and `drawing` suites and Audio's
analysis suites.

## DEC-190 — A message an input has no use for is told of

**Recorded:** 2026-12-15

**Context:** An input does nothing with a message it does not know, as in the
environments this model comes from. A patch whose sender and receiver disagree
on one word therefore looks right and runs without an error: a player sent
`seconds 64` starts at the beginning, a script that defines `bang` and is sent
`ticks` never runs. The cord shows the message crossing it, and nothing shows
that it was dropped.

**Decision:**

1. The handler a `GraphModule` declares an input with returns `false` for a
   message it did nothing with, and the module tells `onIgnored` of it: the
   input's ID, the message, and what the input takes, in words.
   `ModuleEnvironment.onIgnored` hears it with the module's ID.
2. A script and a drawing answer from their own thread for a message that met
   no function and no `anything`, and name the function that would take it.
3. Nothing else changes. The message still does nothing, it is no failure, and
   a host that does not ask pays one comparison.

**Alternatives considered:** an error through `onError`, which would mark a
module as failed for a message that is often harmless (a `bang` fanned out to
many); a list of accepted words on each port, which a label already says and a
script's code decides.

**Consequences:** additive. `MessageInputPort.receive` is unchanged. A processor
takes its messages on the audio thread and is not covered: its host can read
which words its code compares.

**Refinement (2026-12-24):** under
[DEC-213](#dec-213--a-message-reaches-only-what-the-author-wrote-and-a-drawing-that-does-not-return-is-stopped)
a word for which the Worker itself has a function goes to `anything` or is
told of as unused, which settles item 2 for such words.

**Owner:** [`graph-module.ts`](../packages/kernel/src/module/graph-module.ts),
[`module-plugin.ts`](../packages/kernel/src/module/module-plugin.ts) and
[`script.ts`](../packages/kernel/src/message/script.ts).

**Verification:** Kernel's `ignored` suite.

## DEC-191 — A metronome sends each tick once

**Recorded:** 2026-12-16

**Context:** Whether a metronome runs is an option it saves. A component that
starts its metronome with a load bang, and is saved while it runs, therefore
starts it twice when it loads: once as it is activated and once by the bang. On
the transport's grid both starts find the same line, at the moment it is due,
and the line was sent twice. A sequencer that counts ticks is then one step
early for as long as it plays, and nothing shows why. The same happens to any
start that meets a line the clock has sent ahead of time.

**Decision:** A metronome remembers when its last tick was due. Begun again
within 5 ms of it (half an interval, for a shorter one), it goes on from that
tick instead of sending it again. Begun later, a free-running one ticks at once,
as before.

**Alternatives considered:** not saving whether it runs, which would silence a
metronome someone switched on and saved; ignoring a start while it runs, which
would take away the restart a `bang` is for.

**Consequences:** no interface changes. A start in the very moment of a tick is
no longer heard as a second tick.

**Owner:** [`timers.ts`](../packages/kernel/src/message/timers.ts).

**Verification:** Kernel's `message-modules` suite.

## DEC-192 — A note names the clock its time is on: a scheduled one the audio clock and its epoch, a live one the page's

**Recorded:** 2026-12-16; amended 2026-12-24

**Context:** A note event says which clock its time is on, and in which of the
Session's scheduling epochs it was made, so that a consumer can drop what a
seek, a pause or a start made stale. A producer that names an axis of its own,
or always gives epoch 0, breaks that. A `SoundModule` refuses its notes or
drops them, a script takes the time of the delivery for the time of the note,
and a script that waits for a later epoch, as after asking for a seek, waits
for ever. A live gesture is another case: nothing schedules it, and what the
Session does must not end a key that is still held.

**Decision:**

1. An event on a scheduled axis carries the producer's Session's
   `scheduling.epoch` as it stands when the event is sent, and 0 without a
   Session. Times on the audio clock are named `audio-context-seconds`.
   `NoteMaker`, the sequencers, the score player and the Web Audio Module
   wrapper follow this.
2. A live gesture is on `performance-seconds`, with the time it was made,
   whatever it is played on: a MIDI keyboard, the computer's keyboard
   (`KeySource`) or a key on the screen (`<score-note-input>`). It is played
   at once whatever its epoch, and sounds until its own `off`, whatever the
   Session does.
3. Whoever sets a note's time against the audio clock places it by its axis: a
   live one through the context's input clock, one on `session-seconds`
   through the Session. A judge refuses an axis it cannot place, with an error
   that names it. A script and a drawing (DEC-185, DEC-188) are handed the
   time on the audio clock, and a hosted Web Audio Module plays a scheduled
   note at its time.
4. A plugin cannot take back what it was sent. A note that was sent to one is
   ended once and never before it begins, also when the Session pauses, stops
   or goes faster before it, and the end of a note that was not sent is not
   sent.
5. A consumer keeps the notes of its sources apart by the port they come
   through. `sourceId` is a label, and two sources may use the same.

**Alternatives considered:** accepting `context` as a second name in each
consumer, which leaves the missing epoch; having consumers ignore epoch 0,
which is a valid epoch and would let stale notes sound; keeping a computer key
on the audio clock with a mark that it is live, which gives one fact two names
and every consumer two things to read.

**Consequences:** code that compared `event.axis` with `context` compares it
with `audio-context-seconds` for a score's notes. `KeySource.press` takes a
time in milliseconds of the page's clock. How the times of gestures are read
is DEC-209, and how a judge grades them DEC-208.

**Owner:** [`note-port.ts`](../packages/kernel/src/module/note-port.ts),
[`note-time.ts`](../packages/kernel/src/module/note-time.ts),
[`timing.ts`](../packages/kernel/src/message/timing.ts),
[`score-module.ts`](../packages/score/src/play/headless/score-module.ts),
[`wam.ts`](../packages/kernel/src/module/wam.ts) of Kernel, which hosts a
module, and [`wam.ts`](../packages/bridge/src/component/wam.ts) of Bridge,
which is one.

**Verification:** Score's `score-session-scheduling`, `sound-module` and
`note-input-routing`, Kernel's `timing`, `timing-judge`, `script`, `drawing`,
`processor-module` and `wam`, and Bridge's `component-wam` suites.

## DEC-193 — Continuous pitch, sample voices and numerical drawings share explicit units

**Date / status:** 2026-12-16, implemented for review.

**Decision.** A Score pitch program evaluates a frequency in hertz from
ratios, seconds and per-voice bends in cents. Stateful voice and MPE
readings belong to Score Headless. An Audio voice consumes hertz, owns
its phase or vibrating modes, and lends their displacement for drawing.
The Session supplies time. PCM verification compares a measured channel
to explicit targets. Kernel drawing helpers expose only numeric geometry.
A component face opts into page presses with an interaction by node ID.

**Reason.** Retuning a held voice must preserve its identity and phase.
A frequency works across tuning systems and synthesis methods. Nested
controls keep their own gestures when the face is pressable.

**Alternatives considered.** Repeated note gates restart an instrument.
Rounding ratios to semitones discards the intervals being compared.

**Consequences.** Existing note events keep their established shape.
A host can choose how a voice responds to a bend. The host supplies MIDI
messages, resolves polyphony and chooses the measurement tolerances.
The spectral test cannot isolate two partials in the same analysis bin.

**Refinement (2026-12-24):** `MpeZone` follows the MPE specification for bend
ranges, which all members share, for notes on the manager's channel, which are
heard one at a time, and for what a channel keeps between its notes. It is not
a complete MPE receiver. It reads no configuration message. Key pressure and a
channel mode message act on the member they come on, and a channel mode
message on the manager acts on the whole zone. A glide of a ratio sequence may
outlast its room by a microsecond of rounding, and is trimmed to join the
next.

**Owners.** [Score playback](../doc/src/content/docs/score/api/play.mdx),
[Audio analysis](../doc/src/content/docs/audio/api/analyze.mdx),
[Kernel messages](../doc/src/content/docs/kernel/api/message.mdx)
and [App gestures](../doc/src/content/docs/bridge/api/app.mdx).

**Verification.** The owning workspaces test pitch programs, MPE channel
isolation, voice continuity, pitch verification, Worker geometry and
component gestures. Physical and audible acceptance uses P17.

## DEC-194 — Native tempo detection derives its search from the recording

**Date / status:** 2026-12-22, amended 2026-12-24, implemented for review.

**Decision.**

1. `detectTempo` follows every tempo from 18 to 420 BPM from attack to attack
   through a recording, and judges each path in its own beats: whether the
   beats are played, whether the music comes back after a beat and after bars
   of beats, and where the notes between the beats lie.
2. Between levels of one metre that the music supports alike it reports the
   one nearest to an ordinary pace. This preference is broad, centred on 115
   BPM, and excludes no tempo. It chooses the level of a metre, not the metre:
   three notes to a slow beat are counted in pairs only if the pairs explain
   the music better.
3. A lone line of even notes keeps the pulse that is played. Its notes are
   numbered through rests of whole notes, so that all phrases show their
   accents together, and a free pause keeps the level before it. Louder notes
   can make several notes one beat. Notes two, three or four times as long
   make a rhythm, which is read like other music.
4. Two registers, crossing figures or accents that repeat without exception
   show the beat by themselves, at any tempo, where the pattern comes back. In
   a performance of pitched notes that never repeats exactly, the strength of
   the notes and the way they divide the beat decide, and the pace only parts
   equals. Without drums the low notes are on the beat, however loud the
   chords between them are. Bars start on low sounds, and a later section is
   asked for the metre of the first.
5. An omitted `minBpm` or `maxBpm` leaves its side open. Explicit limits must
   be positive, finite and ordered. They choose among the readings of the same
   music and do not change how these are judged.
6. A confidence below 0.3 means that no beat was found, and an analysis job
   then reports none (DEC-225). Silence and sounds with too few attacks give
   an even grid at 120 BPM with zero confidence. An engine that does not exist
   rejects with `RangeError`.

The PCM tracker and the microphone follower hear only what has sounded so far.
They choose their level by DEC-228.

**Reason.** The attacks of most music support several levels of one metre
equally well, and only an ordinary pace tells which of them people tap.
Without that preference the same evidence names another level for many drum
loops and band mixes whose tempo is known.

**Alternatives considered.** A fixed search band forces a regular pulse
outside it into half or double time; a caller who wants a band can pass
limits. Comparing the ratios of attack spacings without preferring any tempo
misses the tempo of most drum loops and band mixes. A preference that always
decides reads a metronome at 40 BPM as 80. One that also decides between
metres counts triplets on a slow beat in pairs, at one and a half times the
tempo. Reading each phrase of a line by itself gives phrases of one line
different levels. One period for the whole recording loses the beat when the
tempo moves by more than about a tenth.

**Consequences.** The result can be half or double the tempo in a score or on
a label. A recording usually keeps its level at a slightly different speed,
and usually changes it at half or twice the speed. Patterns of several voices
outside about 50 to 200 BPM are usually read at a level inside, and some full
kits at 180 BPM at 90. Callers who know the style pass limits about a factor
of two apart. The clicks of a metronome, short and equally loud, keep their
pulse up to 420 BPM. An even line of sounding notes is in part counted in
pairs or fours from about 280 BPM. Even hi-hats with a rare kick, or an
arpeggio with a rare bass note, can count as a lone line. Attacks less than 55
ms apart usually merge. Short excerpts, unaccompanied lines and a sudden large
change of tempo remain the weakest cases. About one in four recordings of a
single instrument stays below a confidence of 0.3. Bar starts are a guess:
about one in three short loops has them where they are written. The microphone
worklet reports a broadband flag with each attack.

**Owners.** [Native
tempo](../doc/src/content/docs/audio/api/analyze.mdx#tempo) and [streaming
tempo](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#streaming-tempo).

**Verification.** Audio's `tempo-accuracy` suite asserts how many ordinary
grooves and windows of the recording are read right, so a loss of accuracy
fails even where every single case passes. `tempo-evidence` covers even lines
up to 420 BPM in several sounds, with unequal levels and through rests,
accents of a metronome, figures without an accent in pairs and in triplets,
low notes on the beat and on the bar, moving tempos and sounds without a beat.
`tempo` and `tempo-mix` cover rests, mono and stereo mixtures, both pickup
phases and swung subdivisions. Compare cold starts in the recording against
the MIDI timeline only after measuring. The private runner exposes the
individual readings and replay controls in D1 and D2.

## DEC-195 — What follows a Session reads the passes it plays, and a message acts at its own time

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A Session lends what it plays as passes. `MusicalTimeSource.passes(from)`
   gives one `TransportPass` for each time round the loop, from a clock time
   on, and `timeAt` is the time in the pass that plays now. A listener is
   called once for each command, with what it was and the clock time it is
   for.
2. One reader in Kernel, `transport-reader`, finds the next beat, line, event
   or end, in this pass or a later one. Sequences, metronomes, timers on a
   note value, the MIDI clock, drawings, a `Quantizer`, an app's `at` and an
   arrangement that is lent its time all use it and keep no loop arithmetic of
   their own. A loop shorter than a millisecond is not followed.
3. Each place comes once in a pass. A Session keeps its seconds when the tempo
   changes, so the music moves against them. A place that a faster tempo
   passes over by up to 0.1 s comes late. One that a slower tempo puts ahead
   again by a moment does not come twice; a moment is half the way to the next
   place, at least 0.05 and at most 0.1 s. A reader that is called more than
   0.1 s late goes on from now and plays no backlog. What was given out ahead
   of a pause stays given, also when its source is begun again in the pause,
   and `NoteMaker` plays the note such a message asked for when playback comes
   to it. A seek, a stop, another tempo set in the pause and a loop that
   changes the way past a jump begin anew. A reader that silences its sound
   says so with `back` and is given the line again.
4. A command that a message brings acts at the time of the message, and not
   when the message is delivered, up to 50 ms before. `pause` takes a `when`
   that has passed or comes within 0.1 s, and stands at the place playback has
   then. `seek` takes one that comes within 0.1 s, `setTempo` takes `at`, and
   `play` takes any time ahead. A time that has passed does not reach back
   before the last command. A pause, a rate, a loop or a tempo that follows a
   pause set a little ahead acts at the time of that pause at the earliest. A
   stop, a seek and a play do not wait for it and count from now.
5. A pause, a stop, a seek, a tempo and a loop that come by message are told
   to the Session up to 40 ms before their time, so that what begins on the
   bar is taken back before it sounds. After "when bar 3 begins, pause" the
   Session stands exactly on bar 3 and plays on past it. Playback goes on
   through a rate, which is therefore told once its time has come, within some
   15 ms, and a loop for the moment of a jump waits for the jump. A `play`
   that comes by message for a time by which the Session plays already changes
   nothing.
6. A start, and playback after a seek, begin at the time that was named as
   long as the lead-in, 60 ms, is left before it. Where every participant
   schedules from the shared anchor, a quarter of it, 15 ms, is enough.
   With less time left they begin after the whole lead-in.
7. What waits for a line waits for the line, not for the clock time the line
   had. A `Quantizer` and an action with `at` come with the next line of the
   grid, wherever a seek, a tempo, a rate or a loop puts it. A pause holds
   them, and a stop or the Session's end drops them. The line at a loop's end
   is the one the next pass begins on. Given while the Session does not play,
   or in a loop that has no such line, they act at once.
8. A note's source is in charge of it. A sequence and `makenote` follow the
   Session themselves, and their notes say `follows`. Where playback goes on,
   at another rate or in another loop, an instrument keeps such a note, begun
   or not (`staysScheduled`), and its source ends it, moves its end or takes
   it back. Where the Session stops, starts or is put somewhere else,
   everything scheduled is withdrawn, as the notes of any other source are at
   every command. What is to begin within 20 ms of a change, or is moved by no
   more than that, begins as it was to. A key is let go before it is struck
   again, and a `cancel` is for its note alone. The source of a decoded clip
   takes a new rate or loop over while it sounds; it begins anew only where
   the loop puts it elsewhere, begins before the clip or ends after it, or
   would turn within 50 ms.
9. A sequence ends in each pass that reaches its end. Its own loop, switched
   off, ends with the repetition that plays.
10. A drawing is given the place that is heard. At a loop's jump it stays in
    the pass before until the new one has reached the ear.

**Reason.** The Session's clock counts on through a loop, so a place in the
loop has one clock time for each pass. A reader that takes the time of the
first pass for all of them falls silent, sends a burst or schedules without
end. A message is delivered early so that sound can be scheduled: a command
done on delivery stands short of its bar, and one done at the bar lets the
bar's first notes be heard. A MIDI device and a hosted plug-in cannot take a
note back, so nothing may be handed to them twice.

**Alternatives considered.** Lending the segments between two times, the form
the domain schedulers ask for: a reader that looks for its next place does not
know how far to ask, and a short loop fills any window. Beginning again from a
call at each jump, which comes too late for sound that is scheduled ahead.
Telling a rate ahead as well: what plays natively has one anchor and would
jump by up to 40 ms. Handing every note out again after a command.

**Consequences.** `timeAt`, the calls a listener gets, the end of a sequence
whose loop is switched off and what a sink is told differ from `0.4.0`; the
release notes list them. An instrument of one's own that withdraws what it
scheduled keeps the notes for which `staysScheduled` is true. Where a bar
pauses the Session, its snapshot says paused up to 40 ms before the bar, with
the bar's position, and what sounds up to the bar ends that much earlier.
`setRate` and `setLoop` take no `when`, and only `play` can be armed further
ahead than 0.1 s. This refines DEC-064, DEC-077, DEC-095, DEC-143 and DEC-145.

**Owners.** [Sequences](design/SEQUENCES.md), [App
layer](design/APP-LAYER.md#p7-time-for-interaction),
[`transport-reader.ts`](../packages/kernel/src/module/transport-reader.ts),
[`musical-time.ts`](../packages/kernel/src/module/musical-time.ts),
[`note-port.ts`](../packages/kernel/src/module/note-port.ts),
[`timed-commands.ts`](../packages/kernel/src/message/timed-commands.ts) and
[`grid-wait.ts`](../packages/kernel/src/message/grid-wait.ts).

**Verification.** Kernel's `session-loop`, `transport-reader`, `notes-heard`,
`pause-ahead`, `sequence`, `timing`, `app-layer`, `session` and `wam-session` suites, Score's
`metronome-element`, `midi-control-source` and `score-session-scheduling`,
Audio's `session-scheduling`, Bridge's `app` and `arrangement`. How a command
on a bar sounds belongs to the manual acceptance.

## DEC-196 — A Session waits for its sound, and follows a stream

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A Session that was asked to play and cannot be heard yet is waiting. Its
   snapshot says `waiting` beside `paused`, the position stands still and
   nothing is skipped. So it is from `play()` until the start is armed, and
   again whenever a member that must be heard has run out of data.
2. A player shows a Session that waits as playing, so that one press starts
   and the next one gives the start up. After a quarter of a second it shows
   its busy state. Where only the browser withholds the sound, the button of
   an audio player offers Play again after two seconds, since only a press can
   get it.
3. No command queues behind a start that waits. A pause, a stop and a newer
   play end it. A seek, a rate or a loop is carried out at once, and the start
   begins anew with it (DEC-199).
4. `play()` asks every participant and every pending source for sound
   (`unlock`) inside the call, before anything is awaited.
5. A media element is followed and not scheduled. Alone it leads the Session,
   which goes by its position. Beside others it is moved at most once after a
   start, a move or a new rate, and once for each time it falls 0.1 s or more
   behind at once. While it has no data everybody stands.
6. A queue in the Session of an `<audio-player>` goes on to its next entry in
   the same way. The Session goes to where the entry begins in one seek, as
   soon as it can be heard, and all begin there from one origin.

**Reason.** A browser grants sound only inside the press, WebKit for about
five seconds. A file, an analysis or samples may need longer, so a player that
asks after its preparation can stay silent for good. The clock of a media
element is coarse and late by an amount that differs between browsers:
corrected at every check, it is paused and moved again and again. A Session
that does not know of a stall runs on and skips music.

**Alternatives considered.** A wider tolerance alone ends the tearing and
keeps the skipped sound. Decoding every file gives up long recordings and live
streams. Saying `paused: false` during a wait tells every reader that the
position moves.

**Consequences.** `paused` keeps its meaning: the position stands. Whoever
draws a play button shows playing while `!paused || waiting`. An unknown
length is `null` and a live one `Infinity`. A move or a loop pass of a stream
costs a moment of silence; only decoded clips loop without a gap. Beside other
members a stream is heard within about 0.05 s of them. A host's own transport
that streams says so with `waiting` and `running`, and gives its `latency`.
One that says nothing is sampled with a tolerance of 0.1 s; one that stays
more than 1 s away does not follow and is reported. This extends DEC-018 and
DEC-064.

**Owners.** [Session](../doc/src/content/docs/kernel/api/session.mdx), [Shared
clock](design/SHARED-CLOCK-INJECTION.md), [Audio
Play](design/AUDIO-PLAY-COMPONENTS.md) and [Bridge
contracts](design/BRIDGE-CONTRACTS.md).

**Verification.** Kernel, Audio, Score and Bridge tests put a source that is
late, stalls, tells no length or breaks off beside members that keep to the
clock. Recordings in Chromium, Firefox and WebKit compare what is heard with
the file. Listening in Safari and on a device belongs to the manual
acceptance.

## DEC-197 — Each start tells its end once, and a failed member is in nobody's way

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. The notice by which a Session withdraws what is scheduled names its cause.
   The causes `end` and `waiting` join the commands.
2. The notice of an end is given while the clock still runs. An engine that
   has played to its own end by then tells it, unless its browser has done so
   already. A command that finds an end before the browser does is followed by
   that end.
3. The Session looks for its end on every tick. A seek, a rate or a loop that
   leaves nothing to play ends it as well.
4. A member is not started behind its end by a seek, a rate, a loop or a
   resume, and tells nothing then. Its end is the length it told or, with
   `endPolicy: 'participant'`, where it says that it has ended.
5. A stream ends with its media and not with the length it told, and the queue
   of an `<audio-player>` with its last entry. A queue that has played out
   opens nothing again until it is asked for something. One that a host
   registers through Bridge's `registerAudioParticipant` takes part as its
   selected entry alone. A Session that plays nothing else ends with that
   entry, wherever the queue has gone on to by itself, and the next start
   plays the entry the queue is at then.
6. A member whose engine leaves the schedule by itself is silent and makes no
   command fail. When nothing else sounds the Session pauses, and the next
   play prepares the member again.

**Reason.** The Session and the browser find the same end at slightly
different times. If the one that comes second takes the source away, or starts
it again at its very end, `end` is lost or told several times. A member that
fails should not stop the others for its own fault.

**Alternatives considered.** Waiting for the browser's own event would hold
the Session up for a time nobody can name, and a source that was taken away
never sends it. Leaving a failed member in the schedule keeps a player that
says it plays and is silent.

**Consequences.** `statechange {playing: false}` comes before `end`. A play
where everything is over begins anew (DEC-198). A queue goes on when an entry
ends while it is paused. The error of a failed member is told once, by its
owner (DEC-200). This refines DEC-064.

**Owners.** [Session](../doc/src/content/docs/kernel/api/session.mdx), [Shared
clock](design/SHARED-CLOCK-INJECTION.md) and [Audio
Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Tests place the end before and after the browser's own
event, in each engine, in documents, queues, mixes and scores, and let a
processor die and a context close alone and beside others. Ends of clips,
streams, queues and mixes are recorded in Chromium, Firefox and WebKit.

## DEC-198 — Play at the end begins anew, and a member at its own end rests

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A player that is told to play at its end begins at 0, whatever loop is set,
   and whether it has played there or a seek has put it there. `seconds`
   equals `duration` until then.
2. A Session begins anew, at 0 or at the start of its range, only when nothing
   is left of any member. A Session loop has no such place, and neither has a
   Session whose next source is still to come.
3. A length of 0 or `null` tells no end. A stream does not know its own length
   before it loads, and starts at the place that was chosen.
4. Beside others that go on, a member at or behind its own end is not started,
   sought or corrected. It counts as started. The first command that takes the
   Session back before its end brings it in again.
5. A seek to the end while something plays ends it, and the end is told once
   (DEC-197).
6. A queue goes on from an entry left at its end to the next one. Its last
   entry begins again.
7. A member that ends by itself calls `refresh()`, and the Session looks at
   once whether everything is over.

**Reason.** The end is a position like any other. A start that takes the
current position finds nothing there: a clip stays silent, and a slice of a
stream plays on into the rest of its file. A member that is over is not a
member that failed.

**Alternatives considered.** Moving the playhead back to 0 at the end hides
that the piece is over and loses the place. Starting every member at every
start repeats what has been heard.

**Consequences.** A host's own member with `endPolicy: 'participant'` tells
its end through `ended` and `refresh()`. Without `refresh()` the Session
notices at its next check. This refines DEC-068.

**Owners.** [Session
API](../doc/src/content/docs/kernel/api/session.mdx#where-nothing-is-left-to-play),
[Audio engines](../doc/src/content/docs/audio/headless/play/engines.mdx),
[Audio Play](design/AUDIO-PLAY-COMPONENTS.md) and [Score
Play](design/PLAY-COMPONENTS.md).

**Verification.** The owning workspaces test each engine, the mixer, the
playlist, the Rack, both player Elements and the presets at their end, by
playing and by a seek. Browser runs repeat short clips and count sounds and
ends.

## DEC-199 — A start that still waits takes along what is chosen meanwhile

**Date / status:** 2026-12-24, implemented for review.

**Decision.** Only a pause, a stop, another source, an edit or a disposal
gives a waiting start of a player up, and a newer play takes its place. An
edit of a recording that changes only its annotations or its beat grid does
not. A place, a rate and a loop that are chosen meanwhile are what it starts
with, and of several places the last one counts. A start time that was named
is kept. A loop set behind the playhead of a decoded clip that plays starts
the sound anew at the folded place, so that the place told is the place heard.

**Reason.** A start may wait for a context to resume, a synth to load or a
document to be prepared. Whoever drags a slider meanwhile still wants to hear
the piece.

**Alternatives considered.** Dropping the start asks the listener for a second
press. Starting at the old place and seeking afterwards sounds twice.

**Consequences.** Quick drags of a slider leave a player playing. In a Session
the same holds for its own waiting start (DEC-196), except that it waits for
another source of an `<audio-player>` as well (DEC-200).

**Owners.** [Audio
engines](../doc/src/content/docs/audio/headless/play/engines.mdx),
[ScorePlayer](../doc/src/content/docs/score/headless/play/score-player.mdx)
and [Audio Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Audio's `document-binding` and `buffer-engine` suites and
Score's `headless-audio` and `score-session-waiting`. Random commands in
Chromium, Firefox and WebKit compare the place told with the sound.

## DEC-200 — A Session that an audio player owns counts one source at a time

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. Another source on a Session that the player owns starts at zero after an
   end, a pause or a stop. If the last one sounded, the new one plays on from
   zero. The same clip keeps its place over another engine, a move in the
   page, a destination or a context, and a given `AudioPlayer` brings the
   place it stands at. In a Session that another owner lends, a source joins
   the timeline where that stands.
2. From the assignment of a source until it has joined, the Session knows that
   one is to come. Commands given meanwhile, in any order, act on it.
3. While the next `src` loads, the last source sounds on, and `play()` waits
   for the next one. A `seek()` given with the `src` is where that one starts.
   Later it moves what sounds or, once nothing sounds, the next source. A
   source that is taken away or fails takes along what it was told, and the
   last one stays as it was. A streamed source takes the place at once.
4. The newest `play()` says when a Session begins: one with a time puts the
   start off, one without starts at once. A source that takes the place of
   another one before then waits for the same time.
5. A clip's end is its start again: `play()` at or after `webaudio:end` starts
   over, and a `seek()` rests where it leads.
6. A Session that a player or a desk owns rests at zero without a source,
   unless another one joins in the same turn.
7. A queue is one source whose entries change below it. It tells its Session
   that another entry is current, that it is asked to play and still silent,
   that it has no entry, and that it stopped by itself. A Session with nothing
   else in it rests and starts with the queue; other members play on, and go
   along to the start of each entry. The commands of a linked
   `<audio-playlist>` go to its player, which sets the rate. The queue keeps
   its own loop, and the player's `loop` does not reach the Session while a
   queue plays.
8. A desk registers its mix once for one mixer and one Session, whatever the
   order of members, context, connection and moves.
9. A failure is told once, by the Element whose source it is. The others in
   its Session, whose preload and start meet it too, say nothing. That the
   audio context closes, does not start or cannot be made is one failure for
   all of them, whoever finds it out. A new start tries again and tells again
   what fails; a file is not loaded again for that.

**Reason.** An `<audio-player>` plays its clip in a Session of its own
(DEC-068), and that Session counts the seconds of one clip. If the next clip
joins where the last one left off, it begins at 3:00 or is over before it is
heard. If the Session does not know that a clip is to come, a `play()` in
between moves the position and nothing sounds.

**Alternatives considered.** Keeping the position leaves every page to call
`stop()` between two songs. A queue of commands in the Element doubles the one
the Session has. Giving every seek during a load to the next source sends the
drag of a person who moves the song that sounds to the wrong one.

**Consequences.** A page that switches between two takes at the same second
says so with `seek()`. The Headless `AudioPlayer`, and Sessions lent by a
provider, keep their rules. `AudioPlayerTransport` has the optional `waiting`
and `empty`, and `onTrackChange` tells whether the queue has stopped.
`ModuleAudioEnvironment.prepare()` refuses with the same error for as long as
the reason is the same.

**Owners.**
[`audio-player.ts`](../packages/audio/src/play/element/audio-player.ts),
[`session-watch.ts`](../packages/audio/src/play/element/internal/session-watch.ts),
[`failure-log.ts`](../packages/audio/src/play/element/internal/failure-log.ts),
[`audio-mixer.ts`](../packages/audio/src/play/element/audio-mixer.ts),
[`playlist.ts`](../packages/audio/src/play/headless/playlist.ts),
[`session.ts`](../packages/kernel/src/session.ts),
[`context.ts`](../packages/kernel/src/module/context.ts) and [Audio
Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Audio's `player-next-clip`, `session-owner`,
`playlist-session`, `playlist`, `mixer-members` and `failure-events` suites
judge by what a simulated audio context sounds. Kernel's `session` suite
covers commands that wait while a member joins, and which of several starts
sets the time; `module-foundation` covers the one error of an audio
environment that refuses.

## DEC-201 — Another engine takes over from the one that sounds

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. When the `engine` of an `<audio-player>` changes while it plays, the engine
   that sounds stays the player's until the next one can take over. The next
   one is prepared beside it for the same clip, without loading a URL again.
   It joins the Session as a second member and plays unheard into the same
   output chain, so analysers, ports, effects and a desk's strip stay.
2. It takes over by a short crossfade once it is heard in the same place. A
   stream has to keep that place for a second, for its line may still run dry
   and its Session may still move it.
3. `.player` and `.clock` stay those of the last engine until then.
   `webaudio:playerchange` and `webaudio:loaded` tell the change, and the
   clip's end is told once.
4. An engine that cannot be prepared, gives no sound or cannot be put where
   the clip is leaves the last one in place, and one `webaudio:error` says
   why. The next source asks for the chosen engine again.
5. The change waits while a hand holds the clip in a scrub and while the audio
   context does not run. It is immediate when nothing sounds.

**Reason.** The stretch engine analyses the whole clip before its first sound,
which for a song takes from about a second to more than ten, by the browser. A
stream says that it plays before it is heard. A change that lets go of the
last engine first leaves that time silent, and leaves nothing at all where the
next engine cannot play the clip.

**Alternatives considered.** A loading sign over the silence leaves the hole.
Handing over at a stream's first sound leaves one where its line runs dry just
after it. A faster analysis shortens the silence of one engine and does not
help the others.

**Consequences.** For the time of a change two engines hold memory. In a page
that the browser holds back a stream may fail to prove itself, and WebKit may
refuse one that no gesture started; the last engine then stays, with an error.

**Owners.**
[`engine-change.ts`](../packages/audio/src/play/element/internal/engine-change.ts),
[`unheard-stream.ts`](../packages/audio/src/play/element/internal/unheard-stream.ts),
[`audio-player.ts`](../packages/audio/src/play/element/audio-player.ts) and
[Audio Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Audio's `player-engine-change` suite, with streams that are
late, run dry, cannot be moved or give no sound. In Chromium, Firefox and
WebKit a long clip goes from the engine `buffer` to `stretch` while it plays,
and what is heard is recorded.

## DEC-202 — A scrub holds the Session of a player that is alone in it

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. An `<audio-player>` whose decoded clip is the only source of its own
   Session holds that Session for the gesture of DEC-027. The engine's scratch
   session sounds, and is silent until the hand moves.
2. After the release the clip runs into its own speed within 0.28 s, and the
   Session goes on at the place that is heard, playing or at rest as before.
3. `play()`, `pause()`, `stop()` and `seek()`, told to the player or to its
   Session, end the gesture at the place that is heard. A rate or a loop does
   not. Another source ends it and starts at zero.
4. Everything else stays position-only: a stream without samples, a document,
   a queue, a mix, a Session with other members or lent by a provider, and a
   player whose next source loads. `beginScratch()` returns `undefined` there.

**Reason.** DEC-027 lets a drag in scrub mode hold playback, sound the
movement and restore the state at its release. An `<audio-player>` plays in a
Session (DEC-068), which conducts its engine, so the gesture has to hold the
Session as well. Other members of a Session cannot follow a hand backwards.

**Alternatives considered.** Moving the whole Session with the hand would have
to sound a score, a stream or another clip backwards. Giving the sound up for
an `<audio-player>` leaves DEC-027 out of the player most pages use.

**Consequences.** `.playing` is false while the clip is held. A host that
calls `beginScratch()` on a mounted player gets a session and has to end it.

**Owners.**
[`session-scratch.ts`](../packages/audio/src/play/element/internal/session-scratch.ts),
[`player.ts`](../packages/audio/src/play/headless/player.ts), [Audio
Play](design/AUDIO-PLAY-COMPONENTS.md) and [Audio
View](design/AUDIO-VIEW-COMPONENTS.md).

**Verification.** Audio's `player-session-scratch` suite, and mouse drags over
the demo's own markup in Chromium, Firefox and WebKit.

## DEC-203 — A queue goes on past an entry it cannot play

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. An entry fails when it does not load, cannot be prepared or started, or
   breaks off. It gets the status `error` and one `error` event.
2. An entry that fails while it is only fetched ahead shows that by its
   status. It is tried again when its turn comes, and is told then.
3. With `skipFailed`, which is the default, the queue tries the next entry,
   each one once for a request, and again only after some entry was played to
   its end. Without it the queue rests at the failed one.
4. `trackchange` tells an entry once: at once when it is selected at rest, and
   otherwise when it is ready to start. A stream may take long until it has
   data, so it is told as soon as it is being prepared, and may still fail
   then. A place that was asked for in a failed entry is not given to the next
   one.
5. A start that the browser refuses for want of a press, or a closed context,
   is no entry's fault.
6. In a Session the start succeeds with the first entry that plays. A queue
   that rests at a failed entry pauses the Session when it is alone in it.

**Reason.** A broken file in a list should cost its own turn and nothing more.
Whoever shows the list needs one notice for it, at the time it matters.

**Alternatives considered.** Stopping at the first error whatever `skipFailed`
says contradicts the option. Trying a failed entry again and again can loop
for ever. Telling a failure at the prefetch alone would leave the turn itself
without a reason.

**Consequences.** A pass in which every entry fails ends at the last one that
was tried, which in a looping queue is the one before the first that was
tried. A list marks its rows by `statuschange`, not by `error`.

**Owners.**
[AudioPlaylist](../doc/src/content/docs/audio/headless/play/audio-playlist.mdx)
and [Audio Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Audio's `playlist-failures` suite covers entries that fail
to load, to start and midway, fetched ahead or not, with and without
`skipFailed`, alone and in a Session. `playlist` counts the announcements.

## DEC-204 — A streamed clip keeps its pitch by default

**Date / status:** 2026-12-24, implemented for review.

**Decision.** `preservesPitch` is true by default for streams in every player:
`AudioClipPlayer`, `AudioPlayer` and `<audio-player>`, like the browser's own
`<audio>`. Decoded playback on the buffer engine always transposes. The
stretch engine is the way to keep the pitch of a decoded clip.

**Reason.** The players share one option and should share its default. Whoever
slows a stream down to practise expects to hear the same notes.

**Alternatives considered.** Turning it off everywhere changes
`AudioClipPlayer` and differs from the browser's own player.

**Consequences.** A host of `0.4.0` that relied on the transposition of
`AudioPlayer` or `<audio-player>` sets the option to false. WebKit keeps the
pitch of a stream in any case.

**Owners.**
[AudioPlayer](../doc/src/content/docs/audio/headless/play/audio-player.mdx)
and
[audio-player](../doc/src/content/docs/audio/element/play/audio-player.mdx).

**Verification.** Audio's tests of both facades and of the Element. The pitch
of a tone at another rate is measured in Chromium, Firefox and WebKit.

## DEC-205 — An edited document plays on its Session's schedule like a clip, and its pieces fade into each other

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. The player of an edited document takes its passes from the Session's
   scheduling binding. It reports `shared-anchor` and the engine `'sequence'`,
   and refuses direct transport commands while it follows a Session, whose
   rate and loop are its own.
2. An edit that changes what sounds, a failed revision or a disposed editor
   pauses the Session of an `<audio-player>`, whose place stays where the
   Session stands. An edit that changes only annotations or the beat grid
   leaves it playing. A Headless host decides that itself, and calls
   `refresh()` when the length has changed.
3. A document is refused under any option it cannot be played with. The
   `AudioDocumentApplicationError` with the code `unsupported-option` names
   the options, and nothing has changed by then.
4. A document plays as a row of audio sources of `chunkFrames` each, 16,384 by
   default. A piece goes on for 64 frames into what is heard after it, over a
   loop's return as well, and fades out there while the next one fades in on
   the same frames. The two add up to the document, also where a piece or a
   loop is shorter than that. Eight silent frames follow, in which a browser's
   filter rings out. The first piece after a start begins in full, and nothing
   fades before the document's own end or before silence.
5. Without a Session a document begins 30 ms after `play()`, so that its first
   pieces join.
6. A change of place, rate or loop while a document plays goes over in the
   same way. What sounds goes on until the new pieces are laid out, 30 ms
   ahead or where the Session starts again after a seek, and fades out over
   the 64 frames on which they fade in. The change comes sooner where the
   document ends within that time, or a loop returns that is set or taken
   away. A start that still waits keeps its moment, and an offline render
   needs no time ahead.
7. A document that comes into a playing Session begins at once and goes over
   to itself 30 ms later, where it is in time. A pause, a stop and an edit
   that changes what sounds silence it at once.

**Reason.** The samples of a document are in memory, so it can be scheduled
like a clip. Followed as a stream is, it begins every pass of a loop late. A
browser that resamples does so for each source alone, and each one treats the
edges in its own way: Firefox cuts off what its filter still has to give where
a source is stopped, while Chromium and WebKit begin a source on the next
whole frame and can play the last sample of one that ends by itself twice.
Firefox also begins a source that is given for this very moment some 10 ms
late, so a change that cuts off what sounds would be heard twice: at once, and
at the next joint.

**Alternatives considered.** Correcting a follower more often makes more
holes. Ignoring the options, and saying so in a getter, leaves a host with a
sound it did not ask for. Stopping a piece at its last frame clicks in Firefox
at every joint it resamples, and letting it end by itself doubles a sample in
Chromium and WebKit. Choosing by the browser ties the engine to today's
versions. One worklet for the whole document needs a second way of reading,
seeking and rendering.

**Consequences.** DEC-053 and DEC-086 still say what an edit does. A document
renders offline whole in every browser (DEC-207). A prepared piece holds 72
frames more than `chunkFrames`, which count against `preparedBytesLimit`, and
two sources sound during a joint. One joint is still heard: Chromium ends a
source early whose sample rate is above the context's and that plays below
rate 1. That leaves a hole of 45 ms at 48 kHz in a context of 44.1 kHz at rate
0.5, and a context at the document's rate avoids it.

**Owners.**
[AudioPlayer](../doc/src/content/docs/audio/headless/play/audio-player.mdx#shared-session-scheduling)
and [Audio Play](design/AUDIO-PLAY-COMPONENTS.md).

**Verification.** Audio's `document-session` suite checks that no piece begins
or ends on a level of its own and that the sum is level at every moment, also
through a change of place, rate or loop; `document-binding` covers options,
edits and commands. In Chromium, Firefox and WebKit the player is compared
with one single source, by itself, in loops and in a Session.

## DEC-206 — Live stretching plays attacks from the recording and never restarts a running sound

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. The live stretch engine reads each separated attack once from the
   recording, on its own output frame, in the channels that have it. Matched
   grains carry the background.
2. The background goes on underneath an attack when it has a clear period and
   the whole attack, added to it, stays within 1 dB of the louder of the two.
   Otherwise it fades out over the last 5 ms before the attack and pauses
   until just after the onset.
3. A new speed, loop or pitch setting never restarts the sound, whether it
   comes from the player or from a Session. A command counts from the time at
   which it was given, and a stroke that the sound has begun to lead into
   still sounds. A jump is crossed by a short fade, in direct resampling too.
4. A loop keeps its scheduled length, and grains cross its end. Whether the
   ends of a loop fit is judged on the recording as well as on the background.
   An attack opens every pass only where the loop starts on it or up to a
   millisecond behind it, or where the ends fit; elsewhere the passes after
   the first leave out the rest of that attack, 10 to 20 ms. An attack that
   the loop ends less than half a millisecond into is left out before the
   seam.
5. At native speed and pitch the output is the recording.

**Reason.** An attack that is taken out of a recording and added to a
background from another place joins two different waveforms: it comes out too
loud, or leaves silence before the next one. A grain that begins anew at every
command clicks. A held bass is elsewhere in its cycle when a stroke comes, so
a shorter fade clicks before soft strokes.

**Alternatives considered.** One gain for each attack over a mirrored
background corrects the mean level and not the waveform. A limit of 2 dB for
the sum makes the clicks before soft strokes rarer but hardly softer, and
costs headroom. A limit against the loudest sample of the whole recording
raises loud masters. A special crossfade at the end of a loop fails when a
pass lasts only a few milliseconds. Restarting with a fade at every command
repeats or drops strokes.

**Consequences.** Grains may stand up to 18.5 ms off the transport while
attacks are on time. In dense music an attack can be found a few milliseconds
late, and what comes before it can sound early or twice. Attacks closer than
20 ms count as one. A stroke due within 5 ms, or 10 ms an octave lower, keeps
its time when a command leads past it, and a further command waits up to 8 ms
for a running fade. Direct resampling catches up within 0.2 s. A member of a
Session plays on for 0.1 s at most until its new anchor comes. Notes below
27.5 Hz may change their pitch. In direct resampling and at native speed a
loop keeps the cut that its material has, and a loop of about 14 ms or less
over an attack may still click. Offline, a clip that ends in a held sound
continues with its last cycles for the analysis.

**Owners.** [Live time
stretching](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching)
and [offline time
stretching](../doc/src/content/docs/audio/api/play.mdx#offline-time-stretching).

**Verification.** Audio's `stretch-attack-music`, `stretch-continuity`,
`stretch-loops`, `stretch-low-notes`, `stretch-ends` and `stretch-renderer`
suites cover attacks, headroom, late commands, Sessions, seams, low notes and
clip ends. Steps, dips, levels and pitch are compared in Chromium, Firefox and
WebKit. Listening with Arabesque No. 1 belongs to the manual acceptance.

## DEC-207 — An offline render has everything that was asked for, or is refused

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A scheduler that can meet an offline render takes the tick source of its
   module environment, or names its context to `createTickSource`. The render
   ticks it in rendered time.
2. The render waits, before it starts and at each step, for what it was asked
   to hold for (`holdOfflineRender`): a worklet's answer that a message has
   arrived, or the next entry of a queue.
3. Where a browser cannot stop a render on its way, an Audio player schedules
   all of it before the start. `render()` rejects when a scheduler still runs,
   a timed message is still to come or an `onStep` is given. Work that only
   tidies up, such as letting go of what a `TransitionInsertChain` has faded
   out, takes no ticks there and refuses nothing.
4. Where a render can be stopped, 64 passes of a looped clip, and at least 0.2
   s of it, are scheduled at a time.

**Reason.** An offline render passes minutes in moments. The page's timers say
nothing of rendered time, a message to a worklet takes real time, and Firefox
has no `OfflineAudioContext.suspend`, by which a render is stopped on its way.
A file that is cut short without a word is worse than none. This extends
DEC-068 and DEC-186.

**Alternatives considered.** A fixed delay before the render depends on the
machine. Handing over the part that was scheduled is the fault itself.
Scheduling every pass before the start makes a long render of a short loop
slow, because a browser looks at each waiting source in every block.

**Consequences.** Processor worklets answer `sync` with `synced`. The protocol
version stays 1, and a worklet file from `0.4.0`, which gives no answer,
delays a render once by up to 2 s. Notes of a synth that must be told in time,
and later entries of a queue, fall on the render's steps. A `tickSeconds`
above a scheduler's lookahead leaves gaps. Each step costs more in Safari the
longer the render is.

**Owners.** [Module API](../doc/src/content/docs/kernel/api/module.mdx),
[Modular composition](design/MODULAR-COMPOSITION.md) and [Processor
modules](design/PROCESSOR-MODULES.md).

**Verification.** Kernel's `offline-module-graph` and `processor-offline`
suites and Audio's `offline-players` render with a context that can be stopped
and with one that cannot. In Chromium and WebKit, random Session commands at
the steps of a render are compared sample by sample with the Session's clock.

## DEC-208 — A judge grades a press by when it was made, and waits while its note may still come

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A message clock says how early it calls and which audio it keeps time for:
   `MessageClock.lookahead` and `MessageClock.context`, both optional. A clock
   that passes its calls on to another passes these on too. Where there is a
   context with an output, a judge waits for what is heard, and 30 ms more for
   the page to hear of a gesture. A clock without one is taken as exact.
2. A press is graded at once against the nearest note of its lane that is
   announced by then and inside the widest window. One that finds none waits.
   The earliest press that waits takes a note as it is announced. When the
   widest window after a press is over on the clock that announces, the press
   is an `extra`, with the time it was made. An extra counts in no total.
3. When a pause, a start, a rate or a loop remakes the Session's schedule, a
   note that is announced and has not begun is withdrawn without a result,
   unless it still comes at its time, or its source follows the Session and
   says so itself (DEC-195). It is expected where it comes then. A source
   takes back a note that has not begun with `cancel`, as a sequence does at a
   change of tempo.
4. A note is judged once each time the music plays it. One that was played
   before it was withdrawn keeps its result, wherever it comes in that pass of
   the Session's loop. One that has begun stays expected until its window
   ends. If the music goes back to it, as a slower tempo does, it is expected
   again. Where it comes again within the widest window, one press is for
   both, and counts from the nearest of its times.
5. While the Session is paused the window stands still with the music. Nothing
   is missed that the music has not finished, and a press counts from when the
   note was heard before the pause, or from where it goes on after it.
6. A source says which note it announces: `noteId` is its own name for the
   note, the same each time. A score gives the note's ID, a sequence its
   track, event and pass. A note without a name is known by its pitch and its
   place. Sources are told apart by the port they come through, also when two
   use one label, and a port that is made in the place of one that has gone is
   the same source.
7. A seek and `reset` drop the notes expected and the presses that wait,
   without a result, and start the count again; a `reset` in the middle of a
   chord leaves nothing of it. A stop drops them and keeps the count to be
   read. At the end of the music the last windows run out. Playing again after
   a stop or the end starts the count again.
8. An `on` that takes a note up in its middle says `continued: true`, as a
   score player's does after a pause or a seek and where a loop begins inside
   a note. It is not expected.

**Reason.** DEC-189 lets a judge wait until its window is over as heard. In a
project and in a mounted component the clock is lent through a wrapper, so the
judge has to be told which audio it keeps time for. A sequence announces a
note 50 ms ahead and the widest window opens 120 ms ahead, so a press may come
before its note is known. A tempo moves the music, because the Session keeps
its place in seconds: a note that was played comes again at another time, and
its time alone does not say that it is the same one.

**Alternatives considered.** Announcing every note earlier widens what a pause
must take back and would have to follow every window an author sets. Holding
every result until its window is over takes the immediate answer from the
player. Looking for the audio clock's class behind a wrapper fails at the next
wrapper. Reckoning a note's place on the new tempo map from its place on the
old one is wrong for a sequence that does not begin where the Session does,
and cannot tell two notes of one pitch apart. Letting a window run out in a
pause counts a miss while nothing plays.

**Consequences.** The nearest note is the nearest one announced, so a result
can differ from `judgeTiming` where two notes of a lane are closer than the
window. An extra follows results of later times. A miss of a note that had
begun at a pause comes when the music goes on, so totals read in the pause do
not count it. A host that wraps the message clock passes `lookahead` and
`context` on. A source that announces its notes ahead names them; one without
names that a change of tempo moves further than the widest window is judged
again. This refines DEC-143 and DEC-189.

**Owners.** [`message.ts`](../packages/kernel/src/module/message.ts),
[`note-port.ts`](../packages/kernel/src/module/note-port.ts),
[`timing.ts`](../packages/kernel/src/message/timing.ts) and the [App
layer](design/APP-LAYER.md#p7-time-for-interaction).

**Verification.** Kernel's `timing-judge` suite gives judges in code, in a
project and on a lent clock the same presses from early to late, compares them
with `judgeTiming`, and changes the tempo and pauses around a note. Score's
`score-session-scheduling` suite plays a score through a pause, a change of
rate, a loop and an edit that moves a note. Playing along by ear belongs to
the manual acceptance.

## DEC-209 — What a browser says is heard has one reading, in Kernel

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. `outputStampOf(context)` of Kernel `/transport` gives a context's output
   timestamp one meaning: the context time that leaves the speakers at a time
   of the page's clock. It tells what each browser means by the numbers and
   not by the browser's name, and counts `outputLatency` in where the pair
   leaves it out. `reportedOutputDelay(context)`, `baseLatency` and
   `outputLatency` together, serves where there is no pair. A latency of ten
   seconds or more counts as not reported.
2. The input clock, Audio's player position and its tempo tracker read these.
   Nothing else reckons with the browser's timestamp.
3. A gesture has one time however late in a task it is asked for. A pair that
   a browser dates by the moment of asking, while `currentTime` moves on only
   between tasks, is dated by the freshest reading of the last seconds.
4. `gestureTime(event)` is an event's time on the page's clock. A time still
   to come, one ten seconds old or none at all is of another clock, and counts
   as now.
5. The device's offset of DEC-143 stays, for what no browser reports.

**Reason.** Browsers do not mean the same by `getOutputTimestamp()`. Chromium
counts the output latency into the pair. Firefox moves both of its times back
by it, so that it cancels out. WebKit gives what it rendered last and reports
the latency beside it, and for the first moments of a context a latency of
days. Read as one, a tap on the beat is dated late, by much of a `perfect`
window, and a player's position runs ahead of its sound.

**Alternatives considered.** Choosing by the browser's name breaks without a
sign when a browser changes. The reported latencies alone lose what Chromium's
pair knows better. Leaving the difference to the measured offset leaves it in
for most people, who never measure.

**Consequences.** Chromium's times are as they were. An offset measured in
Firefox or WebKit with an earlier version holds the part that is now counted,
and has to be measured again.

**Owners.** [`input-clock.ts`](../packages/kernel/src/input-clock.ts) and
[`output-latency.ts`](../packages/audio/src/core/time/output-latency.ts).

**Verification.** Kernel's `timing` and Audio's `output-latency` suites, with
the numbers each browser gives. Real speakers in Safari and wireless
headphones belong to the manual acceptance.

## DEC-210 — A key for what has the focus is its own, wherever the focus is

**Date / status:** 2026-12-24, implemented for review.

**Decision.** `isTyping(event)` of Kernel `/element` is the one answer for
`KeySource`, an app's page keys and a mounted component's bindings. It looks
where the event began, the first entry of its composed path.

1. A text field, a `<textarea>`, a `<select>` and editable text take every
   key.
2. A control takes the keys that work it and leaves the others to the page. A
   slider takes the arrows, Home, End and the page keys; a button, a check box
   or a switch takes Space and Enter; a radio button, a tab or an item of a
   menu, a list, a tree or a grid takes both; a link takes Enter. An input's
   type says which it is, else the element's `role` or its name, so a control
   that is drawn is treated as the browser's own.
3. A drawn control names further keys that it takes in `aria-keyshortcuts`.
   One that moves a mark among its parts, with `aria-activedescendant`, takes
   the keys that move and those that press.
4. A closed shadow tree shows nothing of itself. A key that appears to come
   from a custom element without a `tabindex` was pressed on something inside
   it, and is that element's own.

**Reason.** Keys that play lanes, run a page's actions or move a control are
heard from the whole page. An event that leaves a shadow tree names the tree's
host as its `target`, so a password or a tempo typed into a field of a
component looks like keys pressed on the page. A slider that a component draws
looks like a part of the page as well, and an arrow would move it and play a
lane.

**Alternatives considered.** Hearing lanes only from the component silences
them whenever the focus is elsewhere in the page. Taking every custom element
for a field silences lanes in a component that takes the focus to be played.
Leaving every key whose default was prevented silences the lanes of a page
that keeps Space and the arrows from scrolling it.

**Consequences.** A letter pressed on a focused slider reaches a component's
key bindings, and Space plays and pauses after a slider was moved. A button
that was clicked keeps the focus in most browsers, so a page whose lanes are
on Space or Enter takes it away. A control whose role does not say what the
arrows do to it shares them with the page. A custom element with a closed tree
and a `tabindex` looks the same with and without a field in it: it gives its
tree open, or stops the event inside. This refines DEC-142.

**Owners.** [`typing.ts`](../packages/kernel/src/typing.ts) and the [element
page](../doc/src/content/docs/kernel/api/element.mdx).

**Verification.** Kernel's `typing` and `timing` suites and Bridge's `app` and
`component-bindings` suites. A password and a tempo are typed into fields of
components in Chromium, Firefox and WebKit.

## DEC-211 — One message has a budget for all that it sets off

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. Everything that one message from outside sets off is one cascade, however
   many messages the module it reaches sends for it. It may make 200,000
   deliveries (`MAX_MESSAGE_DELIVERIES`) and nest 512 deep, or until the call
   stack is full.
2. A cascade that leads back into itself, or has made more than 1,000
   deliveries, is also over once it has held the page for two seconds.
3. A message counts for the atoms and the text it carries. A reported failure
   counts as 20 and a command to the Session as 1,000, whoever gives it.
4. What the Session says of a command before the page has had a turn, and a
   clock event less than a millisecond away, go on with what is left of the
   cascade that set them. What comes later has a whole budget and keeps its
   descent, which ends when 100,000 of its events wait
   (`MAX_WAITING_MESSAGES`).
5. What passes a limit is reported once, as a `MessageStackOverflowError`
   whose `limit` names it, on the module where it was cut.
6. The next message finds the graph as it was. None from outside is refused
   for those that came before it, unless as many as may wait do so already in
   the module or for the thread it goes to (DEC-212).
7. The interval of a metronome and the grain of a ramp are at least 1 ms. A
   ramp divides its time evenly into whole steps, so its values can be a
   little closer than its grain.

**Reason.** With two cords back into itself, each level of a graph delivers
twice as often as the one above. A limit on nesting alone, as in DEC-075,
which this amends, leaves a number of deliveries that never ends. The mistake
is ordinary while editing, and it takes the page and all unsaved work with it.

**Alternatives considered.** A limit on time alone makes what a graph delivers
depend on the machine, and cuts honest work on a slow one. Delivering in
microtasks loses the depth-first order. Refusing a graph with a cycle forbids
the loops that take time, such as an echo of notes. Refusing messages while
the page waits for its turn cannot tell a loop of promises from a backlog of
packets, and drops both.

**Consequences.** Ordinary heavy work arrives whole: ten thousand messages
through ten boxes, or a list of five thousand steps. Counting costs a message
a few tens of nanoseconds at each box. A loop of one cord that takes time is
no error and goes on. A metronome that ticks into a loop reports one error for
each tick.

**Owners.** [Limits on what one message sets
off](design/MESSAGE-OBJECTS.md#limits-on-what-one-message-sets-off), [Kernel
modules](../doc/src/content/docs/kernel/api/module.mdx#what-one-message-may-set-off)
and [`cascade.ts`](../packages/kernel/src/module/cascade.ts).

**Verification.** Kernel's `cascade` suite and Bridge's `app` suite. Loops of
every kind are mounted in Chromium, WebKit and Firefox, with the page's
longest silence measured.

## DEC-212 — What waits between the page and another thread is counted at both ends

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. The page and a thread that runs an author's code each count what the other
   has not taken. Such a thread is the Worker of a script or a drawing, or a
   processor on the audio thread.
2. When 100,000 wait, of which a long message counts for more, the exchange is
   cut. What waits is dropped, one `MessageStackOverflowError` with the
   `limit` `waiting` is reported, and both ends begin again once the thread
   has come to the end of its queue. A message that alone holds as much is
   refused.
3. The page takes what arrives for 100 ms at a time and then has 25 ms to
   itself. After one flood upon another the exchange rests, for five seconds
   at most.
4. A processor gets at once, and in order with its notes and the Session's
   time, all that the graph sends of itself. Only what comes of what a thread
   said waits on the page, and in an offline render nothing does.
5. A processor and its page count only for one that does so too. The page says
   it in the node's options, the processor in the first thing it posts, so a
   worklet file and a page of different builds work together as before.

**Reason.** The threads do not wait for each other. Code that sends without
end fills the page's queue faster than the page empties it, and a graph that
sends to code that never returns fills the thread's.

**Alternatives considered.** Asking the thread for each message costs a round
trip each time. Blocking the sender on shared memory needs a cross-origin
isolated page. A new protocol version refuses worklet files already built.
Holding everything back for a processor lets a note sound before the table it
plays, and a render begin without one.

**Consequences.** `outlet` and `post` throw in a script whose queue is full.
After one flood upon another the next message may be up to five seconds late.
Reports of an insert or an instrument beyond the limit are dropped without a
word, for their `onError` means that the processor stopped. This refines
DEC-075.

**Owners.** [Processor modules](design/PROCESSOR-MODULES.md),
[scripts](../doc/src/content/docs/kernel/api/message.mdx#scripts) and
[`thread-link.ts`](../packages/kernel/src/thread-link.ts).

**Verification.** Kernel's `worker-link` and `processor-exchange` suites, and
pages and worklet files of different builds together in three browsers.

## DEC-213 — A message reaches only what the author wrote, and a drawing that does not return is stopped

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A message to a script or a drawing calls a function of the author's code
   alone. A word for which the Worker has a function of its own goes to
   `anything` or is reported as unused, which settles item 2 of DEC-190 for
   such words. A drawing is not sent the names it calls itself, such as `draw`
   and `pointer`.
2. A drawing that has owed an answer for five seconds is stopped. `error` says
   so, and a waiting `read()` resolves with `undefined`. New code starts it
   again in a new Worker, with all it was given; where new code already waits,
   that happens after one second.
3. An error of a drawing is over with the next frame that is drawn well.
4. `read()` answers with the words of which a part shows, the last 400 where
   there are more. This amends item 2 of DEC-186. A word keeps the clip it was
   written in, whatever its shape, and goes when it was cleared or painted
   over.

**Reason.** A message named `close` would end a Worker for good without an
error. A test that reads a drawing would wait for ever for code that loops,
and should not be told words that no person sees.

**Alternatives considered.** A list of forbidden words misses those of the
next browser. A time limit for scripts as well ends code that computes for
long on purpose; a drawing's page waits for each picture, a script's does not.

**Consequences.** A stopped drawing has another `surface`, which needs a
canvas of its own; the UI Kit's canvas control lends one. No function may be
named `eval`. A stroke, a filled `Path2D` and a filled path of more than 100
steps are taken to hide no word. This refines DEC-146, DEC-186, DEC-188 and
DEC-190.

**Owners.** [Scripts and
drawings](../doc/src/content/docs/kernel/api/message.mdx#scripts),
[`script.ts`](../packages/kernel/src/message/script.ts),
[`drawing.ts`](../packages/kernel/src/message/drawing.ts) and
[`drawn-text.ts`](../packages/kernel/src/message/drawn-text.ts).

**Verification.** Kernel's `script`, `ignored`, `drawing-code` and
`drawn-text` suites, and readings compared with the pixels in three browsers.

## DEC-214 — A length that takes memory has a maximum every browser holds

**Date / status:** 2026-12-24, implemented for review.

**Decision.** A reverb's tail is 60 seconds at most, a delay 179 and a named
buffer 3600. What asks for more, by code, an attribute or a saved project,
gets the maximum, as other values out of range do.

**Reason.** A reverb of an hour ends the tab, and a browser refuses a delay of
180 seconds or more with an error that names no module.

**Alternatives considered.** Refusing the project closes a saved work for one
value that a person can turn down.

**Consequences.** Lengths within the limits sound as before.

**Owners.** [Effects](../doc/src/content/docs/kernel/api/effect.mdx) and
[Audio Play](../doc/src/content/docs/audio/api/play.mdx).

**Verification.** Kernel's `effect-recipes` suite and Audio's `buffer-modules`
suite. The longest of each is mounted in three browsers.

## DEC-215 — A mounted project runs with the rights of the site

**Date / status:** 2026-12-24, implemented for review.

**Decision.** The packages promise no sandbox. A project's scripts, drawings
and processors are code of the page's origin. The pages that teach how to
mount, restore or import a project say so, and show the isolation that holds:
a frame with `sandbox="allow-scripts"` alone, which gives its page an origin
of its own, served from a domain that holds nothing else.

**Reason.** A Worker made by the page can send requests with the visitor's
session and read what the site stores in the browser. Removing names such as
`fetch` from it is a convenience and not a boundary.

**Alternatives considered.** Removing more names from the Worker looks like a
protection and is none, since a script can load modules and start a Worker of
its own.

**Consequences.** `mountComponent`, `defineComponentElement` and `mountApp`
refuse a project that is malformed, not one that means harm. A host that shows
the work of strangers shows it in such a frame.

**Owners.** [Mount only projects you
trust](../doc/src/content/docs/bridge/components.mdx#mount-only-projects-you-trust).

**Verification.** The frame is tried in Chromium, WebKit and Firefox: storage,
session, microphone and MIDI are out of reach, and the component plays.

## DEC-216 — A project is opened paused, and saves what was set and not what was running

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. Running state is what a module is doing now and nobody set. A parameter
   says so with `saved: false` in its descriptor. A project neither saves it
   nor sets it when it opens, a file that has it is read without it, and a
   preset leaves it as it is. Whether a Session plays, a judge's count and a
   measured latency are running state. Position, rate, loop and tempo are not,
   and neither is a metronome that was switched on, which ticks again
   (DEC-191).
2. Opening does not start the Session. The host starts it with `play: true`,
   or the project itself with a load bang that says `play`.
3. A module's own option names win over the saved record: an option it can
   hold is saved, also when it is empty, or it is not in the file. Keys a host
   keeps beside them stay.
4. What a project cannot hold is said. A text over `TEXT_FIELD_SAVED`
   characters is saved empty and reported.

**Reason.** A project, an app's document or a Web Audio Module that is saved
while the music plays should stand still when somebody opens it. A module
leaves an empty option out of what it exports: if the older record is kept
beneath that, a text, a plot or a grid that a person has cleared comes back.

**Alternatives considered.** Pausing once more after the restore is undone
again by a binding or a cord. A list of parameter names to leave out is one
that a host's plugin cannot join. Keeping the older text when the new one is
too long saves something nobody wrote.

**Consequences.** A project of `0.4.0` holds no playing state and opens as
before. A host that wants a project to play as it opens passes `play: true`. A
module of a host that leaves an option out of what it exports no longer finds
the older value in the file.

**Owners.**
[`module-plugin.ts`](../packages/kernel/src/module/module-plugin.ts),
[`parameter.ts`](../packages/kernel/src/module/parameter.ts),
[`session-control.ts`](../packages/kernel/src/message/session-control.ts) and
[`values.ts`](../packages/kernel/src/message/values.ts).

**Verification.** Kernel's `running-state` and `saved-options` suites;
Bridge's `app-document`, `component-wam` and `saved-options` suites.

## DEC-217 — A box's saved form has a version, and one reader knows the form before it

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. `COMPONENT_PLUGIN_VERSION` names the form in which the boxes of official
   components are saved. It is `2.0.0`; `0.4.0` saved `1.0.0`.
2. `readComponentProject` in Bridge `/component` reads either and gives
   today's. It knows the two identifiers that followed their tags (DEC-169),
   what `0.4.0` did where a file says nothing, the four displays that left the
   meter (DEC-165, DEC-167) as the boxes that draw them now, and the size of a
   box that says none and draws itself at another now, in the room it has.
   Each renamed style variable gets its new name in the box or the theme that
   set it.
3. Everything that takes a component's project reads it with this. The former
   words stay in the file.
4. A change that renames or moves anything a box saves raises the version and
   extends the reader in the same change.

**Reason.** A saved project holds identifiers, settings and variables by name.
When one is renamed or a default changes, such a file opens without an error,
with boxes missing and others in the default colours.

**Alternatives considered.** Reading both names in every Element spreads the
former words over the packages for good. Giving the boxes their former
identifiers back repairs only those. A migration command leaves a file broken
until somebody runs it.

**Consequences.** `0.4.0` leaves the official boxes of a project saved now
unresolved. A host's own plugin has a version of its own, not this constant. A
file that says `1.0.0` over boxes of today's form is told apart by what it
holds, its boxes first, and only gets the version. This replaces
`migrateBufferViews` of DEC-081, whose name stays as a deprecated alias.

**Owners.** [A project saved by
0.4.0](../doc/src/content/docs/bridge/api/component.mdx#a-project-saved-by-040)
and [Styling](design/STYLING.md).

**Verification.** Bridge's `component-saved-form` suite opens files that the
published `0.4.0` wrote, compares every setting, colour and size, and saves
and reopens them. The drawn rectangles are compared with `0.4.0` in Chromium,
WebKit and Firefox.

## DEC-218 — A project's microphone opens with a press in it

**Date / status:** 2026-12-24, implemented for review.

**Decision.** A `webmusic.microphone` module is restored closed, and the host
says what opens it with the option `microphone`, which is given each closed
`MicrophoneInput`. `mountComponent` without the option opens it with the first
press in the component: a pointer, a tap, or a key that is no modifier and
does not move through the page. It asks once and reports a refusal with the
module's ID. A runtime of a host's own without the option leaves the module
unresolved and says why.

**Reason.** A project may be somebody else's. Mounting one should not ask for
the microphone, nor open it without a word where the browser was once allowed
to, and the project should play while the browser waits for an answer.

**Alternatives considered.** A button drawn beside every such component puts
an interface into the author's work. Opening at mount only where the
permission is already given is the case that does the harm. Leaving it to
every host leaves the projects of `0.4.0` silent.

**Consequences.** `ready` does not wait for the prompt. A press outside the
component does not open it. An installation in which nobody presses anything
passes `input => input.connect()`. This refines DEC-077.

**Owners.** [The microphone of a
project](../doc/src/content/docs/bridge/api/component/element.mdx#the-microphone-of-a-project)
and [Audio Play](../doc/src/content/docs/audio/api/play.mdx).

**Verification.** Bridge's `component-sources` suite counts what is asked and
when, for a key, a tap, a click, a scroll and a script, a refusal, and a
component destroyed while the browser still asks.

## DEC-219 — A project's fonts have names of their own on a page

**Date / status:** 2026-12-24, implemented for review.

**Decision.** `loadStyleFonts` adds each family of `layout.fonts` to the
document under a name of the component's own. What is drawn is a copy of the
project whose rules, skins, tokens, decorations and app page say those names;
what is saved says the author's. `ComponentHandle.withFonts(css)` gives the
names to a page that means to set its own text in one. This replaces the faces
that DEC-101 shared between components.

**Reason.** A document has one list of faces. A project that calls its font
Helvetica would draw every text that the page sets in Helvetica with it, for
as long as it is shown.

**Alternatives considered.** Refusing a family the page uses cannot work,
since a page may set a text later. Sharing one face between components that
bring the same file saves only what the browser's cache saves already.

**Consequences.** A page that named a project's family by itself no longer
reaches it. Markup an app adopted says these names only while the app is
shown, and gets the author's words back when it goes. An idle display is drawn
again when its font arrives.

**Owners.** [Styling](design/STYLING.md) and the [component
reference](../doc/src/content/docs/bridge/api/component.mdx).

**Verification.** Bridge's `component-skins` and `app-style` suites hold where
a name is changed and where it is not, two components with one file, an app's
page, and markup that an app adopts, loads into again and leaves. Widths of
page and project text are measured in Chromium, Firefox and WebKit before,
during and after.

## DEC-220 — An app holds its page, and a document replaces it whole or not at all

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. An app's root holds the page. It contains layout, paint and style and
   scopes the names of its anchors. The script writes that on the root itself,
   so it holds on a site whose policy takes no style element, and wherever the
   root is mounted or moved. A page that is nothing but the app lifts it with
   one `!important` rule, as an exported page does. Where a policy takes no
   style element, the page's other rules stand in a sheet made by the script.
2. An app's text and ground are its theme's. They follow the tokens for
   foreground, surface and font that its components follow, by a rule without
   weight of its own; without them they are those of what holds the app. An
   exported page has the theme before its script runs, and its ground fills
   the window.
3. A page's style sheet is read once, as CSS Syntax has it, for the check and
   for what is written. What cannot be placed with certainty is refused, and
   so is what no root holds back. Before a sheet is used, the rules the
   browser made of it are looked at as well. A sheet is refused whole, and the
   host is told why.
4. A document is a transaction. It is read whole, every take decoded, before
   the open app is let go. One that does not become ready brings the earlier
   app back, paused. Of two loads the newer stands with its own takes, however
   far the other has come. A load ends as `committed` or `superseded`, or
   rejects with an `AppDocumentError` written for the person who asked. What
   was asked of an app before a load is answered by that app. A document that
   does not come about leaves nothing in the audio environment.
5. A list of actions keeps what was made. What stands after a document action
   in a page's list is done once that has come about, after `open` and `new`
   to the document they mounted, and not at all when it fails or is cancelled.
   What a project sends as it starts asks for no document, since the one it
   opened would ask again without end.
6. The host's stays the host's. Its element is given back as it was found. Its
   own buffers are no part of a document, and have their samples again when a
   document that wrote over them, or declares their name, goes. The buffers
   keep this themselves: a module that declares a name, and a take that a
   document brings, lie over what the name held and give it back as they go.
   So an app also leaves another app or a component beside it what that one
   declares.
7. Written markup belongs to its page. Only the first mount of the very page
   it was written for adopts it.
8. A project's listeners are told of new modules before those act, and again
   afterwards, so nothing sent while a project loads is lost. The host hears
   what is wrong with a page once the page stands, and may end the app or open
   another document there and then.

**Reason.** A page may be anyone's, and the site that shows it must be able to
rely on it staying in its place. A check that reads a sheet in another way
than the browser lets something out, a rule in a style sheet alone is refused
by some sites, and it stays behind when an element is moved. What a person
made in an app must not be lost to a wrong file or a full storage. Only the
store of the buffers knows what lay under a name, however the one above it
ends.

**Alternatives considered.** A shadow root round the page, which its
components and its exported markup do not share (DEC-155). Layout containment
without paint, which lets a node be drawn over the site. Renaming keyframes
and font faces, whose names also stand in custom properties, where they cannot
be told from other words. Keeping the first of two loads, against what the
person asked for last. Starting the actions of a list without waiting, which
starts anew though the save failed. Having the app remember what the names
held and put it back, which overwrites what another app or a component has
declared since.

**Consequences.** Shadows, tooltips and cards of a page end at the app's edge,
so component menus and an arrangement's cards open inside. What is wider is
cut, so a wide box scrolls by itself, and an app has no baseline. A few CSS
features are refused in a page. The names of keyframes and font faces stay the
document's, and a node may be a snap stop of a page that snaps. What a host or
another app writes into a buffer while a document is mounted counts as that
document's take. A buffer's name holds again what was there before a module
declared it. A host's own module type that takes a name as it is made listens
to `request.signal`, as the buffer does, if it is to let go at once. A
listener of a project runtime is called once more than in `0.4.0`. This
refines DEC-077, DEC-092, DEC-142, DEC-146 and DEC-155.

**Owners.** [App layer](design/APP-LAYER.md) for the page and its document,
[Music and audio objects](design/MUSIC-AUDIO-OBJECTS.md) for what a buffer's
name holds, and [Message objects](design/MESSAGE-OBJECTS.md) for the order in
which a project acts.

**Verification.** Bridge's `app-style`, `app-document`, `app-load` and `app`
suites, Audio's `buffer-modules` suite for what a name holds, and Kernel's for
the order. Hostile sheets, selectors and conditions are generated and tried in
Chromium, Firefox and WebKit, and random sequences of loads, failures,
recordings and ends are compared with a model. File dialogs on a device,
touch, a screen reader and what is heard belong to the manual acceptance.

## DEC-221 — An Element stands under any tag of a page's, beside its own

**Date / status:** 2026-12-24, implemented for review.

**Decision.** Kernel's `defineOnce` registers every Element of the packages.
The first tag a class is given gets the class. A further tag gets a subclass
of the same name, whoever registered the first one. Bridge's
`defineComponentElement` makes a class for each tag it is given, and registers
that itself. No other place in a package calls `customElements.define`, and
`check:architecture` refuses it. What a package looks for in a page it knows
by its class, by what it can do or by the tag its declaration names, not by
the official tag of what holds it.

**Reason.** A browser takes a class once. A page that keeps a former tag
registers the class under it, and `/auto`, `defineAll…` and `mountComponent`
must still work after that, in either order.

**Alternatives considered.** Registering the former tags in the packages would
keep a second name for every renamed Element. An order the page must keep
cannot be kept where a component is mounted later. Skipping a class that has a
tag leaves the official tag empty.

**Consequences.** `customElements.get()` may answer a subclass. `instanceof`,
static members and the style contract hold for every tag. A rule or a query
that names a tag covers that tag alone.

**Additions (2026-12-25):** the Elements of several copies of a package on one
page work together too, as the script-tag bundles each carry their own. The
packages' capability keys are the same in every copy, by a name with the
owner's prefix (`createCapabilityKey(name, {shared: true})`), and the page keeps
one table of who lends. A key of an application stays its own unless it asks
for `shared`. What passes between copies is known by what it can do, not by its
class.

**Owners.** [Kernel elements](../doc/src/content/docs/kernel/api/element.mdx).

**Verification.** Tests in Kernel, Audio, Score and Bridge register every
renamed Element before and after its family. The former tags are compared with
the official ones in three browsers.

## DEC-222 — The focus has one outline, which a page colours or replaces

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. Whatever the keyboard reaches is outlined by one line, two pixels wide.
   `--wm-focus` is its colour and `--wm-focus-ring` replaces it whole.
2. It lies inside the edge of a control and of a view that takes the focus
   itself, and outside a slider, a small handle and a handle filled with ink.
   On an inverted face it is drawn two pixels further in, in the colour
   written there, and as far in on a box framed in ink. A plot without a
   frame, which a page may invert, has it as far in too, in the colour of its
   curve.
3. An editor whose fields are hidden, such as the envelope and the EQ, is
   outlined whole, and its filled handle says which field has the focus. A
   surface that scrolls is outlined as well, since some browsers let the
   keyboard reach it by themselves. The place of a mounted component, whose
   boxes reach its edge, has the line round it. A scroll region, which holds a
   page's own contents, has it on its edge, half of it on either side.
4. What a presenter or a view holds, a canvas or a layer that stays in place
   included, lies under the outline. What a stage, a list or a ribbon of chips
   holds is lowered under it only while the focus is on the surface itself.
5. A keyboard that scrolls brings the marked key into view when the keyboard
   moves it.

**Reason.** If each object draws its own, a page can colour some and not
others, and a ring of ink on a face of ink cannot be seen. The browser's ring
round a view is cut off by its frame or covered by what the view draws.
Safari's engine gives a wheel over a scroller in a lowered layer to the
surface round it, so a surface that is lowered all the time loses its sideways
wheel.

**Alternatives considered.** A line of the ground's colour at the edge of an
inverted cell only makes the cell look smaller. The browser's own ring takes
nothing from the page. An outline outside every control is cut off in a strip
that fills its frame. Lowering what a page's scroll region holds would draw
its rows over a head that stays in place.

**Consequences.** A page that sets one of the two tokens sees it on every
object. A stage of the UI Kit and an `<audio-view>` are stacking contexts of
their own. A rule that asks a box whether the focus is in it names that box
first, since a browser asks every element of the page a `:has()` that names
none. In a scroll region, positioned contents cover the inner half of the
line. This refines DEC-101.

**Owners.** [Visual design](design/VISUAL-DESIGN.md) and
[Theming](../doc/src/content/docs/uikit/theming.mdx).

**Verification.** A source test in UI Kit, Score, Audio and Bridge refuses
another outline, and one in UI Kit, Score and Audio refuses a `:has()` that
names no element. The contract tests check each part the keyboard reaches for
ink on ink, a clip, a canvas over it and a line of its own. Parts of the kit
and the views, and wheels over scrolling surfaces, are measured in three
browsers. How it looks belongs to the manual acceptance.

## DEC-223 — A control belongs to the hand on it until that lets go

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A press belongs to the pointer that began it until that one lifts, is
   cancelled or loses its capture. Another pointer on the same control is not
   heard. A pointer whose lift nobody heard ends its press with the next one,
   which is heard as another.
2. What has several places to hold follows a finger on each: the keys of a
   piano, the points of a curve, the cells of a modulation matrix and the
   regions of a timeline. A drawing hears every finger and tells them apart by
   `id`.
3. The page does not scroll in the direction in which a control is dragged,
   and the drag selects none of its text.
4. What can be held, a button with `release`, a piano key or a pad, tells one
   press from the first finger, key or screen reader's press on it to the end
   of the last. Space and Enter hold it while they are down. A screen reader's
   press, a click that names no pointer, holds it for 120 ms.
5. A control that is disabled or destroyed lets go at once, and does not take
   the drag up again when it is enabled. An editor that is made read-only does
   the same. One that is moved in the page or taken out of it lets go at the
   latest when the finger or the key comes up.
6. A drawing that takes a pointer is a button. The arrow keys move a point,
   and Space, Enter or a screen reader presses there, together one press under
   `id` -1. Its code hears all of them in `pointer(event)`.
7. A text that is being typed is not written over. It is told when the field
   is left, and a text set meanwhile is shown then, unless the person changed
   theirs. A region of a timeline keeps its button, and with it a drag and the
   focus, while it is in the lane. An object that is destroyed hears nothing
   more.

**Reason.** A second hand, a message of the graph and a screen reader act on a
control while a person uses it. Without one rule for all controls a second
finger ends a sound, and a message empties the undo of a text field. Browsers
also differ in what they tell: Chromium counts no click for a finger whose
press the control took, and Safari and Firefox tell only the page of a key
that comes up after its control was moved.

**Alternatives considered.** Following the newest finger takes a value away
from the hand that holds it. Writing a set text at once and restoring the
caret keeps the place and loses the undo.

**Consequences.** The code of a drawing may get `kind: 'keyboard'` with `id`
-1. A text field tells its text when it is left, not at each change. Several
values at once need several controls, or one with several points, such as the
modulation matrix. Two sliders or dials do not serve yet, because their
surface hears the primary pointer alone. This refines DEC-114, DEC-122,
DEC-145, DEC-146, DEC-186 and DEC-188.

**Owners.** [Values](../doc/src/content/docs/uikit/values.mdx), [Drawn
controls](../doc/src/content/docs/uikit/drawn.mdx), [Kernel
messages](../doc/src/content/docs/kernel/api/message.mdx) and [Editing
contracts](design/EDIT-COMPONENTS.md).

**Verification.** UI Kit's `held`, `one-finger` and `controls` suites hold the
rule for every control, and the editors' suites for the grid, the sheet and
the clip. Touch on a device, an input method and a screen reader belong to the
manual acceptance.

## DEC-224 — A small display says less instead of cutting its words

**Date / status:** 2026-12-24, implemented for review.

**Decision.** A meter display or a readout writes its words most important
first: the reading, then what names it, then the scale. A word that has no
place in the frame, whole and clear of the words beside it, is left out. A
readout uses a short name where the whole one would touch the lines beside its
cell, and keeps the first readings where not all fit. The loudness display
draws its bars beside the reading only where at least 72 px is left for them,
and otherwise under it.

**Reason.** A figure that is cut off reads as another figure. Offsets fixed
for each display fail with another frame and another font.

**Alternatives considered.** Scaling the whole drawing makes its type too
small to read. A least width for the host breaks pages whose displays are
narrow.

**Consequences.** A narrow display shows fewer words than a wide one. An
author who needs its scale gives it the room. This refines DEC-163 and
DEC-166.

**Owners.** [`draw.ts`](../packages/audio/src/analyze/render/draw.ts) and
[`meter-display.ts`](../packages/audio/src/analyze/render/meter-display.ts).

**Verification.** Audio's `display-frames` suite paints every display in
frames from 48 px and refuses a word or a mark that is cut or meets another.

## DEC-225 — A broken sample is silence, and an analysis reports only what it found

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. A sample that is NaN, infinite or beyond 2^40 counts as silence for every
   estimator, session, job, Worker, transcription engine, tempo tracker and
   live reader. Kernel holds the rule, and it is applied where the samples
   enter. The caller's channels stay as they are.
2. What measures a live signal takes the samples of the window from the
   analyser and never the analyser's own spectrum. Kernel's `AnalyserMeter`
   computes that from the samples, as the Web Audio specification defines it.
3. `verifyPitchCurve` reports a broken sample instead, because it judges a
   rendering.
4. A task that a sample rate cannot support leaves out its result or refuses
   by name, and the tasks beside it still answer. A setting that cannot be
   used is a `RangeError` that names the option.
5. An estimate that was not found has confidence 0, and a tempo below 0.3 is
   no beat (DEC-194). A job then sends no beat, bar line or key, its result
   says zeros or `none`, and a summary shows a dash.

**Reason.** A NaN never leaves a filter or a running sum. One damaged sample
silences a drawing for the rest of a piece, and fails analyses that have
nothing to do with it. The smoothing of a browser's analyser is such a sum:
Safari and Firefox give no spectrum after a NaN, and every browser gives a
false one for seconds after a huge number. A graph that receives a beat cannot
know that it was invented.

**Alternatives considered.** Refusing the recording loses all of it for one
sample. Interpolating the sample invents one. Changing the analyser's
`fftSize` and back clears its smoothing, but retunes a node that may be
borrowed. Reading the node's own spectrum until a sample breaks it cannot tell
when it is whole again. A confidence that follows the events comes too late
for a drawing.

**Consequences.** A live spectrum costs one Fourier transform on the calling
thread, and all meters of one analyser share one smoothing. Levels are
measured from float samples. A session whose tasks leave out `loudness`
reports `truePeakDb` as NaN, because the search between the samples is its
dearest part. Drum hits carry a strength and no confidence, and steady noise
still reads as kicks. This refines DEC-144.

**Owners.** [`samples.ts`](../packages/kernel/src/processor/samples.ts),
[`meter.ts`](../packages/kernel/src/meter.ts),
[`analysis-input.ts`](../packages/audio/src/core/dsp/analysis-input.ts),
[`analysis-messages.ts`](../packages/audio/src/analyze/core/analysis-messages.ts)
and [Audio analysis](../doc/src/content/docs/audio/api/analyze.mdx).

**Verification.** Kernel's `analyser-meter` suite; Audio's `analysis-input`,
`analysis-job`, `key`, `chroma-chords`, `mix-tasks`, `transcribe`,
`tempo-stream`, `live`, `microphone-element`, `recorder-lifecycle` and
`analysis-summary` suites; Bridge's `measures-signal` suite.

## DEC-226 — Every call to a Worker ends

**Date / status:** 2026-12-24, implemented for review.

**Decision.** A Worker of a package answers each request with its result or
with the reason why there is none, also when the answer cannot be made or
posted. A client rejects everything that waits when its Worker fails or an
answer cannot be read. `postAnswer` and `onWorkerFailure` in
`@webmusic/kernel/worker` hold the two halves, and the Workers of Audio and
Score use them. A client without a Worker keeps the same promises: a clip
stays edited, calls are answered in order, and `dispose()` rejects what is in
flight. Audio's `createAnalysisWorker` analyzes on the calling thread when the
caller's factory gives no Worker.

**Reason.** A result too large to copy leaves its caller waiting for ever, and
the same calls must not give other numbers with a Worker than without one.

**Alternatives considered.** A time limit cannot tell a long analysis from a
lost one.

**Consequences.** Score's `createAnalysisWorker` passes on the error of a
factory that throws, as its reference says.

**Owners.** [`worker.ts`](../packages/kernel/src/worker.ts),
[`worker-client.ts`](../packages/audio/src/analyze/headless/worker-client.ts)
and [Kernel worker](../doc/src/content/docs/kernel/api/worker.mdx).

**Verification.** Kernel's `worker-answers` suite and the `worker` suites of
Audio and Score.

## DEC-227 — The tuner listens through a window of its own

**Date / status:** 2026-12-24, implemented for review.

**Decision.** While `type="tuner"` is shown, the meter adds one `AnalyserNode`
behind the analyser it has, its own or a borrowed one. The window holds at
least 80 ms. Ordinary notes are read from its newest half and low notes from
all of it. The meter takes the node away again when the tuner is no longer
shown. `fft-size` has no effect on the tuner.

**Reason.** The meter's own window of 1024 samples holds too few periods of a
bass string to name the note.

**Alternatives considered.** A longer `fft-size` for the whole meter changes
every other display, and cannot be set on a borrowed analyser. Reading every
note from the long window answers an ordinary note later.

**Consequences.** There is one more node and one more output edge while a
tuner is shown. A host that drives `AudioMeterDisplay` itself offers the
window through `readLongWindow`. Without it the tuner reads what the analyser
holds. This refines DEC-164.

**Owners.** [`meter.ts`](../packages/audio/src/analyze/headless/meter.ts),
[`meter-display.ts`](../packages/audio/src/analyze/headless/meter-display.ts)
and [Audio
meter](../doc/src/content/docs/audio/headless/analyze/audio-meter.mdx).

**Verification.** Audio's `meter-display`, `meter-controller` and
`audio-meter-element` suites. Real instruments belong to the manual
acceptance.

## DEC-228 — The live beat is the level the last seconds support

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. The streaming tracker and the microphone tracker weigh every metrical level
   over the last 24 seconds of attacks. They change to another level only when
   it has been clearly better for at least three beats. Tempos near 115 BPM
   are preferred a little, and no tempo between `minBpm` and `maxBpm` is ruled
   out. While a band speeds up or slows down, the earlier attacks are compared
   as if they had been played at the present tempo, so the level stays.
2. Every note of a lone even line is a beat, at any tempo. Regular accents can
   group notes that come faster than about 200 a minute, and where every
   second note is much softer only the strong ones count. A pitched solo is
   followed by its articulation. Where even notes come back equally well after
   two and after three of them, the low notes decide; with drums, whose kick
   often comes only once in a bar, they do so only for a beat shorter than about
   a second.
3. An attack counts when it stands above the quiet moments of the last six
   seconds. Until enough speaks for music, no tempo is shown. The beat is lost
   after three periods without an attack, or after one more than the gaps that
   the music keeps leaving. Where little speaks for any level, the last
   confirmed one stays.
4. When the last eight seconds twice in a row repeat at a distance that does
   not fit the remembered beat, the earlier evidence is dropped.
5. A clip that follows the input relates it to a third, a half, one, two or
   three of its own beats and keeps that relation. The first deadline after a
   start, a seek or a long gap sets its speed at once. From then on, within 5%
   of the input's tempo, the speed changes by at most 2% for each beat, and
   further away by at most 8% for each beat and 24% at once. A jump of more
   than 10% that no relation explains waits until the next deadline confirms
   it.

**Reason.** A follower that judges each attack anew moves between the beat and
a third of it on quiet noise or small differences in level. Speech or another
song before the music spoils the reading for minutes. A clip that believes
every reading changes to a half or a third of its speed at once.

**Alternatives considered.** More rules for single patterns repeat the fault
with other music. A fixed tempo range excludes slow and fast pulses. Smoothing
the reported tempo delays real changes and keeps a wrong level.

**Consequences.** A groove below about 50 or above about 210 BPM can be
reported at a neighbouring level. A page that knows the range of its music
says it with `minBpm` and `maxBpm`. Very dense music needs about four seconds
before its first tempo. After a real change of tempo a clip reaches the new
speed over several beats. Some sounds without a beat, such as speech, a
tremolo or heavy rain, can still show a tempo. The offline detector chooses
its level by DEC-194.

**Owners.** [Streaming
tempo](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#streaming-tempo)
and [following live
beats](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#following-live-beats).

**Verification.** Audio tests cover generated grooves with human timing, tempo
ramps, metronomes with noise and accents, rooms without music, held chords,
sound before the music, songs without a pause, and a clip whose input jumps to
a half, a third and back. The recorded performance is played at several
speeds. Listening with real microphones belongs to the manual acceptance.

## DEC-229 — A microphone's delay is measured only on request and kept for its route, and a player follows a beat by its rate alone

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. `createMicrophoneTempoTracker` opens nothing and asks for no permission
   before `start()`. Starting never makes a sound.
2. `calibrate()` measures the whole path on request. After 120 ms of stable
   input it plays five quiet sweeps of 18 ms over about 3.1 seconds, looks for
   each return up to 500 ms later, and needs at least three within 3 ms of the
   median. No beat is reported meanwhile, and a fresh input timeline begins
   afterwards. Calls at the same time share one promise. When both one-way
   delays are fixed it rejects before any sound, and it gives up after eight
   seconds. A failed repeat keeps the last good result.
3. Only the round trip is measured. Its two sides are an estimate: a fixed
   side wins, then the output delay the browser reports, then the metadata of
   the capture. Without any of them all of it counts as input.
4. `autoRecalibrate` is off by default. It measures again after a change of
   the route, and after a suspension where a calibration was in force, never
   at the first start. Its failures go to `onCalibrationError`, while a
   requested measurement rejects.
5. `persistCalibration` is off by default. It keeps one versioned record for
   each route in the origin's `localStorage`, or in a storage the host gives,
   for 30 days unless `maxAgeSeconds` says otherwise. The record holds a tag
   of the route, times and numbers, but no device ID, no label and no sound.
   Devices the browser does not identify, custom outputs and streams from an
   audio graph need a `key` of the application. Storage that is missing,
   blocked or full never stops the tracker.
6. A route is the input, the output, their sample rates, the channels, the
   voice processing and the fixed delays. Another route withdraws the timing
   and drops the delay. A record saved for the new route comes into force
   without a sound and is marked `approximate`, because every start connects
   the input anew (DEC-230). `clearCalibration()` forgets it.
7. `syncToBeat(target)` of `AudioClipPlayer` and `AudioPlayer` changes the
   playback rate and nothing else. It follows the input through the relation
   and within the limits of DEC-228, and spreads an error of phase over four
   beats. It returns whether the rate changed. It does nothing below a
   confidence of 0.2, for a prediction that is over, without a stretch engine
   and a grid, and for a player that is borrowed or follows a Session, whose
   rate is not its own.

**Reason.** A beat heard through a microphone arrives late by the delay of the
input, and a click that should meet it leaves late by the delay of the output.
Browsers report these delays in part or not at all, and none knows the way
through the air. Measuring them takes a sound from the speakers, and keeping
the result takes storage. A page may do neither unless a person asked for it.

**Alternatives considered.** Measuring at the first start would sound without
a request. Adding up the delays the browser reports leaves out the way through
the air, and fails where a browser reports none. One record for the whole
origin would use the delay of one device for another. Seeking to the beat
would cut the sound at every correction.

**Consequences.** A host explains the sweeps before it offers the measurement.
One loop cannot tell the two one-way delays apart, so what depends on one side
alone stays an estimate. A player keeps its last rate when the tracker stops.

**Owners.** [Realtime
analyzer](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx)
for the measurement, the routes and the storage;
[AudioClipPlayer](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx)
for following a beat.

**Verification.** Audio's `microphone-tempo`, `calibration-store`,
`tempo-calibration`, `tempo-worklet` and `stretch-engine` suites. The delays
of real devices and how loud the sweeps are belong to the manual acceptance
(STATUS VERIFY-01).

## DEC-230 — A calibration belongs to one connection of the input

**Date / status:** 2026-12-24, implemented for review.

**Decision.**

1. After every suspension of its context the microphone tempo tracker connects
   the input by a new source node and goes on with the same run. The
   calibration in force stays in use, is marked `approximate` and goes to
   `onCalibration` once more with its former source. With `autoRecalibrate` it
   is measured again. A calibration restored from storage is always
   approximate, also within the run that measured it.
2. After a pause the tracker keeps tempo and grid, but gives no next beat and
   no confidence until an attack confirms the beat. Attacks count from the new
   connection on, the first 150 ms of it excepted, and none that is fainter
   than a tenth of the loudest one in the two seconds before the pause.
3. The pulse of a live input is given up if no attack confirms it by the third
   beat after the last one heard. A borrowed stream without a device keeps its
   pulse: the tracker hears a whole beat and goes by the strongest attack in
   it.

**Reason.** A source node keeps what it buffered while its context stood still
and stays late by that: some tens of milliseconds in Chromium, the whole pause
in WebKit. A new node starts with the present, but its delay can differ by
some milliseconds from the measured one. A performer plays on during the
pause, so the old phase can be up to half a beat wrong. A borrowed stream can
be a digital loop, which stands still with the context, or a player that goes
on, and nothing but its attacks tells which.

**Alternatives considered.** Keeping the old node is exact only for a digital
loop on one context, which the tracker cannot tell from other loops. Dropping
the calibration loses a value that is right within about ten milliseconds.
Moving the forecast by the wall clock alone predicts with confidence what
nobody has heard. Stepping back by whole beats to stay inside the forecast
keeps the tempo as well, but moves the bars.

**Consequences.** A page that needs exact timing offers a new measurement when
a result is approximate. A page schedules nothing from a snapshot without
`nextBeat`. The bars of a borrowed stream can be wrong after a pause of whole
beats or beyond the forecast, until new accents show them. A pause of less
than 40 ms, as a browser makes to change the speakers, leaves the pulse alone,
while confidence can sink for a beat. A gap of up to 20 ms or a short change
of the channel count, as browsers make when they connect a source, does not
restart the analysis.

**Owners.** [Streaming
tempo](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#suspended-audio).

**Verification.** Audio's `microphone-tempo` and `tempo-worklet` suites play
performers on through pauses of several lengths begun anywhere in the beat,
pauses in a row, a last beat that is told of only after the pause, faint
noises, a busy page, and a page that suspends and resumes in one go. Synthetic
inputs are run in Chromium, Firefox and WebKit. Real microphones belong to the
manual acceptance.

## DEC-231 — A processor that does not load rejects by name, never as a cancellation

**Date / status:** 2026-12-24, implemented for review.

**Decision.** Every worklet module that the packages load rejects with
Kernel's `ProcessorUnavailableError` (`kernel-processor-unavailable`) when it
does not load, with the browser's error as its `cause`. For a processor
carried as text the message names the Blob URL and the policy it needs.
`AbortError` is left to a cancellation: by the page, or of a calibration whose
audio route changed or whose context was suspended. A Web Audio Module that
does not load leaves its module unresolved.

**Reason.** Chromium and Firefox report a refused module as an `AbortError`,
and Chromium writes nothing to the console. A page that ignores cancellations
then shows a start that never happened.

**Alternatives considered.** Documenting the browser's names leaves every page
to tell a refusal from its own cancellation by the text of a message.

**Consequences.** Code that looks at the browser's error from
`prepareProcessor()` or `Sound.soundfont2()` reads `cause`.

**Owners.** [Kernel
processors](../doc/src/content/docs/kernel/api/processor.mdx) and [Kernel
modules](../doc/src/content/docs/kernel/api/module.mdx).

**Verification.** Kernel, Audio and Score tests load a module that is refused.
A page with a strict policy is run in Chromium, Firefox and WebKit.

## DEC-232 — Play's Headless classes, and the parts of Kernel's module entry, have an address by function

**Date / status:** 2026-12-25, implemented on the owner's request for review.
The owner asked that "the second layer, Headless" be well classified in the
documentation and in the npm import addresses. The names of the groups are the
implementer's and stand until the owner changes them.

**Problem.** `/play/headless` holds 58 values of Score and 39 of Audio in one
list: players beside effects, desks, MIDI devices and recorders. Kernel's
`/module` holds about 240 names, its parameters, modulation, ports and projects
among them. A reader could not tell from an address, from the inventory or from
the navigation what a class is for.

**Decision.**

1. An import address of a family reads package, capability, form, function.
   Play's Headless takes the function, because Play does several jobs. Analyze
   and View each do one, and keep one Headless address.
2. Score has `/play/headless/player`, `/instrument`, `/effect`, `/mixer`,
   `/modulation`, `/midi` and `/recorder`; Audio has `/player`, `/instrument`,
   `/effect`, `/mixer`, `/recorder` and `/buffer`. One word means the same job in
   both. A family has no empty group.
3. A name belongs to one group. `/play/headless` exports every group whole, so
   both addresses give the same class. `parameterGroupsOf`,
   `watchParameterGroups` and `ParameterGroup`, which Audio repeats from Kernel,
   stay on the shorter address alone.
4. Kernel organizes its entries by concern (DEC-174) and has four more: `/port`,
   `/parameter`, `/modulation` and `/project`. `/module` exports them whole
   beside what it keeps.
5. `doc/shared/page-groups.ts` is the one list of the groups. The navigation
   reads it, and `check:docs` compares it with the export maps, the shorter
   entry, the sections of each inventory and the Import section of each class's
   page.
6. The addresses of the documentation's pages stay as they are.

[DEC-235](#dec-235--every-section-of-the-documentation-has-one-shape-and-every-capability-is-listed-by-function)
lists Analyze and View by function in the documentation, and
[DEC-236](#dec-236--the-pages-of-stateless-functions-are-divided-by-function-and-explain-only-what-their-entry-exports)
divides the pages of their functions. Their import addresses stay as point 1 has
them, which the owner confirmed on 2026-12-27.

**Alternatives considered.** Merging the API into Headless would undo DEC-172:
a function that keeps nothing and an object that has to be released are used
differently. Groups in Analyze and View would add addresses and tell nothing
new. A Kernel `/offline` or `/headless` entry would name one function, or a
layer that Kernel does not have. Moving the documentation's pages under the
groups would break links and give nothing that the navigation does not. Taking
the shorter address away would break every host for a better name.

**Consequences.** Seventeen entries are new, and no entry and no name is gone.
A new Headless class of Play has to be given a group, or the check fails. The
source files stay where they are; a group is a file of exports under
`headless/groups/`, and no source of the packages imports from one. The longer
address says what a page uses. It is not a promise of a smaller bundle.

**Owners.** [Architecture](ARCHITECTURE.md#public-entries-and-build-contracts),
[package policy](../scripts/package-policy.mjs), the [groups'
check](../scripts/page-groups-policy.mjs), [How WebMusic is
built](../doc/src/content/docs/architecture.mdx).

**Verification.** The type checker finds the same names with the same
declarations in Kernel's root and `/module` and in both `/play/headless` entries
as before. Tests compare the built entries: each value of a group is the one the
shorter entry gives, as an ES module and as CommonJS. The architecture check
holds the groups free of the DOM, and `/port`, `/parameter` and `/modulation`
away from the project runtime.

## DEC-233 — Tone.js instruments enter through `Sound.tone`, and optional libraries have one page

**Date / status:** 2026-12-25, implemented on the owner's request for review.

**Problem.** The documentation said that a Tone.js instrument fits `Sound.from`.
It does not: `Sound.from` calls `triggerRelease(note, time)`, while a
monophonic Tone instrument takes the time first, so a note's name arrived as a
time and the note did not end. The libraries a host may install were each named
where they are used, and nowhere together.

**Decision.** `Sound.tone(instrumentOrFactory, {kind, gain, ready})` plays a
Tone.js instrument. The host says its `kind`, `monophonic`, `polyphonic` or
`sampler`, because each has calls of its own. A factory gets the player's
`AudioContext`, and the player disposes what it returns; an instrument passed
ready-made stays the host's. Score never imports Tone.js; it stays an
optional peer, whose range says which versions fit. `Sound.from` keeps its contract for any object with the simple
shape. Tone's Transport is not used: the Session keeps the time (DEC-068).

The documentation has one page of every optional library, with what it is for,
how it is chosen, what happens without it and its licence.

**Alternatives considered.** Reading the kind from the instrument depends on
fields that Tone does not document. Changing the call of `Sound.from` would
break adapters written for it. An entry of its own for Tone.js would hold one
function that imports nothing of it.

**Consequences.** Tone's `NoiseSynth` has no pitch and is refused. An instrument
whose DSP is a worklet has to give `ready`. An instrument of another context is
refused, which a page meets when it makes one before it has the player's.
Tone wraps a player's own `AudioContext` and finds the browser's plain
`AudioParam` there. Firefox's has no `cancelAndHoldAtTime`, so there the times
given to Tone lie a few microseconds apart. By rare chance two still meet, and
that note is lost with a reported error; the global prototype is left alone.
Tone's Transport cannot be made there either, because Firefox's `AudioListener`
has no params, so Tone throws for what needs it: a `Tremolo`, or a time in
beats. The worklet instruments and effects of Tone 14 are made in such a context
without an error, but their worklet node is not, so they stay silent.

**Owners.** [Sound](../doc/src/content/docs/score/headless/play/sound.mdx),
[Optional libraries](../doc/src/content/docs/optional-libraries.mdx).

**Verification.** Score's `sound-tone` suite drives the classes of Tone.js 15.
On 2026-12-26 the signal of ten instruments, of three players and of offline
renders was measured with 15.1.22 and 14.9.17 in Chromium, Firefox and
Playwright's WebKit. How it sounds belongs to the manual acceptance (N1–N4).

## DEC-234 — A sound is built of blocks, and each block is the browser's or Tone.js's

**Date / status:** 2026-12-27, implemented on the owner's request for review.
The owner asked whether Headless is divided by function as Tone.js is, gives the
low-level control that Tone.js gives, and lets one choose Tone.js or the native
implementation directly, and then for all that was missing. The names are the
implementer's and stand until the owner changes them.

**Problem.** DEC-232 gave players, instruments and effects an address by
function, and DEC-233 let a Tone.js instrument in. Under them was nothing: no
oscillator, noise, filter, signal arithmetic, channel or bus of its own. A
Tone.js effect needed hand-written connections, and its parameters reached
neither panels nor modulation. Which implementation did a job could be chosen
for an instrument alone.

**Decision.**

1. A **block** (`AudioBlock`) is a Headless class with an `AudioContext`, one
   native output, an input unless it is a source, and `ParamHandle`s. It needs
   no module context, Session or project. It borrows the context, and
   `dispose()` releases its nodes, parameters and connections.
2. Kernel's entries hold them by function: `/source`, `/signal`, `/filter`,
   `/dynamics` and `/channel`, with `AmplitudeEnvelope` in `/modulation`. `/block`
   holds the contract, `connectAudio()` and the providers.
3. A **provider** (`BlockProvider`) is an object of functions that make blocks.
   `nativeBlocks` is made of the browser's nodes and `toneBlocks(Tone)`, in
   `/tone`, of Tone.js. Both take the same options and give the same parameters
   with the same descriptors. The choice is made for each function by spreading
   one provider over another; an application's own object is a provider too.
4. A parameter of a Tone.js block is a `ParamHandle` over the `AudioParam` that
   Tone.js itself keeps at the public `input` of its `Param` and `Signal`. So
   panels, presets, automation and modulation work as for every other parameter.
5. Four effects belong to a provider, with the options of Kernel's recipes:
   delay, reverb, chorus and distortion. `effect()` and `block()` take every
   other node of Tone.js, with the members that are its parameters named. A
   member known by name has a range for a dial, as the audio thread takes nearly
   any number for it.
6. No package imports Tone.js or declares a new peer for it: the application
   hands its `Tone` over, and Kernel's types are structural.
7. `Sound.blocks(voice)` plays notes with blocks, one set for each note.

**Alternatives considered.** A global switch between Tone.js and native would
change every sound on a page and allow no mixture. Wrapping Tone.js alone would
make it necessary for the simplest oscillator. A new package would add a sixth
to a set the owner fixed at five. Putting the blocks into Score or Audio would
give one family what both use; the ledger's rule that Kernel holds only what a
family already repeats gives way here to the owner's request. Making blocks
modules would ask a developer for a module context to hear one oscillator.
DEC-233 rejected an entry for Tone.js because it would have held one function;
this one holds a provider.

**Consequences.** Seven entries are new; no name or entry is gone.

- `rolloff` means what it says with both providers. Tone.js calls three filters
  in a row -48, so its block uses four.
- Firefox's `AudioParam` has no `cancelAndHoldAtTime`. The `Tone.Context` that
  `toneBlocks` makes gives the parameters made in it a call that does nothing,
  which is all that Tone.js needs where it calls it; no prototype is changed. An
  instrument made in `contextOf(context)` has these parameters too.
- There is no comb filter. Chromium and WebKit add 128 samples to a delay in a
  loop, and Firefox does not, so one built of native nodes is out of tune.
- `Tremolo` and `BitCrusher` are in no provider: the first fails in Firefox, the
  second is a worklet that is silent in Tone.js 14.
- A block is not placed in a graph and not saved in a project. A module that
  holds blocks would need ports and saved options; nothing asks for one yet.
- The envelope of Tone.js falls in a curve and the native one in a line, Tone's
  noise is stereo and takes no seed, and its limiter has a knee. The reference
  page lists these differences.

**Owners.** [Build a sound](../doc/src/content/docs/kernel/blocks.mdx) and the
reference page of each entry, [Kernel ledger](design/KERNEL-LEDGER.md),
[package policy](../scripts/package-policy.mjs), which keeps Tone.js's adapter
out of the entries of the native blocks.

**Verification.** Kernel's `block` suite covers the native blocks; Score's
`sound-blocks` suite drives `toneBlocks` with the classes of Tone.js 15 and
compares every descriptor with the native block's. On 2026-12-27 each block of
both providers was rendered or played in Chromium, Firefox and Playwright's
WebKit, with Tone.js 15.1.22 and 14.9.17, and its level, pitch or timing
measured. How they sound belongs to the manual acceptance.

## DEC-235 — Every section of the documentation has one shape, and every capability is listed by function

**Date / status:** 2026-12-27, implemented on the owner's request for review.
The owner found that the six sections were each divided in another way, and that
Play's Headless classes were grouped while Analyze and View were not, and asked
for one fitting hierarchy throughout. The words for the functions of Analyze and
View are the implementer's and stand until the owner changes them.

**Problem.** Bridge listed guides between its entries, the UI Kit mixed object
families with guides and its API, Kernel had its entries in one list of 29 and its
classes in another order, and the families grouped one capability of three in one
form of two. Each page also carried an order of its own, so no file showed how a
list reads, and a new page could be out of place without a failure.

**Decision.**

1. Every section but Start has the same parts in one order: Guides, Components,
   Headless, Objects, API. Its name is its Overview. A part it has nothing for is
   left out.
2. Score and Audio divide Play, Analyze and View by function, in Components and in
   Headless. Play has Player, Instrument, Effect, Mixer, Modulation, MIDI,
   Recorder and Buffer; Analyze has Session, Level, Signal, Harmony and Rhythm;
   View has Viewer, Editor, Timeline and Live. One word has one meaning in both
   families and both forms, and belongs to one capability.
3. Kernel divides its classes and its entries by the same concerns: Time and
   playback, Effects and meters, Building blocks, Graphs, Processors, and Pages
   and platforms.
4. The navigation folds a capability or a concern and heads the pages below it
   with their function. Nothing is folded deeper than that.
5. A group without a page of its own lists the sections that explain its main
   classes, each under the section's own heading: Score's Modulation, MIDI and
   Recorder, Audio's Instrument, Buffer and Rhythm, and Kernel's Building blocks,
   divided into Sources, Signals, Filters, Envelopes, Dynamics and Channels. The
   inventory says where every other class is explained. `<score-rack-part>`, the
   one tag that another tag's page explains, has a row as well.
6. `doc/shared/page-groups.ts` holds the groups and the order of Components,
   Headless and Kernel's entries; `doc/src/site/navigation.ts` holds the sections,
   their parts, the guides and the pages of Bridge and the UI Kit. Pages have no
   order or label in their frontmatter. `check:docs` compares the list with the
   pages, the inventories and Find by task.
7. The addresses of the pages do not change, and no import address does.

**Alternatives considered.** Dividing only the Headless side would leave the tags
of the same function in another order. Folding each function would hide one or two
pages behind a third click. Moving pages under their functions would break links
and give nothing that the navigation does not. Addresses such as
`/view/headless/editor` would follow the same words, but DEC-232 keeps one address
for a capability that does one job, and that is the owner's to change.

**Consequences.** A new page of Components, of Headless or of a Kernel entry fails
`check:docs` until it has a group; any other page fails the navigation's test until
the navigation lists it. The page at
`/bridge/components/` is titled Run a component, because Components names a part.

**Owners.** [Site plan](docs/DOCS-SITE-PLAN.md), the [list of the
groups](../doc/shared/page-groups.ts), its
[check](../scripts/page-groups-policy.mjs).

**Verification.** `doc/test/navigation.test.ts` reads the site's own pages and
holds the shape of every section, the functions of both families and the concerns
of Kernel; `doc/test/breadcrumbs.test.ts` holds the way to a page of each kind.

## DEC-236 — The pages of stateless functions are divided by function, and explain only what their entry exports

**Date / status:** 2026-12-27, implemented on the owner's request for review.
After DEC-235 the owner asked which parts of the API pages to keep, and chose to
remove what they repeat, to group Score's and Audio's by function with the same
words, and to leave every import address as it is.

**Problem.** Between them, the pages of `/play`, `/analyze` and `/view` of Score
and Audio had 114 sections in the order in which they were written, so that
Components and Headless were divided by function and the third form was not. They
also explained classes and tags again: an engine, a view model, a follower or a
tag had a short second description there, next to the page that owns it. Their API
References listed classes and tags that the entry does not export, and left out
types that it does.

**Decision.**

1. The page of `/play`, `/analyze` and `/view` of each family divides its
   functions by the words of DEC-235, in the same order. A function is a `##`
   section. It says in a sentence what the functions there are for, links the
   Headless classes and the Components of the same function, and holds the
   subjects as `###` sections. A word that has no function in the entry is left
   out, and a word may stand here that has no class or tag: Audio reads harmony
   with functions only.
2. What concerns the whole entry stands before the functions (installation, the
   data they take) or after them (projections, drawing, result types), never
   between.
3. A page explains what its entry and the smaller entries on it export. A class,
   a tag and what they do has one explanation, on its own page, and is linked. A
   class without a page of its own keeps its section here, as DEC-235 lists it:
   Score's MIDI devices, clock and MPE and its `Sound` in a graph, and Audio's
   shared buffers, analysis jobs, readings and Worker, and its View's editing
   controller and waveform of a sequence.
4. The API Reference names every value and type its entry exports, and nothing
   else. Each smaller entry (`/drivers`, `/render`, `/transcribe`,
   `/worker-protocol`) has a table of its own on the same terms.
5. The roots, I/O and React keep their order: a root is divided by the model, I/O
   by what is read or written, and React by component.
6. No page address and no import address changes. A heading that other pages link
   keeps its text when its section stays. Where a section was removed because
   another page explains its subject, the links in the repository lead to that page.

**Alternatives considered.** Removing the API pages would leave the functions
without a reference, since a function that keeps nothing is no Headless class
(DEC-172). A page per function would give six words a page with one subject on
it, and break every link. Import addresses such as `/analyze/harmony` were put to
the owner, who kept the present ones.

**Consequences.** `check:docs` fails when a function stands in another order,
has nothing under it or does not link its classes and tags, when another section
stands between two functions, and when an API Reference and its entry differ. It
reads no meaning: whether a subject is under the fitting function, and whether a
class is explained twice, is read by a person.

**Owners.** [API page template](docs/API-PAGE-TEMPLATE.md), the [list of the
functions](../doc/shared/page-groups.ts), its
[check](../scripts/page-groups-policy.mjs).

**Verification.** `scripts/page-groups-policy.test.mjs` fails for each of these
faults; `check:docs` holds the six pages and their entries to the rule.
