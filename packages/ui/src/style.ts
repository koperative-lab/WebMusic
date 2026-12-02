/**
 * The style contract (DEC-101): what of a presenter can be styled, as data.
 *
 * A presenter is styled at three depths. Tokens set a value wherever it is
 * read (`THEME_TOKENS` lists the shared roles). Rules set declared properties
 * of one named part in one state. Skins replace how a control is drawn. This
 * module is the vocabulary all three share: the parts, states and own tokens
 * of each presenter, and the properties a rule may set on each kind of part.
 *
 * A host lists a contract to a person (an inspector, a theme editor), checks
 * a rule against it before writing it, and never reads a presenter's
 * stylesheet to find out what there is. The kit's tests hold every presenter
 * to its contract: the parts it renders and the tokens it reads are the ones
 * declared here.
 *
 * Data only: nothing here reads a browser global.
 */

import type {ThemeTokenKind} from './theme';

/** What a token's value is; the kinds a shared role takes. */
export type StyleValueKind = ThemeTokenKind;

/**
 * What a part is, which decides the properties a rule may set on it: a `box`
 * is an HTML box, `text` a run of text, a `shape` an SVG shape, an `icon` an
 * inline SVG icon and a `canvas` a surface its presenter paints, which takes
 * its colours from tokens.
 */
export type StylePartKind = 'box' | 'text' | 'shape' | 'icon' | 'canvas';

/** How a control with a replaceable drawing is driven: by a level, a switch or a press. */
export type SkinKind = 'range' | 'switch' | 'trigger';

/** One named part: the word `[part~="…"]` and `::part()` select. */
export interface StylePart {
  readonly name: string;
  readonly kind: StylePartKind;
  /** What the part shows. */
  readonly role: string;
  /** The states of the contract this part can be styled in. */
  readonly states?: readonly string[];
}

/**
 * One state under one name: the selector the presenter already sets, and
 * whether the presenter's root or the part itself carries it.
 */
export interface StyleState {
  readonly name: string;
  readonly selector: string;
  readonly on: 'root' | 'part';
}

/** A presenter's own token: the tokens it falls back through, then the literal. */
export interface StyleToken {
  readonly name: string;
  readonly kind: StyleValueKind;
  /** The part that reads it. */
  readonly part?: string;
  /** The tokens tried after it, in order; shared roles are in `THEME_TOKENS`. */
  readonly via: readonly string[];
  /** The value in effect when none of them is set, as CSS text. */
  readonly fallback: string;
}

/** What of one presenter can be styled. */
export interface StyleContract {
  /** The presenter's name, which is also its root part. */
  readonly name: string;
  readonly parts: readonly StylePart[];
  readonly states: readonly StyleState[];
  readonly tokens: readonly StyleToken[];
  /** The contracts of the presenters it is made of. */
  readonly uses?: readonly string[];
  /** Present when its drawing can be replaced by a skin. */
  readonly skin?: SkinKind;
  /** For an Element: the attributes that give it a look. */
  readonly attributes?: readonly string[];
}

// ---------------------------------------------------------------------------
// The style vocabulary: the properties a rule may set, by group, and the
// kinds of part each group applies to. Properties that change what a part is
// or where it sits (`display`, `position`, `content`, `z-index`,
// `pointer-events`) are not here, and a rule that names one is left out.
// ---------------------------------------------------------------------------

/** A group of properties an editor shows together. */
export type StylePropertyGroup = 'fill' | 'stroke' | 'shape' | 'depth' | 'type' | 'space' | 'size' | 'motion' | 'paint';

/** One property a rule may set. */
export interface StyleProperty {
  readonly name: string;
  readonly group: StylePropertyGroup;
  /** The kinds of part it applies to. */
  readonly kinds: readonly StylePartKind[];
}

