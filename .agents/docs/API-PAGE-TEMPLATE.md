# API reference page template

This is the content contract for code-entry references at `/score/api/*`,
`/audio/api/*`, `/kernel/api/`, `/bridge/api/`, and `/uikit/api/`. Component design
belongs in [PRODUCT.md](../PRODUCT.md),
[DESIGN-PRINCIPLES.md](../DESIGN-PRINCIPLES.md), and
[COMPONENT-DESIGN.md](../design/COMPONENT-DESIGN.md); this is a page template.

[DOCS-SITE-PLAN.md](DOCS-SITE-PLAN.md) owns page destinations,
[STATUS.md](../STATUS.md) records current alignment, and
[DOCS-CONVENTIONS.md](DOCS-CONVENTIONS.md) describes check boundaries. Do not
maintain migration plans or publication status in this template.

## Scope and sources of truth

An API page explains an entry's actual exports: functions, loaders,
serialization, adapters, drivers, worker clients, protocols, and types, plus
navigation among entries. Verify package exports, public barrels, matching
built `.d.ts`, and implementation defaults.

| Reader needs | Content owner |
|---|---|
| Tag attributes, methods, DOM events, CSS | Element/workflow page under the [Component template](COMPONENT-PAGE-TEMPLATE.md) |
| Domain construction, state, commands, events, ownership | Object page under the [Headless template](HEADLESS-PAGE-TEMPLATE.md) |
| Presenter State, Binding, Options, Handle, styling | Family page under the [UI Kit template](UIKIT-PAGE-TEMPLATE.md) |
| Every tag or exported value of a family, registration, shared theming | Family inventory page under the [Component template](COMPONENT-PAGE-TEMPLATE.md) and [Headless template](HEADLESS-PAGE-TEMPLATE.md) |
| Functions, data conversion, render/driver/worker, models that several of them share, entry navigation | This API template |

Package roots and capability entries have reference pages. Sub-entries without
separate pages, such as `/render`, `/drivers`, `/worker-*`, and `/transcribe`,
can be sections on their capability's API page. Each table identifies its entry;
do not mix different barrels into a purported root export list.

**Apply cross-layer exceptions according to actual exports:**

- Bridge's `createScoreAudioSession` and `registerAudioParticipant` are root
  exports. List and link them in the root API table; their full
  construction/state/lifecycle explanation belongs on the Headless page and is
  not copied back.
- Kernel and Bridge organize their entries by concern (DEC-174): each entry has
  its own page, titled with its path, and its API Reference names every value
  the entry's barrel exports in a `Values` table and gives every type a row of
  its own, with the first sentence of its JSDoc, in a `Types` table (DEC-175)
  — the documentation check enforces all three. Kernel's
  main objects have Headless pages that own their construction, members and
  ownership; the entry page explains the entry's behavior and links them.
- The UI root page owns entry inventory, the shared exports and the shared
  presenter shape. Link an object's family page rather than rewriting its
  definition.
- Related types re-exported from the root also need rows linking to their
  semantic owner. Another Headless page is not a reason to hide a root export.
- A class without a Headless page of its own keeps its section on the API page
  of its capability, where the inventory's row leads: Score's MIDI devices and
  its `Sound` in a graph; Audio's shared buffers, analysis jobs, shared readings,
  analysis Worker, editing controller and waveform of a sequence (DEC-235).
  Any other class, and every tag, is only linked (DEC-236).

## Page and example carriers

Here, `src/` paths are relative to `doc/`.

| File | Responsibility |
|---|---|
| `src/content/docs/<family>/api/<cap>.mdx` | Capability reference; family roots use `api/index.mdx`; other roots use `kernel/api/index.mdx`, `bridge/api/index.mdx`, `uikit/api.mdx` |
| `src/components/ApiSandbox.astro` | Shared editable code surface; the page supplies code, optionally in an MDX `export const` string |

`ApiSandbox` preview is disabled by default. An editable view and static fallback
do not establish that code ran. Before enabling preview, verify actual npm
package dependencies, versions, and browser support. A sub-entry is an import
path, not a separate npm package name.

