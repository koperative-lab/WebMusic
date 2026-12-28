# Documentation site information architecture

This document owns the documentation site's structure and page responsibilities:
URLs, navigation, redirects, orientation pages, and the boundary between page
kinds. The application lives in `doc/`, the public repository's only application
under DEC-072. The project Website, Library, Studio and manual acceptance runner
are maintained separately in the closed-source `WebMusic-studio` repository.

[PRODUCT.md](../PRODUCT.md) owns product identity and supported ways of using
WebMusic. [DESIGN-PRINCIPLES.md](../DESIGN-PRINCIPLES.md),
[COMPONENT-DESIGN.md](../design/COMPONENT-DESIGN.md), and [DECISIONS.md](../DECISIONS.md) own
component design guidance and accepted decisions. This site plan routes readers
to those ideas; it does not define another product or architecture model.

| Document | Responsibility |
|---|---|
| [COMPONENT-PAGE-TEMPLATE.md](COMPONENT-PAGE-TEMPLATE.md) | Element/workflow page contents, including attached or declarative companion tags |
| [HEADLESS-PAGE-TEMPLATE.md](HEADLESS-PAGE-TEMPLATE.md) | Domain object contents: construction, commands, state, events, and ownership |
| [UIKIT-PAGE-TEMPLATE.md](UIKIT-PAGE-TEMPLATE.md) | Family page contents: the canvas, then each object's binding, state, options, handle and style contract |
| [API-PAGE-TEMPLATE.md](API-PAGE-TEMPLATE.md) | Public entry reference, export ownership, and local entry navigation |
| [DOCS-CONVENTIONS.md](DOCS-CONVENTIONS.md) | Authoring practices and exact automated/manual verification boundaries |
| [STATUS.md](../STATUS.md) | Current progress, gaps, and next work |
| [DOCUMENTATION-MAP.md](../DOCUMENTATION-MAP.md) | Repository documentation routing |
| [COMPONENTS.md](../COMPONENTS.md) | Component inventory derived from source |

Each fact has an owning source. Leaf templates refine page contents without
redefining site ownership. If rules conflict, resolve their scope against the
owning design/IA decision and update affected references together. A check's
implementation is evidence of enforcement, not permission to invent a different
page contract. Unimplemented authoring requirements are recorded in STATUS, not
misrepresented as completed facilities.

## Reader paths and top-level sections

The site serves a music interaction component package. Readers can use
Components, drive Headless classes, or compose API + UI according to PRODUCT.
Examples should make those entry points and their ownership boundaries visible.
Longer-term DAW or music installation compositions are direction, not evidence
that the repository already ships a finished application.

Section order, one top-bar tab each: **Start (Introduction, Quick Start,
Architecture, Find by task, Optional libraries) · Agent Toolkit · Score · Audio · Bridge · UI Kit · Kernel**. Score and Audio organize the domain material; Bridge joins the two;
UI Kit provides presentation; Kernel exposes shared platform contracts.

Every section has one shape (DEC-235). Its name is its Overview, and its parts
stand in one order: **Guides, Components, Headless, Objects, API**. A section
leaves out a part it has nothing for, and adds none of its own. Start is a flat
list of orientation pages.

| Section | Guides | Components | Headless | Objects | API |
|---|---|---|---|---|---|
| Agent Toolkit | Context, skill, application instructions | — | — | — | — |
| Score, Audio | — | By capability and function | By capability and function | — | Root, then one page per capability, I/O and React |
| Bridge | Composition, modules, running a component | — | Its Session factory and what stands on the root | — | Root, then one page per entry |
| UI Kit | Theming, Styling | — | — | One page per object family | One page |
| Kernel | Building a sound, writing a processor | — | By concern | — | Root, then the entries by concern |

A part divides by the same rule wherever it is large enough to need it:

| Level | What it is | In the navigation |
|---|---|---|
| Section | A package, or the site's own pages | A group whose name is its Overview |
| Part | Guides, Components, Headless, Objects or API | Open; its name leads to its inventory where it has one |
| Capability or concern | Play, Analyze and View of a family; a concern of Kernel | Closed until it holds the current page |
| Function | What a class or a tag of a capability does | A caption over its pages, which nothing folds |
| Page | One tag, class, entry or guide | A link named by the page's title |

Capabilities are ordered **Play, Analyze, View**. The functions are the same
words in both families, in Components, in Headless and as the sections of the
API pages (DEC-236), and each word stands under one capability:

| Capability | Functions, in order |
|---|---|
| Play | Player, Instrument, Effect, Mixer, Modulation, MIDI, Recorder, Buffer |
| Analyze | Session, Level, Signal, Harmony, Rhythm |
| View | Viewer, Editor, Timeline, Live |

