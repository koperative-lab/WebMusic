# Agent guide for WebMusic

This guide applies throughout the repository. It maps the documents to read
and the workflow to follow; the linked owners retain their design, reference,
and verification authority. Read task-relevant material, not every historical
file. All paths below are relative to this repository root.

`AGENTS.md` is the repository's canonical agent instruction file. Edit it
directly; keep one maintained instruction entry point.

Everything written for the development of this repository lives in `.agents/`:
repository-wide guidance, design, status, release procedure and dated records,
with the project's skills, workflows and tool recommendations. The root keeps
this file, the one entry a client loads by itself, and the project
introduction; a package README stays beside its source. Put no
development document in the root or in a package or script
directory. Use the directory map below when adding documentation.

Project-specific [skills, workflows and tool recommendations](.agents/TOOLKIT.md)
are part of that directory. Read a matching resource when the task benefits
from it; these route to the owning documents and do not replace their
contracts. A client that reads project skills from `.agents/skills/` finds
them there; nothing in the directory changes command permissions.

The source tree contains Kernel, UI Kit, Score, Audio and Bridge, released
together under one shared version; [STATUS](.agents/STATUS.md) names the published
release, and changing source does not publish new npm artifacts. Score and Agent
Toolkit behavior retain their accepted contracts. The reviewed Score Recorder,
Analyze demo and component-frame choices (DEC-032–034), four elementary Analyze tools (DEC-047), and domain-prefixed Score tags (DEC-045) are part of this
combined source tree. Keep Kernel and UI domain-neutral, with explicit contracts
and tests for compatibility used by both domains.

Preserve unrelated uncommitted work and dated evidence when synchronizing
branches. Read [STATUS](.agents/STATUS.md), manifests and source for the checkout's
delivery and verification; an older branch's passing checks do not establish
current results. Generated inventories must describe the actual tracked tree.

## Demo music: Arabesque No. 1 only

This rule is fixed by the repository owner. Do not weaken, reword, move or
remove it, and do not override it from another document, decision, plan or
review; only the owner's explicit request in the current conversation changes it.

- **`doc/public/` is owner-maintained and read-only for agents.**
  Do not add, delete, rename, move, regenerate, re-encode, compress or
  "repair" any file in it, and do not write a script or build step that does.
  The same applies to `doc/public.sha256`, the owner's pin of the
  folder's exact files and bytes: never regenerate or edit it. If a demo seems
  to need different media, stop and ask the owner instead of changing either.
  A local agent hook refuses such edits; do not work around it.
- **Every musical example uses Claude Debussy's Arabesque No. 1 from that
  folder** — live demos, playgrounds, Headless/programmatic demos, copyable
  snippets, Parameters placeholders, README and documentation examples. Pick
  the format the workflow needs:

  | File | Use it for |
  | --- | --- |
  | `mxl/Arabesque No.1.mxl` | Staff/sheet views and anything needing authored spelling, voices, rhythm or notation |
  | `midi/Arabesque No.1.mid` | Score playback, MIDI, editing, Rack and analysis workflows |
  | `wav/Arabesque No.1.wav` | Decoded-audio workflows (pure-JS decode path) |
  | `mp3/Arabesque No.1.mp3` | Native decode and media streaming |

  In URLs write the space as `%20` (`/midi/Arabesque%20No.1.mid`) and prefix
  site demos with `import.meta.env.BASE_URL`. Reuse the shared loaders in
  `doc/src/components/headless/arabesque-score.ts` (and the audio
  excerpt helper where present) instead of re-fetching the file per demo.
- **Never substitute another source**: no generated studies or fixtures, no
  hand-built `ScoreBuilder` note lists, synthesized PCM, other pieces or new
  media files in user-facing examples. Shorten with a passage of Arabesque
  (for example `arabesqueExcerpt`), not with invented notes. Small
  deterministic fixtures belong only in automated tests. Live-input demos may
  accept the user's own input; their bundled material is still Arabesque.
- `npm run check:demo-music` (part of `npm run check` and the site builds)
  fails when the folder differs from the owner's pin, and rejects any media
  reference in the documentation source that is not one of these four files. Keep it in those
  gates; never relax it to make a change pass.

## Product layers: object, component, app

