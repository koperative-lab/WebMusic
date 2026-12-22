// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {adoptHostRule} from '../src/elements';

afterEach(() => { document.head.replaceChildren(); document.body.replaceChildren(); });

describe('adoptHostRule (DEC-094)', () => {
  it('adds one zero-specificity rule per tag, key and root', () => {
    const first = document.body.appendChild(document.createElement('wm-box'));
    const second = document.body.appendChild(document.createElement('wm-box'));
    const rule = (tag: string) => `:where(${tag}) { display: block; }`;
    expect(adoptHostRule(first, 'block', rule)).toBe(true);
    expect(adoptHostRule(second, 'block', rule)).toBe(false);
    expect(adoptHostRule(second, 'other', rule)).toBe(true);
    const styles = document.head.querySelectorAll('style[data-webmusic-host]');
    expect([...styles].map((style) => (style as HTMLElement).dataset.webmusicHost).sort()).toEqual(['wm-box:block', 'wm-box:other']);
    expect(getComputedStyle(first).display).toBe('block');
    // A page rule after it wins.
    const page = document.head.appendChild(document.createElement('style'));
    page.textContent = 'wm-box { display: grid; }';
    expect(getComputedStyle(first).display).toBe('grid');
    // A rule the page removed comes back.
    document.head.replaceChildren();
    expect(adoptHostRule(first, 'block', rule)).toBe(true);
  });

  it('writes into the shadow root an Element is in, and waits for a root', () => {
    const detached = document.createElement('wm-box');
    expect(adoptHostRule(detached, 'block', (tag) => `:where(${tag}) { display: block; }`)).toBe(false);
    const host = document.body.appendChild(document.createElement('div'));
    const shadow = host.attachShadow({mode: 'open'});
    shadow.append(detached);
    expect(adoptHostRule(detached, 'block', (tag) => `:where(${tag}) { display: block; }`)).toBe(true);
    expect(shadow.firstElementChild?.localName).toBe('style');
    expect(document.head.querySelector('style')).toBeNull();
  });
});
