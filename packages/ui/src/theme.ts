/**
 * The shared roles of the visual design: the `--wm-<role>` tokens every
 * presenter, and every Element built from one, resolves its own
 * `--wm-<part>-<role>` tokens through before a literal. Setting a role on a
 * component, a page or an app's root therefore restyles every part at once.
 *
 * This is the kit's own list, for a host that offers the roles to a person
 * (an inspector, a theme editor) or checks a stylesheet against them: the
 * name, what kind of value it takes, what it paints, and the value in effect
 * while nothing sets it. A colour's fallback is a `light-dark()` pair, so it
 * follows the used `color-scheme`.
 *
 * Data only: nothing here reads a browser global.
 */

/** What a theme token's value is, for an editor that offers it. */
export type ThemeTokenKind = 'color' | 'length' | 'border' | 'font';

/** One shared role every presenter and Element falls back to. */
export interface ThemeToken {
  readonly name: string;
  readonly kind: ThemeTokenKind;
  /** What the role paints. */
  readonly role: string;
  /** The value in effect while nothing sets it, as CSS text. */
  readonly fallback: string;
}

/**
 * The shared roles, in the order the visual design lists them. A theme may
 * hold any `--wm-` token; these are the ones that reach every display part.
 */
export const THEME_TOKENS: readonly ThemeToken[] = Object.freeze(([
  {name: '--wm-foreground', kind: 'color', role: 'Text, icons, pressed fills and selected marks', fallback: 'light-dark(#111, #eee)'},
  {name: '--wm-foreground-muted', kind: 'color', role: 'Idle icons, captions and secondary marks', fallback: 'light-dark(#777, #aaa)'},
  {name: '--wm-surface', kind: 'color', role: 'The background of a component and its controls', fallback: 'light-dark(#fff, #111)'},
  {name: '--wm-surface-muted', kind: 'color', role: 'Hover fills, tracks and insets', fallback: 'light-dark(#f3f3f3, #1c1c1c)'},
  {name: '--wm-border', kind: 'color', role: 'Frames and dividers', fallback: 'light-dark(#d8d8d8, #333)'},
  {name: '--wm-control-border', kind: 'color', role: 'Controls and fields inside a frame', fallback: 'var(--wm-border)'},
  {name: '--wm-accent', kind: 'color', role: 'Values and fills that are on', fallback: 'var(--wm-foreground)'},
  {name: '--wm-accent-foreground', kind: 'color', role: 'Content over a pressed fill', fallback: 'light-dark(#fff, #111)'},
  {name: '--wm-danger', kind: 'color', role: 'Errors and clipping', fallback: 'light-dark(#b42318, #f97066)'},
  {name: '--wm-recording', kind: 'color', role: 'Recording and armed inputs', fallback: 'light-dark(#c62828, #ef5350)'},
  {name: '--wm-playhead', kind: 'color', role: 'Playheads and sounding notes', fallback: 'rgb(240, 84, 119)'},
  {name: '--wm-scrim', kind: 'color', role: 'The veil behind an adjustment card', fallback: 'rgb(0 0 0 / .45)'},
  {name: '--wm-focus-ring', kind: 'border', role: 'The outline of the focused control', fallback: '2px solid var(--wm-foreground)'},
  {name: '--wm-control-radius', kind: 'length', role: 'Corners of controls', fallback: '0'},
  {name: '--wm-control-size', kind: 'length', role: 'The height of buttons, fields and toolbar rows', fallback: '2rem'},
  {name: '--wm-component-radius', kind: 'length', role: 'Corners of a component\'s frame', fallback: 'var(--wm-control-radius)'},
  {name: '--wm-component-border', kind: 'border', role: 'A component\'s outer frame', fallback: '1px solid var(--wm-border)'},
  {name: '--wm-font-family', kind: 'font', role: 'Interface text', fallback: 'system-ui, sans-serif'},
  {name: '--wm-font-mono', kind: 'font', role: 'Values, units and captions', fallback: 'ui-monospace, SFMono-Regular, Menlo, monospace'},
] as const).map((token) => Object.freeze(token)));

/** The shared role named `name`, or undefined for a part's own token. */
export function themeToken(name: string): ThemeToken | undefined {
  return THEME_TOKENS.find((token) => token.name === name);
}
