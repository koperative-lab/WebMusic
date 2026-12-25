# Styling: a contract for every part, rules and skins over it

Status: implemented; the owner's acceptance is open
([DEC-101](../DECISIONS.md#dec-101--every-display-part-is-declared-a-style-is-tokens-rules-and-skins-and-visual-design-is-the-default-theme)).
All ten rounds below are done and belong to [`0.5.0`](../release/0.5.0.md).
Layers and public entries: the UI Kit's root entry, beside `THEME_TOKENS`,
and each presenter entry; the Score and Audio `/element` entries; Kernel
`/module` (the project schema); and Bridge `/component`.
Source today: [theme.ts](../../packages/ui/src/theme.ts) and
[style.ts](../../packages/ui/src/style.ts) and
[style-contracts.ts](../../packages/ui/src/style-contracts.ts) and
[skin.ts](../../packages/ui/src/skin.ts) in the UI Kit,
[settings.ts](../../packages/bridge/src/component/settings.ts),
[theme.ts](../../packages/bridge/src/component/theme.ts),
[rules.ts](../../packages/bridge/src/component/rules.ts),
[skins.ts](../../packages/bridge/src/component/skins.ts),
[style-assets.ts](../../packages/bridge/src/component/style-assets.ts) and
[mount.ts](../../packages/bridge/src/component/mount.ts).
Owning references: the [UI contracts](../../packages/ui/README.md#6-styling-model)
and the [Bridge API](../../doc/src/content/docs/bridge/api/index.mdx).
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
interface StylePart { readonly name: string; readonly kind: 'box' | 'text' | 'shape' | 'icon' | 'canvas'; readonly role: string; readonly states?: readonly string[]; readonly driven?: readonly string[] }
interface StyleState { readonly name: string; readonly selector: string; readonly on: 'root' | 'part' }
interface StyleToken { readonly name: string; readonly kind: StyleValueKind; readonly part?: string; readonly via: readonly string[]; readonly fallback: string }
```

- A part's `name` is a `part` token, the same word `[part~="…"]` and
  `::part()` select, and it is `<presenter>-<role>`: `timeline-label`,
  `knob-arc`, and `<presenter>-root` for the presenter's own box, always the
  first. No other presenter uses the name, so one selector reaches that part
  and nothing else — not a label of another presenter on the page, and not
  one inside a presenter this one holds, which a selector scoped by an
  ancestor would reach. The node also carries the short token it has always
  had (`root`, `label`, a control's name on its root), which presenters
  share and `0.4.0` published; the contract does not list those.
- Its `kind` says which property groups apply: a `shape` takes SVG paint, a
  `canvas` takes only the tokens its painter reads. Its `driven` lists the
  properties the presenter writes on it from its data — a fill's width, a
  band's colour — which a rule therefore cannot change, so an editor does
  not offer them.
- A state is a selector the presenter already sets — `aria-pressed`,
  `aria-disabled`, `data-state`, `:hover`, `:focus-visible` — under one name.
- A token entry is the presenter's own `--wm-<presenter>-<role>` with the
  part that reads it, the tokens it falls back through (`via`), ending in a
  shared role where one says the same thing, and the literal after them
  (`fallback`).
- A contract with no parts is a family of tokens several presenters read,
  which they name in `uses`: `harmony` holds the palette, type scale and
  motion budget the harmony and pitch read-outs share.
- An Element's contract is its own parts and tokens plus the contracts in
  `uses`, the presenters it mounts. Its name is its tag, and its own parts
  are `<tag>-<role>` (`score-grid-toolbar`); a renderer more than one
  Element of a package draws with names its boxes for the package
  (`score-staff-playhead`). A token names the part that reads it, which may
  be a part of a presenter it mounts, and names none where the Element
  itself or its canvas reads it. Its `attributes` name the attributes that
  give it a look (a note colour, a meter's theme), so a box that inherits
  its style sets exactly those aside in place of the name pattern of
  DEC-094; they are the ones the documentation site's catalog files as
  style, and a test of the site holds the two together.
- An Element colours the objects it mounts by setting a shared role on the
  part around them, from a value it reads on a part above under a private
  name. A custom property that names itself, in a fallback too, has no value,
  and the objects would take the kit's instead of the page's.

The contracts are data exported from the UI Kit's root entry, as
`THEME_TOKENS` is: the kit publishes a subpath only for a presenter, and the
data reads no browser global. An Element exposes its own as a static `styleContract`, as it exposes
`hostFit`. Bridge `/component` passes on the contract of a control kind or
an official component, so a host that mounts components need not import the
kit for it.

**Held by tests.** For each contract, against one rendering of the
presenter in the states that show all of it: every declared part is
rendered, and no part of a presenter it does not hold; every HTML node is a
declared part, and every SVG node is one or lies inside one, whose drawing
it is; every `--wm-` token its stylesheet or inline declarations read is
declared, with that chain and on the part that reads it; a property a rule
may set is written inline only where the part declares it driven; and every
stylesheet has zero specificity.

**Elements, held the same way.** Score and Audio each test every Element
against its contract with one shared reading of a mounted Element: bare, and
with each card it can open. The presenters it renders are in reach of its
`uses`; every node outside them is a part of its own; a property a rule may
set is inline only where declared driven; and every token its stylesheets
read on a rendered node, or its source reads at all, is a shared role, a
token of a presenter in reach, or declared — which is how a colour a canvas
takes from a token, named in script and in no stylesheet, comes to be in the
contract. A declared part or token that the source never names fails too, and
so does a rule that sets a custom property from itself.

**Zero specificity.** A presenter writes its stylesheet with ordinary
selectors and passes it through one transform, which puts each selector
inside `:where()`, leaves only its pseudo-elements outside, and orders the
rules as the cascade did — lower specificity first, source order within
one. The stylesheet therefore resolves as it was written, and everything
outside it wins over it: a page's selector, a rule of a theme, and a later
stylesheet of the kit. That last one is new, and has two consequences. A
presenter that holds another installs its own stylesheet after it, so its
rule for what it holds is the later one. And a stylesheet composed of
another's rules is composed from their source and ordered once, since a
rule already inside `:where()` has lost the specificity that ordered it.
An Element's or a page's rule that used to lose to the kit's on
specificity now wins; one such rule in `<score-synth-panel>`, which had
never applied, was removed so that the panel looks as it did.

**Consequence for the knob and the fader.** Both carry their static
declarations inline today, so that a host with no stylesheet still shows a
correct control; an inline declaration cannot be overridden by a rule. Their
static declarations move to a stylesheet, which `controlsStyle` carries. A
host that mounts a dial or a slider with `stylesheet: false` installs
`controlsStyle` itself, as it already does for most presenters.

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
`--wm-motion-easing`, and `--wm-focus`, the colour of the focus outline, which
`--wm-focus-ring` replaces whole. A test holds every role to at least one reader
in the kit's stylesheets, and one in each package refuses a focus outline that
does not read both. The controls, the knob and the fader read all of them
(round 2). Line width reaches everything (round 4): every border the UI Kit,
Score and Audio draw reads `--wm-line-width`, and a source test in each
package refuses a literal one. The frame round a mounted component and round a
nested one keeps the pixel its boxes are placed by (`COMPONENT_FRAME.rule`,
DEC-098). The component roles reach every presenter through its outer surface. The remaining roles — control fill and gap, the
three depths, type size and weight, the caption's and motion — are read by
the controls alone; the other presenters keep those values in their own
tokens, and are given the roles when a theme editor needs them
(STATUS STYLE-01).

## Rules

A rule sets declared properties of one part.

```json
{"part": "knob-arc", "state": "hover", "declarations": {"stroke": "#e8b100", "stroke-width": "4"}}
```

| Field | Meaning |
|---|---|
| `part` | A part of a contract, by its name: `knob-arc`, `timeline-label`, `dial-root`. The name says which presenter it is a part of, so a theme's rule needs no target beside it: it reaches that part in every box that renders it. The box itself is a part too, `component-box` |
| `state` | A state of that part's contract which the part declares; absent for every state |
| `declarations` | CSS properties and values; a `--wm-` token is a property here as well, set on the part for what is inside it |

A project file may come from anyone, so the Bridge decides what is written,
as for a setting (DEC-085):

- **A part and a state must be in the contract.** A rule for an unknown part
  or state is left out without an error, so a project written for a later
  presenter still loads. A theme may name any part of the UI Kit, of the
  official components' Elements and of the frame; a box only the frame's and
  those of what it shows.
- **A property must be in the style vocabulary** and apply to the part's
  kind: fill, stroke, shape, depth, type, spacing, size, motion and SVG
  paint. Properties that change what a part is or where it sits —
  `position`, `content`, `z-index`, `pointer-events` — unknown properties,
  and one the presenter writes on that part from its data (`driven`) are
  left out.
- **A rule may take a part out** (DEC-103): `display` is in the vocabulary
  with the single value `none`, for every kind of part. It is how a
  component placed in another's design shows only what that design wants —
  a scope without its readout or its faders. The Bridge writes it
  `!important`, the one declaration it writes so, since a part that lays
  itself out must still go; a presenter that fits its drawing to its box
  gives the freed room to the drawing.
- **A value loads nothing and outranks nothing.** `url()`, `image()` and
  their kind are refused as before, and so are a backslash, which spells a
  function's name without writing it, and `!important`, which would win over
  a page. A value also closes each string, comment and bracket it opens: one
  left open would take in the rules written after it, so it is refused with
  the rest, in a token, a rule and a skin's paint alike. `asset(<id>)` names an asset of the project ([Assets](#assets))
  in a `background` or `background-image`, or in a token such a property
  reads; it is written as that asset's address when the rules are compiled,
  and the declaration is left out while the asset has none.

A rule compiles to one selector of zero specificity,
`:where([part~="<part>"]<state>)`, with the state on the presenter's root
where that is what carries it, written after the presenter's own and adopted
in the root that holds the part. In the root a component is in — a page, or
its own shadow root — that is one stylesheet for the component, each rule
scoped to the component (`[data-wmc]`) or to one box (`[data-wmc-box]`), so
two components on a page keep their own. Inside the shadow root of an
Element that has one it is a stylesheet of that box alone, with no scope.
One selector form therefore serves light-DOM and shadow-DOM Elements, with
no `::part()` chain through nested roots, and because a part's name belongs
to one presenter the selector needs no ancestor to say which presenter is
meant.

The stylesheet is a constructed one where the root takes them, which follows
every `<style>` of the root wherever it is; elsewhere it is a `<style>`
appended after what it styles and put back there when the Element draws
itself again. An Element makes its shadow root when it is connected, so its
rules follow it there as the boxes are laid out. A shadow root inside
another Element's is not reached.

For a rule to win, what it follows must be at zero specificity: the UI Kit's
stylesheets are (round 3), and so are the stylesheets the Score and Audio
Elements install for themselves and for the presenters they mount, held by
their contract tests. The frame keeps its layout — where a box sits, how it
is sized — in selectors of their own, which a rule does not set.

## Cascade

Later wins; all of it is zero specificity, so any selector a page writes
wins over all of it, and DEC-088 rule 5 holds.

1. The presenter's own stylesheet: the default theme.
2. The frame's control size (DEC-098).
3. The app's theme.
4. The component's theme: tokens, then rules.
5. The box's own tokens, then its own rules.
6. Within one source, a rule with a state after one without.

`styling: 'inherit'` (DEC-090) sets aside the same sources as today and the
new ones with them: a box that inherits is written none of its own tokens,
rules or skin, and a component that inherits neither its theme's nor any
box's. What is set aside stays in the project.

Tokens and rules are two mechanisms: a token is inherited from where it is
set, a rule is a declaration on the part, so a part's rule decides over a
token only where both give the same property. The app's theme (item 3) is
the page's own today; the packages keep no rules for an app.

`ComponentHandle.restyle(project)` shows another version of the mounted
project's style in place — its theme's tokens and rules, each box's own
settings, style and rules — and rebuilds nothing, so an editor calls it as a
style is changed.

Layers (`@layer`) are not used: a page's reset in no layer (`* { padding: 0
}`) would then win over every stylesheet of the packages, where at zero
specificity it only ties with them and the later one wins.

## Skins

A skin replaces how a control is drawn and nothing else. The presenter keeps
the focusable root, its ARIA, the pointer and keyboard gestures, the focus
ring and the value; the skin is given a frame and paints it.

```ts
interface SkinFrame {
  readonly value: number; readonly on: boolean; readonly disabled: boolean; readonly text?: string;   // value is 0…1
  readonly modulation?: {readonly from: number; readonly to: number}; readonly modulated?: number;    // DEC-104, on the same 0…1
}
interface ControlSkin { readonly size?: {readonly width: number; readonly height: number}; mount(host: HTMLElement): SkinView }
interface SkinView { paint(frame: SkinFrame): void; destroy(): void }
```

- A presenter whose contract names a `skin` kind takes a `skin` option:
  `range` for the knob, the fader and the slider and dial of `/controls`,
  `switch` for the toggle, `trigger` for the button and the message. Without
  the option it draws as it does today. With it the control's own drawing is
  not in the document: the skin is mounted in the control's focusable root,
  which says `data-skinned="true"` and drops its own border, background and
  padding. A skinned dial shows no read-out of its own.
- A frame's `value` is the level on `0…1`: a knob's or a fader's value, `1`
  for a toggle that is on or a trigger while it flashes. `text` is the value
  as the control reads it out — a number, a message's text; a button and a
  toggle give none.
- `createLayeredSkin(definition, assets)` in the UI Kit's root entry makes a skin
  from data: a design size (`width`, `height`) and a list of `layers`, back to
  front. A layer has a `kind`, an optional `name`, a box (`x`, `y`, `width`,
  `height`, by default the whole design), an `opacity` and `show` (`on` or
  `off`: drawn only in that state).

  | Kind | Fields | Draws |
  |---|---|---|
  | `image` | `asset` | A picture |
  | `strip` | `asset`, `frames`, `axis` | One frame of a film strip, chosen by value |
  | `rotate` | `asset` or `path`, `from`, `to`, `origin` | A picture or a shape turned between two angles in degrees, about a point given as fractions of its box |
  | `slide` | `asset` or `path`, `from`, `to` | A picture or a shape moved between two points of the design |
  | `fill` | `asset` or `color`, `direction` | A picture or a colour revealed by value, growing `up`, `down`, `left` or `right` |
  | `shape` | `path` | An SVG path |
  | `text` | `color`, `size`, `font`, `align` | The frame's `text` |

  | `arc` | `radius`, `from`, `to`, `origin`, `stroke`, `strokeWidth`, `linecap` | A stroke round a point, from one angle toward another, drawn to the value (DEC-103) |

  A shape takes `fill`, `stroke` and `strokeWidth`; its fill is `currentColor`
  by default.
- A layer `follows` the value, by default. `follows: 'modulated'` draws it
  at the value its modulation has it at now, where the control knows that,
  and at the value otherwise. On an `arc`, `follows: 'modulation'` draws the
  part of the arc the modulation can reach, from its lowest to its highest,
  and nothing when the value is not modulated (DEC-104). A frame carries
  both as `modulation` and `modulated`.
- `normalizeLayeredSkin(value)` is the same reading of untrusted data that
  `createLayeredSkin` makes: it keeps the well-formed layers, bounds sizes,
  counts and names, freezes the result, and is `undefined` for what is no
  skin. `SKIN_LAYER_KINDS` lists the kinds.
- An `asset` is a name. The definition never carries an address: the host
  passes a record or a function that gives each name its address, and a
  layer whose asset has none draws nothing. The packages ship no pictures,
  textures, fonts or finished skins.
- A layered skin is one inline SVG with the part `skin-root`; every layer is
  a node with the part `skin-layer`, and a named layer has
  `skin-layer-<name>` beside it. The `skin` style contract declares the two
  fixed parts and the states `on` and `disabled`, which the root says as
  `data-on` and `data-disabled`. Everything a layer follows the value with is
  an attribute and every paint is a presentation attribute on the part's
  own node — a moved shape's on its group, a fill's colour on its viewport,
  a text's own colour as the `color` its fill follows — so a rule for the
  part overrides it and nothing is written inline.
- A skin fits its box (DEC-099): it is laid out at its design size and scaled
  to the box, keeping its proportions. Its `size` is the control's natural
  size: the knob and the fader read it under their own size tokens, so a
  control told to fill its box still fills it. Gestures stay the control's:
  a slider is told its `orientation` as before, whatever its skin draws.
- A skin a developer writes in code implements `ControlSkin` directly. A
  skin in a project is always a layered definition.

In a project a skin draws a control of a kind whose contract names a skin
kind: `button`, `toggle`, `slider`, `dial` and `message`
(`SKINNED_CONTROL_KINDS`). A component keeps one for a kind in
`layout.skins` and a box its own in `config.skin`; the box's wins, and a box
that inherits its style takes the component's.

- The Bridge reads a skin with the kit's `normalizeLayeredSkin` and then
  takes off a layer every `fill`, `stroke`, `color` and `font` that a rule's
  value could not be (`styleSkin`): one that loads, ends a declaration or
  carries `!important`. A layer's `asset` is resolved only to an image the
  project declares.
- A box its author did not size takes its skin's design size
  (`controlSize(kind, config, skin)`); a sized box keeps its size and the
  skin is scaled whole inside it.
- A skin's named layers are parts of what it draws: `skinStyleContract`
  adds `skin-layer-<name>` for each to the `skin` contract, in the states
  `on` and `disabled`, with `transform` driven where the value turns or
  moves the layer. A theme's rules may name the layers of every skin the
  component shows, a box's rules those of its own.
- A changed skin is shown in place: `restyle` mounts again only the controls
  whose skin, or the address of one of its pictures, changed. The control's
  value is its module's, so it shows the same one.

A knob and a fader that are not skinned draw the same two things as parts
of their own (DEC-104): `knob-modulation`, the reach as a thin arc along
the middle of the track, and `knob-modulated`, a mark at the value now;
`fader-modulation` and `fader-modulated` along the track. Their tokens are
`--wm-knob-modulation`, `-modulation-thickness`, `--wm-knob-modulated` and
`-modulated-width`, and the same under `--wm-fader-`. Both are hidden while
nothing modulates the value, and the mark while the value now is not known.
The reach's geometry is driven; its colour and weight are a rule's.

Surfaces drawn on a canvas — meters, scopes, spectra, waveforms — take
tokens through their paint roles and no skin in this delivery
([Later](#later)). A paint role is a token the Element's contract lists and
its painter resolves to a colour: a meter's fill, track, peak, muted and
warning colours, a waveform's wave, progress, playhead and region. A
spectrogram is drawn in its colour map, on which a region keeps a fixed
light line. A renderer called as a function, with no Element, takes its
colours as arguments and has plain defaults.

## Assets

A rule or a skin loads nothing the project does not declare. An image or a
font is a project asset like a score or a recording: an entry in the
project's `assets`, named by its ID in `asset(<id>)`, in a layer's `asset`
or in a font's `asset`. The Bridge resolves it as it resolves other assets,
through the host's resolver or the `embedded` bytes of an exported component
(DEC-095), and writes the resolved address itself, quoted.

- **Only images and fonts.** PNG, JPEG, WebP, AVIF, GIF and SVG are images;
  WOFF2, WOFF, TTF and OTF are fonts (`STYLE_ASSET_MEDIA_TYPES`). An asset's
  media type decides, and with none its file name. An undeclared ID, an asset
  of another kind — a score, a recording, a page — and bytes carried under
  another kind than the asset's resolve to nothing. An image asset is not a
  font and a font is not an image.
- **An SVG is only ever shown as an image**, in an `<image>` of a skin or a
  `url()` of a rule, never inlined, so nothing in it runs or loads.
- **Lazily.** Nothing is read until a rule, a skin or a font of the style
  that is shown names it. Without a host resolver an address is known at
  once: the carried `data:` URI, or the asset's URI resolved against `base`.
  A host's `resolveAsset` is asked for a style asset as for any other and
  gives an address as text, a `Blob` or the bytes; what it gives later is
  drawn when it arrives.
- **Fonts.** `layout.fonts` lists `{family, asset, weight?, style?}`. A
  family is letters, digits, spaces, hyphens and underscores; a weight is
  `normal`, `bold`, a number or a range of two; a style is `normal`, `italic`
  or `oblique`. A rule, a skin's text or a token names the family. Each is
  added to the document as a font face, where it reaches every shadow root,
  and all other text of the page as well: a document has one list of faces.
  So a family goes by a name of the component's own there, and what is drawn
  is the project with that name in its styles (`loadStyleFonts`' `named`);
  the project itself, and what is saved of it, says the author's. A page that
  sets its own text in one of them, as an app's page does, asks for the name
  (`ComponentHandle.withFonts`). Two components that declare one file each
  have it, and take it with them.
- **Exported.** A file complete in itself carries the bytes under the
  asset's URI, typed by its file name, as it carries a score's; an asset
  left out is read from its address.

## Text and media in a presentation

A presentation may hold text and media of the author's beside the boxes of
its modules (DEC-102): a **decoration** is a text, a picture — still or
animated — or a video. It plays nothing and is no control. The project keeps
them in `layout.decorations`:

```json
[{"id": "title", "kind": "text", "x": 0, "y": 0, "width": 240, "height": 32, "text": "Arabesque No. 1"},
 {"id": "cover", "kind": "picture", "x": 256, "y": 0, "width": 96, "height": 96, "asset": "cover", "fit": "cover", "alt": "A sun over hills"},
 {"id": "loop", "kind": "video", "x": 0, "y": 112, "width": 160, "height": 90, "asset": "loop"}]
```

| Field | Meaning |
|---|---|
| `id` | Its name: lowercase letters, digits and hyphens, and no other decoration's |
| `kind` | `text`, `picture` or `video` |
| `x`, `y`, `width`, `height` | Its place in the presentation's coordinates and its size, 1 to 4096 pixels; a decoration has no natural size |
| `text` | A text's words, at most 2,000 characters; line breaks are kept |
| `asset` | A picture's or a video's project asset, by ID |
| `fit` | How a picture or a video fills its box: `contain` (whole, the default), `cover` or `fill` |
| `alt` | What a picture or a video shows; without it the decoration is hidden from assistive technology |
| `rules` | Rules for this decoration alone |

- Bridge reads the list as untrusted input (`styleDecorations`): an item
  that lacks any of what its kind needs is left out, and at most 256 are
  shown.
- A picture is drawn from a declared image and a video from a declared
  video — MP4 by its file name, WebM by its media type, since a `.webm` file
  is a recording by its name — resolved as a style's pictures are
  ([Assets](#assets)). A video is muted, loops, has no controls and does not
  start by itself under reduced motion.
- Each is a part of the frame's contract: `component-text`,
  `component-picture`, `component-video`, of kind `box` with `width` and
  `height` driven. A theme's rule for the part reaches every one; a
  decoration's own `rules` are scoped to it and follow the theme's.
- They are drawn on the stage after the boxes, in the list's order, and the
  frame reaches round them as round the boxes. A host that places the boxes
  itself draws none, and a nested component's are not drawn.
- They are content: a component that inherits its style shows them without
  their rules, and `restyle` adds, changes and removes them in place, a
  playing video not starting again.

A decoration lying over a box is the author's to avoid, as one box over
another is; the packages do not refuse it. Writing one that a reader would
leave out — an ID with an uppercase letter, a size out of range — is
refused by `withComponentDecoration` with the reason (DEC-103).

## Fitting a component to a design

What DEC-103 adds, so that a component placed in another's presentation can
be made to look as if it had been drawn for it.

- **Parts taken out.** A rule's `display: none`, above.
- **A canvas painted from tokens.** A plot is a `canvas` part: a rule
  reaches its box, and what it paints comes from tokens its contract
  declares. The UI Kit's trace takes `--wm-trace-ink`, `-grid`, `-fill`,
  `-width`, `-level`, `-cursor` and `-background`, its spectroscope the same
  kind of names with `-held` for the held maxima, and its history with
  `-threshold`, `-mark` and `-peak`. Score's and Audio's Analyze components
  draw in the UI Kit's display frame (DEC-168), whose probe reads eight roles
  under each tag: `--wm-<tag>-foreground`, `-muted`, `-line`, `-active`,
  `-raised`, `-playhead`, `-warning` and `-danger`. The waveform views
  (`--wm-waveform`, `--wm-waveform-progress`, `--wm-audio-clip-wave`,
  `-playhead`, `-background`) and the piano roll (`--wm-score-view-note`,
  `-active-note`, `-background`) take every colour from tokens as well. Each
  is given to a property of the canvas, so it is read resolved and a change
  of it repaints the plot; a transparent one leaves its lines out.
- **A sized stage.** `layout.stage` is `{width, height}` in pixels, from 1
  to 16384. The stage is then that size with its corner at the
  presentation's origin: a background drawn for it stays where it was
  drawn, it does not scroll, and what lies outside it is not shown. Without
  it the stage is as large as what it holds and scrolls past 640 pixels
  (DEC-098). Whether a presentation has one is settled when it is mounted.
- **An arc in a skin.** The `arc` layer is a stroke of a radius round an
  origin, from one angle toward another, drawn to the value; its part is
  driven in `stroke-dasharray`.
- **A name under a dial.** A dial box's `caption` is shown under it as the
  part `dial-caption`, and makes the dial 14 pixels taller. The accessible
  name is still the box's label.
- **A box followed.** A component with a fit is as high as its box, and its
  drawing takes the room of a row a rule takes out. Every Analyze component
  has one, its `height` attribute, down to 32 pixels (DEC-168); a component
  that is a strip or a table of its own height keeps it, and is scaled down
  only when its box is too small (DEC-099).
- **A look changed without a rebuild.** A box's `rules`, `skin` and `style`
  are in its module's config and no module reads them. Kernel's
  `updateModuleLook` writes them and rebuilds nothing, so an editor's style
  panel does not stop a component's sound.

## Where a style is kept

| Scope | Tokens (today) | Rules | Skins | Fonts |
|---|---|---|---|---|
| A box | `config.style` | `config.rules` | `config.skin` | — |
| A component | `layout.style` | `layout.rules` | `layout.skins`, by control kind | `layout.fonts` |
| An app | The page's root rule (DEC-088) | The host's page | The host's page | The host's page |

Kernel keeps the three new `layout` keys as plain data under the project's
limits, as it keeps `layout.page`; what they mean and what of them is safe
to apply is the Bridge's. `layout.rules` is there since round 5: at most
1,024 rules, each a `part` and a `state` by name and at most 64
declarations of text. `rules` and `skin` join `attributes`, `style` and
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
| A resolved asset address (an object URL) | The Bridge's style-asset resolver (`createStyleAssets`), from a `Blob` or bytes a host's resolver gave | The component's `destroy`, or the next `restyle` whose project no longer declares the asset as it was |
| A loaded font face | `loadStyleFonts`, for the component | The component's `destroy`, a `restyle` that no longer names it, or the component inheriting its style |
| A skin view and its nodes | The presenter, on mount; the Bridge mounts the control again when its skin changes | The presenter's `destroy` |

A late asset is applied when it arrives and dropped when its component is
gone; a resolver that fails, or gives nothing a style can show, is reported
through the component's `onError`. A rule, a skin or a font that fails
validation is left out without an error, as a setting is, so a project
written for a later version still loads; the control keeps its default
drawing.

## Development sequence

Ten rounds. Each ends with its tests, references and `npm run check`.

| Round | Where | Delivers |
|---|---|---|
| 1 | Documents | This contract, DEC-101, STATUS STYLE-01 and Visual design as the default theme |
| 2 | UI Kit root entry, `/controls`, knob, fader | Contract types, the style vocabulary and the added roles; contracts of the controls, the knob and the fader held by tests; their static declarations in stylesheets |
| 3 | UI Kit | Contracts of every other presenter; every part named `<presenter>-<role>` beside its short token; every stylesheet at zero specificity through one transform; the coverage test over all of them |
| 4 | Score, Audio, UI Kit | Each Element's `styleContract`, held by tests of what it renders and what its source reads; paint roles for canvas surfaces, listed as tokens; line width read by every border of the three packages |
| 5 | Kernel `/module`, Bridge `/component`, Score, Audio | `layout.rules` and a box's `rules`: validated, compiled, adopted in every root and carried by exported components; the frame's own parts; the Elements' own stylesheets at zero specificity; `restyle` in place |
| 6 | UI Kit root entry, `/controls`, knob, fader | The skin port and layered skins |
| 7 | Kernel `/module`, Bridge `/component` | `layout.skins`, a box's `skin`, `layout.fonts` and `asset()` resolved from declared assets; exported components embed them |
| 8 | Studio | The Inspector's style from the contract — parts, states, properties, origin; the theme by group and by kind; stylesheet reading removed |
| 9 | Studio | Skins assigned and edited, style assets, code views of rules and skins |
| 10 | Both repositories | Runner checks, references, the release gates and the `0.5.0` notes, shared with the parameter framework developed on `parameter-framework` |

## Compatibility

`0.4.0` is published, so every change is additive but five, and the
components drawn anew since. A project written by `0.4.0` keeps its look:
`config.style` and `layout.style` are the tokens of this contract, `styling`
chooses as before, and every new role falls back to today's value.
`THEME_TOKENS` keeps its nineteen entries and gains seventeen.

The analysis components and the meter read other tokens since they were drawn
anew (DEC-113, DEC-165 to DEC-169), and a pasted or saved name that nothing
reads would lose its colour without a word. So a project is read by Bridge's
`readComponentProject` wherever one comes in, and that one reader — the table
in `packages/bridge/src/component/saved-form.ts` — says the former names in
today's: in a box for what the box set, in the theme for what the theme set.
A token renamed in a component's contract is added to that table, with the
version of the saved form (`COMPONENT_PLUGIN_VERSION`) raised, in the change
that renames it: the builds after `0.4.0` changed the form without raising it,
and their files have to be told from those of `0.4.0` by what they hold.

- `ThemeTokenKind` gains members, so code that switches over it
  exhaustively no longer compiles until it handles them.
- A dial or a slider mounted with `stylesheet: false` needs `controlsStyle`
  installed by its host.
- Every stylesheet of the kit has zero specificity. In a page that mounts
  presenters in its own document, a rule of the page that matched a
  presenter's node and lost on specificity — a reset for `button` or
  `input`, a class the page gave through `classNames` — now applies. Inside
  an Element's shadow root the same holds for the Element's own rules. A
  presenter that holds another appends its `<style>` after its root, where
  it used to come first.
- A setting's value that holds a backslash is not written (`isStyleValue`):
  an escape spells the name of a function that loads without writing it. Nor
  is one that leaves a string, a comment or a bracket open.
- A `part` attribute carries `<presenter>-<role>` beside the short token.
  `::part(label)` and `[part~="label"]` select as before; a selector for
  the whole attribute (`[part="label"]`) does not.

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
| STYLE-A10 | A project the published `0.4.0` saved opens with every box, its colours, values and size, and is the same after it is saved and opened again; one with rules and skins round-trips |
| STYLE-A11 | In Studio a part's property set in the Inspector changes that box at once, a rule set in the theme changes every box of its kind, and both are there when the file is reopened |
| STYLE-A12 | In Studio a control given the author's own film strip and a faceplate image turns with its value and exports with both |

Package tests cover STYLE-A1 to A10, STYLE-A10 on files `0.4.0` wrote itself
(`packages/bridge/test/fixtures/`); A11 and A12 are Studio's and the
private runner's, where what is seen is checked by the owner.

## Later

A presenter mounted with `stylesheet: false` that paints its boxes inline
instead — the harmony and pitch read-outs do, from the records their
stylesheets are made of — is styled by tokens in that mode: an inline
declaration is not one a rule can change.

Not built: a painter port for canvas
surfaces, so a meter or a scope can be drawn by an author's own code, which
needs a place to run that code apart from the page; CSS text accepted by the
packages beyond an app page's own sheet (DEC-155), rather than the rules an
editor writes as text; a theme as a file of
its own, shared between projects; and the packages' attribute catalog, which
editors still read from the documentation site.
