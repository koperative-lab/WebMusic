# Styling: a contract for every part, rules and skins over it

Status: accepted direction, in delivery
([DEC-101](../DECISIONS.md#dec-101--every-display-part-is-declared-a-style-is-tokens-rules-and-skins-and-visual-design-is-the-default-theme)).
Rounds 1 and 2 below are done; later rounds are targets, not current API.
Layers and public entries: the UI Kit's root entry, beside `THEME_TOKENS`,
and each presenter entry; the Score and Audio `/element` entries; Kernel
`/module` (the project schema); and Bridge `/component`.
Source today: [theme.ts](../../packages/ui/src/theme.ts) and
[style.ts](../../packages/ui/src/style.ts) in the UI Kit,
[settings.ts](../../bridges/score-audio/src/component/settings.ts),
[theme.ts](../../bridges/score-audio/src/component/theme.ts) and
[mount.ts](../../bridges/score-audio/src/component/mount.ts).
Owning references: the [UI contracts](../../packages/ui/README.md#6-styling-model)
and the [Bridge API](../../doc/src/content/docs/bridge/api.mdx).
Delivery owner: [STATUS](../STATUS.md), STYLE-01.

## User task and boundary

A person building a synthesizer, an effect or a plugin wants it to look like
their own instrument: a faceplate, their own knobs and switches, lamps, type
and spacing, not only another set of colours. In `0.4.0` a theme is nineteen
shared roles, twelve of them colours; one box can be given `--wm-` custom
properties and nothing else; which properties exist is found by reading the
stylesheets a presenter happens to install, so a knob, which paints through
SVG attributes, lists none; a value may not load anything, so no image or
font reaches a component; and the drawing of a control is fixed in code.

The packages define the contract and apply it; an editor draws it
([DEC-095](../DECISIONS.md#dec-095--the-packages-are-what-a-component-runs-on-editors-are-tools-built-on-them)).
Everything here that a component needs while it runs is in the packages, in
one of their three forms ([Package forms](PACKAGE-FORMS.md)): a developer
writing code, with no graph editor, styles a presenter or an Element with the
same contract, rules and skins. A theme panel, an inspector that lists parts
and states, a skin editor and a code view are an editor's.

The packages ship no materials: no skeuomorphic knob, texture or font. They
ship the default theme, which is [Visual design](VISUAL-DESIGN.md), and the
means to replace any part of it with an author's own.

This contract adds no second styling vocabulary. It extends the token chain,
the parts and the two style records that already exist (DEC-085, DEC-088,
DEC-090).

## Three depths

A style is three things, each reaching further than the one before. The
nearest declaration wins, as today.

| Depth | What it sets | Kept as | Reaches |
|---|---|---|---|
| Tokens | A value every part that reads the token takes | `--wm-` custom properties (DEC-085, DEC-088) | Colour, and from this contract line, shape, depth, type, spacing and motion |
| Rules | Declared properties of one named part, in one state | A part, a state and declarations | Anything CSS draws on that part: fills, gradients, borders, shadows, type, an image from a declared asset |
| Skins | How a control is drawn | Layers driven by the control's value | A drawing the presenter does not have: a rotated image, a film strip, a cap on a track, a lamp |

Code is a view of the same data, not a fourth depth: rules are a part, a
state and declarations, which an editor may show and take as CSS text, and a
skin is plain JSON.

## The default theme

[Visual design](VISUAL-DESIGN.md) is the look of the packages while nothing
is set: every token's fallback, every presenter's own stylesheet and every
default drawing. It stays required for what the packages and the
documentation site draw themselves, and for an editor's own interface. It
does not bind a style an author gives a component or an app: colour for
ornament, round corners, shadows, gradients and images are theirs to use.

Two rules of Visual design are behaviour, not look, and hold under any
style: a component shows all of itself in its box (DEC-099), and keyboard,
focus and state feedback survive (a focus ring may be restyled, not removed).

## Style contract

Every presenter and every Element declares what of it can be styled, as
data. A host lists it, an editor draws it, and a test holds the rendered
DOM to it; nothing is found by reading stylesheets.

```ts
interface StyleContract {
  readonly name: string;                       // 'knob', 'transport', 'audio-meter'
  readonly parts: readonly StylePart[];
  readonly states: readonly StyleState[];
  readonly tokens: readonly StyleToken[];
  readonly uses?: readonly string[];           // contracts of the presenters it is made of
  readonly skin?: 'range' | 'switch' | 'trigger';
  readonly attributes?: readonly string[];     // an Element's attributes that are style
}
interface StylePart { readonly name: string; readonly kind: 'box' | 'text' | 'shape' | 'icon' | 'canvas'; readonly role: string; readonly states?: readonly string[] }
interface StyleState { readonly name: string; readonly selector: string; readonly on: 'root' | 'part' }
interface StyleToken { readonly name: string; readonly kind: StyleValueKind; readonly part?: string; readonly via: readonly string[]; readonly fallback: string }
```

- A part's `name` is its `part` token, the same word `[part~="…"]` and
  `::part()` select. Its `kind` says which property groups apply: a `shape`
  takes SVG paint, a `canvas` takes only the tokens its painter reads.
- A state is a selector the presenter already sets — `aria-pressed`,
  `aria-disabled`, `data-state`, `:hover`, `:focus-visible` — under one name.
- A token entry is the presenter's own `--wm-<presenter>-<role>` with the
  tokens it falls back through (`via`), ending in a shared role where one
  says the same thing, and the literal after them (`fallback`).
- An Element's contract is its own parts and tokens plus the contracts in
  `uses`. Its `attributes` name the attributes that give it a look (a note
  colour, a meter's theme), so a box that inherits its style sets exactly
  those aside in place of the name pattern of DEC-094.

The contracts are data exported from the UI Kit's root entry, as
`THEME_TOKENS` is: the kit publishes a subpath only for a presenter, and the
data reads no browser global. An Element exposes its own as a static `styleContract`, as it exposes
`hostFit`. Bridge `/component` passes on the contract of a control kind or
an official component, so a host that mounts components need not import the
kit for it.

**Held by tests.** For each contract: every `part` the presenter renders is
declared and every declared part is rendered; every `--wm-` token its
stylesheet or inline declarations read is declared with that chain; every
node that paints (a fill, a stroke, text) is a declared part or lies inside
one; and static declarations are in the stylesheet, at zero specificity,
with inline styles left to geometry that changes with data.

**Consequence for the knob and the fader.** Both carry their static
declarations inline today, so that a host with no stylesheet still shows a
correct control; an inline declaration cannot be overridden by a rule. Their
static declarations move to `knobStyle` and `faderStyle`. A host that mounts
either with `stylesheet: false` installs that exported stylesheet itself, as
it already does for most presenters.

## Tokens

`THEME_TOKENS` stays the list of shared roles and grows; nothing in it is
renamed or removed, and each new role falls back to the value in effect
today, so nothing looks different until a role is set.

| Group | Roles added | Fallback today |
|---|---|---|
| Line | Line width | `1px` |
| Shape | A radius for marks such as thumbs and caps, beside the control and component radii | `0` |
| Depth | A shadow for a raised part, one for a sunken part, one for a floating card | `none`, `none`, the card's shadow |
| Fill | A background for a component's frame and one for a control, which may be a gradient or a declared image | The surface role |
| Type | A size and a weight for control text; a size, spacing and case for captions | The values in each stylesheet |
| Space | The inset of a component's frame and the gap between a strip's controls, both already read and now listed | Each presenter's own; `0` in a strip (DEC-098) |
| Motion | A duration and an easing for state changes | `0s` |

`ThemeTokenKind` gains the kinds these take: `paint`, `shadow`, `number`,
`time`, `easing` and `keyword`. The roles are `--wm-line-width`,
`--wm-mark-radius`, `--wm-shadow-raised`, `--wm-shadow-sunken`,
`--wm-shadow-floating`, `--wm-component-background`,
`--wm-control-background`, `--wm-font-size`, `--wm-font-weight`,
`--wm-caption-size`, `--wm-caption-spacing`, `--wm-caption-transform`,
`--wm-component-padding`, `--wm-control-gap`, `--wm-motion-duration`,
`--wm-motion-easing`, and `--wm-focus`, the colour of a focus outline a
presenter draws itself. A test holds every role to at least one reader in the
kit's stylesheets. The controls, the knob and the fader read the new ones
(round 2); the other presenters follow in round 3.

## Rules

A rule sets declared properties of one part.

```json
{"target": "dial", "part": "knob-arc", "state": "pressed", "declarations": {"stroke": "#e8b100", "stroke-width": "4"}}
```

| Field | Meaning |
|---|---|
| `target` | In a theme: a control kind (`dial`, `toggle`) or an official component's name (`keys`, `meter`), or absent for every box. Absent in a box's own rules |
| `part` | A part of the target's contract; absent for the box's root |
| `state` | A state of the target's contract; absent for every state |
| `declarations` | CSS properties and values |

A project file may come from anyone, so the Bridge decides what is written,
as for a setting (DEC-085):

- **A part and a state must be in the contract.** A rule for an unknown part
  or state is left out without an error, so a project written for a later
  presenter still loads.
- **A property must be in the style vocabulary**: fill, stroke, shape, depth,
  type, spacing, size, motion and SVG paint. Properties that change what a
  part is or where it sits — `display`, `position`, `content`, `z-index`,
  `pointer-events` — and unknown properties are left out.
- **A value loads only a declared asset.** `url()`, `image()` and their kind
  are refused as before; `asset(<id>)` names an asset of the project
  ([Assets](#assets)).

Rules compile to `[part~="…"]` selectors of zero specificity, written after
the presenter's own, and are adopted as one constructed stylesheet in the
root that holds the part: the component's root, and the shadow root of an
Element that has one. One selector form therefore serves light-DOM and
shadow-DOM Elements, with no `::part()` chain through nested roots.

## Cascade

Later wins; all of it is zero specificity, so any selector a page writes
wins over all of it, and DEC-088 rule 5 holds.

1. The presenter's own stylesheet: the default theme.
2. The frame's control size (DEC-098).
3. The app's theme.
4. The component's theme: tokens, then rules by target.
5. The box's own tokens, then its own rules.
6. Within one source, a rule with a state after one without.

`styling: 'inherit'` (DEC-090) sets aside the same sources as today and the
new ones with them: a box that inherits is written none of its own tokens,
rules or skin, and a component that inherits neither its theme's nor any
box's. What is set aside stays in the project.

Layers (`@layer`) are not used: the presenters' stylesheets are unlayered,
and an unlayered rule wins over every layered one.

## Skins

A skin replaces how a control is drawn and nothing else. The presenter keeps
the focusable root, its ARIA, the pointer and keyboard gestures, the focus
ring and the value; the skin is given a frame and paints it.

```ts
interface SkinFrame { readonly value: number; readonly on: boolean; readonly disabled: boolean }   // value is 0…1
interface ControlSkin { readonly size?: {readonly width: number; readonly height: number}; mount(host: HTMLElement): SkinView }
interface SkinView { paint(frame: SkinFrame): void; destroy(): void }
```

- A presenter whose contract names a `skin` kind takes a `skin` option:
  `range` for the knob, the fader and the slider and dial of `/controls`,
  `switch` for the toggle, `trigger` for the button. Without the option it
  draws as it does today.
- `createLayeredSkin(definition, assets)` in the UI Kit's root entry makes a skin
  from data: a design size and a list of layers. A layer is an `image`, a
  `strip` (one frame of a film strip by value), a `rotate` (an image or a
  shape turned between two angles), a `slide` (moved between two points), a
  `fill` (revealed by value along an axis), a `shape` (an SVG path) or a
  `text` (the formatted value). A layer may be shown only while `on`, or
  only while off.
- Every layer is a node with the part `skin-layer` and its own name beside
  it, so rules and states reach a skin's layers as they reach a presenter's
  parts.
- A skin fits its box (DEC-099): it is laid out at its design size and scaled
  to the box, keeping its proportions. Its `size` is the control's natural
  size where a host asks for one.
- A skin a developer writes in code implements `ControlSkin` directly. A
  skin in a project is always a layered definition.

Surfaces drawn on a canvas — meters, scopes, spectra, waveforms — take
tokens through their paint roles and no skin in this delivery
([Later](#later)).

## Assets

A rule or a skin loads nothing the project does not declare. An image or a
font is a project asset like a score or a recording: an entry in the
project's `assets`, named by its ID in `asset(<id>)` or in a layer's `asset`.
The Bridge resolves it as it resolves other assets, through the host's
resolver or the `embedded` bytes of an exported component (DEC-095), and
writes the resolved address itself. Only images (PNG, JPEG, WebP, AVIF, GIF
and SVG shown as an image) and fonts (WOFF2, WOFF, TTF, OTF) are resolved
for a style; an SVG is never inlined, so nothing in it runs. A theme's fonts
are a list of family names with the asset each loads from.

## Where a style is kept

| Scope | Tokens (today) | Rules | Skins | Fonts |
|---|---|---|---|---|
| A box | `config.style` | `config.rules` | `config.skin` | — |
| A component | `layout.style` | `layout.rules`, with `target` | `layout.skins`, by control kind | `layout.fonts` |
| An app | The page's root rule (DEC-088) | The host's page | The host's page | The host's page |

Kernel keeps the three new `layout` keys as plain data under the project's
limits, as it keeps `layout.page`; what they mean and what of them is safe
to apply is the Bridge's. `rules` and `skin` join `attributes`, `style` and
`styling` as keys a host keeps beside a module's options
([Package forms](PACKAGE-FORMS.md#saving-and-restoring)).

## What is an editor's

A theme panel grouped by role and by kind; an inspector that lists a box's
parts, states and properties from its contract, with where each value comes
from and a way back to it; forcing a state to look at it; picking a part by
pointing at it; a skin editor that places layers and imports a film strip;
an asset list; and a code view that shows rules as CSS text and a skin as
JSON. None of it is a package surface. The object names an editor gives
controls stay its own (DEC-097): a rule's `target` is a control kind or a
component's name.

## Ownership and lifetime

| Resource | Created by | Released by |
|---|---|---|
| The compiled stylesheet of a theme or a box | `mountComponent`, or a host through the Bridge's compile and apply functions | The component's `destroy`, or the next apply |
| An adopted stylesheet in an Element's shadow root | The same apply | The same; the root's own sheets are never removed |
| A resolved asset address (an object URL) | The Bridge's style-asset resolver | The component's `destroy` |
| A loaded font face | The same resolver | The component's `destroy`; a face another component still uses stays |
| A skin view and its nodes | The presenter, on mount or when its skin changes | The presenter's `destroy`, or the next skin |

A late asset is applied when it arrives and dropped when its component is
gone. A rule or a skin that fails validation is left out and reported
through the component's `onError`; the control keeps its default drawing.

## Development sequence

Ten rounds. Each ends with its tests, references and `npm run check`.

| Round | Where | Delivers |
|---|---|---|
| 1 | Documents | This contract, DEC-101, STATUS STYLE-01 and Visual design as the default theme |
| 2 | UI Kit root entry, `/controls`, knob, fader | Contract types, the style vocabulary and the added roles; contracts of the controls, the knob and the fader held by tests; their static declarations in stylesheets |
| 3 | UI Kit | Contracts of every other presenter; parts and states made uniform; the coverage test over all of them |
| 4 | Score, Audio | Each Element's `styleContract`; paint roles for canvas surfaces; no colour a canvas draws from a literal |
| 5 | Kernel `/module`, Bridge `/component` | `layout.rules` and a box's `rules`: validated, compiled, adopted in every root and carried by exported components; the frame's own parts |
| 6 | UI Kit root entry, `/controls`, knob, fader | The skin port and layered skins |
| 7 | Kernel `/module`, Bridge `/component` | `layout.skins`, a box's `skin`, `layout.fonts` and `asset()` resolved from declared assets; exported components embed them |
| 8 | Studio | The Inspector's style from the contract — parts, states, properties, origin; the theme by group and by kind; stylesheet reading removed |
| 9 | Studio | Skins assigned and edited, style assets, code views of rules and skins |
| 10 | Both repositories | Runner checks, references, the release gates and the `0.5.0` notes, shared with the parameter framework developed on `parameter-framework` |

## Compatibility

`0.4.0` is published, so every change is additive but two. A project written
by `0.4.0` opens unchanged and looks the same: `config.style` and
`layout.style` are the tokens of this contract, `styling` chooses as before,
and every new role falls back to today's value. `THEME_TOKENS` keeps its
nineteen entries and gains seventeen.

- `ThemeTokenKind` gains members, so code that switches over it
  exhaustively no longer compiles until it handles them.
- A knob or a fader mounted with `stylesheet: false` needs `knobStyle` or
  `faderStyle` installed by its host.

A project that carries `layout.rules`, `layout.skins` or `layout.fonts` is
refused by `0.4.0`, whose schema names its fields; the `0.5.0` notes say so.

## Acceptance

| ID | Scenario |
|---|---|
| STYLE-A1 | Every presenter and Element has a contract; the parts it renders and the tokens it reads are the ones declared, and every painted node is in a declared part |
| STYLE-A2 | Each added role takes its fallback as a setting and changes at least one part; with none set, every presenter's computed style is what `0.4.0` drew |
| STYLE-A3 | A rule for a declared part and state is applied in a light-DOM presenter and inside an Element's shadow root; one for an unknown part, state or property, or with a value that loads, is not |
| STYLE-A4 | A box's rule wins over the theme's for the same part, a rule with a state over one without, and a page's own selector over both |
| STYLE-A5 | A box or a component that inherits is written none of its own tokens, rules or skin, keeps them in its record and takes them back in place |
| STYLE-A6 | A control with a layered skin keeps its role, name, value, keyboard and focus ring; each layer kind follows the value; removing the skin restores the default drawing |
| STYLE-A7 | A skinned control fits its box at its natural size and in a smaller one, with nothing cut off (DEC-099) |
| STYLE-A8 | `asset()` and a layer's `asset` resolve only to declared image and font assets; an undeclared ID, another media type and `url()` load nothing |
| STYLE-A9 | An exported component, as a module and complete in one file, shows the theme, rules, skins and fonts its project holds |
| STYLE-A10 | A project of `0.4.0` loads and looks the same; one with rules and skins round-trips |
| STYLE-A11 | In Studio a part's property set in the Inspector changes that box at once, a rule set in the theme changes every box of its kind, and both are there when the file is reopened |
| STYLE-A12 | In Studio a control given the author's own film strip and a faceplate image turns with its value and exports with both |

Package tests cover STYLE-A1 to A10; A11 and A12 are Studio's and the
private runner's, where what is seen is checked by the owner.

## Later

Not in this delivery, and recorded in STATUS: a painter port for canvas
surfaces, so a meter or a scope can be drawn by an author's own code, which
needs a place to run that code apart from the page; CSS text accepted by the
packages, beyond the rules an editor writes as text; a theme as a file of
its own, shared between projects; and the packages' attribute catalog, which
editors still read from the documentation site.
