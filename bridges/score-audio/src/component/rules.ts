// The style rules of a component (DEC-101): declarations for one named part
// of what it shows, in one named state or in all of them. A theme keeps its
// rules in the project's `layout.rules`, where they reach that part in every
// box; a box keeps its own in its module's config under `rules`, where they
// reach it in that box alone and follow the theme's.
//
// A part's name is its style contract's: `knob-arc`, `mixer-label`,
// `score-grid-view-toolbar`. No two presenters share one, so a rule compiles
// to one selector, `:where([part~="…"])`, with no ancestor to scope it, at
// zero specificity like every stylesheet of the packages: a later rule wins,
// and any selector a page writes wins over all of them.
//
// A project file may come from anyone, so nothing here trusts it. A rule is
// applied only for a part and a state its contract declares, a property the
// style vocabulary allows on that kind of part and the presenter does not
// write from its data, or a `--wm-` token, and a value that loads nothing and
// carries no `!important`. Anything else is left out without an error, so a
// project written for a later presenter still loads.
//
// A rule may take a part out with `display: none` (DEC-103), and with no
// other value: a readout, a row of tools, a button. It is the one declaration
// written `!important`, since a part that lays itself out must still go.
//
// A value may show a picture the project declares: `asset(<id>)` in a
// background, or in a token a background reads. It is written as the address
// of that asset when the rules are compiled, and the declaration is left out
// while there is none (see style-assets.ts).
//
// Pure except `adoptStyleRules`, which writes the root it is given.

import {parseModuleProject, type ModuleProject, type ProjectJsonObject, type ProjectStyleRule} from '@webmusic/kernel/module';
import {STYLE_CONTRACTS, styleContract, styleContractsOf, styleProperty, type StyleContract, type StylePart, type StyleState} from '@webmusic/ui';
import {CONTROL_KINDS} from './controls';
import {OFFICIAL_COMPONENTS, type ComponentManifest} from './manifest';
import {isStyleSetting, isStyleValue, styleSource} from './settings';
import {namesStyleAsset, styleAssetUrl, withStyleAssets} from './style-assets';

// The contracts are the UI Kit's own data: this entry passes them on, so a
// host that mounts components need not import the kit for them.
export {
  STYLE_CONTRACTS, STYLE_PROPERTIES, styleContract, styleContractsOf, styleProperty, stylePropertiesOf,
  type SkinKind, type StyleContract, type StylePart, type StylePartKind, type StyleProperty, type StylePropertyGroup, type StyleState, type StyleToken, type StyleValueKind,
} from '@webmusic/ui';

/** One rule that may be applied: a declared part, a state it declares or none, and what the rule sets. */
export interface StyleRule {
  readonly part: string;
  readonly state?: string;
  readonly declarations: Readonly<Record<string, string>>;
}

const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const each of Object.values(value)) freeze(each); }
  return value;
};

/**
 * The frame `mountComponent` draws and the boxes it places, as a style
 * contract: the frame, its stage, the box of each control or component, and
 * the box of a nested component that shows what it holds. A rule for
 * `component-box` in a box's own rules styles that box; in a theme, every
 * box.
 */
