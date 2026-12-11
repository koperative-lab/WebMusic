// @vitest-environment jsdom

import {describe, expect, it} from 'vitest';
import {restampActiveStyle, stampIdleStyle} from '../src/internal/spans';

/**
 * The harmony read-outs stamp each node's idle style so a highlight can be put
 * back byte for byte. The analysis playhead that read these stamps went with
 * the component-level entries (DEC-176); what is left to hold is that putting
 * a node back changes nothing on a node that was never lit.
 */

function node(): HTMLElement {
  return document.createElement('div');
}

describe('restampActiveStyle', () => {

  it('leaves a node the playhead has not lit exactly as it found it', () => {
    const band = node();
    band.style.cssText = 'left:20%;';
    stampIdleStyle(band);
    const idle = band.style.cssText;
    restampActiveStyle(band);
    expect(band.style.cssText).toBe(idle);
    expect(band.style.cssText).not.toContain('outline');
  });
});
