import type {CSSProperties} from 'react';

/**
 * The same self-contained outer surface the DOM presenters draw, as Score's
 * React entry gives its components (DEC-165).
 *
 * React components cannot rely on a documentation wrapper or a globally
 * installed stylesheet, so the declarations live on their rendered root and
 * remain themeable through the shared `--wm-component-*` tokens. `padding` is
 * the inset a surface has when no token sets one: a strip of controls has none.
 */
export function componentSurfaceStyle(component: string, padding = '.6rem'): CSSProperties {
  return {
    boxSizing: 'border-box',
    padding: `var(--wm-${component}-surface-padding, var(--wm-component-padding, ${padding}))`,
    border: `var(--wm-${component}-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))))`,
    borderRadius: `var(--wm-${component}-surface-radius, var(--wm-component-radius, var(--wm-control-radius, 0)))`,
    background: `var(--wm-${component}-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))))`,
    color: `var(--wm-${component}-surface-foreground, var(--wm-component-foreground, var(--wm-foreground, light-dark(#444, #ccc))))`,
  };
}