export const COMPONENT_FRAME_CONTRACT: StyleContract = freeze({
  name: 'component',
  parts: [
    {name: 'component-root', kind: 'box', role: 'The frame round the presentation'},
    {name: 'component-stage', kind: 'box', role: 'The stage the boxes are placed on', driven: ['height']},
    {name: 'component-box', kind: 'box', role: 'The box of one control or component', driven: ['width', 'height']},
    {name: 'component-nested', kind: 'box', role: 'The box of a nested component that shows what it holds', driven: ['width', 'height']},
    // Text and media placed beside the boxes (DEC-102).
    {name: 'component-text', kind: 'box', role: 'A text placed in the presentation', driven: ['width', 'height']},
    {name: 'component-picture', kind: 'box', role: 'A picture placed in the presentation, still or animated', driven: ['width', 'height']},
    {name: 'component-video', kind: 'box', role: 'A video placed in the presentation, muted and looping', driven: ['width', 'height']},
  ],
  states: [],
  tokens: [
    {name: '--wm-background', kind: 'color', part: 'component-root', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
  ],
} satisfies StyleContract);

/** The UI Kit contract of a control kind (`CONTROL_KINDS`); undefined for a name that is not one. */
export function controlStyleContract(kind: string): StyleContract | undefined {
  if (!CONTROL_KINDS.includes(kind)) return undefined;
  // A module's `tab` control is the kit's tabs.
  return styleContract(kind === 'tab' ? 'tabs' : kind);
}

type Registry = Pick<CustomElementRegistry, 'get'>;
const registryOf = (registry?: Registry): Registry | undefined => registry ?? (globalThis as {customElements?: Registry}).customElements;

/**
 * The contract of an official component: the static `styleContract` of its
 * Element's class. Undefined until the Element is defined
 * (`defineComponentElements`).
 */
export function componentStyleContract(manifest: Pick<ComponentManifest, 'tag'> & Partial<Pick<ComponentManifest, 'container'>>, registry?: Registry): StyleContract | undefined {
  const of = (tag: string): StyleContract | undefined => {
    const found = (registryOf(registry)?.get(tag) as {styleContract?: StyleContract} | undefined)?.styleContract;
    return found && typeof found === 'object' && typeof found.name === 'string' && Array.isArray(found.parts) ? found : undefined;
  };
  const own = of(manifest.tag);
  // A component drawn by the Element that holds it — a part's strip is its rack's — is styled by that Element's
  // contract as well: a rule for the box names the parts the box shows, whichever Element renders them (DEC-103).
  const holder = manifest.container ? of(manifest.container.tag) : undefined;
  if (!own || !holder) return own ?? holder;
  return held(own, holder);
}

/** One contract for a component and the Element that draws it, the same object for the same two. */
const heldContracts = new WeakMap<StyleContract, WeakMap<StyleContract, StyleContract>>();
function held(own: StyleContract, holder: StyleContract): StyleContract {
  let byHolder = heldContracts.get(own);
  if (!byHolder) heldContracts.set(own, byHolder = new WeakMap());
  let made = byHolder.get(holder);
  if (!made) {
    const names = new Set(own.parts.map(part => part.name)), tokens = new Set(own.tokens.map(token => token.name)), states = new Set(own.states.map(state => state.name));
    made = freeze({
      ...own,
      parts: [...own.parts, ...holder.parts.filter(part => !names.has(part.name))],
      states: [...own.states, ...holder.states.filter(state => !states.has(state.name))],
      tokens: [...own.tokens, ...holder.tokens.filter(token => !tokens.has(token.name))],
      uses: [...new Set([...(own.uses ?? []), ...(holder.uses ?? [])])],
    });
    byHolder.set(holder, made);
  }
  return made;
}

/**
 * Every contract a component's rules may name: the frame's, each presenter's
 * of the UI Kit, and each official component's whose Element is defined.
 * What a theme's rules are checked against.
 */
export function componentStyleContracts(registry?: Registry): readonly StyleContract[] {
  const elements = OFFICIAL_COMPONENTS.flatMap(manifest => { const found = componentStyleContract(manifest, registry); return found ? [found] : []; });
  return [...new Set([COMPONENT_FRAME_CONTRACT, ...STYLE_CONTRACTS, ...elements])];
}

/**
 * The contracts one box's rules may name: the frame's, for the box itself,
 * then the contract of what it shows — `of`, a control kind's or an official
 * component's — with every contract that one is made of.
 */
export function boxStyleContracts(of: StyleContract | undefined): readonly StyleContract[] {
  return [COMPONENT_FRAME_CONTRACT, ...(of ? styleContractsOf(of) : [])];
}

interface Declared { readonly part: StylePart; readonly contract: StyleContract }

/** Every part of `contracts`, by name, with the contract that declares it. */
function declaredParts(contracts: readonly StyleContract[]): Map<string, Declared> {
  const parts = new Map<string, Declared>();
  for (const contract of contracts) for (const part of contract.parts) if (!parts.has(part.name)) parts.set(part.name, {part, contract});
  return parts;
}

/** The state named `name` that `part` declares, from its own contract or one that contract is made of. */
function declaredState({part, contract}: Declared, name: string, contracts: readonly StyleContract[]): StyleState | undefined {
  if (!part.states?.includes(name)) return undefined;
  for (const each of [contract, ...styleContractsOf(contract), ...contracts]) {
    const found = each.states.find(state => state.name === name);
    if (found && each.parts.some(item => item.name === part.name)) return found;
  }
  return contract.states.find(state => state.name === name);
}

const entries = (value: unknown): [string, unknown][] =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : [];

/** The properties whose value may show a project asset with `asset(<id>)`. */
const SHOWS_ASSET: readonly string[] = ['background', 'background-image'];

/**
 * True for a property and value a rule may set on `part`. A value that names
 * a project asset (`asset(<id>)`) is one only for a background or a token,
 * and is judged with each `asset()` taken for a picture; whether the project
 * declares that asset is found when the rule is compiled.
 */
export function isRuleDeclaration(part: StylePart, property: string, value: unknown): value is string {
  const token = property.startsWith('--');
  if (namesStyleAsset(value)) {
    if (!token && !SHOWS_ASSET.includes(property)) return false;
    value = withStyleAssets(value, () => 'none');
  }
  // A token set on a part reaches what is inside it, as one set on a box does.
  if (token) return isStyleSetting(property, value) && !value.includes('!');
  const known = styleProperty(property);
  if (!known || !known.kinds.includes(part.kind) || part.driven?.includes(property) || !isStyleValue(value) || value.includes('!')) return false;
  // A property with a list of values takes those alone: `display` takes a part out, and does nothing else (DEC-103).
  return !known.values || known.values.includes(value.trim());
}

/**
 * The rules in `rules` that may be applied, each with the declarations that
 * may: its part and state are declared by `contracts`, and each property and
 * value passes {@link isRuleDeclaration}. A rule left with nothing to set is
 * left out.
 */
export function styleRules(rules: unknown, contracts: readonly StyleContract[]): readonly StyleRule[] {
  if (!Array.isArray(rules)) return [];
  const parts = declaredParts(contracts);
  const out: StyleRule[] = [];
  for (const rule of rules as readonly Partial<ProjectStyleRule>[]) {
    if (!rule || typeof rule !== 'object' || typeof rule.part !== 'string') continue;
    const declared = parts.get(rule.part);
    if (!declared) continue;
    if (rule.state !== undefined && (typeof rule.state !== 'string' || !declaredState(declared, rule.state, contracts))) continue;
    const declarations: Record<string, string> = {};
    for (const [property, value] of entries(rule.declarations)) if (isRuleDeclaration(declared.part, property, value)) declarations[property] = value.trim();
    if (Object.keys(declarations).length) out.push({part: rule.part, ...(rule.state !== undefined ? {state: rule.state} : {}), declarations});
  }
  return out;
}

/**
 * `rules` as a stylesheet: one zero-specificity selector for each, the rules
 * without a state first and the ones with a state after them, so a state's
 * rule is the later one. `scope` is a selector for the element the rules
 * belong to — a component's root, one box — and is left out inside a shadow
 * root that is theirs alone. Rules that {@link styleRules} would leave out
 * are left out here too. `image` gives the address of the declared image
 * asset with an ID (`StyleAssets.address`); a declaration that names an asset
 * it has no address for, or names one with no `image` given, is left out.
 */
export function compileStyleRules(rules: unknown, contracts: readonly StyleContract[], scope = '', image?: (id: string) => string | undefined): string {
  const parts = declaredParts(contracts);
  const applied = styleRules(rules, contracts);
  const ordered = [...applied.filter(rule => rule.state === undefined), ...applied.filter(rule => rule.state !== undefined)];
  return ordered.map(rule => {
    const declared = parts.get(rule.part)!;
    const target = `[part~="${rule.part}"]`;
    const state = rule.state === undefined ? undefined : declaredState(declared, rule.state, contracts);
    const root = `${declared.contract.name}-root`;
    // A state the presenter's root carries selects the part under that root, or the root itself.
    const selector = !state ? target
      : state.on === 'part' || rule.part === root ? `${target}${state.selector}`
        : `[part~="${root}"]${state.selector} ${target}`;
    // The scope's own element may be the part: a box is `component-box`, a root `component-root`.
    const selectors = scope ? `${scope}${selector}, ${scope} ${selector}` : selector;
    const declarations = Object.entries(rule.declarations).flatMap(([property, value]) => {
      // A part taken out stays out whatever its presenter's own stylesheet lays it out as (DEC-103).
      if (styleProperty(property)?.values) return [`${property}: ${value} !important;`];
      if (!namesStyleAsset(value)) return [`${property}: ${value};`];
      const shown = withStyleAssets(value, id => { const address = image?.(id); return address === undefined ? undefined : styleAssetUrl(address); });
      return shown === undefined ? [] : [`${property}: ${shown};`];
    });
    return declarations.length ? `:where(${selectors}) { ${declarations.join(' ')} }` : '';
  }).filter(Boolean).join('\n');
}

// --- where rules are kept ---------------------------------------------------------

/** A theme's rules as its project keeps them: `layout.rules`, unchecked. */
export function componentRules(project: Pick<ModuleProject, 'layout'>): readonly ProjectStyleRule[] {
  return project.layout.rules ?? [];
}

/** `project` with its theme's rules replaced; none drops the key. */
export function withComponentRules(project: ModuleProject, rules: readonly ProjectStyleRule[]): ModuleProject {
  const {rules: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: rules.length ? {...layout, rules} : layout});
}