Kernel's concerns, for its classes and its entries alike, are Time and playback,
Effects and meters, Building blocks, Graphs, Processors, and Pages and platforms.
A group with nothing in it is left out. Published subpaths, rather than an
aspirational list, determine which forms actually exist.

## Site tree and page ownership

`doc/shared/page-groups.ts` is the one list of the groups of Components, Headless
and Kernel's entries, in reading order; `src/site/navigation.ts` puts the sections
and parts around them. A page has no order or label of its own in its frontmatter:
the navigation shows its `title`. `check:docs` fails for a page in no group, a
group whose inventory section is missing or in another order, and a row that leads
to another heading than it names.

### Site and families

| Page/group | URL | Responsibility |
|---|---|---|
| Introduction | `/` | Product and package orientation; `index.mdx` |
| Quick Start | `/quick-start/` | First useful interaction and onward routing |
| Architecture | `/architecture/` | The two ways in, the five packages, how an import address reads, sizes, where code runs, and who owns time and resources |
| Find by task | `/headless/` | From a task to a Headless class or function, its import address and its page; then every group (DEC-232) |
| Optional libraries | `/optional-libraries/` | Every library a host may install or hand over, how it is chosen, what happens without it, its licence (DEC-233) |
| Agent Toolkit | `/agent-toolkit/` | Context downloads, reusable skill and application instructions |
| Family page | `/<family>/` | Scope, capability navigation and full setup; Audio also owns its reviewed progressive workflow |
| Components inventory | `/<family>/element/` | Every tag by capability and function, composition, registration and shared theming |
| Element/workflow | `/<family>/element/<capability>/<tag>/` | Element template |
| Headless inventory | `/<family>/headless/` | Export ownership and navigation, by capability and function; a section of Play is one import address (DEC-232) |
| Headless instance | `/<family>/headless/<capability>/<object>/` | Headless template |
| Root API | `/<family>/api/` | Package root reference and complete subpath inventory |
| Capability/API entry | `/<family>/api/<entry>/` | API template, including related sub-entries without separate pages. Play, Analyze and View are divided by function, and link the classes and tags of each (DEC-236) |

DEC-022 refines the **Score** family route: it owns orientation, capability
navigation, installation and registration, while Quick Start owns the first
composed player example and the owning references hold detailed walkthroughs.
DEC-032 records the independent Score Recorder page and demo, and DEC-033 aligns
Analyze demos with the shared composition layout. DEC-034 adds the shared
component frame and padding to Score Analyze itself; demos use those package
defaults. DEC-045 gives Score Element page routes the same domain prefix as Audio
while preserving redirects from the former tag-named paths. The UI contracts the
families share are documented on the UI Kit's pages.

An independent element normally owns a tag-named page. A declarative child or
attached companion can be documented on its host workflow, with an explicit
section and catalog destination. For example, `score-rack-part` belongs to
`score-rack-control`. Score Recorder owns `/score/element/play/score-recorder/`, with
a linked score-note-input demo, as the symbolic counterpart of Audio Recorder.
Note Input owns input surfaces and links to that recording workflow. Each tag
retains one complete API reference, whether standalone or shared.

A consolidated element with several `type` values stays on one page with a
mode control, not a page per drawing. The capability's anchor is ordered first
where one exists, followed by other elements in useful reading order.

Family-level `element/index.mdx` and `headless/index.mdx` are the inventories,
with one section per capability and one below it per function. In the navigation
each is the page its form's name leads to, and a capability group below it lists its
owning pages under their functions.
They carry selection, registration, export ownership and shared theming — not
duplicated member reference.

### UI Kit

| Page/group | URL | Responsibility |
|---|---|---|
| Overview | `/uikit/` | What the kit is for, a first object mounted against application state, and the three integration choices |
| Values | `/uikit/values/` | One canvas of every value object, then each one's import, binding, options and style contract |
| Drawn controls | `/uikit/drawn/` | The same for the drawn controls |
| Readouts | `/uikit/readouts/` | The same for the read-outs, on Arabesque No. 1 |
| Signals | `/uikit/signals/` | The same for the read-outs of an audio signal, on Arabesque No. 1's recording |
| Theming | `/uikit/theming/` | The shared `--wm-*` roles, surfaces, geometry and colour scheme |
| Styling and skins | `/uikit/styling/` | Style contracts, part names, zero specificity, skins and tooltips |
| Root API | `/uikit/api/` | Entry inventory, the shared exports, the shared presenter shape, the release boundary and the API Reference of the shared entries and of what only the root exports |

