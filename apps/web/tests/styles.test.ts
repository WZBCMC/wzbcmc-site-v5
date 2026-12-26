import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const folder = resolve(process.cwd(), 'src/styles');
const sheets = readdirSync(folder).filter((name) => name.endsWith('.css')).map((name) => ({ name, css: readFileSync(resolve(folder, name), 'utf8') }));

describe('样式表', () => {
  it('滚动时间线都经过变量', () => {
    // 写成字面值时，构建会把 animation-timeline 并进 animation 简写。浏览器不认这种简写，
    // 整条动画就悄悄失效，而且只在构建后的页面上出现。
    const values = sheets.flatMap(({ name, css }) => [...css.replace(/@supports[^{]*\{/g, '').matchAll(/animation-timeline:\s*([^;}]+)[;}]/g)].map((m) => ({ name, value: m[1]!.trim() })));
    expect(values.length).toBeGreaterThan(0);
    for (const { name, value } of values) expect(value, name).toMatch(/^var\(--/);
  });

  it('顶部进度条只缩放，不改宽度', () => {
    const base = sheets.find(({ name }) => name === 'base.css')!.css;
    expect(/\.scroll-progress \{[^}]*\}/.exec(base)![0]).toContain('transform: scaleX(0)');
    expect(/@keyframes progress \{(.*?)\}\s*\}/s.exec(base)![1]).toMatch(/transform: scaleX/);
    expect(base).not.toMatch(/\.scroll-progress[^{]*\{[^}]*[^-]width:/);
  });

  it('导航的颜色只在 chrome.css 里调；照片上的深色样子只到滑过照片为止，并且同时给出更实的底', () => {
    // 滑过照片以后导航底下会经过文字，还用照片上那套颜色字就会透上来
    const rules = sheets.flatMap(({ name, css }) => [...css.matchAll(/([^{};]*\.site-header[^{};]*)\{([^}]*--glass:[^}]*)/g)].map((m) => ({ name, selector: m[1]!.trim(), body: m[2]! })));
    for (const { name, body } of rules) if (name !== 'chrome.css') expect(body, name).toMatch(/--glass: var\(--glass-solid\)/); // 别的页面最多让它更实一点
    const [photo, ...more] = rules.filter(({ body }) => body.includes('--photo-glass'));
    expect(more).toEqual([]);
    expect(photo!.selector).toContain(':not(.is-past)');
    expect(photo!.body).toContain('--glass-solid: var(--photo-solid)');
  });
  it('颜色只写在 lib/sky.ts：样式表不再另起一套主题变量，也没有某一页自己的配色', () => {
    for (const { name, css } of sheets) {
      expect(css, name).not.toMatch(/var\(--(ink|purple|deep|line|wash|muted|gold)\)/);
      expect(css, name).not.toMatch(/(:root|html|body|\[data-sky="[a-z]+"\])\s*\{[^}]*--(bg|tx|accent|card|cta|paper):\s*#/);
    }
  });
  it('降低透明度或提高对比度时，玻璃变成不透明的底，深色玻璃上的白字不会落到白底上', () => {
    const base = sheets.find(({ name }) => name === 'base.css')!.css, block = base.slice(base.indexOf('@media (prefers-reduced-transparency: reduce), (prefers-contrast: more)'));
    expect(block).toContain('background: linear-gradient(var(--glass-solid), var(--glass-solid)), var(--bg);');
    expect(block.slice(0, 700)).not.toMatch(/\bcolor: var\(--tx\)/);
  });
});
