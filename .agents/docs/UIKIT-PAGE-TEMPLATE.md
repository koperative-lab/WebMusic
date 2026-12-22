# UI Kit page template

This is the authoring contract for the UI Kit pages under
`doc/src/content/docs/uikit/`. Under
[DEC-110](../DECISIONS.md#dec-110--the-ui-kit-holds-objects-a-components-interface-is-its-authors-and-a-family-of-objects-is-shown-in-one-canvas)
the UI Kit holds objects: each draws one value, one drawn control or one
read-out over one binding. Objects are shown by **family**, one page and one
canvas each, whichever entry exports them. Source, catalogs and policies
determine the release surface; see [COMPONENTS.md](../COMPONENTS.md), not
counts or migration notes in this template.

[PRODUCT.md](../PRODUCT.md) defines the music interaction packages and their use
paths; [DESIGN-PRINCIPLES.md](../DESIGN-PRINCIPLES.md) and
[VISUAL-DESIGN.md](../design/VISUAL-DESIGN.md) guide what an object draws. This
file explains how to document one. Navigation belongs to
[DOCS-SITE-PLAN.md](DOCS-SITE-PLAN.md), verification to
[DOCS-CONVENTIONS.md](DOCS-CONVENTIONS.md), and outstanding work to
[STATUS.md](../STATUS.md) UIKIT-01.

## Pages and ownership

| Page | Owns |
| --- | --- |
| `uikit/index.mdx` | What the kit is for, one object mounted against application state, the families and the three integration choices |
| `uikit/<family>.mdx` | The family's canvas, then each object's import, interaction, binding, options, handle, accessibility and style contract, and last the API Reference of what its entries export for its objects |
| `uikit/theming.mdx` | The shared `--wm-*` roles every object resolves its tokens through |
| `uikit/styling.mdx` | Style contracts, part names, zero specificity, Elements' contracts, skins and every contract |
| `uikit/api.mdx` | The object entries, the shared exports, the shared presenter shape, the release boundary and the API Reference of the shared entries and of what only the root exports |

The shared presenter shape — host, mount, handle, replacement on one host,
destruction, errors and import safety — lives on the API page. A family page
links it and documents only how an object departs from it.

Every value and type `@webmusic/ui` exports has a row in one of these API
References, with its kind and the first sentence of its JSDoc (DEC-176): an
object entry's on the family pages of its objects — `/controls` between
Values and Drawn controls, `/signal` between Signals and Readouts — a shared
entry's and the root's own on the API page. The documentation check holds
each entry to them. The component-level entries `0.4.0` published were
removed in `0.5.0` (DEC-176).

## Supporting files

Here, `src/` paths are relative to `doc/`.

| File | Responsibility |
| --- | --- |
| `doc/shared/ui-presenter-catalog.ts` | `UI_PRESENTER_CATALOG`: every entry, its level (`object` or `shared`), summary and consumers. `UI_OBJECT_FAMILIES`: each family's slug, label, summary and objects (style contract name, entry and mount) |
| `src/lib/ui-object-demos/<family>.ts` | The family canvas: one caller-owned store, every object mounted with its defaults in its card, and cleanup |
| `src/lib/ui-object-demos/types.ts` | `objectCards`: one card per catalog object, in catalog order |
| `src/components/UiObjectFamily.astro` | The panel title, the shared canvas, the card sizes, the client mount and one feedback line |
| `src/components/UiStyleContracts.astro` | Each named object's parts, states and tokens, read from `STYLE_CONTRACTS` |

Verify members against `packages/ui/src/<entry>.ts` and its stylesheet. The
root API page or another family page is not an authoritative member list.

## Family page skeleton

````mdx
---
title: 'Values'
description: 'One sentence naming the objects and the binding they read.'
sidebar:
  label: 'Values'
  order: N
---

import UiObjectFamily from '../../../components/UiObjectFamily.astro';
import UiStyleContracts from '../../../components/UiStyleContracts.astro';

<UiObjectFamily family="values" />

One to three paragraphs: what these objects show, which entries export them
and what the canvas drives them from.

## Import

```ts
import {mountToggle} from '@webmusic/ui/controls';

const toggle = mountToggle(host, {
  snapshot: () => ({on: store.running}),
  setOn: (on) => store.setRunning(on),
  subscribe: (notify) => store.subscribe(notify),
});
// At teardown: toggle.destroy();
```

## A topic or an object

Interaction, ownership, geometry or timing that a table row cannot carry.

<details class="component-section">
<summary>API</summary>

Bindings, options, handle and accessibility.

</details>

## Styling

How the stylesheet is installed and what is driven by data.

<UiStyleContracts names="button toggle …" />
````

Order: canvas → introduction → Import → topics and objects, each with its API
block → Styling. A family with several entries may give each entry's objects
a section of their own, each with its Import and API block.

## The canvas

The canvas follows Visual design's demo rule: every object of the family is
mounted with its defaults over one store and works through its own gestures.
`objectCards` gives each object of the catalog a card of its own — its name,
then a body — and every card on every family page has the same width and
height (`--object-card-width`, `--object-card-body` in
`UiObjectFamily.astro`), 0.5rem from the next. An object with a size of its
own stands in the middle of its card; a drawing takes `fill`, and a read-out
with no width of its own is stretched to the card's (`data-stretch`). Fit an
object that is larger than its card through its own options — a narrower
host, `fitToWidth`, a compact density, a shorter plot — never by clipping
it. There is no State or Options strip, markup readout, Copy or Reset, and no
hint or event log; a failed load may show one line with Retry. Objects that
read the same value read it from the one store, so a reader sees them agree.
A family of read-outs follows Arabesque No. 1 on a visual clock that plays no
sound, and its seeking objects move that clock.

```text
@webmusic/ui/controls                                         Values
┌───────────────────────────────────────────────────────────────┐
│ ┌ BUTTON ──────┐ ┌ TOGGLE ──────┐ ┌ NUMBER ──────┐             │
│ │      ○       │ │      □       │ │ [ 64       ] │  …           │
│ └──────────────┘ └──────────────┘ └──────────────┘             │
└───────────────────────────────────────────────────────────────┘
```

## Section responsibilities

**Introduction.** What the objects show, when to choose them, and the entries
that export them. Leave members, options and styling to their sections.

**Import.** The smallest binding that mounts: snapshot, required commands and
`subscribe` where the interface wants it. Identify external inputs such as
`host` and `store`; do not call a fragment a standalone program.

**Topics.** Relationships a row cannot carry: binding ownership, notification
timing, command promises, geometry, pull or redraw, frame loops, and how an
object shows a value something else moves. Link
`/uikit/api/#the-shared-presenter-shape` for common behavior.

**API.** Complete tables grouped by the actual interfaces — State or snapshot,
Binding, Options, Handle — with types, defaults and missing-value behavior,
then a bold **Accessibility** block: roles, names, keyboard operation, focus
and live regions. Do not invent uniform members where an object's shape
differs.

**Styling.** How the stylesheet is installed, what `stylesheet: false` and
`'shared'` do, and which properties data drives. The parts, states and tokens
are the object's style contract: render it with `UiStyleContracts` and do not
copy tokens or parts into a hand-written table. Compatibility classes
(`classNames`) may keep a short table, since they are not in the contract.

## Acceptance

- The catalog, the canvas and the source agree: every object in a family is
  mounted in its own card, exported by its entry and listed in the page's
  `UiStyleContracts`. `doc/test/ui-object-families.test.ts` holds the first;
  the architecture check enforces the other two.
- Import, the API blocks, Accessibility and Styling are present; verify every
  member, default, class and part against source.
- Mount the canvas in a browser, wide and at phone width: every card has the
  same size and holds its whole object, every object answers its gestures,
  objects that share a value agree, the menu's choice card opens inside its
  own card, and a page change destroys every object.
- Follow [Conventions](DOCS-CONVENTIONS.md) for automated and manual checks;
  record remaining work in STATUS.
