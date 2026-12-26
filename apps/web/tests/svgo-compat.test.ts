import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

it('optimizes SVG with both the selector parser and matching engine used by Astro', () => {
  const fromWeb = createRequire(import.meta.url);
  const fromAstro = createRequire(fromWeb.resolve('astro'));
  const { optimize } = fromAstro('svgo');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><style>g > path.a {fill:red}</style>'
    + '<g><path class="a" d="M0 0h10v10z"/><path d="M1 0h5v5z"/></g></svg>';
  const { data } = optimize(svg, { plugins: ['inlineStyles'] });
  expect(data).toMatch(/<path[^>]+style="fill:red"/);
  expect(data.match(/fill:red/g)).toHaveLength(1);
  expect(data).not.toContain('<style');
}, 20_000); // 要载入整个 Astro，和别的测试一起跑时会慢一些
