// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';
import {defineRackControlElement} from '../../src/play/element/score-rack-control';
import {authored} from '../../../../test/style-contract';

afterEach(() => document.body.replaceChildren());

describe('the status line of a rack desk', () => {
  it('gives the empty <score-rack-control> the height a message takes', () => {
    defineRackControlElement();
    const element = document.createElement('score-rack-control');
    document.body.append(element);
    const line = (element.shadowRoot ?? element).querySelector('.wui-status')!;
    expect(authored(line, 'min-height')).toBe('3rem');
    expect(authored(line, 'height')).toBe('auto');
  });
});