The snippet gate compiles supported TypeScript/JavaScript/JSX fences, inline
HTML scripts and literal MDX `export const` code strings that import the
packages. Keep sandbox examples in self-contained literal exports; they receive
no synthetic inputs. See Conventions for selection and compiler limits, and
verify runtime behavior separately from a successful build.

## Page skeleton

This is the page of a capability, `/play`, `/analyze` or `/view` (DEC-236). It is
schematic; replace placeholder content before publishing.

````mdx
---
title: '@webmusic/score/play'
description: 'One sentence about this entry and where related forms are documented.'
---

What the functions here do, and links to the Headless classes and the Components
of the capability.

## Install

One line, a link to the full setup, and this entry's optional peers.

## The model

What concerns every function, such as the data they take. Leave it out if there
is nothing.

## Player

What the functions here are for, in one sentence. The classes are in
[Headless › Player](/score/headless/#player), the tags in
[Components › Player](/score/element/#player).

### Export — render to audio

Signature, input/output contract, and a complete example.

```ts
import {renderScoreToWav} from '@webmusic/score/play';
// The published example prepares its score and required options here.
```

## API Reference

| Export | Kind | Use it for |
| --- | --- | --- |
| `renderScoreToWav` | Function | Link to its complete description. |

### `@webmusic/score/play/drivers`

The same table for each smaller entry this page documents.
````

Order: introduction → Install → optional model → functions, in the order of the
catalog → what concerns the whole entry, such as projections and drawing → API
Reference. A root page has the Entry map after the introduction and is divided by
its model; I/O is divided by what is read or written, and React by component. The
page is reference, so its complete tables are not hidden in
`<details>`. Examples may be ordinary code or shared sandboxes; do not add a
main interaction panel duplicating an object page.

## Section responsibilities

### Frontmatter and introduction

`title` is the exact entry path, such as `'@webmusic/audio/view'`, not a friendly
alias such as `'React'`. The description identifies the entry's purpose and
where related responsibilities are documented in one sentence.

Use 1–3 short paragraphs to position the entry and link excluded responsibilities.
Keep install to one line plus a link to the family page's Install section
(`/score/#install`, `/audio/#install`), which owns the full setup. Explain
which optional peers unlock which paths, checking manifest and implementation.
Publication is an external fact to verify, not something inferred from a local
version or tag.

### Entry map

The root page owns the complete package subpath inventory, derived from the
manifest. A capability page needs no map: its introduction links the inventories
of its classes and its tags, and its API Reference has a table for each smaller
entry.

The `/headless` form belongs to the family's Headless inventory
(`/score/headless/`, `/audio/headless/`), and the `/element`, `/auto` and
`/global` forms to the family's Components inventory (`/score/element/`,
`/audio/element/`). Each inventory has one section per capability and one below it per
function, so link the anchor that fits — `/score/headless/#play`,
`/audio/element/#editor`. A single
object or tag still links to its own leaf page and a function to its section on
this page, and an inventory's selection or export tables are linked rather than
copied onto this page.

A local map helps readers choose an entry; it is not an independently maintained
release list. Link existing semantic owners or this page's sub-entry sections.
Do not list unpublished paths or assume a package has `/demos` merely because
the template gives it as an example.

Each row contains form, short purpose, and link, not an object's complete
reference.

### The model

Include a cross-form model only when needed to understand the function groups:
the decoded samples that Audio's analyses take, or the pitch basis that Score's
share. It stands before the functions. A diagram or choice table can explain how
forms relate.

Object options and lifecycle belong on object pages. Product direction and
future DAW/installation composition belong in PRODUCT; do not turn direction
into a claim of shipped capability. Kernel admission rules belong in the
architecture/Overview, not every API group.

### Modules and data functions

Under [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model)
the Install section says in a sentence or two whether anything on the entry is a
module, and links the Headless classes whose ports use the results. The ports are
explained on the pages of those classes (DEC-236).

### Functions and their subjects

A `## ` section is one function word of the catalog, `doc/shared/page-groups.ts`:
for Play Player, Instrument, Effect, Mixer, Modulation, MIDI, Recorder and Buffer;
for Analyze Session, Level, Signal, Harmony and Rhythm; for View Viewer, Editor,
Timeline and Live. It opens with one sentence and the links to the same function
in Headless and in Components, where they have it. Its subjects are `### `
sections. Leave out a word the entry has no function for, and put no other `## `
section between two functions: `check:docs` reports both a wrong order and a
missing link. A subject belongs to the function whose classes use it, and a
heading that other pages link keeps its text when it moves.

For APIs that supply or consume playback connections, consult
[PLAYER-BINDING.md](../design/PLAYER-BINDING.md). Explain the implemented structural inputs,
snapshot and update semantics, time units, command authority, and resource
ownership; link the owning Headless reference where it carries the lifecycle.
Pure analysis functions remain usable with explicit data. Proposed connection
types belong in the design specification until they are publicly exported.

A subject is a reader's task, such as offline rendering, drivers, or colormaps.
Each supplies:

- A short purpose, actual import path, and signatures.
- Parameters, options, results, units, defaults, failure, and boundary behavior.
- One understandable complete example, with imports, key input preparation,
  and necessary cleanup; no `…` in the operation it claims to demonstrate.

A signature sketch may accompany a complete example, but label the distinction.
If code depends on surrounding inputs, identify them rather than calling it a
standalone program. Explain whether awaiting an operation means preparation,
operation completion, or the end of playback.

A subject whose exports are in a smaller entry names its import path in the first
sentence or in its example. Use option prose instead of multiple equivalent
examples varying only an option value.

### API Reference

Reconcile each table's declared entry with its barrel. Use
`Export | Kind | Use it for`, with rows roughly in the order of the page. A row
links the section or the page that explains the name, unless its own words are
enough. Names that are used together may share a row. Types can stand at the end; do not hide them behind “etc.” or a description
of a group. The first table is the page's own entry; each smaller entry has its
table under a `### ` heading, or under a first column, that names it.

Choose accurate kinds: function, loader, adapter, driver, worker client,
protocol, constant, type, and class/factory when actually exported. Bridge,
Kernel, and aggregate roots follow the exceptions above; a fixed vocabulary
must not misrepresent their surface.

Values and types have identifiable owners. Keep navigation rows for root
exports whose full object/element/presenter references live elsewhere, without
copying their complete definitions. Another entry's exclusive export must not
appear as a member of this entry. Identify same-page sub-entries in their own
table/group.

Completeness is an author requirement. The documentation check holds the entry
pages of Kernel and Bridge, Bridge's root page, the UI Kit's pages and the
families' Play, Analyze and View pages to every export of their barrels, and the
last also to nothing else; for the families' roots, I/O and React it checks that
subpath names occur, not that every export has a row. Snippet compilation cannot
prove that unshown members have been documented.

### Limited Styling exceptions

A React entry that renders its own DOM and has no other owning page may explain
its own public tokens/parts in an open section, following the Component
template's source verification requirements. Link wrapped Element/presenter
styling instead of copying it.

The UI root may explain shared style installation and link Theming; an object's
tokens and parts are its style contract, on its family page. Pure data or
Headless APIs do not acquire unrelated Styling sections.

## Acceptance

- Title, paths, dependencies, signatures, options, and defaults agree with the
  release surface; publication-dependent setup is appropriately verified.
- The root inventory is complete; local capability navigation uses that source
  and every export has a semantic owner.
- Reconcile reference tables manually: types, classes, factories, and same-page
  sub-entries are neither omitted nor mixed with foreign exports.
- Examples prepare key inputs and model the failure/cleanup they demonstrate;
  run `npm run check:doc-snippets` for supported fences and literal sandbox code.
- Exercise browser-dependent examples. An editor mounting or types passing is
  not proof that execution succeeds.
- Links reach actual explanations. Check the blind spots in
  [Conventions](DOCS-CONVENTIONS.md), recording remaining work only in
  [STATUS.md](../STATUS.md).