const VOCABULARY: readonly [StylePropertyGroup, readonly StylePartKind[], readonly string[]][] = [
  ['fill', ['box'], ['background', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'background-blend-mode']],
  ['stroke', ['box', 'canvas'], ['border', 'border-color', 'border-width', 'border-style', 'border-top', 'border-right', 'border-bottom', 'border-left', 'outline', 'outline-offset']],
  ['shape', ['box', 'canvas'], ['border-radius', 'clip-path']],
  ['depth', ['box', 'text', 'shape', 'icon', 'canvas'], ['box-shadow', 'filter', 'backdrop-filter', 'mix-blend-mode', 'opacity']],
  ['type', ['box', 'text'], ['color', 'font', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant-numeric', 'letter-spacing', 'line-height', 'text-transform', 'text-shadow', 'text-align', 'text-decoration']],
  ['space', ['box'], ['padding', 'padding-block', 'padding-inline', 'gap']],
  ['size', ['box'], ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'aspect-ratio']],
  ['motion', ['box', 'text', 'shape', 'icon'], ['transition', 'transition-property', 'transition-duration', 'transition-timing-function', 'transform', 'transform-origin']],
  ['paint', ['shape', 'icon'], ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray']],
];

/** Every property a rule may set, in the order an editor lists them. */
export const STYLE_PROPERTIES: readonly StyleProperty[] = Object.freeze(VOCABULARY.flatMap(([group, kinds, names]) =>
  names.map((name) => Object.freeze({name, group, kinds: Object.freeze([...kinds])}))));

/** The property named `name`, or undefined for one a rule may not set. */
export function styleProperty(name: string): StyleProperty | undefined {
  return STYLE_PROPERTIES.find((property) => property.name === name);
}

/** The properties a rule may set on a part of `kind`. */
export function stylePropertiesOf(kind: StylePartKind): readonly StyleProperty[] {
  return STYLE_PROPERTIES.filter((property) => property.kinds.includes(kind));
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

const part = (name: string, kind: StylePartKind, role: string, states?: readonly string[]): StylePart =>
  Object.freeze({name, kind, role, ...(states ? {states: Object.freeze([...states])} : {})});
const state = (name: string, selector: string, on: 'root' | 'part' = 'part'): StyleState => Object.freeze({name, selector, on});
const token = (name: string, kind: StyleValueKind, partName: string, via: readonly string[], fallback: string): StyleToken =>
  Object.freeze({name, kind, part: partName, via: Object.freeze([...via]), fallback});
const contract = (value: StyleContract): StyleContract => Object.freeze({
  ...value,
  parts: Object.freeze([...value.parts]), states: Object.freeze([...value.states]), tokens: Object.freeze([...value.tokens]),
  ...(value.uses ? {uses: Object.freeze([...value.uses])} : {}),
});

const HOVER = state('hover', ':hover');
const FOCUS = state('focus', ':focus-visible');
const PRESSED = state('pressed', '[aria-pressed="true"]');
const DISABLED = state('disabled', ':disabled');
const FLASH = state('flash', '[data-flash="true"]');
/** A slider the kit draws itself: the root is the focusable control. */
const SURFACE_STATES = [state('hover', ':hover', 'root'), state('focus', ':focus-visible', 'root'), state('disabled', '[aria-disabled="true"]', 'root')];
const SURFACE = ['hover', 'focus', 'disabled'];
const CELL = ['hover', 'focus', 'pressed', 'disabled'];

/** The height a control shares with the row it is in. */
const HEIGHT = token('--wm-control-height', 'length', 'cell', ['--wm-control-size'], '2rem');

const CONTRACTS: readonly StyleContract[] = [
  contract({
    name: 'knob', skin: 'range',
    parts: [
      part('knob', 'box', 'The dial: the focusable control', SURFACE),
      part('knob-track', 'shape', 'The unfilled arc behind the value', SURFACE),
      part('knob-arc', 'shape', 'The arc filled up to the value', SURFACE),
      part('knob-pointer', 'shape', 'The line marking the value', SURFACE),
    ],
    states: SURFACE_STATES,
    tokens: [
      token('--wm-knob-size', 'length', 'knob', ['--wm-knob-height', '--wm-control-size'], '2rem'),
      token('--wm-knob-height', 'length', 'knob', ['--wm-control-size'], '2rem'),
      token('--wm-knob-thickness', 'number', 'knob-arc', [], '6'),
      token('--wm-knob-track', 'color', 'knob-track', ['--wm-surface-muted'], 'light-dark(#f3f3f3, #1c1c1c)'),
      token('--wm-knob-arc', 'color', 'knob-arc', ['--wm-accent'], 'light-dark(#999, #777)'),
      token('--wm-knob-pointer', 'color', 'knob-pointer', ['--wm-foreground'], 'light-dark(#111, #eee)'),
      token('--wm-knob-pointer-width', 'number', 'knob-pointer', [], '3'),
    ],
  }),
  contract({
    name: 'fader', skin: 'range',
    parts: [
      part('fader', 'box', 'The track: the focusable control', SURFACE),
      part('fader-fill', 'box', 'The track filled up to the value', SURFACE),
      part('fader-thumb', 'box', 'The handle at the value', SURFACE),
    ],
    states: SURFACE_STATES,
    tokens: [
      token('--wm-fader-length', 'length', 'fader', [], '4.5rem'),
      token('--wm-fader-thickness', 'length', 'fader', ['--wm-control-size'], '2rem'),
      token('--wm-fader-width', 'length', 'fader', [], '2rem'),
      token('--wm-fader-height', 'length', 'fader', [], '96px'),
      token('--wm-fader-track', 'paint', 'fader', ['--wm-surface-muted'], 'light-dark(#f3f3f3, #1c1c1c)'),
      token('--wm-fader-track-border', 'color', 'fader', [], 'transparent'),
      token('--wm-fader-radius', 'length', 'fader', ['--wm-control-radius'], '0'),
      token('--wm-fader-fill', 'paint', 'fader-fill', ['--wm-accent'], 'light-dark(#999, #777)'),
      token('--wm-fader-thumb', 'paint', 'fader-thumb', ['--wm-foreground'], 'light-dark(#111, #eee)'),
      token('--wm-fader-thumb-radius', 'length', 'fader-thumb', ['--wm-mark-radius'], '0'),
      token('--wm-fader-handle', 'length', 'fader-thumb', [], '10px'),
    ],
  }),
  contract({
    name: 'button', skin: 'trigger',
    parts: [
      part('button', 'box', 'The control'),
      part('cell', 'box', 'The button that is pressed', [...CELL, 'flash']),
      part('icon', 'icon', 'The mark inside the button', [...CELL, 'flash']),
    ],
    states: [HOVER, FOCUS, PRESSED, DISABLED, FLASH],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'toggle', skin: 'switch',
    parts: [
      part('toggle', 'box', 'The control'),
      part('cell', 'box', 'The button that is switched', CELL),
      part('icon', 'icon', 'The mark shown while it is on', CELL),
    ],
    states: [HOVER, FOCUS, PRESSED, DISABLED],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'number',
    parts: [
      part('number', 'box', 'The control'),
      part('field', 'box', 'The field that shows and takes the value', ['hover', 'focus', 'disabled']),
    ],
    states: [HOVER, state('focus', ':focus'), DISABLED],
    tokens: [token('--wm-control-height', 'length', 'field', ['--wm-control-size'], '2rem')],
  }),
  contract({
    name: 'slider', uses: ['fader'], skin: 'range',
    parts: [part('slider', 'box', 'The control; its fader is the track', ['upright'])],
    states: [state('upright', '[data-orientation="vertical"]', 'root')],
    tokens: [],
  }),
  contract({
    name: 'dial', uses: ['knob'], skin: 'range',
    parts: [
      part('dial', 'box', 'The control; its knob is the dial'),
      part('readout', 'text', 'The value under the dial'),
    ],
    states: [],
    tokens: [],
  }),
  contract({
    name: 'message', skin: 'trigger',
    parts: [
      part('message', 'box', 'The control'),
      part('cell', 'box', 'The button that shows the text', ['hover', 'focus', 'disabled', 'flash']),
    ],
    states: [HOVER, FOCUS, DISABLED, FLASH],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'menu',
    parts: [
      part('menu', 'box', 'The control'),
      part('cell', 'box', 'The button that shows the choice and opens the card', ['hover', 'focus', 'open', 'disabled']),
      part('value', 'text', 'The current choice'),
      part('icon', 'icon', 'The chevron, and the close mark in the card'),
      part('scrim', 'box', 'The veil behind the card'),
      part('card', 'box', 'The card of choices'),
      part('card-head', 'box', 'The card\'s header row'),
      part('caption', 'text', 'The card\'s caption'),
      part('close', 'box', 'The button that closes the card', ['hover', 'focus']),
      part('choices', 'box', 'The list of choices'),
      part('choice', 'box', 'One choice', ['hover', 'focus', 'selected']),
    ],
    states: [HOVER, FOCUS, DISABLED, state('open', '[aria-expanded="true"]'), state('selected', '[aria-selected="true"]')],
    tokens: [HEIGHT, token('--wm-control-scrim', 'color', 'scrim', ['--wm-scrim'], 'rgb(0 0 0 / 45%)')],
  }),
  contract({
    name: 'tabs',
    parts: [
      part('tabs', 'box', 'The control'),
      part('cell', 'box', 'One tab', ['hover', 'focus', 'selected', 'disabled']),
    ],
    states: [HOVER, FOCUS, state('selected', '[aria-checked="true"]'), DISABLED],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'multislider',
    parts: [
      part('multislider', 'box', 'The control: the frame round its bars', ['disabled']),
      part('bar', 'box', 'The track of one value', ['focus', 'disabled']),
      part('bar-fill', 'box', 'One value', ['disabled']),
    ],
    states: [FOCUS, state('disabled', '[data-disabled="true"]', 'root')],
    tokens: [token('--wm-control-height', 'length', 'multislider', ['--wm-control-size'], '2rem')],
  }),
  contract({
    name: 'matrix',
    parts: [
      part('matrix', 'box', 'The control'),
      part('cell', 'box', 'One cell', CELL),
    ],
    states: [HOVER, FOCUS, PRESSED, DISABLED],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'preset',
    parts: [
      part('preset', 'box', 'The control'),
      part('cell', 'box', 'One slot', [...CELL, 'stored']),
    ],
    states: [HOVER, FOCUS, PRESSED, DISABLED, state('stored', '[data-stored="true"]')],
    tokens: [HEIGHT],
  }),
  contract({
    name: 'nodes',
    parts: [
      part('nodes', 'box', 'The control'),
      part('pad', 'box', 'The surface the nodes and the cursor are on', ['focus', 'disabled']),
      part('node', 'shape', 'One node'),
      part('cursor', 'shape', 'The cross at the cursor'),
    ],
    states: [FOCUS, state('disabled', '[aria-disabled="true"]')],
    tokens: [],
  }),
  contract({
    name: 'mapping',
    parts: [
      part('mapping', 'box', 'The overlay'),
      part('target', 'box', 'The outline of one mappable control', ['mapped', 'pressed']),
    ],
    states: [PRESSED, state('mapped', '[data-mapped="true"]')],
    tokens: [token('--wm-control-height', 'length', 'target', ['--wm-control-size'], '2rem')],
  }),
];

/** Every presenter's contract. */
export const STYLE_CONTRACTS: readonly StyleContract[] = Object.freeze(CONTRACTS);

/** The contract named `name`, or undefined. */
export function styleContract(name: string): StyleContract | undefined {
  return STYLE_CONTRACTS.find((item) => item.name === name);
}

/**
 * `name`'s contract with those it is made of, the presenter's own first:
 * everything a rule for it may reach. Empty for an unknown name.
 */
export function styleContractsOf(name: string): readonly StyleContract[] {
  const found: StyleContract[] = [];
  const visit = (next: string) => {
    const item = styleContract(next);
    if (!item || found.includes(item)) return;
    found.push(item);
    for (const used of item.uses ?? []) visit(used);
  };
  visit(name);
  return found;
}
