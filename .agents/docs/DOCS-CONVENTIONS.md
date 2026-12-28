# Documentation conventions and verification boundaries

This document tells authors how to verify documentation and what the existing
checks actually cover. It does not define the product, replace page templates,
or keep a work queue. Passing a check does not establish that every documented
fact, example, or interaction is correct.

- Product and supported ways of using the packages: [PRODUCT.md](../PRODUCT.md).
- Component design: [DESIGN-PRINCIPLES.md](../DESIGN-PRINCIPLES.md),
  [COMPONENT-DESIGN.md](../design/COMPONENT-DESIGN.md), and [DECISIONS.md](../DECISIONS.md).
- Site structure and page ownership: [DOCS-SITE-PLAN.md](DOCS-SITE-PLAN.md).
  The four `*-PAGE-TEMPLATE.md` files define each leaf page's content contract.
- Documentation and component indexes: [DOCUMENTATION-MAP.md](../DOCUMENTATION-MAP.md)
  and [COMPONENTS.md](../COMPONENTS.md).
- Current implementation status and gaps: [STATUS.md](../STATUS.md). This file
  records check capabilities, not a second migration ledger.

Public entries, types, and behavior are verified against source, package
manifests, and matching build output. When changing a convention, assess its
checks too. A check that has not been implemented must remain explicitly a
manual review requirement; do not describe it as enforced by CI.

## Running the checks

The detailed gate coverage and demo implementations below describe this
checkout. A maintained branch can share these authoring requirements while
carrying different checks or demos. Its [STATUS.md](../STATUS.md) identifies
that difference; the local scripts and package manifests establish which
commands and checks actually exist. Missing automation remains manual acceptance
work until implemented, and copying this document does not backport demo fixes.

From the repository root:

```bash
npm run check:docs
npm run check:architecture
npm run check:dev-docs
npm run build:packages
npm run check:doc-snippets
```

`check:docs` and `check:architecture` read source and do not need a package
build. Snippet checking resolves built `dist` declarations, so rebuild when
source has changed. `check:source` already runs these commands in dependency
order alongside other checks; [package.json](../../package.json) owns the command
chain.

The checks below inspect site structure, catalogs, generated inventories,
links, or product source. They do not establish the semantic correctness of
factual prose throughout `.agents/`. Schematic examples in these authoring templates
are also outside the site's snippet scan.

## `check:docs`: static page and catalog checks

Implementation: [scripts/check-docs.mjs](../../scripts/check-docs.mjs). Page scanning
covers `.md` and `.mdx` under `doc/src/content/docs/`.