DEC-110 makes the UI Kit the kit of objects. A family groups objects by what
they are — a value, a drawn control or a read-out — not by the entry that
exports them, and its page shows them all in one canvas with their defaults.
`UI_OBJECT_FAMILIES` in `doc/shared/ui-presenter-catalog.ts` owns the families,
their labels and their objects; `UI_PRESENTER_CATALOG` owns the entries, each
`object` or `shared` level. The architecture check reconciles both with the
published entries and their exports, and the navigation lists the families from
that one source. Do not add a family in a page.

The eighteen component-level entries `0.4.0` published are removed in `0.5.0`
(DEC-176). `/status` and `/stage`, what every object and component builds on,
are `shared` entries (DEC-126, DEC-127) documented among the root page's
shared exports, at `/uikit/api/#the-status-part` and `/uikit/api/#the-stage`;
link one there from an Element or Headless page. A family page is the only
page for its objects: its sections own their import, binding, options and
handle, its styling is the style contract as `STYLE_CONTRACTS` renders it,
and its API Reference names every value and type its entries export for its
objects (DEC-176).

### Bridge and Kernel

| Page/group | URL | Responsibility |
|---|---|---|
| Bridge Overview | `/bridge/` | Cross-family role, the entries and when to use each |
| Playback composition | `/bridge/composition/` | Runnable Score + Audio composition, shared transport, source replacement, late followers and explicit cleanup; links to owning member references |
| Modular composition | `/bridge/modular-composition/` | Racks, effects, modulation and saved projects composed as modules, with live demos |
| Run a component | `/bridge/components/` | A component as data and on a page, with a live Arabesque component mounted by `mountComponent`, and the forms it leaves an editor in |
| Bridge Headless Overview | `/bridge/headless/` | Navigation to `createScoreAudioSession` |
| createScoreAudioSession | `/bridge/headless/score-audio-session/` | Composition lifecycle under the Headless template |
| Bridge API | `/bridge/api/` and one page per entry: `/bridge/api/component/`, `/bridge/api/component/element/`, `/bridge/api/app/`, `/bridge/api/component/global/` | The root page maps the entries and documents the root; each entry page is titled with its path and its API Reference names every value its barrel exports and gives every type a row (DEC-174, DEC-175) |
| Kernel Overview | `/kernel/` | Platform scope, the entries by concern and the admission boundary |
| Build a sound | `/kernel/blocks/` | Guide to the building blocks: a first sound, parameters, signals, the choice of the browser or Tone.js for each block, a score played with them, effects and cleanup; members stay in the entry pages (DEC-234) |
| Write a processor | `/kernel/processors/` | Self-contained author guide for authored DSP: definition, DSP, worklet file, instrument/effect/module use, controls, Element recipe, projects and testing, with a live demo of the reference processor playing Arabesque No. 1; members stay in the processor entry pages |
| Kernel Headless | `/kernel/headless/` and one page per main object | Construction, ownership, members and composition of Kernel's objects, with a demo where the object can be heard at work (DEC-174) |
| Kernel API | `/kernel/api/` and `/kernel/api/<entry>/` for each entry | The root page maps the entries; each entry page is titled with its path and its API Reference names every value its barrel exports and gives every type a row (DEC-174, DEC-175) |

Bridge has no published `/headless` subpath. Its composition factory and
participant adapter are root exports: list them in the root API Reference and
link to their full object page. Stateless conversions, rendering, and types
remain on the API pages. The Bridge publishes no Element of its own, so it has
no Components part; the guide Run a component explains the component
runtime, whose element `defineComponentElement` defines on demand.

The platform packages organize their entries by concern (DEC-174), so Kernel
and Bridge have one API page per entry rather than capability pages. Kernel's
main objects have Headless pages under `/kernel/headless/`, divided by the same
concerns; a page shows a
demo only where the object can be heard or seen at work, and the shape check
allows a Kernel object page without one. Derive the inventory from the
package manifest rather than maintaining a count in this plan.

## Orientation page contracts

Orientation pages frame and route. Detailed members belong to their owning
leaf pages, even when an overview names them as examples.

### Introduction — `/`

Owns a short description of WebMusic consistent with PRODUCT, the package-role
table, and the documentation vocabulary. Explain how to choose Score or Audio
from the source material and route to Quick Start. Make the relationship among
Components, Headless, and API + UI clear without duplicating their complete
design rationale.

Do not maintain element or object lists, install instructions, or member
reference here. Link the appropriate inventories and family pages.

### Architecture, Find by task, Optional libraries

