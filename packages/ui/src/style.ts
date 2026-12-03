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

import {CONTRACTS} from './style-contracts';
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

/**
 * One named part: the word `[part~="…"]` and `::part()` select. The name is
 * `<presenter>-<role>`, which no other presenter uses, so a rule for it
 * reaches that part alone; the node also carries the short token it has
 * always had (`label`, `track`), which many presenters share.
 */
export interface StylePart {
  readonly name: string;
  readonly kind: StylePartKind;
  /** What the part shows. */
  readonly role: string;
  /** The states of the contract this part can be styled in. */
  readonly states?: readonly string[];
  /**
   * The properties the presenter writes on this part from its data — a
   * fill's width, a band's colour — which a rule therefore cannot change.
   */
  readonly driven?: readonly string[];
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
  /** The part that reads it; absent for a token a family of presenters shares. */
  readonly part?: string;
  /** The tokens tried after it, in order; shared roles are in `THEME_TOKENS`. */
  readonly via: readonly string[];
  /** The value in effect when none of them is set, as CSS text. */
  readonly fallback: string;
}

/**
 * What of one presenter can be styled. A contract with no parts is a family
 * of tokens several presenters read, which they name in `uses`.
 */
export interface StyleContract {
  /** The presenter's name. Its parts are `<name>-<role>`, the first of them `<name>-root`. */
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
// or where it sits (`position`, `content`, `z-index`, `pointer-events`) are
// not here, and a rule that names one is left out. One of them is here with
// a single value: `display: none` takes a part out (DEC-103), so a component
// placed in another's presentation shows only what that design wants of it.
// ---------------------------------------------------------------------------

/** A group of properties an editor shows together. */
export type StylePropertyGroup = 'fill' | 'stroke' | 'shape' | 'depth' | 'type' | 'space' | 'size' | 'motion' | 'paint' | 'show';

/** One property a rule may set. */
export interface StyleProperty {
  readonly name: string;
  readonly group: StylePropertyGroup;
  /** The kinds of part it applies to. */
  readonly kinds: readonly StylePartKind[];
  /**
   * The only values a rule may give it, when it takes no others. A host
   * writes such a declaration so that it holds whatever the presenter's own
   * stylesheet says: `display: none` is written `!important`.
   */
  readonly values?: readonly string[];
}

/** The values a property is limited to; a property not named here takes any value the vocabulary allows. */
const LIMITED: Readonly<Record<string, readonly string[]>> = {display: Object.freeze(['none'])};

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
  // Last, so an editor that opens on a part's first group opens on how it is painted, not on whether it is there.
  ['show', ['box', 'text', 'shape', 'icon', 'canvas'], ['display']],
];

/** Every property a rule may set, in the order an editor lists them. */
export const STYLE_PROPERTIES: readonly StyleProperty[] = Object.freeze(VOCABULARY.flatMap(([group, kinds, names]) =>
  names.map((name) => Object.freeze({name, group, kinds: Object.freeze([...kinds]), ...(LIMITED[name] ? {values: LIMITED[name]} : {})}))));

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

/** Every presenter's contract, and the token families they share. */
export const STYLE_CONTRACTS: readonly StyleContract[] = CONTRACTS;

/** The contract named `name`, or undefined. */
export function styleContract(name: string): StyleContract | undefined {
  return STYLE_CONTRACTS.find((item) => item.name === name);
}

/**
 * A contract with those it is made of, its own first: everything a rule for
 * it may reach. `of` is a presenter's name, or a contract that is not in
 * `STYLE_CONTRACTS` — an Element's static `styleContract`, whose `uses` name
 * the presenters it mounts. Empty for an unknown name.
 */
export function styleContractsOf(of: string | StyleContract): readonly StyleContract[] {
  const found: StyleContract[] = [];
  const visit = (item: StyleContract | undefined) => {
    if (!item || found.includes(item)) return;
    found.push(item);
    for (const used of item.uses ?? []) visit(styleContract(used));
  };
  visit(typeof of === 'string' ? styleContract(of) : of);
  return found;
}