| Check | What it verifies | What it does not establish |
|---|---|---|
| `params` | Element source files and parameter catalogs correspond across the six Score/Audio capabilities; names and order match parsable `static observedAttributes`, with supported spread tables resolved | Defaults, behavior, property/method/event tables, or arbitrary JavaScript declaration forms |
| `catalog` | Element hrefs resolve to pages or collected anchors; tags have params; each UI object family has a page; `consumerTags` are catalog tags | Whether each consumer actually composes that presenter, or whether descriptions are accurate |
| `page` | Element leaf filenames name real tags and titles equal `'<tag>'`. `scripts/element-docs-policy.mjs` holds every Component leaf to one shape: a main Demo/Playground first, rendering `ElementDemo`; a one-to-three-paragraph prose introduction; `## Import`, then `## Ports and composition`; topic sections and topic demos before one API and one Styling `<details>`; no other `<details>`; and a last `## Related` bullet list. Catalog `switch` attributes are enums of at least two values whose fallback names the default | Complete member tables, introduction quality, whether a topic demo is justified, or arbitrary MDX expressions/import forms |
| `title` | Every page has a title; the Score and Audio API pages, the UI Kit root page and the Bridge root page are titled with the entry as imported | Title form for any other page kind, including family pages, each family's Components and Headless inventories, Headless classes and the Kernel root page; element leaf titles belong to the `page` check, a Kernel or Bridge entry's to `plan`: entries |
| `plan`: groups | No `index.mdx` remains in an element capability directory; both of a family's `element/index.mdx` and `headless/index.mdx` exist and carry no recognizable demo; the UI Kit's navigation takes its family pages from the catalog | What an inventory actually lists, a demo mounted in an unrecognized form, or whether a removed route gained a redirect |
| `plan`: whole entries | An entry that exports others whole, as Kernel's `/module` does, names them on its page; each name has one row, on the page of the entry it belongs to (DEC-232) | Whether a name belongs there |
| `plan`: entries | The five package root API pages name every published sub-entry and no nonexistent sub-entry; Kernel and Bridge have a page per entry, titled with its path. An API Reference names, in the first column of its tables, every value and every type its barrel exports, following relative `export *`: each Kernel and Bridge entry's on its page and Bridge's root on its own (DEC-174, DEC-175), a UI object entry's on the family pages of its objects, and a shared UI entry's and the UI root's own on the `@webmusic/ui` page (DEC-176); the `page-groups` check holds the Play, Analyze and View API pages of the families | Whether a row's description is right, class members, what the roots of Kernel, Score and Audio and the families' I/O and React pages list, or a requirement that matched paths occur in a table |
| `plan`: Headless | Recognizable value exports from the six Score/Audio `/headless` barrels occur as backticked names in the family `headless/index.mdx` read together with that capability's object pages; relative `export *` is followed, and a failure names the capability and its barrel | Types, unique ownership, whether the inventory rather than one leaf names an export, whether a name appears in its own capability's section, or whether a name is linked to an explanation |
| `page-groups` | The pages of Components, Headless and Kernel's entries are grouped once, in `doc/shared/page-groups.ts` (DEC-235): every page is in one group; each inventory has the groups of its part as `### ` sections with the catalog's anchors, and links what each group lists, both in the catalog's order; a row without a page leads to the heading it names; Find by task links every Headless group. For Play (DEC-232) each family's export map, its `/play/headless` barrel, the import address and values in each section of the inventory, and the Import section of each class's page agree, and no name is in two groups. On the Play, Analyze and View API pages of Score and Audio (DEC-236) the function sections stand in the catalog's order with no other section between them, each has a `### ` section and links the inventory groups of the same function, and each table of the API Reference names exactly what its entry exports (`scripts/page-groups-policy.mjs`) | Whether a page or a function is in the group a reader would look in, whether an API page explains a class again, what a section says about its types, a section of an inventory under a name the catalog does not know (Module scope), or the order of guides and of Bridge's and the UI Kit's pages |
| Headless leaf shape | Every Score and Audio Headless leaf renders the shared `HeadlessDemoFrame` (one live canvas; no Parameters, code readout, Copy/Reset or separate State/Events panels) (`scripts/headless-docs-policy.mjs`). Every Score, Audio, Bridge and Kernel Headless page has the Component page shape without Styling: main demo first, which a Kernel page may leave out, a one-to-three-paragraph prose introduction, `## Import`, `## Ports and composition`, topics, one API `<details>`, and a last `## Related` bullet list (`headlessShapeProblems`) | Source shape does not prove running interactions |
| `live-demo` | Rendered Astro imports named with a Demo/Playground/Showcase/Sandbox suffix have a recursive import path to `LiveDemoCanvas.astro` | Browser rendering or successful mounting; this is static import reachability |
| `docs-css` | `wui-*` classes in shared `doc/shared/ui.css` do not collide with recognized UI package classes | Complete CSS isolation; pages may deliberately use a public class contract |
| `css-variable` | Backticked non-`--wm-*` variables in site pages have a recognizable read, write, or declaration somewhere in Score/Audio/UI source | Whether the variable affects this particular component or demo |
| Style tokens (`doc/test/style-tokens.test.ts`, part of `npm test`) | Every `--wm-*` token, and every family written `--wm-trace-*`, that a site page or a package README names is a shared role, a token of a UI Kit or Element style contract, or a React component's frame, read from the built packages | A name with a placeholder, a tail written alone (`-grid`), or what the page says the token does |
| `vocabulary` | No tracked page, README, current guidance file or source comment uses the two retired names for a package's tag and for the Headless form that [Product](../PRODUCT.md#objects-components-and-apps) lists, across a line break or in bold; dated records, the packages' historical notes, AGENTS.md and PRODUCT.md are exempt | The third retired name, a graph of objects called a patch, which shares its word with patching a value or a cord; whether the rest of the wording follows the layers |
| `link` | Markdown `](/...)` links resolve to a page or a public file directly; `](#...)` resolves against the current page, with fragments checked against collected anchors. A link that resolves only through a parsed redirect FAILS, naming the destination, because the redirect is for a bookmark and drops the fragment | Relative links, HTML hrefs, dynamic links, or external URLs |
| `redirect` | Each entry of the `redirects:` block in `astro.config.mjs` leads in one step to a page, and to a heading that page has when the target names one; no entry stands at the address of a page (`scripts/redirects-policy.mjs`) | Redirects written in another form than `'/old': withDocsBase('/new')`, or whether the target explains what the old page did |

