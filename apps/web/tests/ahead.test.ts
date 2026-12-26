import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { changeSkyPhoto, initAhead } from '../src/scripts/ahead';
import { __setReducedMotion } from './setup';

const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const sources = { day: ['/day.webp', '/day-960.webp 960w', '白天校园'], dusk: ['/dusk.webp', '/dusk-960.webp 960w', '傍晚校园'], night: ['/night.webp', '/night-960.webp 960w', '晴夜校园'], rain: ['/rain.webp', '/rain-960.webp 960w', '雨天校园'] };
const frame = (): HTMLElement => document.querySelector('[data-sky-photo]')!, shown = (): (string | null)[] => [...frame().querySelectorAll('img')].map((image) => image.getAttribute('src'));
const place = (top: number): void => { frame().getBoundingClientRect = () => ({ top, bottom: top + 900 }) as DOMRect; };
let decodes: (() => void)[];

beforeEach(() => {
  __setReducedMotion(false); decodes = [];
  Object.defineProperty(globalThis, 'innerHeight', { value: 900, configurable: true, writable: true });
  (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => new Promise((done) => { decodes.push(done); });
  document.body.innerHTML = `<div data-sky-photo='${JSON.stringify(sources)}' data-sky="day"><img src="/day.webp" srcset="/day-960.webp 960w" alt="白天校园"></div>`;
});
afterEach(() => { vi.restoreAllMocks(); delete (HTMLImageElement.prototype as { decode?: unknown }).decode; });
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('「三步，走进来」和收尾的天空', () => {
  it('网页里只有一张图，另外三种天色只记地址', () => {
    const component = source('components/SkyPhoto.astro');
    expect(component.match(/<Photo /g)).toHaveLength(1);
    expect(component).toContain('data-sky-photo={JSON.stringify(sources)}');
  });
  it('正在画面里时换天色：新图备好以后才换上，旧的随后拿掉，始终不会空着', async () => {
    place(100);
    const change = changeSkyPhoto(frame(), 'night');
    expect(shown()).toEqual(['/day.webp']);
    decodes.shift()!(); await change; await settle();
    expect(shown()).toEqual(['/night.webp']);
    expect(frame().querySelector('img')!.srcset).toBe('/night-960.webp 960w');
    expect(frame().querySelector('img')!.alt).toBe('晴夜校园');
  });
  it('离得还远时只换地址，不提前下载解码', async () => {
    place(4000);
    await changeSkyPhoto(frame(), 'dusk');
    expect([shown(), decodes.length, frame().querySelector('img')!.alt]).toEqual([['/dusk.webp'], 0, '傍晚校园']);
  });
  it('等图的时候天色又变了，只认最后一次', async () => {
    place(100);
    const first = changeSkyPhoto(frame(), 'rain'), second = changeSkyPhoto(frame(), 'dusk');
    decodes.forEach((done) => done()); await first; await second; await settle();
    expect(shown()).toEqual(['/dusk.webp']);
  });
});

describe('大图提前备好', () => {
  it('离画面还有一屏就开始解码，每张只做一次', () => {
    let tell: (list: { target: Element; isIntersecting: boolean }[]) => void = () => undefined, margin: string | undefined;
    const unobserve = vi.fn(), before = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class { constructor(callback: typeof tell, options?: { rootMargin?: string }) { tell = callback; margin = options?.rootMargin; } observe(): void {} unobserve = unobserve; disconnect(): void {} } as unknown as typeof IntersectionObserver;
    document.body.innerHTML = '<img data-ahead loading="lazy" src="/a.webp" alt="">';
    const image = document.querySelector('img')!;
    initAhead();
    expect(margin).toBe('100% 0px');
    tell([{ target: image, isIntersecting: false }]); expect(decodes).toHaveLength(0);
    tell([{ target: image, isIntersecting: true }]);
    expect([decodes.length, image.loading, unobserve.mock.calls.length]).toEqual([1, 'eager', 1]);
    globalThis.IntersectionObserver = before;
  });
});

describe('两个地图入口', () => {
  const css = source('styles/home.css'), panes = source('components/MapPanes.astro');
  it('左右固定各一半，指着时不改宽度也不缩放大图', () => {
    expect(css).toMatch(/\.panes \{ display: grid; grid-template-columns: 1fr 1fr;/);
    const hover = [...css.matchAll(/\.pane:is\(:hover[^{]*\{([^}]*)\}/g)].map(([, body]) => body!);
    expect(hover.length).toBeGreaterThan(0);
    for (const body of hover) expect(body).toMatch(/^\s*(opacity|transform)/);
    expect(css).not.toMatch(/\.pane[^{]*\{[^}]*flex-grow/);
  });
  it('立体图按看得到的宽度给图，不再让半栏去下整张', () => {
    expect(panes).toContain('media="(max-width: 600px)"'); expect(panes).toContain('media="(max-width: 2200px)"');
    expect(panes).not.toContain('sizes="100vw"');
  });
  describe('手机和竖屏平板：上下两张独立的卡', () => {
    const phone = css.slice(css.indexOf('两张地图：上下两张独立的卡'), css.indexOf('.come { min-height: 0;'));
    it('留 12 到 16 像素的间距，圆角边框一直看得见；图在上、字在下，图上不盖渐变', () => {
      const gap = Number(/\.panes \{[^}]*gap: (\d+)px/.exec(phone)![1]);
      expect(gap).toBeGreaterThanOrEqual(12); expect(gap).toBeLessThanOrEqual(16);
      expect(phone).toMatch(/\.pane \{[^}]*border: 2px solid[^}]*border-radius/);
      expect(phone).toContain('.pane::before, .pane-edge { display: none; }');
      expect(phone).toMatch(/\.pane-cap \{[^}]*position: static/);
      expect(panes.indexOf('pane-shot')).toBeLessThan(panes.indexOf('pane-cap'));
    });
    it('2D 那张用真实底图拼的俯瞰图，铺满图框，不再单独挪位置', () => {
      expect(panes).toContain('/assets/maps/map-2d.webp'); expect(panes).not.toContain('sandbox/plan');
      expect(css).toMatch(/\.pane-shot img \{[^}]*width: 100%; height: 100%; object-fit: cover/); expect(css).not.toMatch(/\.pane-2d img \{[^}]*margin/);
    });
    it('实景那一段不再按 390 / 720 拉高：高度有上限，名字和小图在照片下面，照片上没有渐变', () => {
      expect(css).not.toContain('390 / 720');
      expect(css).toMatch(/\.walk \{ --shot: min\(\d+vw, \d+svh\);/);
      expect(css).toContain('.walk figure::after { display: none; }');
    });
  });
  it('滚动区里的说明牌不做实时模糊', () => {
    for (const name of ['pane-cap', 'come-steps', 'walk-dock']) for (const file of ['components/MapPanes.astro', 'pages/index.astro', 'components/CampusWalk.astro']) for (const [, classes] of source(file).matchAll(new RegExp(`class="([^"]*\\b${name}\\b[^"]*)"`, 'g'))) expect(classes, name).not.toMatch(/\bglass\b/);
    expect(/\.slab \{[^}]*\}/.exec(source('styles/base.css'))![0]).not.toContain('backdrop-filter');
    expect(css).not.toMatch(/\.(pane|come|walk)[\w-]*[^{}]*\{[^}]*backdrop-filter/);
  });
});
