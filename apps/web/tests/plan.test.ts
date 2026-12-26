import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initPlan, planFrames, PLAN_TIME } from '../src/scripts/plan';
import { __setReducedMotion } from './setup';

const scaleOf = (frame: Keyframe): number => Number(/scale\(([\d.]+)\)/.exec(String(frame.transform))![1]);

describe('总平面的柔边扩散：只缩放两层图', () => {
  const { hole, fill } = planFrames();
  it('遮罩放大多少，里面的图就缩小多少，所以图自己纹丝不动', () => {
    hole.forEach((frame, i) => expect(scaleOf(frame) * scaleOf(fill[i]!)).toBeCloseTo(1, 3));
  });
  it('一路往外扩，不停顿也不倒退；时长在 550–600 毫秒之间', () => {
    const sizes = hole.map(scaleOf);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1]!);
    expect(PLAN_TIME).toBeGreaterThanOrEqual(550); expect(PLAN_TIME).toBeLessThanOrEqual(600);
  });
  it('放到最大时，柔边整个退到图外面，边角不会剩一圈素模', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/campus.css'), 'utf8'), mask = /\.plan-hole \{[^}]*?mask-image: radial-gradient\(([^;]+)\);/.exec(css)![1]!;
    const solid = Number(/#000 (\d+)%/.exec(mask)![1]) / 100, farthest = Math.hypot(.5, .5); // 从中心到图的一角（以图宽为 1）
    expect(scaleOf(hole.at(-1)!) * solid * .5).toBeGreaterThan(farthest);
  });
  it('没有逐帧重画：脚本里不碰画布，也不监听动画帧', () => {
    expect(readFileSync(resolve(process.cwd(), 'src/scripts/plan.ts'), 'utf8')).not.toMatch(/getContext|requestAnimationFrame|createElement\('canvas'\)/);
  });
});

