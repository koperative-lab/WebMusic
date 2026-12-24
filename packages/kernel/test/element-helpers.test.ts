// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {boolAttr, cssSizeAttr, defineOnce, mixerSoloAttr, numAttr, playerControlsAttr, timeControlAttr, upgradeProperties, volumeControlAttr} from '../src/elements';

afterEach(() => document.body.replaceChildren());

describe('element helpers', () => {
  it('replays a pre-definition own property through the upgraded setter once', () => {
    const values: unknown[] = [];
    const value = {score: 'borrowed'};
    const element = document.createElement('kernel-property-upgrade-test') as HTMLElement & {source: unknown};
    element.source = value;
    document.body.append(element);
    class TestElement extends HTMLElement {
      set source(next: unknown) { values.push(next); }
      connectedCallback() { upgradeProperties(this, ['source']); }
    }

    defineOnce('kernel-property-upgrade-test', TestElement);
    expect(values).toEqual([value]);
    element.remove();
    document.body.append(element);
    defineOnce('kernel-property-upgrade-test', class extends HTMLElement {});
    expect(values).toEqual([value]);
    expect(customElements.get('kernel-property-upgrade-test')).toBe(TestElement);
  });

  it('registers one class under several names, each an instance of that class', () => {
    class Meter extends HTMLElement {
      static readonly observedAttributes = ['label'];
      static readonly contract = {name: 'meter'};
      labels: Array<string | null> = [];
      attributeChangedCallback(_name: string, _old: string | null, value: string | null) { this.labels.push(value); }
    }
    // Written in a page before its name is known, as a tag an earlier release used may be.
    document.body.innerHTML = '<kernel-name-third label="waiting"></kernel-name-third>';
    const tags = ['kernel-name-first', 'kernel-name-second', 'kernel-name-third'];
    for (const tag of tags) defineOnce(tag, Meter);

    // One name alone is the class itself, so a page that names its own tag still constructs it.
    expect(customElements.get('kernel-name-first')).toBe(Meter);
    expect(new Meter().localName).toBe('kernel-name-first');
    for (const tag of tags) {
      const registered = customElements.get(tag) as typeof Meter;
      expect(registered.name, tag).toBe('Meter');
      expect(registered.contract, tag).toBe(Meter.contract);
      expect(registered.observedAttributes, tag).toBe(Meter.observedAttributes);
      const element = document.createElement(tag) as Meter;
      expect(element, tag).toBeInstanceOf(Meter);
      element.setAttribute('label', tag);
      expect(element.labels, tag).toEqual([tag]);
    }
    expect((document.body.firstElementChild as Meter).labels).toEqual(['waiting']);

    const registered = tags.map(tag => customElements.get(tag));
    for (const tag of tags) defineOnce(tag, Meter);
    expect(tags.map(tag => customElements.get(tag))).toEqual(registered);
  });

  it('gives a class the page registered itself the name it is asked for', () => {
    class Own extends HTMLElement {}
    customElements.define('kernel-page-name', Own);
    defineOnce('kernel-package-name', Own);
    expect(document.createElement('kernel-package-name')).toBeInstanceOf(Own);
    expect(customElements.get('kernel-page-name')).toBe(Own);
  });

  it('reports what the browser refuses for another reason than a second name', () => {
    expect(() => defineOnce('kernelname', class extends HTMLElement {})).toThrow(expect.objectContaining({name: 'SyntaxError'}));
    expect(() => defineOnce('kernel-not-a-class', (() => {}) as never)).toThrow(TypeError);
    expect(customElements.get('kernel-not-a-class')).toBeUndefined();
  });

  it('keeps zero valid and prevents malformed numeric attributes entering geometry', () => {
    const element = document.createElement('div');
    expect(numAttr(element, 'amount', 12)).toBe(12);
    for (const input of ['', '  ', 'NaN', 'Infinity', '12px']) {
      element.setAttribute('amount', input);
      expect(numAttr(element, 'amount', 12)).toBe(12);
    }
    element.setAttribute('amount', '0');
    expect(numAttr(element, 'amount', 12)).toBe(0);
    element.setAttribute('amount', '-2.5');
    expect(numAttr(element, 'amount', 12, 0, 10)).toBe(0);
    element.setAttribute('amount', '50');
    expect(numAttr(element, 'amount', 12, 0, 10)).toBe(10);
  });

  it('handles explicit false spellings and preserves CSS size expressions', () => {
    const element = document.createElement('div');
    expect(boolAttr(element, 'enabled', true)).toBe(true);
    for (const input of ['FALSE', '0', ' no ', 'Off']) {
      element.setAttribute('enabled', input);
      expect(boolAttr(element, 'enabled', true)).toBe(false);
    }
    element.setAttribute('enabled', '');
    expect(boolAttr(element, 'enabled')).toBe(true);
    expect(cssSizeAttr(element, 'width')).toBeUndefined();
    element.setAttribute('width', ' 640.5 ');
    expect(cssSizeAttr(element, 'width')).toBe('640.5px');
    element.setAttribute('width', 'calc(100% - 2rem)');
    expect(cssSizeAttr(element, 'width')).toBe('calc(100% - 2rem)');
  });

  it('reads a player\'s controls, clock and volume control in the words both families\' players take (DEC-159)', () => {
    const element = document.createElement('div');
    const controls = (value: string | null) => {
      if (value === null) element.removeAttribute('controls'); else element.setAttribute('controls', value);
      return playerControlsAttr(element);
    };
    expect([null, '', 'auto', 'true', 'nonsense'].map(controls)).toEqual(['auto', 'auto', 'auto', 'auto', 'auto']);
    expect(['show', ' SHOW '].map(controls)).toEqual(['show', 'show']);
    expect(['hide', 'false', '0', 'no', 'Off'].map(controls)).toEqual(['hide', 'hide', 'hide', 'hide', 'hide']);
    const time = (value: string | null) => {
      if (value === null) element.removeAttribute('time-control'); else element.setAttribute('time-control', value);
      return timeControlAttr(element);
    };
    expect([null, 'full', 'simple', 'off', 'Simple', 'nonsense'].map(time)).toEqual(['full', 'full', 'simple', 'off', 'simple', 'full']);
    const volume = (value: string | null) => {
      if (value === null) element.removeAttribute('volume-control'); else element.setAttribute('volume-control', value);
      return volumeControlAttr(element);
    };
    expect([null, 'fader', 'knob', 'KNOB', 'slider'].map(volume)).toEqual(['off', 'fader', 'knob', 'knob', 'off']);
  });

  it('reads a desk\'s solo as both families\' desks take it: toggles drawn, taken away, or a channel named (DEC-161)', () => {
    const element = document.createElement('div');
    const solo = (value: string | null) => {
      if (value === null) element.removeAttribute('solo'); else element.setAttribute('solo', value);
      return mixerSoloAttr(element);
    };
    expect([null, '', 'true', 'TRUE'].map(solo)).toEqual(Array(4).fill({shown: true, channel: null}));
    expect(['false', '0', 'no', 'Off'].map(solo)).toEqual(Array(4).fill({shown: false, channel: null}));
    expect([' bass ', 'piano'].map(solo)).toEqual([{shown: true, channel: 'bass'}, {shown: true, channel: 'piano'}]);
  });
});