`scripts/package-readme.test.mjs` runs first: each package's README lists
every entry of its export map in a table row and none it does not have, and
the row of an optional peer names every entry that imports it, as
`staticOptionalPeerEntries` in the package policy has it. It does not judge
what a row says.

Most checks use constrained text parsing. A matching string is not evidence of
complete AST validation, browser output, or runtime behavior.

### Root entry coverage

Coverage includes `@webmusic/kernel`, `@webmusic/score`, `@webmusic/audio`,
`@webmusic/ui`, and `@webmusic/bridge`. Sub-entry enumeration excludes the root
`.` and `./package.json`. Naming a sub-entry is not documenting its exports: the
`plan` rows say which API References are held to a barrel, and authors reconcile
the rest with their tables.

The package root API page owns the complete subpath inventory. Capability/API
entry pages may link to it or show local navigation derived from the same manifest,
explaining root / Headless / Element / render forms. They do not maintain a
second independent release inventory. [Site Plan](DOCS-SITE-PLAN.md) owns this
page responsibility; the checker does not define it.

### Titles, links, and anchors

Follow the Site Plan's naming: `'<score-player>'` for a tag,
`'@webmusic/score/play'` for an API entry, the family's own name for a UI Kit
page (`'Drawn controls'`), the family or platform name for a family page
(`'Score'`), and that name qualified by its form for the two inventories
(`'Score Components'`, `'Score Headless'`). Titles need not be unique across
the site; navigation provides context.

Prefer site-absolute links in published page prose, such as
`/score/headless/play/score-player/`. Same-page fragments may use `#...` and are
checked against collected anchors. Verify generated IDs when the text parser
cannot model them. Repository documents use relative file links, not absolute
paths tied to an author's machine.

The checker approximates heading slugs and does not reproduce duplicate-heading
numbering. Astro-generated anchors may be invisible in MDX; `COMPONENT_ANCHORS`
allows selected patterns through and should remain narrow. Verify those anchors
manually. After renaming a heading, inspect its generated ID and inbound links
instead of guessing from the visible heading text.

A static Astro redirect sends the reader to the target route and drops the URL
fragment, so an anchored link into a retired route would land at the top of the
replacement page rather than at the section that absorbed the content. The `link`
check therefore treats a redirect as a bookmark courtesy rather than a link
target: a repository link that resolves only through one fails, and the message
names the destination to repoint it at. Redirect entries still keep old
bookmarks working. No link leads through them, so the `redirect` check reads
their targets: renaming or removing a heading fails until each redirect to it
names what took its place.

## `check:architecture`: documentation-related architecture rules

Implementation: [scripts/check-architecture.mjs](../../scripts/check-architecture.mjs).
It also checks product dependencies and release structure; the architecture and
its explicit policies are described in [ARCHITECTURE.md](../ARCHITECTURE.md).
Documentation-related assertions include:

- Element composition catalog tags and behavior/composed markers agree with
  the explicit composition policy.
- The published UI entries, their level in the policy (`object` or `shared`)
  and the presenter catalog agree.
- An object stands in one family and names an object entry, a `mount…` function
  that entry exports and a style contract of its own name. Between them the
  families name every object entry, and each has a canvas.
- UI Kit navigation contains Overview, Theming, Styling and skins, the
  `@webmusic/ui` page and the object families from the catalog, and does not use
  the retired `/ui/` navigation prefix.
- A family page renders `<UiObjectFamily family="…" />` exactly once and no
  withdrawn per-presenter block, and names every object of its family in a
  `<UiStyleContracts names="…" />`. The UI Kit's pages stand in no directories.

These checks do not verify member completeness, state controls, accessibility,
styles, or cleanup. Element and Headless pages have section-order gates (the
`page` and Headless leaf shape rows); do not infer equivalent coverage for UI
Kit and API pages.

