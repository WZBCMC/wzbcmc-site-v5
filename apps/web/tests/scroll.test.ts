import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Follower, Track } from '../src/scripts/scroll';

/** 自己管时间、滚动位置和「看不看得见」，一帧一帧往前走 */
let queue: FrameRequestCallback[], clock: number, sights: ((list: { target: Element; isIntersecting: boolean }[]) => void)[], live: Follower[], follow: typeof import('../src/scripts/scroll').follow, listening: string[];
const at = (y: number): void => { Object.defineProperty(globalThis, 'scrollY', { value: y, configurable: true, writable: true }); };
const scroll = (y: number): void => { at(y); dispatchEvent(new Event('scroll')); };
const frame = (gap = 16): void => { clock += gap; queue.splice(0).forEach((next) => next(clock)); };
const see = (target: Element, isIntersecting: boolean): void => sights.forEach((tell) => tell([{ target, isIntersecting }]));
/** 登记一段：从 from 开始，滚过 size 像素算 1 */
const section = (from: number, size: number, extra: Partial<Track> = {}): { el: HTMLElement; seen: number[]; handle: Follower } => {
  const el = document.body.appendChild(document.createElement('div')), seen: number[] = [];
  const handle = follow(el, { range: () => ({ from, size }), draw(value) { seen.push(value); }, ...extra });
  live.push(handle);
  return { el, seen, handle };
};

