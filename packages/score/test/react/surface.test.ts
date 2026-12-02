import {describe, expect, it} from 'vitest';
import {componentSurfaceStyle} from '../../src/react/surface';

describe('React component surfaces', () => {
  it('uses the shared neutral, evenly padded component contract, paired for both schemes', () => {
    expect(componentSurfaceStyle('transport')).toMatchObject({
      boxSizing: 'border-box',
      padding:
        'var(--wm-transport-surface-padding, var(--wm-component-padding, .6rem))',
      border:
        'var(--wm-transport-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))))',
      borderRadius:
        'var(--wm-transport-surface-radius, var(--wm-component-radius, var(--wm-control-radius, 0)))',
      background:
        'var(--wm-transport-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))))',
    });
  });

  it('gives a strip of controls no inset unless a token asks for one', () => {
    expect(componentSurfaceStyle('transport', '0').padding).toBe('var(--wm-transport-surface-padding, var(--wm-component-padding, 0))');
  });
});