`/architecture/` explains the division once: other pages link it instead of
explaining layers again. `/headless/` holds no options and no signatures, only
the way to them. `/optional-libraries/` is the one place with a library's
range, its loading, its licence and the behaviour without it; the page of a
function names its engines and links there. Every optional peer of a manifest
has a row.

`/headless/` ends with every group of the families' Headless classes, by
capability and function, each linked to its section of the inventory. A class that
is explained on another page has a row in the navigation that leads to that
section, named by its heading, where its group has no page of its own.
`check:docs` compares Play's groups with the export
maps and the Import section of each page as well.

### Quick Start — `/quick-start/`

Owns the shortest useful interactions and enough setup to run them. Use a small
Score example and a small Audio example; show code-driven usage where it helps
the reader choose. Route onward to the family pages and the three supported use
paths rather than trying to demonstrate every layer and option in one page.

Specify required assets, dependencies, gesture entry points, and the actual
import paths. Link full install details instead of copying the complete setup
matrix. Model explanation and option walkthroughs belong elsewhere.

### Family page — `/score/`, `/audio/`

One page owns both what the family is and how to start using it. Scope first: a
capability table giving each capability's purpose and links to its
Components, Headless, and API forms where published. I/O and React route to
their API references. Explain exclusions and the role of Bridge.

The same page then owns full installation and runtime setup for that family:
bundler/ES modules, registration forms, workspace development, and CDN/global
use when available. Publication-dependent instructions must reflect verified
release availability.

The Score family page stays focused on orientation and setup. It has no live
workbench or capability code walkthroughs under DEC-022. Quick Start owns the
first working composition; Element, Headless, API and UI presenter pages own
their detailed examples and member contracts. Link those owners directly from
the family page. Installation commands and registration guidance remain here.

The Audio family page retains a progressive walkthrough from a working
component through loading data, playback, analysis, visualization and relevant
framework or API + UI composition. One Audio workbench demo is appropriate.
Link reference pages for every member used; keep complete API tables and
per-capability member prose on their owning pages.

### Components inventory — `/<family>/element/`

Owns selection and composition for the whole family, one section per capability
and one below it per function, with one table `Element | Register | Job` each:
tag → purpose → owning page/section, each group's anchor and binding
relationships, shared registration entries, common theming, and registration
reference (`define*`, `defineAll*` where present).

The selection and registration columns can share one table instead of repeating
the same tag inventory. Keep member details on the owning element/workflow page.
The inventory has no live demo; a composition demo belongs in Quick Start or
on the anchor's topic section. Audio may also use its family page's workbench.

### Headless inventory — `/<family>/headless/`

Owns each entry's purpose, the shared layer boundary, and export navigation, one
section per capability and one below it per function, in the order of
`doc/shared/page-groups.ts`. Each value export links to one semantic owner; associated
types have an identified object/group rather than disappearing from the
inventory. Explain borrowed and owned resources according to actual contracts,
not a blanket claim that every object borrows everything. Bridge uses this
content shape at its own capability Overview, despite importing from its root.

No demos or complete object references here. The Headless template describes
how authors reconcile the inventory; existing gates cover only part of that
requirement.

### UI Kit Overview

The Overview owns the kit's place in the product: it holds objects, and a
component's interface is written from them by the component's author
(DEC-110). Lead with npm installation and one object mounted against
application-owned state. Explain Components, Headless and API + UI as the
three integration choices, link each family, and leave tokens to Theming and
member reference to the family pages.

### Platform Overview — `/bridge/`, `/kernel/`

Owns package purpose, when it is needed, dependency placement, one minimal
example, and routes to API and relevant Headless pages. Explain the architecture
boundary by reference to its owning design documentation. Do not duplicate
per-export details or a domain object's demo.

## Site-wide rules

### URLs, titles, and navigation

Use package vocabulary in family URLs: `element`, `headless`, and capability
names. Site-only segments such as `api`, `quick-start`, and UI Kit families
express navigation; they do not imply npm subpaths. Slugs name the primary tag,
stable object name, or documented entry.

Titles name the thing: `'<score-player>'`, `'ScorePlayer'`, or
`'@webmusic/score/play'`; inventory and platform titles use family/platform
names. The navigation shows a page's title, and calls the first page of a
section, of Components and of Headless `Overview`. API pages are titled with their
import path, not the word `API`.
Titles need not be unique across the site.

Every page stands in the navigation once (`doc/test/navigation.test.ts`), and a
new page of Components, of Headless or of a Kernel entry is given its group in
`doc/shared/page-groups.ts`, any other its place in `doc/src/site/navigation.ts`.
A capability group lists its leaves under their functions and has no Overview leaf.
UI Kit families are pages, not groups.
A group that starts with a link labelled `Overview` is that page: its name is
the link, and the Overview has no line of its own.