/** The rules a box's `config` keeps under `rules`, unchecked; none while the box inherits its style (DEC-090). */
export function ownRules(config: Readonly<Record<string, unknown>>): readonly ProjectStyleRule[] {
  return styleSource(config) === 'inherit' || !Array.isArray(config.rules) ? [] : config.rules as readonly ProjectStyleRule[];
}

/** `config` with its box's rules replaced; none drops the key, so a box without rules has the config it had. */
export function withOwnRules(config: ProjectJsonObject, rules: readonly ProjectStyleRule[]): ProjectJsonObject {
  const {rules: _previous, ...rest} = config;
  return rules.length ? {...rest, rules: rules.map(rule => ({...(rule.part !== undefined ? {part: rule.part} : {}), ...(rule.state !== undefined ? {state: rule.state} : {}), declarations: {...rule.declarations}}))} : rest;
}

/**
 * `rules` with one declaration written for a part in a state, or removed
 * when `value` is undefined. The rule for that part and state is made when
 * there is none and dropped when it is left empty; the others keep their
 * order. An editor that sets one property at a time uses this for a theme
 * and for a box alike.
 */
export function withStyleRule(rules: readonly ProjectStyleRule[], part: string, state: string | undefined, property: string, value: string | undefined): ProjectStyleRule[] {
  const same = (rule: ProjectStyleRule) => rule.part === part && rule.state === state;
  const out: ProjectStyleRule[] = [];
  let found = false;
  for (const rule of rules) {
    if (!same(rule)) { out.push(rule); continue; }
    if (found) continue;                      // a second rule for the same part and state is folded into the first
    found = true;
    const {[property]: _previous, ...rest} = rule.declarations;
    const declarations = value === undefined ? rest : {...rest, [property]: value};
    if (Object.keys(declarations).length) out.push({...rule, declarations});
  }
  if (!found && value !== undefined) out.push({part, ...(state !== undefined ? {state} : {}), declarations: {[property]: value}});
  return out;
}