## `check:dev-docs`: inventories, reading routes, repository links and tables

Implementation: [scripts/docs-catalog.mjs](../../scripts/docs-catalog.mjs).
`npm run docs:sync` regenerates COMPONENTS, DOCUMENTATION-MAP and
DECISION-INDEX; `npm run check:dev-docs` checks that their bytes match the
derived result. Both fail while a decision is filed under no topic or gives no
date. Regenerate after changing catalog inputs or adding/removing indexed
documents, rather than editing generated lists by hand.

The inventory uses `git ls-files -co --exclude-standard` to include tracked and
non-ignored untracked regular Markdown/MDX files. Ignored personal notes stay
outside the inventory. Hidden directories, dependencies, build output and
coverage are excluded. The root `.agents/` directory is an explicit exception:
its toolkit, skills, workflows and rule map are indexed and checked. Other
hidden directories remain excluded, including client settings and worktrees.
The root `AGENTS.md` must be a regular file included in the inventory as the
canonical instruction entry. Symlink targets are not traversed.

The generated map groups current guidance, public references and historical
material. Directory README files are maintained navigation even beside archived
records. The prototype README links non-Markdown artifacts; those artifacts are
not themselves entries in the Markdown/MDX inventory.

The check also requires every current `.agents/` guide, every directory README
there and the toolkit's Markdown resources to be reachable from AGENTS through
maintained Markdown links. Generated
inventories can be destinations but are not traversed to satisfy this rule;
neither are historical plan/audit/log/prototype bodies. This prevents an orphaned
guide from passing merely because it appears in the generated file list. The
rule follows recognizable inline links and used full/collapsed/shortcut
references, excluding fences, inline code and HTML comments. It checks
reachability, not the relevance or completeness of a task map; it is not a
complete Markdown/HTML parser.

File-link validation recognizes
inline destinations and reference-style definitions, including angle-wrapped
destinations and optional titles. It checks relative file targets and rejects
recognized machine-local absolute paths and `file:` URLs. Code fences are
excluded. External URLs, same-page fragments, and HTML links are not validated;
site-absolute routes belong to `check:docs`.

The shape of every table is checked in all indexed documents, the site's pages
and the dated records included. The header line and each row hold as many cells
as the line of dashes has columns: a row with too many loses the rest on the
page, one with too few leaves a column blank, and a header of another width
makes no table at all. A bar ends a cell even inside a code span, so a union or
a choice in a table is written with `\|`. The line after a table belongs to it
unless it is blank or begins another block. What a cell says is not checked.

Historical notes under `.agents/plans/`, `.agents/notes/` and
`.agents/release/pipeline-archive/` may place a standalone
`<!-- docs:historical-body -->` marker after their current navigation and
errata. Only the preserved body after that marker is excluded. Unmarked notes
are checked in full. Archive indexes and `README.md` runbooks, including the
release-pipeline README, are always checked in full even if they contain a
marker. Audit reports remain fully checked.

The checker runs focused positive and negative probes of its file-link,
navigation, decision-index and table rules before its normal work. To run only those probes without reading or writing generated
inventories, use
`node --experimental-strip-types --no-warnings scripts/docs-catalog.mjs --self-test`.

The generated entry map routes every published subpath to one owning page. For
the Score and Audio families: the `/element`, `/auto`, and `/global` forms to the
family's `element/index.mdx` and the `/headless` form to its `headless/index.mdx`,
each at the capability's anchor, and the remaining capability entries to their
API pages. A UI object entry routes to the first family page that shows one of its
objects, a shared UI entry to the shared exports of the `@webmusic/ui` page, a
Kernel or Bridge entry to its own page, and a `./package.json` entry to the
manifest rather than to a page. Generation throws when an owning page is missing, so
removing a family inventory fails `docs:sync` and `check:dev-docs` rather than
emitting a broken reference. Resolving to a page is not evidence that the page
routes that entry onward to each member's owner.

Generated descriptions and relationships are assembled from existing source
catalogs and page metadata. Fresh generated files prove synchronization with
those inputs, not that their prose or every member description is correct.

## `check:doc-snippets`: example compilation

Implementation: [checker](../../scripts/check-doc-snippets.mjs) and
[regression tests](../../scripts/check-doc-snippets.test.mjs). The command runs both.