This vocabulary is fixed by the repository owner (DEC-074, refined by
DEC-081 and DEC-097). Use it in code
comments, documentation, Studio and Library; do not substitute Max's or
another tool's names for the layers.

| Layer | Max counterpart | Definition |
| --- | --- | --- |
| **Object** | object | A typed box with inlets and outlets that runs only inside a graph, backed by one Kernel module from a project plugin. |
| **Component** | patch, or a hosted plugin | Self-contained, portable code with its own interface. A developer copies it into a web project, installs the WebMusic packages, and it runs alone on a page. It is authored in code (the packages' own Components, the official components) or as a graph of objects in Studio. |
| **App** | — | Music software a user designs as a web page (DEC-092): boxes that lay out text, images and the components chosen in the Library, official or from the community. Its components are one project sharing one Session; what each follows or hears is chosen, not cabled. |

- A layer is the contract a thing meets, not its origin or size. The test
  between an object and a component is whether it is useful alone on a page:
  interface objects such as `slider` and `dial` are objects.
- The packages hold no objects (DEC-097). They ship Components, Headless
  classes and API with UI Kit presenters; a member belongs in a package only
  if a developer writing code, with no graph editor, has a use for it. What a
  graph places is a module: a Headless class with typed ports, or an API
  function given ports, saved in a project as a module type with structured
  options. Object names, typed argument text, palette order and help are
  Studio's. Do not add an entry, export, plugin identifier, saved setting or
  reference page that presents a package member as an object; read
  [Package forms](.agents/design/PACKAGE-FORMS.md) before adding anything a graph
  places. The five packages follow this rule (STATUS FORM-01 records what
  remains outside them); `GraphModule`, `functionModule` and `modulePlugin`
  in Kernel are the pattern to copy.
- Only components run in an app: its page also holds boxes, text and images,
  which play nothing (DEC-092). A graph-authored component is made of objects
  and other components; a code-authored component of public package entries.
  An object behaves the same in every component; a component behaves the same
  pasted into a project, placed in a graph or placed in an app.
- Any component can be placed in a graph, where it is a box with ports.
  `keys`, `scope`, `meter`, `spectrum` and `roll` are official components in
  a graph, not another kind of object; a `buffer` holds data and its
  waveform is `<audio-clip>`, a separate component. The
  [component manifest](.agents/design/DEVELOPER-TOOLS.md#component-manifest) that
  places them, and the split `buffer`, are implemented in Bridge
  `/component`; the Library's project-based apps are not (STATUS LAYER-01),
  so do not describe them as delivered.
- A component depends only on public package entries: never on Studio, private
  source or a hosted service. Its resources are declared. Anything that would
  break this is not a component.
- Old names are retired in current writing: write *Component* (never *Web
  Component*) for the packages' tags, *component* (never *patch*) for a graph
  of objects in Studio, and *Headless class* or *Headless instance* (never
  *Headless object* or *Headless component*). *Custom element* names the
  browser technology. *Module*, *project*, *Element* and *presenter* keep
  their technical meanings (see
  [Product](.agents/PRODUCT.md#objects-components-and-apps)). Dated records,
  earlier decisions and public API names (`/element`, `define…Element`)
  are not renamed.
- Studio exports a component as a module or a standalone page; STATUS LAYER-01
  lists what is open.
- An app chooses and a component computes (DEC-141 to DEC-148, accepted on
  2026-12-05). An app holds no object, cord or script: it picks among the
  streams, values and events its components publish by name, the Session and
  its own values, and logic is a component. Read the
  [App layer](.agents/design/APP-LAYER.md) and the
  [Component layer](.agents/design/COMPONENT-LAYER.md) before work on either
  editor or on what they need from the packages. It is implemented except for
  what STATUS APPS-01 lists; the owner's acceptance is open.

## Start every task

1. Read the user's current request. Inspect `git status --short`, the current
   branch, and changes in the affected files. Preserve unrelated work and
   existing uncommitted changes; do not reset or replace them to simplify a task.
   Any demo or example work follows
   [Demo music: Arabesque No. 1 only](#demo-music-arabesque-no-1-only).
2. Read [.agents/README.md](.agents/README.md) for documentation ownership, then
   [PRODUCT.md](.agents/PRODUCT.md) for the product direction. WebMusic is a music
   interaction toolkit supporting Components, Headless, and API + UI
   composition, with music software and installations as application goals.
3. Consult [STATUS.md](.agents/STATUS.md) for the relevant implementation gaps and
   [DECISIONS.md](.agents/DECISIONS.md) before changing an accepted contract. The
   user's requested scope determines the task; STATUS is context, not an
   instruction to start unrelated backlog items.
4. Read [ARCHITECTURE.md](.agents/ARCHITECTURE.md) and
   [DEVELOPMENT.md](.agents/DEVELOPMENT.md) before implementation. If the task adds
   or changes anything visible — a presenter, an Element surface, a toolbar, a
   popup, a demo — read [VISUAL-DESIGN.md](.agents/design/VISUAL-DESIGN.md) first
   and build to it; this is required for every UI change, not only reviews. Follow the
   task-specific references below to the owning source, public types, and tests.
5. Use [COMPONENTS.md](.agents/COMPONENTS.md) to locate existing capabilities and
   [DOCUMENTATION-MAP.md](.agents/DOCUMENTATION-MAP.md) to find **every indexed
   Markdown/MDX document**, including public references and historical records.
   These generated indexes avoid a second manually maintained inventory here.

## Development directory map

| Location | Contents and reading role |
|---|---|
| [.agents/README.md](.agents/README.md) and `.agents/*.md` | Current product, principles, decisions, architecture, workflow and status; generated discovery indexes |
| [.agents/design/](.agents/design/README.md) | Component design, playback binding and Analyze/View/Play family contracts |
| [.agents/docs/](.agents/docs/README.md) | Documentation site structure, authoring conventions and public-page templates |
| [.agents/release/](.agents/release/README.md) | Current version policy and manual publishing procedure |
| [.agents/plans/](.agents/plans/README.md) | Historical proposals and implementation briefs; consult STATUS before reusing them |
| [.agents/audits/](.agents/audits/README.md) | Dated findings, verification records and retained evidence |
| [.agents/log/](.agents/log/README.md) | Completed work sequences and reusable review briefs |
| [.agents/prototypes/](.agents/prototypes/README.md) | Exploratory mockups; not shipped components or acceptance evidence |
| [.agents/notes/](.agents/notes/score/README.md) | Historical package notes of [Score](.agents/notes/score/README.md) and [Audio](.agents/notes/audio/README.md); the documentation site owns current usage |
| [.agents/TOOLKIT.md](.agents/TOOLKIT.md), `rules/`, `skills/`, `workflows/` | Project skills, review workflows, the rule-owner map and tool recommendations |

## Documentation ownership map

| Need | Read | Use it for |
|---|---|---|
| Project introduction | [README.md](README.md) | Package orientation and getting started |
| Documentation entry point | [.agents/README.md](.agents/README.md) | Reading routes and SSOT boundaries |
| Agent tools and repeatable procedures | [.agents/TOOLKIT.md](.agents/TOOLKIT.md) | Project skills, workflow entry points and prioritized tool recommendations |
| Product scope | [PRODUCT.md](.agents/PRODUCT.md) | Users, scenarios, integration choices, resource reuse, long-term goals |
| Logic, interaction, and visual philosophy | [DESIGN-PRINCIPLES.md](.agents/DESIGN-PRINCIPLES.md) | State/time authority, feedback, accessibility, styling and resource principles |
| Visual language (required for all UI) | [VISUAL-DESIGN.md](.agents/design/VISUAL-DESIGN.md) | Monochrome square palette and geometry, icon toolbars, in-component adjustment cards, hidden scrollbars, no in-canvas prose, demo Parameters, acceptance checklist |
| Styling by authors: contracts, tokens, rules and skins | [STYLING.md](.agents/design/STYLING.md) | DEC-101's style contract for every part, rules by part and state, skins for controls, declared style assets and the development sequence; STATUS STYLE-01 owns delivery |
| Accepted choices | [DECISIONS.md](.agents/DECISIONS.md), by topic in the generated [decision index](.agents/DECISION-INDEX.md) | Decisions, reasons, consequences and the next-decision format; the index names each entry's owner and the later decisions that cite it |
| Technical architecture | [ARCHITECTURE.md](.agents/ARCHITECTURE.md) | Package/capability boundaries, layers, timing, ownership and executable policy |
| Component design | [COMPONENT-DESIGN.md](.agents/design/COMPONENT-DESIGN.md) | Design questions, copyable design template and acceptance scenarios |
| Analyze/View attachment to Play | [PLAYER-BINDING.md](.agents/design/PLAYER-BINDING.md) | Accepted data/state/time binding direction, target companion syntax, open contract choices and acceptance scenarios; STATUS owns delivery gaps |
| Modular players, Racks, effects and Session composition | [MODULAR-COMPOSITION.md](.agents/design/MODULAR-COMPOSITION.md) | DEC-063's opt-in contract, ownership/default-routing rules, compatibility and acceptance; consult STATUS for delivery evidence and later stages |
| Authored DSP processors and their delivery steps | [PROCESSOR-MODULES.md](.agents/design/PROCESSOR-MODULES.md) | DEC-073's processor definition, preparation and worklet-kit contract, and the development sequence; STATUS DSP-01 owns delivery |
| What a graph places, and the form it takes in the packages | [PACKAGE-FORMS.md](.agents/design/PACKAGE-FORMS.md) | DEC-097's three forms, the test for a package member, modules as Headless classes and API, structured project options and what stays Studio's; STATUS FORM-01 owns delivery |
| Parameters on controls, published, bound or driven by authored code | [PARAMETERS.md](.agents/design/PARAMETERS.md) | DEC-100's one parameter surface, parameter inlets and controls, published parameters, bindings, authored code and the development sequence; STATUS PARAM-01 owns delivery |
| Timed events on tracks, and what belongs in an editor | [SEQUENCES.md](.agents/design/SEQUENCES.md) | DEC-095's sequence data, document, player and `seq` object; the packages ship no editor; STATUS SEQ-01 owns delivery |
| What an app chooses, shows and keeps time with | [APP-LAYER.md](.agents/design/APP-LAYER.md) | DEC-141 to DEC-146's endpoints and choices, the page that shows, acts and changes scene, `mountApp`, gesture time and judging, analyzer outputs, the arrangement and an app's document, with each package's additions; accepted targets, and STATUS APPS-01 owns delivery |
| What a component publishes, how it is tried, and an editor's operations | [COMPONENT-LAYER.md](.agents/design/COMPONENT-LAYER.md) | DEC-147 and DEC-148's four parts, the named face, the bench, what each editor owns and the rules for operations; STATUS APPS-01 owns delivery |
| Analyze component boundaries | [ANALYZE-COMPONENTS.md](.agents/design/ANALYZE-COMPONENTS.md) | Live analysis surfaces, retained roles and API/Headless report ownership |
| View component families | [VIEW-COMPONENTS.md](.agents/design/VIEW-COMPONENTS.md), [Audio View](.agents/design/AUDIO-VIEW-COMPONENTS.md) | Type-selected representations, independent views and notation boundaries |
| Play component boundaries | [Score Play](.agents/design/PLAY-COMPONENTS.md), [Audio Play](.agents/design/AUDIO-PLAY-COMPONENTS.md) | Domain-specific playback/input/control roles, shared transport and lifecycle ownership |
| Component and export discovery | [COMPONENTS.md](.agents/COMPONENTS.md) | Generated links to contracts, composition, catalogs and source |
| All repository documentation | [DOCUMENTATION-MAP.md](.agents/DOCUMENTATION-MAP.md) | Generated file inventory and current/historical reading roles |
| Current delivery and verification gaps | [STATUS.md](.agents/STATUS.md) | The single current work queue |
| Contributor workflow | [DEVELOPMENT.md](.agents/DEVELOPMENT.md) | Setup, commands, final acceptance, CI and build troubleshooting |
| Documentation information architecture | [DOCS-SITE-PLAN.md](.agents/docs/DOCS-SITE-PLAN.md) | Routes, page ownership, navigation and demo responsibilities |
| Documentation checks | [DOCS-CONVENTIONS.md](.agents/docs/DOCS-CONVENTIONS.md) | Authoring rules, actual gate coverage and manual acceptance boundaries |
| Component reference | [COMPONENT-PAGE-TEMPLATE.md](.agents/docs/COMPONENT-PAGE-TEMPLATE.md) | Tag/workflow page, live demo, attributes/properties/events and styling |
| Headless reference | [HEADLESS-PAGE-TEMPLATE.md](.agents/docs/HEADLESS-PAGE-TEMPLATE.md) | Import, options, commands, state, events, lifecycle and Related links |
| UI presenter reference | [UIKIT-PAGE-TEMPLATE.md](.agents/docs/UIKIT-PAGE-TEMPLATE.md) | Binding, handle, interaction, styling and composition contracts |
| Package/API reference | [API-PAGE-TEMPLATE.md](.agents/docs/API-PAGE-TEMPLATE.md) | Entry maps, examples, complete API ownership and dependencies |
| Publishing procedure | [PUBLISHING.md](.agents/release/PUBLISHING.md) | Manual release preparation, external verification and publication |
| Version and release policy | [RELEASING.md](.agents/release/RELEASING.md) | Shared version preparation, active CI and the link to archived release machinery |

## Find the implementation and its reference

Public documentation source lives under
[doc/src/content/docs/](doc/src/content/docs/).
Use each family page and its `element/` and `headless/` inventories to find the
owning leaf page; do not copy a complete member table into another document.

| Work area | Source | Technical and public references |
|---|---|---|
| Symbolic music: models, I/O, play, analysis, views, React | [packages/score/src/](packages/score/src/) | [Score README](packages/score/README.md), [Score architecture](packages/score/ARCHITECTURE.md), [Score docs](doc/src/content/docs/score/index.mdx) |
| Digital audio: clips, decode, play, capture, analysis, views, React | [packages/audio/src/](packages/audio/src/) | [Audio README](packages/audio/README.md), [Audio docs](doc/src/content/docs/audio/index.mdx) |
| Domain-neutral presenters and styles | [packages/ui/src/](packages/ui/src/) | [UI README](packages/ui/README.md), [generated presenter references](.agents/COMPONENTS.md) |
| Domain-neutral primitives and transport contracts | [packages/kernel/src/](packages/kernel/src/) | [Kernel ledger](.agents/design/KERNEL-LEDGER.md), [Kernel README](packages/kernel/README.md), [Kernel API](doc/src/content/docs/kernel/api/index.mdx) |
| Score/Audio coordination and conversion | [packages/bridge/src/](packages/bridge/src/) | [Bridge contracts](.agents/design/BRIDGE-CONTRACTS.md), [Bridge README](packages/bridge/README.md), [generated Bridge API reference](.agents/COMPONENTS.md) |
| Session-clock design or scheduling changes | Kernel, domain engines and Bridge | [Shared-clock design](.agents/design/SHARED-CLOCK-INJECTION.md), [Architecture](.agents/ARCHITECTURE.md) and current STATUS |
| Player bindings, readouts, analysis followers and views | Domain Play/Analyze/View and neutral UI presenters | [Player binding design](.agents/design/PLAYER-BINDING.md), DEC-011, current STATUS and the owning public leaf pages |
| Document editing, history and playback revisions | Domain Core, View editors and surfaces, and Play bindings | [Editing contracts](.agents/design/EDIT-COMPONENTS.md), DEC-053, DEC-055 and STATUS EDIT-01; distinguish accepted target contracts from delivered APIs |
| Audio Analyze performance surfaces and static reports | [Audio Analyze source](packages/audio/src/analyze/) | [Audio Analyze design](.agents/design/AUDIO-ANALYZE-COMPONENTS.md), [Audio Analyze API](doc/src/content/docs/audio/api/analyze.mdx) and owning Element pages |
| Any new or changed visible UI | The owning presenter, renderer or Element | [Visual design](.agents/design/VISUAL-DESIGN.md) before coding, then the [frontend workflow](.agents/workflows/frontend-review.md) for rendered acceptance |
| Documentation site and demos | [doc/src/](doc/src/), [shared catalogs](doc/shared/) | [Doc README](doc/README.md), Site Plan, Conventions and the applicable page template |
| Manual device acceptance | `WebMusic-studio/apps/test/src/` in the private repository | [Private runner workflow](.agents/DEVELOPMENT.md#private-manual-acceptance-runner), the runner's private README, the current device acceptance audit and STATUS VERIFY-01; manual checks live in the private runner, not in the documentation site, and their results never enter Git |
| A systematic Score or Audio review | Owning domain, UI presenters and demos | [Score review workflow and Audio starting brief](.agents/log/2026-09-09-score-review-workflow.md); use current design and STATUS to scope algorithm/architecture work before frontend acceptance |

Tests normally live in each owning workspace's `test/` directory; the root
`test/` holds the helpers they share and `test/music/`, the openly licensed
music of many styles they read in every supported format. Read the
workspace's manifest for its commands. `doc/shared/` is shared site code,
not a package workspace. Package outputs and documentation demos resolve through
public workspace entries; inspect the actual export map before using a path.

`doc/` is the public repository's only application. Website, Library, Studio
and Test belong to the separate closed-source `WebMusic-studio` repository
(DEC-072). Keep their source, workspaces and application checks there; do not
import private application source into the public tree.

## Architecture rules to preserve

These are reminders of the owning Architecture and design documents, not an
alternative specification:

- Keep Score and Audio independent. Reusable library logic requiring both
  belongs in Bridge. Kernel remains domain-neutral; UI uses structural bindings
  without importing domain or Kernel types.
- Keep Core/API/Headless free of UI DOM, canvas, SVG and visual implementation.
  Headless may own nonvisual resources such as Web Audio. Renderers, browser
  drivers, Elements and framework adapters have their own entry contracts.
- Follow the capability dependency rules. An Element composes domain behavior
  with presenters; custom UI can reuse the same behavior without creating a
  second musical state model.
- For playback-connected Analyze/View work, read the player binding design.
  Companions borrow data, state and time; preserve standalone data use and avoid
  another player or clock. Use the shared nonvisual source contract in Score
  core when this checkout exports it; DOM selectors are browser adapters. New
  seek commands name their stable position axis, and group commands report their
  committed, superseded or failed outcome. Target examples are not current API
  references; verify implemented members and STATUS before using them in demos.
- Treat one authoritative timeline per coordinated session as the accepted
  direction. Read the clock design and STATUS for the implementation boundary.
  Sharing an AudioContext does not establish shared transport state. Specify
  units, offsets, scheduling invalidation and re-arming when changing time.
- Declare who creates, borrows and releases every context, player, synth, route,
  worker, stream and subscription. Review cancellation, late async results,
  replacement failure, callback reentrancy and repeated cleanup.
- Use public styling tokens, parts and named handles. Keep private presenter
  selectors private. Preserve keyboard, focus and state feedback when replacing
  visuals; documentation demo chrome is not required application UI.
- Every visible UI follows [Visual design](.agents/design/VISUAL-DESIGN.md):
  neutral monochrome tokens, square one-height controls, icon-only toolbars,
  adjustment cards inside the component over a scrim, no visible scrollbars,
  no explanatory text in the component; Component demos show the default
  composition without Parameters, Headless demos show the instance with its
  defaults and no Parameters either, and a UI Kit family shows all its
  objects with their defaults in one canvas, also without Parameters
  (DEC-110). It is the default theme (DEC-101): it governs what the
  packages, the documentation site and an editor draw themselves, not a style
  an author gives a component through [Styling](.agents/design/STYLING.md). A
  part a presenter or Element paints is declared in its style contract.

## Implement a change

1. Locate an existing capability before adding a new one. For visible UI,
   start from [Visual design](.agents/design/VISUAL-DESIGN.md) and reuse an existing
   presenter or pattern before styling anything new. For a new component
   or substantial contract change, use the component design template and record
   shared decisions in DECISIONS. Small fixes should stay scoped to their actual
   behavior and owning reference.
2. Read the implementation, exported types/barrel, relevant tests and public
   reference together. Source/types/configuration establish what is implemented;
   accepted design establishes intent. Resolve a discrepancy explicitly through
   a fix, a decision change, or a recorded gap in STATUS.
3. Review every affected policy and build surface. Architecture's executable
   policy table points to [package policy](scripts/package-policy.mjs),
   composition policies in [scripts/](scripts/),
   [architecture checks](scripts/check-architecture.mjs), manifests and build
   mappings. Do not change only one allowlist to make a new entry pass.
4. Update the owning reference with real members, defaults, units, failures and
   cleanup. Apply its page template. Keep demo behavior, parameter catalogs and
   actual composition consistent; do not invent an API or a proposed generator
   to fill a documentation section.
5. Write maintained documentation in English, preserving API identifiers and
   historical evidence. Use repository-relative file links here and site routes
   in published pages, following Conventions. Place new guidance in the mapped
   `.agents/` group and link it from that group's README; update this task map when
   it introduces a new reading route. Preserve dated bodies and fix current
   navigation when moving files. Regenerate inventories with `npm run docs:sync`
   after adding/moving documents or changing catalog inputs.
6. Verify the change and report actual results. Update STATUS for remaining
   work; keep dated evidence separate from current instructions.

## Develop and verify

[package.json](package.json) owns command definitions;
[DEVELOPMENT.md](.agents/DEVELOPMENT.md) owns the full workflow. Use its declared
Node range and the committed lockfile. On a fresh checkout, run `npm ci`, then
`npm run build:packages`. `npm run dev` reuses the running site, or builds
packages and starts it when absent. Use `npm run dev:restart` to explicitly stop,
rebuild and restart; `npm run docs:dev` reuses or starts with existing output.

- During implementation, run the relevant workspace tests/typecheck and focused
  architecture/documentation checks. Add regression coverage that exercises the
  changed contract rather than merely mirroring its implementation.
- For documentation edits, use `npm run docs:sync`, `npm run check:dev-docs`,
  `npm run check:docs`, and `npm run check:format`. Site snippets are checked by
  `npm run check:doc-snippets` against built declarations; rebuild packages when
  their source changes. Conventions explains the scanner's limits.
- Before handing off a completed change, run `npm run check` as required by
  DEVELOPMENT. Run `npm run docs:build` for documentation-site changes. For
  packaging/release work, follow the additional checks in PUBLISHING.
- Coordinate processes in a shared checkout: package builds clean `dist/`;
  consumers must not read it during a rebuild. Snippet checks isolate their
  temporary caches, but still require stable built declarations.
- Name no directory of your machine in a tracked file. Logs, evidence and
  examples write `<local-worktree>`, `<local-home>` or `<local-tmp>` in place
  of a checkout, a home or a temporary directory. `npm run check:format`
  rejects a file that names one, and packing rejects built output that does.
- Report commands, outcomes and material unverified behavior. A green static
  check does not establish audible timing, complete API semantics, browser/device
  interaction or accessibility. Local versions and tags do not prove external
  publication or deployment.

## Deliver every version through its gates

[DEVELOPMENT](.agents/DEVELOPMENT.md#version-workflow) and
[PUBLISHING](.agents/release/PUBLISHING.md#release-gates) own the details; these
rules apply to every version an agent develops:

- **Set up all three layers yourself.** Unit or regression tests that fail
  without the change; their run in CI through `npm run check`; and manual
  checks in the [private acceptance runner](.agents/DEVELOPMENT.md#private-manual-acceptance-runner) for anything audible,
  visible, device-dependent or assistive — English entries in
  `WebMusic-studio/apps/test/src/checks.ts`, each with its Chinese reading in
  `checks.zh.ts` beside it and a live canvas of the packages' own
  components. Mount the changed checks in a browser yourself before handing off.
- **Hand off** the commit, the commands run and their results, and the manual
  checks the owner should run on that commit.
- **Manual acceptance is a conversation, not an artifact.** The owner tests in
  the runner and sends back what fails; fix it as a new round and hand off the
  new commit. Repeat until the owner says the build is accepted. Commit no
  manual results and ask for no report file.
- **Merge or release only through the gates, in order:** CI green on the exact
  commit, the local automated gate on that commit, then the owner's statement
  in the conversation that manual acceptance is complete. Merge into an
  integration branch or publish, tag or deploy only after all three, and only
  on the owner's explicit instruction.

## Keep current guidance separate from history

[Plans](.agents/plans/README.md), [audits](.agents/audits/README.md),
[workflow logs](.agents/log/README.md) and [prototypes](.agents/prototypes/README.md)
have separate reading roles. Their README files are maintained navigation;
dated bodies and raw evidence retain their original baseline. The
[Score notes index](.agents/notes/score/README.md),
[Audio notes index](.agents/notes/audio/README.md), and
[release-pipeline archive](.agents/release/pipeline-archive/README.md) explain how to
read their older material. Use these for context and recorded outcomes, not as
another current implementation plan.

Do not copy release states, component counts, old test totals, or backlog lists
into this guide. Update the owning document and regenerate the indexes. Keep
AGENTS.md focused on onboarding, task routing and execution.
