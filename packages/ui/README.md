# @webmusic/ui

Accessible, domain-neutral DOM presenters for music software.

```text
caller-owned state (a Headless instance, a store, a controller)
        + a small structural binding
        + a @webmusic/ui mount* presenter
        = accessible, styleable music UI
```

The package knows no Score, Audio, kernel or framework types. It registers no
Custom Elements and owns no audio resource. It ships neutral default presenter
styles, but no application brand theme, palette presets or theme provider.
A presenter receives a structural binding, mounts into a caller-supplied
`HTMLElement` or `ShadowRoot`, and returns an explicit cleanup handle.

Its most common specialization inside this repository is the Component
equation:

```text
domain Headless instance + @webmusic/ui presenter
             composed by the concrete Element class
                          = Component
```

There is no per-component Element Adapter layer. The browser needs an
`HTMLElement` class; that concrete class is the composition root, mapping its
own attributes, properties, events and resource ownership straight into a
presenter's binding.

This document explains **why the layer is shaped this way**. For per-entry API
reference and runnable examples see the [UI Kit documentation][docs] and its
[object families][docs-presenters]. The
[Score architecture](https://github.com/koperative-lab/WebMusic/blob/main/packages/score/ARCHITECTURE.md)
describes domain composition, and this README defines the presenter contracts.

For setup, changes and validation, use the
[contribution guide](https://github.com/koperative-lab/WebMusic/blob/main/CONTRIBUTING.md).
Use the public presenter references and source types to establish implemented behavior.

---

## 1. Why this layer exists

Music UI usually arrives in one of two unhappy shapes. Either the controls are
welded into a component library — you inherit its framework, its markup and its
theme, and you cannot reuse the logic underneath — or there are no controls at
all, and every application rebuilds knobs, transports and meters, usually
without keyboard or screen-reader support.

Three groups of consumers want incompatible things from the same code:

- an application author who wants working music components today;
- an application author who wants their own UI on top of trustworthy domain
  logic;
- an integrator who wants our markup and accessibility, but their own element
  API, tag names and styling.

Satisfying all three requires that presentation and domain be separable at a
seam that is **an interface, not an inheritance chain**. That seam is the
structural binding. Everything else in this package follows from it.

## 2. Position in the architecture

`@webmusic/ui` sits beside the domain families, never underneath them:

| Package | Role | May depend on ui? |
|---|---|---|
| `@webmusic/kernel` | zero-domain contracts and pure logic | no |
| `@webmusic/ui` | DOM presenters and presenter-owned styles | — |
| `@webmusic/score` | symbolic music domain | yes, optional peer |
| `@webmusic/audio` | digital audio domain | yes, optional peer |
| `@webmusic/bridge` | score ↔ audio coordination and the component runtime | yes, optional peer |

Rule 4 of the repository's [architecture](../../.agents/ARCHITECTURE.md) states
the constraint the package lives under: UI is a presenter, not a domain — it
owns reusable styles, small structural presenter contracts and disposable DOM
presenters, may apply caller-supplied `--wm-*` values, has no dependency on
kernel, score or audio, and must not touch `window`, `document` or
`customElements` merely on import.

**ui is an optional peer of both families.** A headless-only install never pulls
the presenter package. "Optional" describes installation, not runtime
degradation: the family entries that compose presenters (`/element`, `/auto`,
`/view/render`, `/analyze/render` and `/react` of both families) and Bridge's
`/component/element` and `/app` import ui statically, so opting into them means
installing one compatible `@webmusic/ui` explicitly. The build gate enforces
exactly this — a build entry may reach an optional peer only if the policy
allowlist names it.

## 3. The core contract

Every presenter is one function and one handle:

```ts
const handle = mountX(host, binding, options);

handle.element;   // the presenter's root node inside the host
handle.update();  // re-read binding.snapshot() and repaint
handle.destroy(); // remove this presenter's nodes, listeners and subscription
```

This is the common binding shape. The signal objects pull each frame instead
(`read()` and `redraw()`), and the stage takes what to draw; the table at the
end of this section lists where the shape bends.

### The binding is a port, not a model

A player's transport is a toggle and a slider (DEC-115): two objects over the
caller's own player.

```ts
import {mountSlider, mountToggle, type RangeBinding, type ToggleBinding} from '@webmusic/ui/controls';

const listeners = new Set<() => void>();
player.on('timeupdate', () => listeners.forEach((notify) => notify()));
const subscribe = (notify: () => void) => { listeners.add(notify); return () => listeners.delete(notify); };

const play: ToggleBinding = {
  snapshot: () => ({on: player.playing}),
  setOn: (on) => (on ? player.play() : player.pause()),
  subscribe,
};
const seek: RangeBinding = {
  snapshot: () => ({value: player.seconds, min: 0, max: player.duration, float: true}),
  setValue: (seconds) => player.seek(seconds),
  subscribe,
};

const toggle = mountToggle(playHost, play, {label: 'Play', glyph: 'play', labels: {off: 'Play', on: 'Pause'}});
const slider = mountSlider(seekHost, seek, {label: 'Position', commit: 'release'});
// Later: toggle.destroy(); slider.destroy(); dispose the player separately if you own it.
```

Three deliberate choices are visible here:

**Pull, not push.** The presenter asks for a `snapshot()`; it is never handed
props to store. There is therefore no second copy of the truth to drift, no
diffing of state the domain already owns, and no ordering question about who
updates first. `subscribe(notify)` only says *when* to re-ask.

**Structural, not nominal.** A binding is an object literal satisfying an
interface. No base class, no registration, no framework adapter — a Headless
instance, a Redux selector, a signal, or a hand-written mock all qualify equally.

**Commands may be async.** Most commands return `void` or a `Promise`; the
presenter awaits, repaints from the authoritative snapshot, and routes failures
to `onError`.

Bindings are minimal by design and optional members change what renders: a
timeline without `seek` hides its seek control, a button without `release()`
flashes on a press instead of being held, a keyboard without `setNote` is read
but not played. A subscription is optional wherever a binding has one.

### The handle owns nodes, never domain objects

`destroy()` removes what the presenter created and nothing else: its own root
and style nodes, its listeners, timers and animation callbacks, and the binding
subscription. It never disposes a player, controller, analyser or
`AudioContext`, and it never touches caller DOM that was already in the host.

### Named node accessors are the stable route into presenter DOM

Presenters expose significant nodes on their handles — every control its
`element`, a button `flash()`, eq (`svg`, `emptyElement()`), timeline
(`ruler`, `lane`, `seek`, `regionElement(id)`), keyboard (`board`, `key(midi)`),
staff (`svg`, `note(column, diatonic)`), fretboard (`svg`,
`dot(stringIndex, fret)`), the harmony read-outs (`band(id)`, `item(id)`,
`segment(id)`, the nameplate's `symbol`), stage (`surface`, or
`canvas` for a canvas stage) and status (`message`).

This exists because decorating presenter output is a legitimate need and
`querySelector('.wui-control__fill')` is not a contract. Class-name internals and
node order may change in any release; the handle and the `part` tokens may not.

### Where the canonical shape deliberately bends

| Entry | Deviation | Why |
|---|---|---|
| `/signal` | each object pulls `read()` once per animation frame, or on `redraw()` with `animate: false`; the handle has `redraw()` and no `update()` | per-frame audio data must not round-trip through a change notification |
| `/stage` | `mountStage` binding pushes `render(surface)` instead of `snapshot()`; `mountCanvasStage` owns canvas sizing, DPR, resize, optional animation and status; `mountSurfaceSlider` adds domain-neutral pointer/keyboard/ARIA behavior to an existing surface; `mountScrollRegion` owns native viewport focus and optional scrollbar hiding | callers can provide arbitrary markup, a draw-only canvas port or a hit-test/value port without rebuilding lifecycle machinery |

## 4. Design principles

Each principle below is a rule the package actually holds itself to, followed by
the reason and, where one exists, the mechanism that keeps it true.

### 4.1 Domain-neutral by construction

No workspace dependency, no music-domain type in any signature. Levels arrive
as `ArrayLike<number>`, analysis results as plain objects, positions as plain
numbers — so Score can format a timeline in beats while Audio formats the same
presenter in seconds. *Enforced:* the dependency policy declares ui's workspace
dependencies and peers as empty in both directions; any added edge fails the
architecture gate.

### 4.2 Presenters, not components

The package never calls `customElements.define` and never subclasses
`HTMLElement`. It cannot own a tag name, an upgrade lifecycle or a registry —
those belong to the consumer, who may use Components, a framework, or
neither. *Enforced:* a source scan rejects `customElements` references (bare,
`globalThis.`, or property access) and `HTMLElement` subclassing anywhere in
`packages/ui/src`.

### 4.3 Borrow, never own

A presenter owns only what it created. This is what makes the same presenter
safe inside a Component that owns its `AudioContext` and inside an
application that shares one context across a page. Ownership questions are
answered once, at the composition root, not per presenter.

### 4.4 The binding is authoritative; the presenter is optimistic

A drag should feel instant, but the domain decides what actually happened. The
mature presenters paint the expected value immediately, invoke the command, and
repaint from the authoritative snapshot when it settles. Superseded commands are
tracked by revision so a late settlement cannot overwrite a newer frame, and a
failed command rolls its optimistic paint back.

### 4.5 A presenter never throws at its caller

Event handlers do not throw. `onError` is the single sink for snapshot failures,
caller formatter failures, `subscribe()` setup failures, synchronous command
throws, command rejections, structural rebuild failures and cleanup failures
during destroy. Without an `onError` those failures are absorbed silently and
the presenter keeps its last good frame. The rationale is blunt: a UI failure in
a music application must not take down the audio thread's owner.

### 4.6 One presenter per host

Each module keeps a `WeakMap` from host to handle; mounting the same kind of
presenter into the same host destroys the previous one first, while unrelated
caller DOM in that host is preserved. Re-rendering a component is therefore
idempotent instead of accumulating duplicate presenters. The most re-entrancy-
sensitive presenters (the controls and the envelope) claim
ownership *before* destroying the previous mount and re-check ownership after
every user callback, so a callback that remounts the same host cannot produce
two trees.

### 4.7 Accessible by construction, not by audit

Where a control is a pointer gesture over a drawing, a **real native control
drives the same command**:

- envelope renders four visually-hidden `<input type=range>` — one per ADSR
  stage, and one more for each stage that bends — that submit through the same
  path as dragging the curve;
- EQ's visually hidden frequency/gain ranges remain in tab order and announce
  hertz or decibels. In both the focus outlines the whole editor, and fills the
  handle or the point that the keys move;
- the timeline's seek is a visually hidden range over its lane.

Where the drawing is the control itself, it is the slider: `mountSurfaceSlider`
gives any surface the role, the value, the arrow keys, Home and End beside the
pointer, and the dial and the slider are made with it. A played keyboard owns
pointer, key and focus state for the notes its binding plays.

Decorative graphics are `aria-hidden` with `focusable="false"`; composite
controls announce themselves through `role="group"` with an overridable label;
`aria-valuetext` turns raw slider numbers into domain-meaningful announcements,
fed by the same formatter that produces the visible readout. Live regions are
used sparingly and deliberately: status uses a polite status for loading/empty
messages and an assertive alert for errors, and the nameplate and the wheel say
politely what they conclude. A playhead, a level and a trace are none, so what
moves on every frame does not flood a screen reader.

These are implementation mechanisms, not evidence of a completed library-wide
assistive-technology or device audit. Validate the composed interaction,
keyboard behavior, focus, labels and custom styling in the target browser and
assistive technology. Report the environments actually verified and any
remaining gaps when submitting a change.

### 4.8 Styleable without a theme system

See §6. Presenters include neutral default styles with customization hooks.
They do not provide application theme presets, a provider, registry or theme
store. What the kit provides is the vocabulary a host's theme is written in
(DEC-101): the shared roles (`THEME_TOKENS`) and each presenter's style
contract (`STYLE_CONTRACTS`), as data exported from the root entry.

### 4.9 Public parts, private internals

`part` tokens and handle accessors are contract; `wui-block__element` class
names are not. *Enforced:* string and template literals outside `packages/ui`
may not embed a `wui-*__` fragment. The scan is a literal-level tripwire against
real selector usage, not a sandbox — a runtime-composed selector still slips
through, and it deliberately leaves block-level names such as `.wui-control`
alone, since those are the documented hook for compatibility stylesheets.

### 4.10 SSR-safe at import

No module reads a browser global while being imported; every presenter derives
its `Document` from `host.ownerDocument` at mount time. *Enforced twice:* a
Node-environment test imports the whole source graph and asserts `document` is
undefined, and the package-export check imports every built ESM and CJS entry in
plain Node.

### 4.11 One entry per presenter

Eleven public subpaths plus the root barrel, `"sideEffects": false`, and
one runtime dependency: `vexflow`, with which `/pitch`'s staff engraves as a
score is engraved (DEC-157). Importing `@webmusic/ui/eq` pulls the EQ presenter
and its shared chunk, nothing else; because no entry registers anything on
evaluation, a bundler may drop every presenter an application does not name.
VexFlow says nothing of its own side effects, so a bundler keeps all 550 KB of
it with any file that imports it. The staff's file is the only one that does:
`/pitch` and the root barrel reach it, for a page that mounts a staff;
`/keyboard` and `/fretboard` never do, even without a bundler.
*Enforced:* exports, build entries and the side-effect declaration are
cross-checked in both directions, and the tests bundle a keyboard and a
fretboard from every entry that has them and bound what comes with each.

## 5. Runtime model

The controls and the envelope implement the full model described here; it is
the target every presenter converges on (see §9).

**Mount.** Build the style and root nodes, claim host ownership, append, wire
listeners, subscribe, paint the first frame. If anything in the mount tail
fails, a rollback tears down everything already created, releases ownership, and
rethrows — a half-mounted presenter is never left behind.

**Paint.** Read `snapshot()`, apply any in-flight optimistic overlay, compute
formatted text, then commit the whole frame at once. Each paint carries a
revision that is re-checked after every caller callback, so a formatter that
re-enters and produces a newer frame cannot be overwritten by the older one in
flight. A throwing snapshot or formatter leaves the last committed frame intact
and reports the error; when there is no last-good frame yet, the presenter
commits a hard-coded disabled fallback painted with the built-in formatters, so
a broken caller formatter cannot break the fallback too.

**Command.** Optimism is keyed by command kind, with one monotonic revision per
kind and at most one in-flight command each. A command superseded during its own
optimistic paint is never handed to the binding. On failure, that kind's overlay
is dropped and the presenter repaints from the binding while other kinds stay
optimistic. Stale settlements are discarded rather than repainting.

**Update re-entrancy.** `update()` is latched: a nested call sets a pending flag
and returns; the outer call drains it in a bounded loop. Failure to stabilize is
reported once as a synthetic `Error`, with the latch held closed during
reporting so an `onError` that calls `update()` again cannot loop.

**Destroy.** Idempotent. Bumps paint and command revisions so in-flight work is
neutralized, runs every cleanup even if one throws (the first error is retained
and reported once at the end), and releases host ownership.

## 6. Styling model

Three layers, with different contract strength:

| Layer | Example | Contract |
|---|---|---|
| Block class | `.wui-control`, `.wui-timeline` | public hook, safe to select |
| `part` token | `::part(toggle-root)`, `[part~="envelope-curve"]` | public, caller-extensible; `<presenter>-<role>` is unique to one presenter |
| Element class | `.wui-timeline__lane` | **private**, may change any release |
| Custom property | `--wm-timeline-region` | public, the intended styling surface |

Custom properties follow `--wm-<presenter>-<role>` and resolve through a
fallback chain to a shared semantic `--wm-<role>` token and finally to a
literal, so setting `--wm-accent` once re-themes many presenters while
`--wm-envelope-curve` re-themes exactly one.

**The style contract (DEC-101).** What of a presenter can be styled is
declared as data, not found by reading its stylesheet: `STYLE_CONTRACTS` gives
each presenter's parts, the states each can be styled in with the selector
the presenter already sets, its own tokens with the chain each falls back
through, the properties it writes from its data (`driven`, which a rule cannot
change), and the contracts it is made of. A contract with no parts is a
family of tokens several presenters read: `harmony` is the palette, type
scale and motion budget of the harmony and pitch read-outs.
`STYLE_PROPERTIES` lists the CSS properties a rule may set on each kind of
part. Every presenter has a contract, and `test/style-contract.test.ts` holds
each to what `test/style-renders.ts` mounts: the parts it renders are the ones
declared and no other presenter's, every HTML node is a declared part and
every SVG node is one or inside one, a property a rule may set is inline only
where the contract says it is driven, and every token it reads is declared
with the chain and the part that reads it
([Styling](../../.agents/design/STYLING.md), STATUS STYLE-01).

**Skins (DEC-101).** A presenter whose contract names a `skin` kind — the
slider, dial, toggle, button and message of `/controls` — takes a `skin`
option: a `ControlSkin` that is mounted in the presenter's focusable root and
painted with a `SkinFrame` (`value` on `0…1`, `on`, `disabled`, and the value
as `text` where the control reads one out). The presenter keeps the root, its
ARIA, the gestures and the focus ring; its own drawing is then not in the
document, and without the option it draws as it always has.
`createLayeredSkin(definition, assets)` makes a skin from data: one inline SVG
at a design size, with image, strip, rotate, slide, fill, arc, shape and text
layers, each a `skin-layer` part. An asset is a name the host resolves; the kit
ships no pictures, textures or finished skins. A skin writes attributes only, so
a rule overrides any paint, and its `size` is the control's natural one under the
control's own size tokens
(`src/skin.ts`, `src/internal/skin.ts`, `test/skin.test.ts`).

**Part names.** A part is `<presenter>-<role>`, the first `<presenter>-root`
(`timeline-root`, `timeline-lane`); no other presenter uses the name, so a rule
for it reaches that part alone. The node also carries the short token it has
always had (`root`, `label`, a control's own name on its root), which many
presenters share, and then the caller's. `partTokens(presenter)` in
`src/internal/dom.ts` writes both; a new node is named there, and gains an
entry in its contract and a state in `test/style-renders.ts` that shows it.

**Zero specificity.** Every stylesheet is passed through `zeroSpecificity`
(`src/internal/style.ts`): each selector goes inside `:where()` with only its
pseudo-elements outside, and the rules are put in the order the cascade gave
them, so a stylesheet resolves as it was written and any selector outside it
wins. Write a stylesheet with ordinary selectors and let the transform order
it. Two things follow. A stylesheet built from another's rules is built from
their source, not from the exported text, whose specificity is gone. And a
presenter that holds another installs its stylesheet after it, since the
later rule now wins.

Customization paths, in increasing invasiveness: declare `--wm-*` in CSS; add
your own class names and part tokens through the `classNames` / `parts` options;
select `::part()` on an open shadow root; reach a specific node through the
handle's named accessors.

Most mounts accept `classNames`/`parts`; each family page's API Reference lists the named slots.

The envelope, the EQ, the timeline, the stage, the status and the harmony and
pitch read-outs accept the outer-surface quartet:
`--wm-<presenter>-surface-background`, `-border`, `-padding`, and `-radius` resolve
through `--wm-component-background`, `-border`, `-padding`, and `-radius`, then
existing presenter and semantic fallbacks. `--wm-component-border` is a complete
border shorthand; `--wm-border` is a colour. Backgrounds accept `transparent`.
The timeline and the pitch read-outs have no padding by default, and a pitch
read-out has no background until `--wm-surface` is set. A control is its own box,
drawn with `--wm-control-border` and `--wm-control-background`, and a signal
object has a `--wm-<object>-border` and a `--wm-<object>-background`.

Set shared `--wm-surface`, `--wm-foreground`, `--wm-foreground-muted`,
`--wm-accent`, `--wm-accent-foreground`, `--wm-border` and `--wm-control-radius`
on the containing element. Specific surface/paint tokens and historical
compatibility prefixes retain their existing override positions. What is drawn
over a pressed fill takes `--wm-accent-foreground`, never a background, so a
transparent surface erases no label. Musical role palettes retain separate public
colour tokens. The envelope and the EQ draw `--wm-foreground` ink on
`--wm-surface`, as every plot does, and `--wm-envelope-*` and `--wm-eq-*` recolor
one of them; `--wm-surface-inverse` is the black keys of a keyboard alone, and
`--wm-foreground-on-inverse` what is written on them. Use
`--wm-font-family` for UI text and `--wm-font-mono` for fixed-width readouts;
component-specific overrides and legacy `--wm-font` fallbacks remain
entry-specific.

A compound owner should paint one outer frame. The harmony and pitch read-outs,
the timeline and the signal objects accept `surface: 'none'` to leave their frame
to that owner; marks, internal controls and palette remain independent. This
option also works with `stylesheet: false`. It avoids repeated borders and alpha
blending.

`stylesheet: false` skips stylesheet installation and propagates to children
owned by compound presenters. The harmony and pitch read-outs then write the same
declarations inline; other mounts require caller-supplied exported styles or
replacement CSS. The dial and the slider keep their box and paint in
`controlsStyle` (DEC-101), so a control mounted with `stylesheet: false` needs
it, or replacement CSS, to have a box. Inline styles cannot replace pseudo states, native range
pseudo elements, focus rules or container queries. Private `--wui-*` data and
resolution properties are not a second public theme system.

**Forced colors and focus.** The stylesheets whose marks are drawn, or whose
ground says what is on, carry a `@media (forced-colors: active)` block: those of the
controls, the envelope, the EQ, the timeline, the signal objects, the keyboard and the
display frame. It uses system colour keywords, since the system replaces any other
ground: `Highlight` for what is chosen or how far a value runs, `CanvasText` for a
mark. Focus is a 2px outline applied with `:focus-visible`, or
`:focus-within` where a visually-hidden native input backs a custom surface. It
is one line in every stylesheet: `--wm-focus` is its colour, and
`--wm-focus-ring` replaces it whole. It lies on the control, so an inverted cell
and a black key are outlined in the colour written on them, and a plot that a
page may invert in the colour of its curve. Disabled states are
reduced opacity plus a default cursor rather than a color change, so they
survive forced-colors mode.

**The legacy-compatibility pattern.** A migrated domain element keeps one
memoized `<style>` element in its own shadow root that maps its historical
variable prefix onto the presenter's `--wm-*` names — `--synth-*`, `--rc-*`,
`--wap-*` and friends. The legacy variable comes first in the chain,
so an application's existing declarations keep working. Where such a sheet
must select presenter internals it uses `[part~="token"].alias`, never
`wui-*__*`.

## 7. Ownership rules

| Question | Answer |
|---|---|
| Who creates the host? | the caller, always |
| Who owns nodes inside the host? | the presenter owns only what it appended |
| Who owns the domain object? | the caller; `destroy()` never disposes it |
| Who owns an `AudioContext`? | whoever created it — never a presenter |
| What does remounting do? | destroys that entry's previous handle for that host, preserves unrelated DOM |
| What does `destroy()` guarantee? | idempotent teardown, cleanup errors reported not thrown |

## 8. Deliberate non-goals

- **No application theme system.** Neutral default presenter styles are included; application brand themes, palette presets, providers and theme context are not.
- **No state management.** No store, no reducer, no event bus of our own.
- **No framework bindings.** No React/Vue/Svelte wrappers in this package; the
  mount/destroy pair fits any lifecycle.
- **No domain semantics.** No `AudioParam`s, automation curves, scheduling,
  playback maps or note models.
- **No universal parameter system.** A dial is one scalar; the envelope, the
  EQ and the curve are separate objects precisely because their interactions
  are not the same interaction.
- **No visual skinning of other DAWs.** Workflow patterns may be familiar;
  the visual language is WebMusic's own, and applications restyle it.

## 9. Where the kit is not yet uniform

The following notes describe package-specific compatibility boundaries.
They establish the behavior callers should account for, not a prioritized backlog.

- **Lifecycle machinery differs by module.** The controls and the envelope
  implement the full §5 model. The read-outs use a smaller subset suited to
  their input and rendering model; the stage and the signal objects own their
  resize observers, subscriptions and animation cleanup.
- **Optimistic isolation is per control.** In the EQ any update repaints every
  band from the authoritative snapshot, discarding a sibling's in-flight
  optimistic paint.
- **Motion policy is entry-specific.** The harmony read-outs resolve
  `motion: 'auto'` from ancestor `data-motion` and then the reduced-motion
  preference at mount. The signal objects and the canvas stage offer explicit
  `animate: false`. Inspect the owning entry when deciding whether animation
  should run.

## 10. Entry map

The kit holds **objects** (DEC-110): each draws one value, one drawn control or
one read-out over one binding. A component's interface — a transport strip, a
desk, a toolbar over a drawing — is written from objects by the component's
author. The documentation shows the objects in four families; grouping does
not change the npm subpath: the steps, a read-out, are an object of `/signal`.

| Entry | Objects | Family |
|---|---|---|
| `@webmusic/ui` | complete stable surface (barrel over published subpaths), with `THEME_TOKENS`, `STYLE_CONTRACTS` and the skin API | — |
| `@webmusic/ui/controls` | button, toggle, number, text, slider, range, dial, message, menu, tabs, list, multislider, matrix, preset grid; curve, pad, nodes, wavetable, modulation matrix; mapping overlay and tooltips | Values, Drawn controls |
| `@webmusic/ui/envelope` | ADSR envelope dragged by its handles | Drawn controls |
| `@webmusic/ui/eq` | EQ response curve and draggable bands | Drawn controls |
| `@webmusic/ui/timeline` | ruler, regions, loop, selection, playhead and seek | Readouts |
| `@webmusic/ui/pitch` | engraved staff read-out coloured by caller-supplied tone roles, exported with the keyboard and the fretboard | Readouts |
| `@webmusic/ui/keyboard` | keyboard read-out, played when its binding has `setNote` | Readouts |
| `@webmusic/ui/fretboard` | fretboard read-out whose window follows the hand | Readouts |
| `@webmusic/ui/signal` | level meter, waveform trace, spectroscope and history of an audio signal | Signals |
| `@webmusic/ui/harmony` | flow lane, nameplate, chip strip and wheel: read-outs for material that is still arriving | Readouts |
| `@webmusic/ui/status` | the shared ready/loading/waiting/empty/error status part every object and component shows (DEC-126) | — |
| `@webmusic/ui/stage` | the API a drawing is hosted in: a DPR-aware canvas or DOM stage and a slider drawn on any surface (DEC-127) | — |

The eighteen entries `0.4.0` published that drew a component's interface —
`/transport`, `/mixer`, `/recorder`, `/meter`, `/workbench` and the others,
deprecated by DEC-110 — are removed in `0.5.0` (DEC-176); a component draws
its interface from the objects above.

Canonical `part` tokens per presenter, plus every semantic custom property, are
listed on the [family pages][docs-presenters], each of which ends with the API
Reference of its entries.

## 11. Choosing a layer

- **Ready-made browser UI** — install a domain package plus `@webmusic/ui`,
  import the domain's `/auto` entry, use its Components, and theme with
  `--wm-*`.
- **Your own UI on our domain logic** — import a domain package's `/headless`
  entry. This path never reaches `@webmusic/ui` or Custom Elements.
- **Our markup, your element API** — import a domain package's side-effect-free
  `/element` entry, subclass an exported Element class, override its protected
  controller/binding/mount hooks, register your own tag.
- **Presenters without Components** — mount `@webmusic/ui` directly against
  anything satisfying a binding: a store, a controller, a signal, a mock.

## 12. Invariants and their enforcement

| Invariant | Mechanism |
|---|---|
| zero workspace dependencies and peers | dependency policy table, exact-match both directions |
| no `customElements`, no `HTMLElement` subclass in ui source | `checkUiCustomElementFreedom` source scan |
| `wui-*__` internals never referenced outside ui | `checkWuiInternalNamespace` literal scan |
| code-only domain layers never import ui | per-file workspace-import audit in the layer gate |
| every published entry imports safely in Node | built-entry import check + Node-environment SSR test |
| `sideEffects: false` is true | side-effect policy cross-check |
| exports ↔ build entries agree | export/build mapping check |
| optional-peer reach is allowlisted | static reachability check per build entry |

These checks participate in the root `npm run check` chain. The root
[package.json](https://github.com/koperative-lab/WebMusic/blob/main/package.json) owns the command definitions;
[CONTRIBUTING.md](https://github.com/koperative-lab/WebMusic/blob/main/CONTRIBUTING.md) explains the active CI scope and
verification workflow.

## License

Apache-2.0

[docs]: ../../doc/src/content/docs/uikit/index.mdx
[docs-presenters]: ../../doc/src/content/docs/uikit/index.mdx

For source contributions and release verification, see the
[contribution guide](https://github.com/koperative-lab/WebMusic/blob/main/CONTRIBUTING.md).