### Site shell

DEC-070: Astro compiles the pages; the site owns its page in
`doc/src/site/`, following [Visual design](../design/VISUAL-DESIGN.md)
and the acceptance runner's chrome. Light only.

| Part | Behaviour |
|---|---|
| Top bar | One control height: the brand, `Doc`, which returns to the introduction, a tab per section (the current one inverted; the tabs scroll sideways on narrow screens), the search icon, and last the button that shows and hides all pages. Both icons are on every page at every width. |
| All pages | Every section's tree, the current section open and the current page in view. The name of a group with an Overview leads to it, and the chevron beside it opens the group; the name of any other group opens it. A function is a caption that neither folds nor leads anywhere. A collapsed group opens when it holds the current page. Above 60rem it is a column on the right, open until its button hides it: the browser remembers that, and the column keeps its scroll offset per tab. Up to 60rem it lies over the page with a scrim, and a link, the scrim, Escape or its button closes it. |
| Article | Breadcrumbs through the section, the part and the capability or concern, each a link to the page or the section that lists what is below it. Guides and Objects have no page of their own and are no step, and neither is a function. Then the title, the content, then the previous and next pages in reading order across all sections. |
| Contents | Level-two and level-three headings between the article and all pages from 78rem, marking the heading being read. |
| Search | A modal card over a scrim, opened by the icon, `/` or Ctrl/⌘ K; it reads the built `search-index.json`. |
| Code and asides | Code blocks use a monochrome Shiki theme in a hairline frame with a language caption and a copy icon. `:::note` and `:::caution` render as a framed aside with a caption. |

The site styles live in `src/styles/site.css` as `--ws-*` tokens, which demos
and catalog components read as well. Search indexes `main .doc-content`, so
anything outside the article (navigation, contents, pager) is never indexed.

### Redirects and anchors

Preserve renamed URLs in `astro.config.mjs` with a reason, updating previous
redirect targets to avoid chains. When a feature is removed, its redirect leads
to what a reader uses in its place, not to the page it used to stand on. A URL
retaining a different valid purpose cannot simultaneously redirect to its former
content: update inbound links to the new owning page. `/` is the Introduction.
The legacy `/introduction/` page renders that same content through
`src/pages/introduction.astro`, excluded from search indexing. Navigation
continues to link to `/`. Do not redirect this alias back to `/`: older
checkouts permanently redirected `/` to `/introduction`, and cached responses
can otherwise create a browser-only redirect loop. The alias highlights
Introduction in the navigation and retains Quick Start as its next page,
including when the site is hosted under a base path.

Heading changes require checking generated IDs and inbound fragments. Exact
check coverage and blind spots are documented in Conventions; a passing gate
does not establish that all anchors work.

### Reference and demo ownership

A main demo lives on the page owning the demonstrated element, object, or
presenter. A justified composition/reskin example can live in a topic section.
On Component leaf/workflow pages, the main demo is the first visible body
content immediately after the page title, followed by the introduction and
reference sections. Frontmatter and imports stay above it in source; later
topic examples retain their explanatory sections. Under DEC-071 a Component
demo shows only the default interaction: the authored composition with the
controls the component needs, and no Parameters strip, markup readout, Copy or
Reset. Interactive adjustment and code generation belong to a separate
component library, not to the documentation site. Headless demos likewise show
the object working with its defaults and no Parameters, code readout or
Copy/Reset. A UI Kit family page shows all its objects with their defaults in
one canvas and no Parameters either (DEC-110).
Inventories and the Score family page carry no demo; the Audio family page
may carry its reviewed workbench. Quick Start provides compact working examples.
Shared `LiveDemoCanvas` owns the stage chrome; templates own the detailed
authoring contract.

The package root API page owns the complete published subpath inventory.
A capability page has no map of its own: it links the inventories, and gives each
smaller entry it documents a table in its API Reference.
The family page owns full installation; other pages provide the minimum command
or prerequisite plus a link.

## Implementation status and history

This plan defines information architecture, not completion. Outstanding page
content, missing generators, check improvements, and migration work belong in
[STATUS.md](../STATUS.md). Historical migration reasoning remains in dated
[plans/docs-site-backlog.md](../plans/docs-site-backlog.md) and audit records routed
by [DOCUMENTATION-MAP.md](../DOCUMENTATION-MAP.md). Do not recreate Done/Open lists
inside this plan or individual page templates.

### Audio and Bridge additions

Audio and Bridge own their extra public pages. Their use of shared presenters is
listed in the canonical UI catalog, and an object they add is documented on its
family page. Application gallery experiments do not define this site's package
surface.
