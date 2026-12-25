// The style of a whole component (DEC-088): custom properties kept in its
// project's `layout.style` and written on the component's own root, where
// every box inside inherits them. Every presenter and Element resolves its
// values through `--wm-<part>-<role>` to a shared `--wm-<role>` (see the
// visual design), so a handful of shared roles restyles a whole component,
// and a part's own token is the exception a box or a theme may add.
//
// Three places set a token, the nearest winning as CSS has it: a box's own
// settings (DEC-085), the component's theme, and whatever holds the
// component — a page or an app. A theme is written at the component's host
// from inside, the lowest place there is, so a rule the page writes for the
// element wins over it.
//
// A project file may come from anyone: a theme takes only what a setting
// takes — a name under `--wm-` and a value that loads nothing.
//
// Its rules are kept here too, as the project holds them (DEC-175).
//
// Pure: strings and plain records. Writing a style on an element is
// `@webmusic/bridge/component/element`'s `applyComponentStyle` (DEC-174).

import {parseModuleProject, type ModuleProject, type ProjectJsonObject, type ProjectStyleRule} from '@webmusic/kernel/module';
import {isStyleSetting, styleSource} from './settings';


const entries = (value: unknown): [string, unknown][] =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : [];

/** The custom properties in `style` that may be written: `--wm-` names with values that load nothing. */
export function styleSettings(style: unknown): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, value] of entries(style)) if (isStyleSetting(name, value)) out[name] = value.trim();
  return out;
}

/** The style a box's `config` gives it: its `style` as it may be written, or nothing while the box inherits (DEC-090). */
export function ownStyle(config: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  return styleSource(config) === 'inherit' ? {} : styleSettings(config.style);
}

/** A component's theme: the entries of its project's `layout.style` that may be applied. */
export function componentTheme(project: Pick<ModuleProject, 'layout'>): Readonly<Record<string, string>> {
  return styleSettings(project.layout.style);
}

/** `project` with one theme token written, or removed when `value` is undefined; an empty theme is dropped. */
export function withComponentTheme(project: ModuleProject, name: string, value: string | undefined): ModuleProject {
  if (value !== undefined && !isStyleSetting(name, value)) throw new TypeError(`${name} cannot be themed with that value: a theme sets --wm- tokens to whole values that load nothing.`);
  const style = Object.fromEntries(Object.entries(project.layout.style ?? {}).filter(([key]) => key !== name));
  if (value !== undefined) style[name] = value.trim();
  const {style: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: Object.keys(style).length ? {...layout, style} : layout});
}

/** `style` as CSS declarations; empty for no entries. */
export function styleDeclarations(style: unknown): string {
  return Object.entries(styleSettings(style)).map(([name, value]) => `${name}: ${value};`).join(' ');
}

// --- where rules are kept (DEC-101, DEC-175) -----------------------------------------
//
// A theme's rules and a box's own as the project keeps them, unchecked: what
// may be applied is checked against the UI Kit's style contracts by
// `@webmusic/bridge/component/element`'s `styleRules` and `compileStyleRules`.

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