The scanner reads Markdown/MDX under the site's content directory and the five
package READMEs. It selects every fence in TypeScript, and any other
example with literal `@webmusic/*` imports, re-exports, side-effect imports,
dynamic imports, or TypeScript import-type references. Both quote styles work.
Supported carriers are:

- Backtick or tilde fences labelled `ts`, `typescript`, `tsx`, `js`,
  `javascript`, or `jsx`, preserving the language when compiling.
- Inline executable `<script>` bodies, either in `html` fences or directly in
  the page. Remote `src` scripts and data scripts are excluded.
- Top-level MDX `export const` code strings, including parenthesized literals.
  These are TypeScript examples. Escapes are parsed without evaluating code;
  interpolation and other computed initializers containing `@webmusic/` fail
  with an authoring diagnostic. Keep sandbox code in a literal export.

Each selected example compiles independently against built declarations using
TypeScript's compiler API, as strictly as a new project does, save that an input
the page leaves out has no type. Rebuild packages after changing their public types.
The scanner rejects unclosed supported fences and type-check suppression
comments (`@ts-nocheck`, `@ts-ignore`, `@ts-expect-error`). Compiler-level errors
and exceptions fail the command; they are not silently discarded. Each run
owns a unique temporary cache directory and removes it when finished.

Fences and HTML scripts may be fragments: missing value inputs are supplied
as `any` on a second compilation pass. Missing constructors and misspellings
that TypeScript associates with an imported binding remain errors. Missing
type imports must be fixed, except in a TypeScript fence without a `@webmusic/*`
import: it goes on from the block before it, so its types are taken as given too.
Literal MDX code exports receive no placeholders
and must prepare their own inputs. JavaScript uses `checkJs`; JSX/TSX checks
component props and imports. Unresolved side-effect imports are errors too.

Prose reaches no compiler, so its names are looked up in what the built entries
export. A name that opens an inline code span fails when a package's module
exports it and no entry does, or when it is formed as the packages form their
functions (`create…`, `define…`, `mount…`) and neither an entry, the browser nor
an example on the page has it. A name that a member or a parameter has as well
passes. Members, parameters, single words, and the entry a sentence says a name
comes from stay with the author.

This is a constrained scanner, not a complete Markdown/MDX interpreter.
Import-free fragments, CommonJS `require`, nonliteral dynamic imports,
blockquote/list-indented fences, arbitrary MDX expressions, imported code
strings and remote scripts are outside its coverage. Do not move an example
into one of these forms to evade a failure; use the supported authoring forms
for package examples, and review external scripts separately.

Compilation uses `strict:false` and `skipLibCheck`. Placeholder input types,
explicit `any` and assertions limit what a passing result proves. It checks
imports and inferable API use; it does not execute code, prove that an asset
exists, verify browser support or exercise resource cleanup. Runnable examples
still need real inputs and runtime acceptance. A docs build alone does not
establish those properties.

## Manual authoring and acceptance requirements

These are author contracts, not claims of automation beyond the checks listed
above.

### Completeness and ownership

- Reconcile complete API tables with public types, barrels, and implementation
  defaults. A demo, a mentioned export name, or successful compilation does not
  replace the table.
- Follow the appropriate template for section structure and the distinction
  between a main demo and a justified topic example.
- Component leaf/workflow pages place the main demo immediately after the
  page title, before the introduction, notices, code examples or headings.
  Move the existing main demo; keep topic examples beside their explanations,
  in topic sections before API.
- Explain inputs, state, operations, events, errors, ownership, disposal,
  accessibility, and styling according to the actual public contract. Do not
  copy defaults from a neighboring component.
- Exercise demo controls, mode changes, event feedback, gesture entry points,
  and teardown. Mark an ineffective control with a reason; do not describe a
  static placeholder as a running demonstration.
- Distinguish intended facilities from implemented ones. If a generator or
  catalog entry is missing, provide working prose/navigation and record the
  gap rather than importing a nonexistent component.

### Demo resource lifetime

In this checkout, standalone programmatic/Headless demos and the API sandbox
bootstrap use `mountDemos` in the [demo components](../../doc/src/components/).
Register
cleanup as resources are acquired, bind controls through the scope, and check
`scope.active` after asynchronous preparation before starting sound or changing
UI. The scope releases on removal, Astro navigation and page hide; a late
resource registered after cancellation is released immediately. A demo owns
what it creates, unless its API explicitly transfers that ownership.

