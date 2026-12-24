import {adoptHostRule} from '@webmusic/kernel/element';

/**
 * Keep the custom-element host layout-neutral around its framed presenter:
 * a block that may shrink, as a zero-specificity rule for its tag (DEC-094),
 * not an inline style, so `hidden`, a page's rule and a host's own inline
 * style still win. Its width is `--webmusic-audio-view-width`, which the `width`
 * attribute sets; without one it fills its container.
 */
export function prepareAudioViewHost(host: HTMLElement): void {
  adoptHostRule(host, 'view', (tag) => `:where(${tag}:not([hidden])) { display: block; min-width: 0; width: var(--webmusic-audio-view-width, auto); }`);
}

/**
 * Outline a view that takes the focus itself with the page's line, inside its
 * edge as on every control. Its stage lies under the line.
 */
export function outlineAudioViewHost(host: HTMLElement): void {
  adoptHostRule(host, 'focus', (tag) => `:where(${tag}) { isolation: isolate; }
:where(${tag} > [part~="stage-root"]) { z-index: -1; }
:where(${tag}:focus-visible) { outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wm-foreground, light-dark(#111, #eee)))); outline-offset: -2px; }`);
}

/**
 * Route an Audio element's public surface tokens onto the UI presenter's
 * framed outer root. The stage keeps its coordinate-sensitive viewport inside
 * that root, so the host remains transparent and there is one frame.
 */
export function applyAudioPresenterSurface(
  host: HTMLElement,
  root: HTMLElement,
  purpose: string,
  presenter: string,
  foreground = `${presenter}-foreground`,
): void {
  prepareAudioViewHost(host);
  root.style.setProperty('box-sizing', 'border-box');
  root.style.setProperty(
    'background',
    `var(--wm-${purpose}-surface-background, var(--wm-${presenter}-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111)))))`,
  );
  root.style.setProperty(
    'border',
    `var(--wm-${purpose}-surface-border, var(--wm-${presenter}-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)))))`,
  );
  root.style.setProperty(
    'padding',
    `var(--wm-${purpose}-surface-padding, var(--wm-${presenter}-surface-padding, var(--wm-component-padding, .6rem)))`,
  );
  root.style.setProperty(
    'border-radius',
    `var(--wm-${purpose}-surface-radius, var(--wm-${presenter}-surface-radius, var(--wm-component-radius, var(--wm-control-radius, 0))))`,
  );
  root.style.setProperty(
    'color',
    `var(--wm-${purpose}-surface-foreground, var(--wm-${foreground}, var(--wm-component-foreground, var(--wm-foreground, light-dark(#444, #ccc)))))`,
  );
}
