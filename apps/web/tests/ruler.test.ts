import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beats } from '../src/scripts/opening';
import { settled } from '../src/scripts/ruler';
import { __setReducedMotion } from './setup';

const SCREEN = 900, css = (name: string): string => readFileSync(resolve(process.cwd(), 'src/styles', name), 'utf8');
/** 把 scroll.ts 换成由测试来推：follow 登记了哪几段，走到哪里 */
type Track = { range(): { from: number; size: number }; draw(at: number, now: number): void };
const tracks: { el: Element; track: Track }[] = [];
const setup = async (): Promise<void> => {
  tracks.length = 0;
  vi.resetModules();
  vi.doMock('../src/scripts/scroll', () => ({ follow: (el: Element, track: Track) => { tracks.push({ el, track }); return { wake() {}, stop() {} }; } }));
  document.body.innerHTML = '<section data-cover><div data-ruler><b data-ruler-value>0</b></div><h2 data-cover-letters><i>以</i><i>方</i><i>块</i><i>为</i><i>尺</i></h2><i data-cover-edge></i></section>';
  Object.defineProperty(document.querySelector('[data-ruler]')!, 'offsetHeight', { value: 1800, configurable: true });
  Object.defineProperty(globalThis, 'innerHeight', { value: SCREEN, configurable: true, writable: true });
  await import('../src/scripts/ruler');
};
/** 页面滚到 y 时，把每一段画出来 */
const roll = (y: number): void => tracks.forEach(({ track }) => { const { from, size } = track.range(); track.draw((y - from) / size, 0); });
const letters = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-cover-letters] > i')], reading = (): number => Number(document.querySelector('[data-ruler-value]')!.textContent);

beforeEach(() => { __setReducedMotion(false); vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 2000 } as DOMRect); Object.defineProperty(globalThis, 'scrollY', { value: 0, configurable: true, writable: true }); });
afterEach(() => { vi.restoreAllMocks(); vi.doUnmock('../src/scripts/scroll'); vi.resetModules(); __setReducedMotion(false); });

describe('以方块为尺', () => {
  it('指针读数就是滚过了多少个方块：一格刻度 9 像素，和画出来的刻度一致', async () => {
    await setup();
    roll(0); expect(reading()).toBe(0);
    const start = 2000 - SCREEN * .52;
    roll(start + 9 * 16); expect(reading()).toBe(16);
    roll(start + 9 * 100); expect(reading()).toBe(100);
    roll(start + 9 * 9999); expect(reading()).toBe(200); // 量到尺子尽头为止
    for (const sheet of ['home.css', 'campus.css']) { expect(css(sheet)).toContain('currentColor 0 1px, transparent 1px 9px'); expect(css(sheet)).toMatch(/\.ruler-hand \{[^}]*top: 52svh/); }
  });
  it('封面的五个字一块接一块落稳；滚回去也能原样收起', async () => {
    await setup();
    roll(2000 - SCREEN + SCREEN * .3);
    const heights = letters().map((letter) => Number(letter.style.opacity || 1));
    expect(heights[0]).toBeGreaterThan(heights[4]!);
    roll(2000);
    for (const letter of letters()) expect([letter.style.transform, letter.style.opacity]).toEqual(['', '']); // 落稳以后不留样式
    roll(0);
    for (const letter of letters()) expect(letter.style.opacity).toBe('0.000');
    for (let i = 0; i < 5; i++) { expect(settled(0, i)).toBe(0); expect(settled(.62, i)).toBe(1); }
  });
  it('只动位移、透明度和读数', async () => {
    await setup();
    roll(1500);
    for (const el of document.querySelectorAll<HTMLElement>('[style]')) for (const name of el.getAttribute('style')!.split(';').map((rule) => rule.split(':')[0]!.trim()).filter(Boolean)) expect(['transform', 'opacity']).toContain(name);
  });
  it('减少动态效果时字和刻度一开始就在位，读数照样跟着走', async () => {
    __setReducedMotion(true);
    await setup();
    roll(2000);
    expect(letters().every((letter) => !letter.getAttribute('style'))).toBe(true);
    expect(reading()).toBeGreaterThan(0);
  });
  it('首页上和开场各管一段：开场在 2.15 屏以内做完，标尺的画册纸页排在它后面', () => {
    const run = Number(/--run: (\d+)svh/.exec(css('home.css'))![1]) / 100;
    expect(Math.max(...Object.values(beats).flat())).toBeLessThan(run);
    const page = readFileSync(resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
    expect(page.indexOf('</HomeOpening>')).toBeLessThan(page.indexOf('data-ruler'));
    expect(page.indexOf('data-ruler')).toBeLessThan(page.indexOf('<CampusWalk />'));
  });
});