The [Headless controller](../../doc/src/lib/headless-playground-client.ts)
invalidates pending factories on replacement/removal and releases subscriptions
and the owned instance even when another cleanup fails. Its state display uses
the object's events. The [API editor client](../../doc/src/components/api-sandbox-client.ts)
retains and unmounts its React root; preview stays opt-in and dependency keys
must name npm packages, not import subpaths. Lifecycle regressions run in the
documentation workspace tests; they do not establish real device behavior.

### Reference blocks, notices, and voice

Use `<details class="component-section">` for API and Styling reference blocks;
Headless has no Styling block. API reference pages keep their full tables open.
On shared workflow pages, identify each companion's table clearly instead of
copying its reference to another page.

Use `:::note` / `:::caution` for facts that change a reader's actions, such as
permissions, required input, or an unavailable path, not for emphasis. Maintained
documentation is written in English; preserve API identifiers and exact page
title forms. Use plain, concrete prose about what works, what is required, and
what happens on failure.

### Demo assets

Every musical demo and copyable example uses Claude Debussy's Arabesque No. 1
from the owner-maintained `doc/public/` folder, as fixed by
[AGENTS](../../AGENTS.md#demo-music-arabesque-no-1-only) and DEC-066. Do not
change that folder or substitute generated notes, fixtures or other media; use a
passage of the piece when a demo needs less. The format choices below are
selection guidelines, not cross-browser support guarantees.

| Asset | Use | What the author checks |
|---|---|---|
| `mxl/Arabesque No.1.mxl` | Staff/sheet demos and notation-dependent analysis | One piano part on two staves, 107 measures. Preserves authored spelling, voices, rhythm, clefs and staff metadata; MIDI does not |
| `midi/Arabesque No.1.mid` | Score playback, MIDI, editing, Rack and analysis demos | Two piano parts, about 1,450 notes; dense input can be expensive for SVG rendering, and imported spelling and notation are inferred |
| `wav/Arabesque No.1.wav` | Decoded-audio demos | About 218 seconds and 37 MB of 44.1 kHz stereo PCM. WAV takes the pure-JS decoder path; avoid redundant decode and full-clip analysis |
| `mp3/Arabesque No.1.mp3` | Native decode or media streaming | A supplied context supporting the format can use `decodeAudioData`; an optional WASM decoder is needed when no usable native path exists |
| `soundfont/*.sf2` | Timbre demos | Large files; avoid redundant loads on one page |

Native decoding, optional peers, and streaming are separate paths.
`streaming:true` does not mean PCM samples are available to every analyzer. If a
control requires extra data such as audiowaveform JSON for `peaks-src`, supply
that data or explain why the control cannot work in this example.
In browser URLs percent-encode the space as `%20`, and use
`import.meta.env.BASE_URL` for site demo URLs so Pages subpaths resolve. The
[asset inventory](../../doc/ASSETS.md) records what is known about
each file. `npm run check:demo-music` rejects any other media reference, in the
site and in the package READMEs, and any change to the folder that the owner's pin does not record.

### Demo file ownership

```text
doc/shared/                  catalogs and shared documentation styles
doc/src/
  content/docs/                   page prose
  lib/params/                     element attribute catalogs
  lib/headless-params/            implemented Headless panel catalogs
  lib/ui-object-demos/            UI Kit family canvases
  components/                    shared canvas, panels, and catalog renderers
  components/elements/           element or workflow demos
  components/headless/           Headless instance demos
  components/bridges/            cross-package composition demos
```

Use these destinations when creating or aligning a demo; migration status lives
only in STATUS. Catalog notes are short control descriptions, while API tables
own full semantics. Reconcile them with source. `LiveDemoCanvas` owns the stage
background, spacing, and Live status frame; demos supply the actual components
and wiring.

### Agent Toolkit generated downloads

`check:docs` recognizes the generator's declared Markdown, catalog, manifest,
source-text and Skill archive paths; these are generated site assets rather
than checked-in public files. Generation and Skill query tests verify their
contents separately. The context describes this checkout as a source snapshot of
the five packages and records, package by package, whether it equals the last
release (`doc/scripts/agent-context-release.mjs`). It does not claim that
modified source is published.
