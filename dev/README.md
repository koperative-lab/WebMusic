# Development documentation

This is the entry point for repository-wide guidance. Start with
[AGENTS.md](../AGENTS.md) for task execution. Read the documents relevant to
the task, then follow their links to source, public types and tests.

WebMusic is a toolkit for music software and installations, usable through
Components, Headless classes, and API + UI composition. Accepted design
describes the intended contracts; [STATUS.md](STATUS.md) describes this
checkout's delivery and verification gaps. Sharing guidance between branches
does not merge implementations or transfer old verification results. This
checkout contains the Kernel, UI Kit, Score, Audio and Bridge integration in
`main`. The recorded first release remains a three-package npm release;
source integration does not publish updated packages or verify registry delivery.

## Directory map

| Location | Responsibility |
|---|---|
| `dev/*.md` | Core product/architecture guidance, current status, development workflow and generated indexes |
| [design/](design/README.md) | Component contracts and Edit/Analyze/View/Play composition decisions |
| [docs/](docs/README.md) | Site information architecture, authoring rules and page templates |
| [release/](release/README.md) | Current release policy and manual publishing instructions |
| [plans/](plans/README.md) | Historical proposals, alternatives and implementation briefs |
| [audits/](audits/README.md) | Dated findings and verification evidence, grouped by review date |
| [log/](log/README.md) | Work sequences, integration records and reusable review briefs |
| [prototypes/](prototypes/README.md) | Exploratory mockups and their limitations |

The root keeps the project README and agent entry points. Package and platform
technical references remain beside their owning source; public usage references
remain in the documentation site. [DOCUMENTATION-MAP.md](DOCUMENTATION-MAP.md)
indexes all repository Markdown/MDX files, including historical material.

## Product, architecture and current work

| Question | Owner |
|---|---|
| Who uses the toolkit and what should it enable? | [PRODUCT.md](PRODUCT.md) |
| How should logic, interaction, visuals and resource use behave? | [DESIGN-PRINCIPLES.md](DESIGN-PRINCIPLES.md) |
| Which choices are accepted and why? | [DECISIONS.md](DECISIONS.md), found by topic through the generated [decision index](DECISION-INDEX.md) |
| What are the package, layer, time and ownership boundaries? | [ARCHITECTURE.md](ARCHITECTURE.md) |
| What is implemented, incomplete or unverified in this checkout? | [STATUS.md](STATUS.md) |
| How do I prepare, develop and verify a change? | [DEVELOPMENT.md](DEVELOPMENT.md) |

## Choose a task route

| Task | Read next |
|---|---|
| Choose agent skills or repeatable review procedures | [Project agent toolkit](../.agent/README.md); its rule map links back to the owners here |
| Add, combine or change a component | [Component design](design/COMPONENT-DESIGN.md), then the applicable [family contract](design/README.md) |
| Attach analysis or a view to playback | [Player binding](design/PLAYER-BINDING.md), Architecture and the owning source/reference |
| Implement nested modules, Rack routing or shared effect controls | [Modular composition](design/MODULAR-COMPOSITION.md), DEC-063 and the MOD work items in STATUS |
| Style a part, theme a component, skin a control, or continue the styling delivery | [Styling](design/STYLING.md), DEC-101 and STATUS STYLE-01; [Visual design](design/VISUAL-DESIGN.md) for the default theme |
| Write per-sample DSP as a module, or continue its delivery | [Processor modules](design/PROCESSOR-MODULES.md), DEC-073 and STATUS DSP-01 |
| Put parameters on controls, publish or bind them, or continue their delivery | [Parameters](design/PARAMETERS.md), DEC-100 and STATUS PARAM-01 |
| Work on what an app chooses, its page or its timing, on a component's face or bench, or on an editor's operations | [App layer](design/APP-LAYER.md), [Component layer](design/COMPONENT-LAYER.md), DEC-141 to DEC-148 and STATUS APPS-01; the two [dated plans](plans/README.md) hold the phases |
| Add document editing, local history or playback revision application | [Editing contracts](design/EDIT-COMPONENTS.md), DEC-053 and STATUS EDIT-01 |
| Audit algorithms, architecture and frontend behavior | [Score review workflow and Audio starting brief](log/2026-09-09-score-review-workflow.md), then current design and STATUS; record each phase's actual evidence |
| Write a public reference or demo | [Documentation authoring](docs/README.md), site plan, conventions and the template for that public surface |
| Locate an existing capability or public entry | [COMPONENTS.md](COMPONENTS.md), generated from catalogs, manifests and reference pages |
| Find a document and distinguish current guidance from history | [DOCUMENTATION-MAP.md](DOCUMENTATION-MAP.md), generated from repository files |
| Prepare a version or publish packages | [Release guides](release/README.md); version preparation, registry publication and deployment are distinct operations |
| Understand an earlier proposal or verification result | The relevant [plan](plans/README.md), [audit](audits/README.md) or [workflow log](log/README.md), using its recorded baseline |

## Documentation ownership and maintenance

- Current design documents own intent and tradeoffs. Source, exported types and
  configuration establish implemented behavior. Resolve a discrepancy through
  an implementation fix, a decision change or a gap in STATUS.
- Manifests, barrels and reviewed policies own entries, dependencies and
  versions. Script calls own check coverage. Public leaf pages explain actual
  members, defaults, units, errors and cleanup using the relevant page template.
- STATUS is the current work queue and stays short: a closed item's
  verification narrative moves to a dated audit or log record, as the
  [status history record](log/2026-11-12-status-history.md) did for earlier
  deliveries. Plans, audits and logs retain dated
  evidence; their counts and acceptance results describe their stated baseline.
  Their directory READMEs remain current navigation. Prototypes demonstrate an
  idea and do not establish implemented behavior.
- Put new guidance in the group above and link it from that group's README.
  Update AGENTS when a new task route is needed.
  Avoid another manually maintained API or complete file inventory.
- When moving a document, update inbound links, its relative outbound links,
  tooling messages and navigation. Preserve old paths and source-line citations
  inside explicitly historical bodies and raw evidence.
- Run `npm run docs:sync`, `npm run check:dev-docs`, `npm run check:docs` and
  `npm run check:format` after documentation changes. Follow DEVELOPMENT for
  final acceptance. Generated inventories are not hand-edited.

## References beside the implementation

| Area | Entry point |
|---|---|
| Symbolic music | [Score README](../packages/score/README.md) and [Score architecture](../packages/score/ARCHITECTURE.md) |
| Digital audio | [Audio README](../packages/audio/README.md) |
| Presentation | [UI README](../packages/ui/README.md) |
| Neutral infrastructure | [Platform ledger](../platform/README.md), [Kernel README](../platform/kernel/README.md) and [shared-clock design](../platform/shared-clock-injection.md) |
| Cross-domain coordination | [Bridge contracts](../bridges/README.md) and [Bridge README](../bridges/score-audio/README.md) |
| Public documentation and demos | [Doc README](../doc/README.md) and [site sources](../doc/src/content/docs/index.mdx) |
| Private applications and manual device acceptance | [Application boundary](ARCHITECTURE.md#packages-and-deployment-boundaries) and [private runner workflow](DEVELOPMENT.md#private-manual-acceptance-runner) |
| Historical release implementation | [Release pipeline archive](../scripts/release-pipeline/README.md) |