// --- applying -----------------------------------------------------------------------

/** A stylesheet of rules adopted in one root. */
export interface AdoptedStyleRules {
  /** Replace the stylesheet's text; empty text leaves it adopted and empty. */
  update(css: string): void;
  /** Take the stylesheet back out of the root. */
  remove(): void;
}

type SheetRoot = (Document | ShadowRoot) & {adoptedStyleSheets?: CSSStyleSheet[]};

/**
 * Adopt `css` in `root` after every stylesheet the root already holds, which
 * is where rules belong: at zero specificity the later one wins. A document
 * or a shadow root that takes constructed stylesheets is given one, which
 * follows all of its `<style>` elements wherever they are; where it does
 * not, or `root` is an element not yet in a document, a `<style>` is
 * appended to `fallback` and put back at its end by each `update`, so it
 * stays after what it styles.
 */
export function adoptStyleRules(root: Node, fallback: Node, css = ''): AdoptedStyleRules {
  const view = (root.ownerDocument ?? root as Document).defaultView as (Window & {CSSStyleSheet?: typeof CSSStyleSheet}) | null;
  const into = root as SheetRoot;
  const constructed = (root.nodeType === 9 || root.nodeType === 11) && Array.isArray(into.adoptedStyleSheets)
    && typeof view?.CSSStyleSheet === 'function' && typeof view.CSSStyleSheet.prototype.replaceSync === 'function';
  if (constructed) {
    const sheet = new view!.CSSStyleSheet!();
    let current = css;
    sheet.replaceSync(css);
    into.adoptedStyleSheets = [...into.adoptedStyleSheets!, sheet];
    return {
      // Only a change is written: a caller may ask again each time its boxes are laid out.
      update: next => { if (next !== current) { current = next; sheet.replaceSync(next); } },
      remove: () => { into.adoptedStyleSheets = into.adoptedStyleSheets!.filter(each => each !== sheet); },
    };
  }
  const document = fallback.ownerDocument ?? root.ownerDocument ?? root as Document;
  const style = document.createElement('style');
  style.dataset.webmusicRules = '';
  style.textContent = css;
  fallback.appendChild(style);
  return {
    update: next => {
      if (style.textContent !== next) style.textContent = next;
      // An Element that draws itself again appends what it holds after this: put it back at the end.
      if (fallback.lastChild !== style) fallback.appendChild(style);
    },
    remove: () => style.remove(),
  };
}
