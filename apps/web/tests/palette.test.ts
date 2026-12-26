import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { coloursOf, skyIds, skyStyle, skyTheme, type Sky } from '../src/lib/sky';

type Rgb = readonly [number, number, number];
type Name = keyof ReturnType<typeof coloursOf>;
const part = (hex: string, at: number): number => parseInt(hex.slice(at, at + 2), 16);
/** 半透明的颜色垫在 under 上看起来是什么颜色 */
const over = (hex: string, under: Rgb = [255, 255, 255]): Rgb => { const alpha = hex.length > 7 ? part(hex, 7) / 255 : 1; return [1, 3, 5].map((at, i) => part(hex, at) * alpha + under[i]! * (1 - alpha)) as unknown as Rgb; };
const light = (rgb: Rgb): number => { const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number]; return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a: Rgb, b: Rgb): number => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number]; return (x + .05) / (y + .05); };

/** 页面上真的会叠在一起的字和底。第三项：底是半透明的，垫在哪几种颜色上面 */
const pairs: readonly (readonly [text: readonly Name[], ground: Name, under?: readonly Name[]])[] = [
  [['tx', 'tx2', 'tx3', 'accent', 'good', 'bad'], 'bg'], [['tx', 'tx2', 'accent', 'good', 'bad'], 'bg2'], [['tx', 'tx2', 'accent'], 'bg3'], [['tx', 'tx2', 'tx3', 'accent', 'good', 'bad'], 'card'],
  [['cta-tx'], 'cta'], [['cta-tx'], 'cta-hover'], [['dark-tx2'], 'dark'], [['dark-cta-tx'], 'dark-cta'], [['dark-cta-tx'], 'dark-cta-hover'],
  [['tx', 'tx2', 'accent'], 'table'], [['paper-tx', 'paper-tx2', 'accent'], 'paper'], [['paper-tx', 'paper-tx2', 'accent'], 'paper2'], [['tag-tx'], 'tag'],
  [['drop-tx', 'drop-tx2'], 'drop'], [['drop-tx', 'drop-tx2'], 'drop-on', ['drop']],
  // 滑过照片以后的导航：底下会经过页面底色、桌面、纸，也会经过深色的接缝
  [['glass-tx', 'glass-tx2'], 'glass-solid', ['bg', 'table', 'paper', 'card']], [['join-on-tx'], 'join-on'],
  // 地图页的浮层压在画面上，背后从很暗的树影到很亮的白墙都有
  [['glass-tx', 'glass-tx2'], 'map-glass', ['table', 'paper', 'dark']]
];

describe('四种天色的颜色', () => {
  it.each(skyIds)('%s：每一对字和底的对比度都不低于 4.5', (sky: Sky) => {
    const colours = coloursOf(sky), low: string[] = [];
    for (const [texts, ground, under = ['bg']] of pairs) for (const below of under as readonly Name[]) for (const text of texts) {
      const back = over(colours[ground], over(colours[below])), ratio = contrast(over(colours[text], back), back);
      if (ratio < 4.5) low.push(`${text} 在 ${ground}（垫 ${below}）上只有 ${ratio.toFixed(2)}`);
    }
    expect(low).toEqual([]);
  });
  it.each(skyIds)('%s：主按钮是染色玻璃，染色不到六成，背后透得出来；压在照片最亮和最暗的地方，字都不低于 4.5', (sky: Sky) => {
    const { main, 'main-hover': hover, 'main-tx': text } = coloursOf(sky);
    // 按钮背后最亮的地方：白天是云，压过上下渐变以后不到 200；晴夜那一角不到 90。样式里的 --under 再把它压暗一成多
    const top = sky === 'night' ? 90 * .9 : 200 * .86;
    for (const ground of [main, hover]) for (const behind of [[top, top, top], [0, 0, 0]] as const) { const back = over(ground, behind); expect(contrast(over(text, back), back), `${ground} 垫 ${behind}`).toBeGreaterThanOrEqual(4.5); }
    for (const ground of [main, hover]) { expect(part(ground, 7) / 255).toBeLessThan(.6); expect(part(ground, 7) / 255).toBeGreaterThan(.25); }
    const css = readFileSync(resolve(process.cwd(), 'src/styles/home.css'), 'utf8');
    expect(css).toContain('--under: saturate(1.25) brightness(.86)'); expect(css).toContain('--under: sepia(.9) saturate(2.4) brightness(.9)');
  });
  it('白天、傍晚、雨天共用一套亮底，主按钮都是品牌紫；晴夜整站换成深靛，主按钮是琥珀色', () => {
    expect(skyIds.map((sky) => skyTheme[sky].scheme)).toEqual(['light', 'light', 'dark', 'light']);
    for (const sky of ['day', 'dusk', 'rain'] as const) {
      expect(light(over(coloursOf(sky).bg)), sky).toBeGreaterThan(.85); expect(light(over(coloursOf(sky).table)), sky).toBeGreaterThan(.65);
      expect(coloursOf(sky).main.slice(0, 7), sky).toBe('#601986'); expect(coloursOf(sky)['main-tx']).toBe('#ffffff');
    }
    for (const name of ['bg', 'bg2', 'card', 'table', 'paper', 'drop'] as const) expect(light(over(coloursOf('night')[name])), name).toBeLessThan(.03);
    const [r, g, b] = over(coloursOf('night').main, [18, 10, 28]); expect(r).toBeGreaterThan(g); expect(g).toBeGreaterThan(b);
  });
  it('写进 <head> 的那一段：四种天色都在，浏览器自带的控件也跟着换深浅', () => {
    const style = skyStyle();
    for (const sky of ['dusk', 'night', 'rain']) expect(style).toContain(`:root[data-sky="${sky}"]{color-scheme:${sky === 'night' ? 'dark' : 'light'};`);
    expect(style.startsWith(':root{')).toBe(true);
    expect(style).toContain(`--bg:${coloursOf('night').bg}`);
    expect(style.length).toBeLessThan(6500); // 每页都要带，别越写越长
  });
});

it('样式表不把颜色的名字拿去当长度：里面用到同名颜色的地方会整条失效，看不到报错', () => {
  const names = Object.keys(coloursOf('day')), taken: string[] = [];
  for (const file of ['base', 'chrome', 'home', 'campus', 'pages', 'pins']) for (const [, name, value] of readFileSync(resolve(import.meta.dirname, `../src/styles/${file}.css`), 'utf8').matchAll(/[{;\s]--([\w-]+):\s*([^;}]+)/g)) if (names.includes(name!) && /^(?:max|min|clamp|calc)\(|^-?[\d.]+(?:px|em|rem|vw|vh|%)/.test(value!)) taken.push(`${file}.css 的 --${name}`);
  expect(taken).toEqual([]);
});
