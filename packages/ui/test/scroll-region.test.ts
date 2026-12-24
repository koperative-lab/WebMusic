// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {mountScrollRegion} from '../src/stage';
import {declaredStyle} from '../../../test/declared-style';

afterEach(() => document.body.replaceChildren());

describe('native scroll region ownership', () => {
  it('provides one named keyboard stop without replacing content or taking scroll position', () => {
    const viewport = document.createElement('div');
    const content = document.createElement('div');
    viewport.append(content); document.body.append(viewport);
    viewport.scrollTop = 120; viewport.scrollLeft = 45;
    const handle = mountScrollRegion(viewport, {label: 'Score time window', hideScrollbar: true});
    expect(handle.element).toBe(viewport);
    expect(viewport.getAttribute('role')).toBe('region');
    expect(viewport.getAttribute('aria-label')).toBe('Score time window');
    expect(viewport.tabIndex).toBe(0);
    viewport.focus(); expect(document.activeElement).toBe(viewport);
    expect(viewport.scrollTop).toBe(120); expect(viewport.scrollLeft).toBe(45);
    const style = viewport.querySelector('style')!;
    expect(style.textContent).toContain('scrollbar-width: none');
    expect(style.textContent).toContain('::-webkit-scrollbar');
    handle.destroy(); handle.destroy();
    expect(viewport.hasAttribute('tabindex')).toBe(false);
    expect(viewport.hasAttribute('role')).toBe(false);
    expect(viewport.hasAttribute('aria-label')).toBe(false);
    expect([...viewport.children]).toEqual([content]);
    expect(viewport.className).toBe('');
    expect(viewport.scrollTop).toBe(120); expect(viewport.scrollLeft).toBe(45);
  });

  it('outlines the region that has the focus with the page\'s line, on its edge', () => {
    for (const hideScrollbar of [false, true]) {
      const viewport = document.createElement('div');
      document.body.append(viewport);
      const handle = mountScrollRegion(viewport, {label: 'Score time window', hideScrollbar});
      expect(declaredStyle(viewport, 'outline')).toBeUndefined();
      viewport.focus();
      expect(declaredStyle(viewport, 'outline')).toMatch(/^var\(--wm-focus-ring, 2px solid var\(--wm-focus, .+\)\)$/);
      // Something positioned in it is painted over the inner half, and a box that crops at the edge cuts off the outer one.
      expect(declaredStyle(viewport, 'outline-offset')).toBe('-1px');
      expect(declaredStyle(viewport, 'scrollbar-width')).toBe(hideScrollbar ? 'none' : undefined);
      handle.destroy();
      expect(declaredStyle(viewport, 'outline')).toBeUndefined();
    }
  });

  it('leaves the outline and the scrollbar to the caller with stylesheet: false, and keeps the keyboard stop', () => {
    const viewport = document.createElement('div');
    document.body.append(viewport);
    const handle = mountScrollRegion(viewport, {label: 'Score time window', hideScrollbar: true, stylesheet: false});
    viewport.focus();
    expect(viewport.querySelector('style')).toBeNull();
    expect([declaredStyle(viewport, 'outline'), declaredStyle(viewport, 'scrollbar-width')]).toEqual([undefined, undefined]);
    expect([viewport.tabIndex, viewport.getAttribute('role'), viewport.getAttribute('aria-label')]).toEqual([0, 'region', 'Score time window']);
    // The rules another region of the page brings are not this one's.
    const other = document.createElement('div');
    document.body.append(other);
    const beside = mountScrollRegion(other, {hideScrollbar: true});
    expect(declaredStyle(other, 'scrollbar-width')).toBe('none');
    expect(['outline', 'outline-offset', 'scrollbar-width'].map(name => declaredStyle(viewport, name))).toEqual([undefined, undefined, undefined]);
    beside.destroy();
    handle.destroy();
    expect([...viewport.attributes].map((attribute) => attribute.name).filter((name) => name !== 'class')).toEqual([]);
  });

  it('preserves authored focus and naming, including changes while mounted', () => {
    const viewport = document.createElement('div');
    viewport.setAttribute('tabindex', '-1'); viewport.setAttribute('role', 'group');
    viewport.setAttribute('aria-labelledby', 'track-heading');
    const handle = mountScrollRegion(viewport, {label: 'Unused fallback'});
    expect(viewport.getAttribute('tabindex')).toBe('-1');
    expect(viewport.getAttribute('role')).toBe('group');
    expect(viewport.hasAttribute('aria-label')).toBe(false);
    expect(viewport.className).toBe('wui-scroll-region');
    handle.destroy();
    expect(viewport.querySelector('style')).toBeNull();
    expect(viewport.getAttribute('aria-labelledby')).toBe('track-heading');
    expect(viewport.getAttribute('tabindex')).toBe('-1');
    viewport.removeAttribute('tabindex'); viewport.removeAttribute('role');
    const next = mountScrollRegion(viewport, {label: 'Time window'});
    viewport.setAttribute('tabindex', '2'); viewport.setAttribute('role', 'navigation');
    next.destroy();
    expect(viewport.getAttribute('tabindex')).toBe('2');
    expect(viewport.getAttribute('role')).toBe('navigation');
  });

  it('releases an old mount before replacement and leaves the replacement intact on repeated cleanup', () => {
    const viewport = document.createElement('div');
    const first = mountScrollRegion(viewport, {label: 'First', hideScrollbar: true});
    const second = mountScrollRegion(viewport, {label: 'Second'});
    expect(viewport.className).toBe('wui-scroll-region');
    expect(viewport.querySelectorAll('style')).toHaveLength(1);
    expect(viewport.getAttribute('aria-label')).toBe('Second');
    first.destroy();
    expect(viewport.getAttribute('tabindex')).toBe('0');
    expect(viewport.getAttribute('aria-label')).toBe('Second');
    second.destroy();
    expect(viewport.hasAttribute('tabindex')).toBe(false);
    expect(viewport.hasAttribute('aria-label')).toBe(false);
  });
});
