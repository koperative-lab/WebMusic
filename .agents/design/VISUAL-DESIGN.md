# Visual design

> Required contract for every visible WebMusic UI, accepted in DEC-059: UIKit
> presenters, domain Elements that draw their own surfaces, renderers with
> controls, and the component area of documentation demos. Read it before
> writing or changing UI code, not after. [Design principles](../DESIGN-PRINCIPLES.md)
> explain why; the [UI contracts](../../packages/ui/README.md) own the token
> chain; the [frontend workflow](../workflows/frontend-review.md) owns
> rendered acceptance.

Under [DEC-101](../DECISIONS.md#dec-101--every-display-part-is-declared-a-style-is-tokens-rules-and-skins-and-visual-design-is-the-default-theme)
this is the **default theme**: what the packages draw while nothing is set,
and the rule for the documentation site and for an editor's own interface.
It does not bind a style an author gives a component or an app through
[tokens, rules and skins](STYLING.md); colour for ornament, round corners,
shadows, gradients and images are theirs to use. Two rules here are
behaviour and hold under any style: a component shows all of itself in its
box (DEC-099), and keyboard, focus and state feedback survive.

The language is monochrome, square, minimal and quiet. Musical content — notes,
waveforms, notation, spectra — is the only thing that draws attention. Every
component looks like part of one instrument, whichever domain it belongs to.

## Before writing UI

1. Read this document, Design principles §5–7 and the UI contracts' styling model.
2. Find an existing presenter, part, token or handle in [COMPONENTS](../COMPONENTS.md)
   and reuse it. A new visual pattern needs a reason recorded in the component
   design, not just a new stylesheet.
3. Build against the tokens below, never against literal colours or sizes.
4. Verify in a browser with the checklist at the end, and compare with an
   existing component on the same page (for example the transport above it).

## Palette

Defaults are neutral greys. Each value is a fallback behind a public token, and
`light-dark()` supplies the dark-scheme pair.

| Role | Token chain | Light / dark fallback |
| --- | --- | --- |
| Ink: text, icons, pressed fills, selected marks | `--wm-foreground` | `#111` / `#eee` |
| Muted: idle icons, captions, secondary marks | `--wm-foreground-muted` | `#777` / `#aaa` |
| Lines: frames, dividers, fields | `--wm-control-border` → `--wm-border` | `#d8d8d8` / `#333` |
| Surface | `--wm-<component>-background` → `--wm-surface` | `#fff` / `#111` |
| Raised: hover fill | `--wm-surface-muted` | `#f3f3f3` / `#1c1c1c` |
| On ink: content over a pressed fill | `--wm-accent-foreground` | `#fff` / `#111` |
| Emphasis: values, fills that are on, sounding notes | `--wm-<component>-…` → `--wm-accent` | the component's own |
| Danger: errors, clipping | `--wm-<component>-error` → `--wm-danger` | `#b42318` / `#f97066` |
| Recording | `--wm-recording` | `#c62828` / `#ef5350` |
| Playhead | `--wm-<component>-playhead` → `--wm-playhead` | the component's own red |
| Scrim behind an adjustment card | `--wm-<component>-scrim` → `--wm-scrim` | 45% black |

These roles, with the geometry and type tokens below, are the theme
vocabulary (DEC-088): `THEME_TOKENS` in `@webmusic/ui` lists them for
editors, and `@webmusic/bridge/component/element` passes the list on (DEC-094, DEC-174). A part's own token always falls back to one of them before
its literal, so setting the roles on a component, or on an app's root,
restyles every display part at once. A colour that is meaning in itself — a
piano's black keys, a loop region, a spectral map — keeps its own token and
no shared role.

Colour is reserved for meaning: a sounding note, recording, clipping, an error,
or musical data with its own palette (pitch classes, spectral maps). Do not add
a brand or accent colour, blue selection or tinted panels by default. Selection
is ink, not colour.

## Geometry

- Corners are square: `--wm-control-radius`, default `0`.
- One control height: `--wm-control-size`, default `2rem`. Buttons, fields,
  toolbar rows and card headers share it.
- Lines are 1px hairlines in the line colour. Separate groups with a hairline,
  not with spacing, shadows or nested boxes.
- One outer frame per component (`--wm-component-border`, `--wm-component-radius`),
  falling back to `1px solid var(--wm-border)`. Outer frames never fall back to
  `--wm-control-border`, which is for controls inside the frame, so every
  component edge has the same colour. Inner parts do not draw a second card.
- No shadows, gradients or blur, except the single shadow under a floating card.
- A strip of controls — a transport, a recorder, a desk's transport row — has
  no inset and no gap (DEC-098): its first control meets the frame, each
  control meets the next, and a readout is a cell with its own inline inset.
  A gap between a play button and its track is a layout error, not spacing.
- A component made of placed boxes is framed at their bounds (DEC-098): no
  room is kept round them and nothing is drawn over them. Boxes placed edge
  to edge stay edge to edge; a transport is there only when the author
  placed one.
- A component shows all of itself in the box it is given (DEC-099). Its
  parts adapt inside it — keys and cells share the width, strips narrow, a
  row of controls too narrow for one row takes another — and nothing is
  reached by scrolling, cut off or drawn over another part. A host that
  gives a component a box smaller than it can be laid out in shows it scaled
  down to the box. Only a [scrolling surface](#scrolling-surfaces) scrolls.

## Type

- UI text uses `--wm-font-family`; values, numbers, units, short labels and
  captions use `--wm-font-mono`.
- Captions are small mono text, uppercase with wide letter spacing, in the
  muted colour.
- A component surface carries no explanatory prose: no instructions, hints,
  event logs or "how to use" lines. Instructions and live status exist for
  assistive technology only (visually hidden, `role="status"` where needed);
  explanation belongs on the documentation page.

## Controls

| Kind | Idle | Hover | Pressed or selected | Disabled |
| --- | --- | --- | --- | --- |
| Icon button | Muted icon, no fill, no border | Ink icon, raised fill | Ink fill, on-ink icon (`aria-pressed` / `aria-expanded`) | 30% opacity |
| Secondary action | 1px ink outline, mono uppercase caption | — | — | 30% opacity |
| Primary action | Ink fill, on-ink caption | — | — | 30% opacity |
| Field (input, select) | 1px line, surface fill, mono value | — | — | — |

- Focus is a 2px ink outline drawn inside the control or view; `--wm-focus` is
  its colour and `--wm-focus-ring` replaces it whole. A handle filled with ink
  is outlined on its outside. A region that holds a page's own contents has the
  line on its edge, half of it on either side: what is positioned in the region
  is drawn over a line inside it, and a box that crops there cuts off a line
  outside it. On an inverted face the outline is drawn in the colour written
  there, two pixels further in, so that ink shows on both sides of it. A box
  framed in ink, such as a mapping target, has it as far in, clear of its frame
  and of what is written in it. So has a plot without a frame, which a page may
  invert, in the colour of its curve. An editor whose fields are hidden is
  outlined whole; its filled handle says which field has the focus.
- A mapping target's frame lies over a control that may have a border of its
  own in the same place: its dashes are drawn on a hairline of the surface, so
  the gaps between them stay open. The name of what is mapped lies over
  whatever the control draws, so it is written as on-ink text in an ink box
  with a hairline of the surface around it.
- Native select arrows, rounded native controls and platform popups are
  replaced by square equivalents.
- A pressed state never relies on colour alone: it inverts fill and content.
- The play button is a transport's one ink block. Its seek handle is an ink
  square that never touches it: the groove is set in from the ends of its cell
  (DEC-099, DEC-182).

Value objects that set a level draw in the drawn controls' plot language
(DEC-179):

| Object | Drawing |
| --- | --- |
| Slider, range | A 2px groove in the line colour through a box one row tall; the value an ink line along it; a filled 12px ink square at the value, or at each end of a range. On its side a slider is as long as its object |
| Dial | A slim ring in the line colour, the value in ink along it, and a short bar across the ring at the value — no hand from the centre |
| Multislider | Each value a faint ink shade with a 2px ink line at it, in a hairline frame |
| Matrix | A cell that is on holds an ink square; the grid stays open |
| Number box | A small muted triangle at its start, ink while pointed at or focused, saying it is dragged |
| Preset grid | A stored slot's number in ink with a short line under it; the current one inverted |

A transport's seek bar and volume, a playlist's seek bar and a desk's faders
are this slider (DEC-182). The seek bar's groove is set in from the ends of its
cell (`--wm-transport-seek-padding`, .75rem), so its ink square stands clear of
the ink play button. An author who wants a filled track sets
`--wm-fader-track-thickness` and `--wm-fader-thumb-thickness` to `100%`.

## Read-outs

What shows where the music is draws in the same language (DEC-180):

| Element | Drawing |
| --- | --- |
| A span of time: a region, a step, a chip | A faint block with a 2px line over it, a hair apart from the next; the one that is now or selected is filled with ink. A chip's line is its meter |
| Where something plays | A 1px line with a 5px square at its head |
| Grid | Sparse dots in the line colour, standing at the ruler's own ticks — never at a spacing of its own; a tick that names no place is short |
| Frame | One round the read-out; a hairline divides its rows, and nothing inside draws a second frame |
| Keys and necks | One hairline between two white keys; frets and inlays recede in the line colour, the notes are the ink |
| Name | In the middle of its plate; a live plate keeps the name there and its own height while the notes change |
| Wheel | A slim ring shaded by weight, the needle's segment in ink, a square inside the ring joined to where it was; no words |

- A text that changes never sets the size of what holds it: the blocks share
  the width evenly and a longer text is cut short.

## Signals

What an audio signal is doing draws in the same language (DEC-181), inside
one hairline frame on the surface colour:

| Object | Drawing |
| --- | --- |
| Level | A ladder of 2px rungs, faint until the level reaches them; a held peak is a rung of its own while it stands clear |
| Trace | The wave as one ink line, with a shade between it and a solid centre rule, over a dotted graticule |
| Spectroscope | One ink line over a shade, dots at each decade and at the quarters; every peak at its height, however narrow; a peak hold is a muted hairline behind it |
| History | A column for each value: a shade with a line at its top, fainter the older it is, muted under the threshold, filled when it is marked; a square on the newest |
| Cursor | A dotted line with a 5px square where it meets the drawing |

## Canvases

What Score and Audio draw on a canvas of their own — the Analyze displays and
the views — uses the same marks, through `@webmusic/ui/stage` (DEC-182). Do not
write another grid, column, ladder or playhead:

| Mark | Function | Use |
| --- | --- | --- |
| Grid | `drawPlotGrid` | Every scale, graticule, barline and ring, as sparse dots; a step of a higher rank is darker, never solid |
| Column | `drawPlotColumn` | A value over time or per band, and a span of time: a shade with a 2px line at its top, filled when it is the one now |
| Ladder | `drawPlotRungs` | A level |
| Square | `drawPlotHead` | Where something is now: the newest value, the end of a path |
| Playhead | `drawPlayhead`, or `stylePlayhead` for a DOM layer | A hairline with the square at its top; over a picture of many shades, with a hair of the surface colour each side |

- A signed value on a track is a groove with a square, as a slider is.
- A name is placed where it is clear of every line and every other name, and
  left out when there is no such place. What is now is always named.
- A playhead does not cross a title or a reading: end it at the drawing.
- Notation, tablature, a spectrogram's colours and a waveform's body are
  content and keep their own drawing; so does the needle of a VU or a PPM.

## Drawn controls

A control that is set by dragging a picture — a curve, a pad, nodes, a
wavetable, a modulation matrix, an envelope, an EQ — draws in one plot
language (DEC-177):

| Element | Drawing |
| --- | --- |
| Grid | Sparse dotted hairlines (`1 4`) in the line colour at 70%, only at meaningful steps — quarters, a decade of frequency, 12 dB — so the plot's background never competes with the data; a crosshair through a position is dashed in the line colour, not the muted one |
| Data | One ink line, 1.5px, round joins, over a shade of 5–8% ink; a reference such as 0 dB is a solid line at reduced strength |
| Handle | A 9px square: open (surface fill, 1.5px ink edge) at rest, filled with ink while pointed at, dragged or focused; a secondary handle, such as a bend, is a smaller muted diamond |
| Position | A filled square, larger than a handle, where a value is set by pressing anywhere; a 5px square where something plays |
| Value | A small ink tag with on-ink mono figures beside the handle that is taken, flipped to stay inside the plot, with dotted guides to the edges where position matters; the handle is marked `data-value-tag` so the site's tooltip leaves it |
| Figures | None in the envelope, the EQ or the modulation matrix: the picture is the value, and a page that wants the numbers reads the binding and draws its own readout |

- Strokes in a stretched SVG keep their width with
  `vector-effect: non-scaling-stroke`; circles and squares are kept to shape
  on screen, never left as ellipses or oblongs.
- Many values in one picture, such as a wavetable's frames, are drawn as a
  stack or a series that fades with distance, not overlaid at one strength.
- Bars in a grid of depths are slim and centred; a zero is a tick, and a cell
  pointed at or dragged is raised.

## Icons

- Inline SVG, 24-unit view box drawn at 16px, `currentColor` stroke 1.5, no
  fill, square line caps and mitred joins.
- One meaning per icon. The name goes in `aria-label` and `title`; the icon is
  `aria-hidden`. Toolbars show icons only; a value readout (such as `1/16`) may
  sit beside its icon in mono type.
- On a page that mounts the UI Kit's tooltips (DEC-083), the name shows the
  moment the pointer rests on an icon: an ink box with on-ink mono text, square
  and without shadow, just below and right of the pointer, following it; under
  the control for keyboard focus. Never on touch. Only what shows no text gets
  a box: cards, tabs, chips, readouts, fields with a value, dials with a printed
  name and components already say what they are,
  so give them no `title` that repeats or expands their text.
- Help is a pressed-state `?` icon at the right end of an application's menu.
  While it is on, the box adds the hovered element's `aria-description`, in the
  UI font. Describe only small things and the basic layers: a tool, chip,
  filter or parameter in one plain sentence of purpose; an object as an object,
  then what this one does; a component only as a component, never with a
  summary of what it does. Pages and text navigation carry no description.

## Toolbars

- A single row along the top edge of the component window, one control height
  tall, with a hairline under it. On a [scrolling surface](#scrolling-surfaces)
  it never wraps: on a narrow host it scrolls sideways without a visible
  scrollbar. In every other component a row too narrow for its controls
  takes another row (DEC-099), with the same hairlines between rows.
- Square icon buttons sit edge to edge; groups are separated by full-height
  hairline dividers. A spacer pushes secondary panels to the right end.
- A feature the application did not enable is absent, not disabled.
- Each control is an object of the UI Kit, mounted in a place the component
  names and lays out (DEC-110, DEC-131–135): a toggle for a mode or a view, a
  button for an action, a menu for a value with choices, a number or a text
  field for a typed value. A component draws no button, field or icon of its
  own; `npm run check:architecture` rejects one in Score, Audio or Bridge.

## Adjustment cards

Settings that need more than one button never use native menus, popovers or
inline expanding panels. They open an adjustment card inside the component
window:

- A scrim covers the whole component: 45% black by default
  (`--wm-<component>-scrim`). The rest of the page is untouched.
- The card is square, surface-filled, framed by a hairline, below the toolbar,
  and at most about 20rem wide. Its header is one control height: a mono
  uppercase caption on the left and a close icon on the right.
- Choices are a hairline grid of square cells; the current choice is inverted.
  Forms use two columns of captioned square fields, with secondary and primary
  actions as the last row.
- The card is a modal `dialog`. Opening it moves focus to the current choice
  or first field; Tab stays inside; Escape, the close icon or a pointer on the
  scrim closes it and returns focus to its trigger. A one-shot choice applies
  and closes.

## Scrolling surfaces

- A surface scrolls only when its music is longer or wider than the surface
  can be (DEC-099): notation, a piano roll, lanes of analysis over a score,
  a recording zoomed into, and the tools of those editors. A component of
  that kind declares it (`scrolls` in its manifest). No other component
  scrolls: it fits its box.
- Scrolling regions inside a component hide their scrollbars
  (`scrollbar-width: none` and the WebKit equivalent) and stay operable by
  wheel, trackpad, keyboard and gestures. Some browsers let the keyboard reach
  whatever scrolls, so each such region has the outline of the focus, drawn over
  its sticky layers. What the region holds is lowered under the outline only
  while the region has the focus: in Safari a wheel over a scroller in a lowered
  layer moves the region round it instead.
- Rulers, keys, headers and lanes that label a scrolling surface are sticky
  layers, so they never move or redraw while the content scrolls.

## Documentation demos

The live canvas shows the component in its default composition with the real
controls it needs to be used (for example its transport). Component demos
have no Parameters strip, markup readout or Copy/Reset (DEC-071): the page's
reference tables document configuration, and interactive adjustment is not part
of the documentation site. The one exception is the type switch between the
panel title and the canvas: a mono uppercase attribute name, then one square
toggle per value, edge to edge, the current one inverted, for an element with
several drawings, surfaces or recipes. Components in a demo stand 0.5rem apart,
whether siblings or nested in a player, and each shows its own single frame in
the line colour. No demo-only checkboxes, hint text or event logs
inside the canvas; a failed load may show one error line. Headless demos follow
the same rule: the object works in its default configuration, with only the
controls that operate it (play, a note, an edit and its undo) in the canvas,
and no Parameters, code readout or Copy/Reset. UI Kit demos follow it too
(DEC-110): one canvas per family of objects, every object of the family
mounted with its defaults over one store and worked by its own gestures, each
in a card of one width and height that names it, with no State or Options
strip; a family of read-outs follows Arabesque No. 1 on a visual clock.

## Styling mechanics

- Resolve every value through `--wm-<component>-<role>` → shared `--wm-<role>`
  → the fallback above. Hard-code a literal only as the final fallback, and
  never as the only one: a token that ends in a literal without a shared role
  is a part a theme cannot reach.
- Write a neutral fallback as its `light-dark()` pair, never as one grey: a
  surface that stays `#fff` under text that turns `#eee` is unreadable on a
  page that opted into a dark `color-scheme`. Each package's tests refuse a
  `var(--wm-…, #grey)` (DEC-094). A hue that means the same on both grounds
  is one value.
- A canvas takes a resolved colour, not a token's text: `light-dark()` and
  `var()` are not colours to a 2D context, which keeps its black. Give the
  canvas the token as a standard property (`color`) and read the computed
  value. A canvas also keeps what it was drawn with, so one that stands still
  is drawn again when a colour or a font changes under it — a theme, the
  system's light and dark, a font that has loaded: a display frame says so
  to whoever watches it (`watch`), and any other canvas hears of its colours
  through the stage's `colorWatch` and `onColorChange`. It is drawn again too
  when its window is taken to a screen of another density, which changes no
  size: the canvas stage does so, and a canvas of its own hears of it through
  `onPixelRatioChange`. An Element listens while it is connected and lets go
  when it leaves: the page keeps what listens to the system's scheme or its
  pixel ratio, with the player and the audio behind it.
- Forced colours replace every ground an author gives, and take a gradient
  away. A ground that says something — a cell that is on, how far a bar runs,
  a handle, a playhead — is written again under `@media (forced-colors: active)`
  in the system's colours: `Highlight` with `HighlightText` for what is chosen,
  and `Highlight`, `CanvasText` or `GrayText` for a mark.
- What runs in time or in pitch runs from left to right on every page: the
  surface that draws or scrolls it says `direction: ltr`, since a scroll is
  counted from the left and a canvas writes its text the way of the page.
  Toolbars, lists and tabs follow the page.
- A presenter's own stylesheet, or a scoped one injected by a renderer, keeps
  rules at zero specificity with `:where()` so application CSS wins. In the
  UI Kit a stylesheet is written with ordinary selectors and passed through
  `zeroSpecificity`, which wraps each one and keeps the cascade's order
  ([Styling](STYLING.md#style-contract)). Inline styles are for geometry and
  paint that follow data, and a part's style contract lists those.
- Document every new part, token and state attribute on the owning page.

## Reference

`<score-grid>` ([renderer](../../packages/score/src/view/render/score-grid.ts))
implements every section above: icon toolbar, inverted pressed state, snap and
note-value adjustment cards over a scrim, hidden scrollbars and sticky keys,
ruler and lane. `<score-sheet>` ([renderer](../../packages/score/src/view/render/score-sheet.ts))
follows the same toolbar, card and scrollbar rules for notation editing, and
`<audio-clip>` ([renderer](../../packages/audio/src/view/render/audio-clip.ts))
for waveform editing, with a gain HUD instead of numeric gain fields. The transport and mixer presenters in
[UIKit](../../packages/ui/src/) show the shared control geometry and pressed
inversion.

## Acceptance checklist

- [ ] Only neutral tokens are used; colour appears only for meaning.
- [ ] Corners are square, controls share one height and lines are hairlines.
- [ ] Strips run edge to edge: no inset round their controls and no gap between
      them; a component's frame sits at the bounds of what it holds.
- [ ] Toolbars are one icon row with names in `aria-label` and `title`; on the
      site each name shows at once in the ink tooltip.
- [ ] Pressed and selected states invert ink; focus outlines are visible.
- [ ] In forced colours every state, value and playhead can still be seen, and on a
      page with `dir="rtl"` music and sound still run from left to right.
- [ ] Adjustments open as an in-component card over a scrim, with modal focus.
- [ ] All of the component shows at its natural size and in a small box:
      nothing scrolls outside a declared scrolling surface, nothing is cut
      off and nothing overlaps.
- [ ] No scrollbars are visible; labels of scrolling content are sticky.
- [ ] No explanatory text inside the component or the demo canvas.
- [ ] A drawn control uses the plot language: dotted grid, one ink line,
      square handles that fill when taken, a value tag instead of a tooltip.
- [ ] A canvas draws through the kit's plot marks, and nothing in it lands on
      a name, a line or the playhead.
- [ ] Element demos show the default composition without Parameters, plus a type switch when the element has several drawings, surfaces or recipes; Headless demos show the object with its defaults and no Parameters; a UI Kit family shows its objects with their defaults in one canvas and no Parameters.
- [ ] Checked in a browser beside an existing component, at a narrow width and
      with keyboard focus; dark-scheme fallbacks are present.
