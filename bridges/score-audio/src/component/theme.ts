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
// Pure: strings and plain records; `applyComponentStyle` writes the given element.

import {parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';
import {isStyleSetting, styleSource} from './settings';

// The shared roles are the UI Kit's own list (DEC-094): this entry passes
// them on, so a host that mounts components need not import the kit for them.
export {THEME_TOKENS, themeToken, type ThemeToken, type ThemeTokenKind} from '@webmusic/ui';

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
  if (value !== undefined && !isStyleSetting(name, value)) throw new TypeError(`${name} cannot be themed with that value: a theme sets --wm- tokens to values that load nothing.`);
  const style = Object.fromEntries(Object.entries(project.layout.style ?? {}).filter(([key]) => key !== name));
  if (value !== undefined) style[name] = value.trim();
  const {style: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: Object.keys(style).length ? {...layout, style} : layout});
}

/** `style` as CSS declarations; empty for no entries. */
export function styleDeclarations(style: unknown): string {
  return Object.entries(styleSettings(style)).map(([name, value]) => `${name}: ${value};`).join(' ');
}

const written = new WeakMap<HTMLElement, Map<string, string>>();

/**
 * Write `style` on `element` as custom properties and take back those an
 * earlier call wrote that it no longer holds. Used for a box's own style
 * and for a theme on a root the host owns.
 */
export function applyComponentStyle(element: HTMLElement, style: unknown): void {
  const next = styleSettings(style);
  const before = written.get(element) ?? new Map<string, string>();
  for (const name of before.keys()) if (!(name in next)) element.style.removeProperty(name);
  // Only what changed is written: a host applies the same style again every time it draws its boxes.
  for (const [name, value] of Object.entries(next)) if (before.get(name) !== value) element.style.setProperty(name, value);
  written.set(element, new Map(Object.entries(next)));
}