beforeEach(async () => {
  vi.resetModules();
  document.body.innerHTML = '';
  queue = []; clock = 1000; sights = []; live = []; listening = [];
  at(0);
  Object.defineProperty(globalThis, 'innerHeight', { value: 900, configurable: true, writable: true });
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((next) => queue.push(next));
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => { queue = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const listen = globalThis.addEventListener;
  vi.spyOn(globalThis, 'addEventListener').mockImplementation(((type: string, listener: EventListener, options?: AddEventListenerOptions) => { listening.push(type); listen.call(globalThis, type, listener, options); }) as typeof listen);
  vi.stubGlobal('IntersectionObserver', class { constructor(tell: (typeof sights)[number]) { sights.push(tell); } observe(): void {} unobserve(): void {} disconnect(): void {} });
  ({ follow } = await import('../src/scripts/scroll'));
});
const observer = globalThis.IntersectionObserver;
afterEach(() => { live.forEach(({ stop }) => stop()); vi.restoreAllMocks(); globalThis.IntersectionObserver = observer; });

describe('滚动进度：整页一份', () => {
  it('登记多少段都只监听一次滚动；全部拿掉以后就不再听', () => {
    const [a, b] = [section(0, 900), section(900, 900)];
    expect(listening.filter((type) => type === 'scroll')).toHaveLength(1);
    see(a.el, true); frame(); a.handle.stop(); b.handle.stop();
    scroll(500);
    expect(queue).toHaveLength(0);
  });
  it('滚轮跳一格，画面滑过去：一直往前、越来越慢，最后停在准确的位置', () => {
    const { el, seen } = section(0, 900);
    see(el, true); frame(); seen.length = 0;
    scroll(100);
    for (let i = 0; i < 60 && queue.length; i++) frame();
    expect(seen.length).toBeGreaterThan(8);
    expect(seen[0]).toBeGreaterThan(0); expect(seen[0]).toBeLessThan(.05);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]!);
    expect(seen.at(-1)).toBe(100 / 900);
    expect(queue).toHaveLength(0); // 停稳以后不空转
  });
  it('阻尼很短：滚轮一格以后 5 帧（80 毫秒）就到了九成', () => {
    const { el, seen } = section(0, 900);
    see(el, true); frame(); seen.length = 0;
    scroll(100);
    for (let i = 0; i < 5; i++) frame();
    expect(seen.at(-1)! * 900).toBeGreaterThan(90);
  });
  it('弹簧的滑法：慢慢起步、慢慢停，约 240 毫秒到九成，不冲过头', () => {
    const { el, seen } = section(0, 900, { glide: true });
    see(el, true); frame(); seen.length = 0;
    scroll(100);
    for (let i = 0; i < 90 && queue.length; i++) frame();
    const y = seen.map((value) => value * 900), moves = y.map((value, i) => value - (y[i - 1] ?? 0));
    const nine = y.findIndex((value) => value >= 90) * 16 + 16;
    expect(nine).toBeGreaterThan(180); expect(nine).toBeLessThan(290);
    expect(moves[0]).toBeGreaterThan(0); expect(moves[0]).toBeLessThan(6); // 起步不猛，但第一帧就动
    expect(Math.max(...moves)).toBeLessThan(11); // 一格 100 像素，每帧最多走一成
    expect(Math.min(...moves)).toBeGreaterThanOrEqual(0); expect(Math.max(...y)).toBeLessThanOrEqual(100);
    expect(y.at(-1)).toBeCloseTo(100, 9); expect(queue).toHaveLength(0);
  });
  it('弹簧连着滚几格：相邻两帧的快慢几乎一样，不一顿一顿', () => {
    const { el, seen } = section(0, 900, { glide: true });
    see(el, true); frame(); seen.length = 0;
    for (let i = 0; i < 42; i++) { if (i % 7 === 0) scroll(100 * (i / 7 + 1)); frame(); }
    const y = seen.map((value) => value * 900), moves = y.map((value, i) => value - (y[i - 1] ?? 0));
    for (let i = 1; i < moves.length; i++) expect(Math.abs(moves[i]! - moves[i - 1]!), `第 ${i} 帧`).toBeLessThan(5);
  });
  it('弹簧在高刷新率、低刷新率下走的路一样', () => {
    const reach = (gap: number): number => {
      const { el, seen, handle } = section(0, 900, { glide: true });
      scroll(0); see(el, true); frame(gap); frame(gap); scroll(100);
      for (let time = 0; time < 192; time += gap) frame(gap);
      handle.stop();
      return seen.at(-1)! * 900;
    };
    const slow = reach(32), fast = reach(4);
    expect(slow).toBeGreaterThan(60); expect(Math.abs(slow - fast)).toBeLessThan(12); // 差别只来自第一帧按 16 毫秒算
  });
  it.each([true, false])('手指直接拖着页面走时不加阻尼：下一帧就到位（弹簧：%s）', async (glide) => {
    const media = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({ ...media(query), matches: query.includes('hover: none') })) as typeof matchMedia;
    vi.resetModules(); ({ follow } = await import('../src/scripts/scroll'));
    globalThis.matchMedia = media;
    const { el, seen } = section(0, 900, { glide });
    see(el, true); frame(); seen.length = 0;
    scroll(100); frame();
    expect(seen).toEqual([100 / 900]);
    expect(queue).toHaveLength(0);
  });
  it('滑法相同的两段在同一帧里拿到的是同一个进度', () => {
    const a = section(0, 1000), b = section(200, 1000);
    see(a.el, true); see(b.el, true); frame();
    scroll(300); frame(); frame();
    expect(a.seen.at(-1)! - b.seen.at(-1)!).toBeCloseTo(.2, 10);
  });
  it('看不见的那一段不画，动画帧也停下；离开时停在准确的位置', () => {
    const { el, seen } = section(0, 900);
    see(el, true); frame();
    scroll(400); frame();
    see(el, false);
    expect(seen.at(-1)).toBe(400 / 900);
    const count = seen.length;
    frame(); scroll(500); frame(); frame();
    expect(seen).toHaveLength(count);
    expect(queue).toHaveLength(0);
  });
  it('点锚点、按 End 一下子跳很远时直接到位，不把中间放一遍', () => {
    const { el, seen } = section(0, 900);
    see(el, true); frame(); seen.length = 0;
    scroll(9000); frame();
    expect(seen).toEqual([10]);
  });
  it('画面自己还有动画时一帧接一帧地叫，做完就停', () => {
    let left = 5;
    const draw = vi.fn(() => --left > 0), { el } = section(0, 900, { draw });
    see(el, true); draw.mockClear(); left = 5;
    for (let i = 0; i < 20; i++) frame();
    expect(draw).toHaveBeenCalledTimes(5);
    expect(queue).toHaveLength(0);
  });
});

describe('首页滚动的分工', () => {
  const source = (file: string): string => readFileSync(resolve(process.cwd(), 'src', file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  it('除了 scroll.ts，没有哪个脚本持续监听 scroll；谁也不拦截滚轮', () => {
    for (const name of (readdirSync(resolve(process.cwd(), 'src/scripts'), { recursive: true }) as string[]).filter((file) => file.endsWith('.ts'))) {
      const text = source(`scripts/${name}`), listens = [...text.matchAll(/addEventListener\('scroll'[^;]*;/g)].map(([line]) => line);
      if (name !== 'scroll.ts') for (const line of listens) expect(line, name).toContain('once: true');
      // 全屏地图（scripts/map/）自成一页，那一页本来就不滚动，滚轮用来缩放
      if (name !== 'sandbox.ts' && !/^map[\\/](app|gesture)\.ts$/.test(name)) expect(text, name).not.toMatch(/addEventListener\('wheel'/); // 沙盘里只有按住 Ctrl 的滚轮才缩放
    }
  });
  it('开场和标尺各管一段：都从同一份进度登记，自己不算滚动', () => {
    for (const name of ['opening', 'ruler']) expect(source(`scripts/${name}.ts`)).toMatch(/import \{ follow \} from '\.\/scroll'/);
  });
});
