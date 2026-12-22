import {svgoOptimizer} from 'astro/config';
import {expect, it} from 'vitest';

// SVGO uses a custom node adapter with the workspace's css-select override.
// Exercise Astro's ESM optimizer and ensure a sibling match stops at one path.
it('inlines SVG child and adjacent sibling styles on the matching paths only', async () => {
  const source = [
    '<svg xmlns="http://www.w3.org/2000/svg">',
    '<style>g > path.mark + path{fill:red}g > path.mark{stroke:blue}</style>',
    '<g><path class="mark" d="M0 0h4"/><path d="M4 0v3"/><path d="M4 3h1"/></g></svg>',
  ].join('');
  const optimizer = svgoOptimizer({plugins: ['inlineStyles']});
  const result = await optimizer.optimize(source, 'selectors.svg');
  const paths = result.match(/<path\b[^>]*>/g);
  expect(paths).toHaveLength(3);
  expect(paths[0]).toContain('stroke:blue');
  expect(paths[0]).not.toContain('fill:red');
  expect(paths[1]).toContain('fill:red');
  expect(paths[1]).not.toContain('stroke:blue');
  expect(paths[2]).not.toContain('style=');
});