describe('总平面的素模与上色', () => {
  let runs: { finish: () => void; reverse: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn>; currentTime?: number }[];
  const plan = (): HTMLElement => document.querySelector('.plan')!, layers = (): number => 'moving' in document.querySelector<HTMLElement>('[data-plan-view]')!.dataset ? document.querySelectorAll('.plan-hole, .plan-ring').length : 0;
  const choose = (value: string): void => { const input = document.querySelector<HTMLInputElement>(`input[value="${value}"]`)!; input.checked = true; input.dispatchEvent(new Event('change', { bubbles: true })); };
  const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  beforeEach(() => {
    __setReducedMotion(false); runs = []; delete document.documentElement.dataset.sky;
    (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => Promise.resolve();
    vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(() => {
      let finish = (): void => undefined;
      const run = { finished: new Promise<void>((done) => { finish = done; }), finish: () => finish(), reverse: vi.fn(), cancel: vi.fn() };
      runs.push(run);
      return run as unknown as Animation;
    });
    document.body.innerHTML = `<section class="plan"><input type="radio" name="plan-mode" value="clay" checked><input type="radio" name="plan-mode" value="color" id="plan-color"><div data-plan-view><img class="is-clay" src="/a.webp" data-night="/an.webp|/an.webp 1x" alt="素模" loading="lazy"><img class="is-color" src="/b.webp" data-night="/bn.webp|/bn.webp 1x" alt="" loading="lazy"></div></section>`;
    initPlan();
  });
  afterEach(() => { vi.restoreAllMocks(); __setReducedMotion(false); });

  it('点一次放一次，放完只露出最终那张图，圆洞和光圈收起来备用', async () => {
    expect(plan().dataset.plan).toBe('clay');
    choose('color'); await settle();
    expect([runs.length, layers(), plan().dataset.plan]).toEqual([4, 2, 'clay']);
    runs.forEach((run) => run.finish()); await settle();
    expect([layers(), plan().dataset.plan]).toEqual([0, 'color']);
    for (const run of runs) expect(run.cancel, '放完要松手，不然旧的一面会一直被动画压着看不见').toHaveBeenCalledTimes(1);
  });
  it('放到一半又点回去：原路收回，不重新来一遍', async () => {
    choose('color'); await settle();
    choose('clay');
    expect(runs).toHaveLength(4);
    for (const run of runs) expect(run.reverse).toHaveBeenCalledTimes(1);
    runs.forEach((run) => run.finish()); await settle();
    expect([layers(), plan().dataset.plan]).toEqual([0, 'clay']);
  });
  it('褪色是同一段倒着放：颜色从边上往中央收拢，圆洞里始终是上色的那一面，底下露出素模', async () => {
    choose('color'); await settle(); runs.forEach((run) => run.finish()); await settle();
    runs.length = 0;
    choose('clay'); await settle();
    expect([runs.length, layers(), plan().dataset.plan]).toEqual([4, 2, 'clay']);
    expect(document.querySelector('.plan-hole img')!.getAttribute('src')).toBe('/b.webp');
    for (const run of runs) { expect(run.currentTime).toBe(PLAN_TIME); expect(run.reverse).toHaveBeenCalledTimes(1); }
    runs.forEach((run) => run.finish()); await settle();
    expect([layers(), plan().dataset.plan]).toEqual([0, 'clay']);
  });
  it('滚到跟前之前就备好：图解码好、圆洞已经在页面里；滚远了撤掉。没靠近时一张大图都不取', async () => {
    const sight = globalThis.IntersectionObserver as unknown as { last: { callback(list: unknown[]): void } }, view = document.querySelector<HTMLElement>('[data-plan-view]')!, see = async (isIntersecting: boolean): Promise<void> => { sight.last.callback([{ isIntersecting }]); await settle(); };
    expect([...view.querySelectorAll('img')].map((image) => image.loading)).toEqual(['lazy', 'lazy']);
    await see(true);
    expect('warm' in view.dataset).toBe(true); expect(view.querySelector('.plan-hole img')!.getAttribute('src')).toBe('/b.webp'); expect(layers()).toBe(0);
    choose('color'); await settle(); expect(layers()).toBe(2);
    runs.forEach((run) => run.finish()); await settle();
    await see(false); expect(view.querySelector('.plan-hole')).toBeNull(); expect(plan().dataset.plan).toBe('color');
  });
  it('夜里换成画好窗灯的两张图，天亮换回来；不叠图层也不用滤镜', async () => {
    const sources = (): (string | null)[] => [...document.querySelectorAll('[data-plan-view] > img')].map((image) => image.getAttribute('src'));
    document.documentElement.dataset.sky = 'night'; document.dispatchEvent(new Event('sky:change')); await settle();
    expect(sources()).toEqual(['/an.webp', '/bn.webp']);
    choose('color'); await settle(); expect(document.querySelector('.plan-hole img')!.getAttribute('src')).toBe('/bn.webp');
    document.documentElement.dataset.sky = 'dusk'; document.dispatchEvent(new Event('sky:change')); await settle(); await settle();
    expect(sources()).toEqual(['/a.webp', '/b.webp']);
    const css = readFileSync(resolve(process.cwd(), 'src/styles/campus.css'), 'utf8');
    for (const [, rule] of css.matchAll(/\.(?:site-image|plan-fill)[^{]*\{([^}]*)\}/g)) expect(rule).not.toMatch(/filter|blend/);
  });
  it('图上没有楼名标签，只有建筑', () => {
    const album = readFileSync(resolve(process.cwd(), 'src/components/CampusAlbum.astro'), 'utf8'), part = album.slice(album.indexOf('data-plan-view'));
    expect(album).not.toMatch(/namedBuildings|plan-tag|plan-name/);
    expect(part.slice(0, part.indexOf('</section>'))).not.toContain('nameLines');
  });
  it('减少动态效果时直接换，不加图层', () => {
    __setReducedMotion(true); initPlan();
    choose('color');
    expect(plan().dataset.plan).toBe('color');
    expect(document.querySelectorAll('.plan-hole').length).toBeLessThanOrEqual(1);
  });
});
