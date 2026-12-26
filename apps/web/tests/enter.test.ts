import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { departure, moment, type Moment } from '../src/scripts/opening';
import { __setReducedMotion } from './setup';

const file = (name: string): string => readFileSync(resolve(process.cwd(), 'src', name), 'utf8');
const depart = vi.fn(() => Promise.resolve()), stay = vi.fn();
vi.mock('../src/scripts/opening', async (original) => ({ ...await original<object>(), depart: () => depart(), stay: () => stay() }));
const { initEnter, load, neededBy, plain } = await import('../src/scripts/enter');

const PAGE = '<link rel="stylesheet" href="/_astro/a.css"><link rel="preload" as="font" href="/f.woff2"><script type="module" src="/_astro/a.js"></script><link rel="stylesheet" href="https://elsewhere.test/x.css"><div class="still-3d"><img src="/still.webp" data-skies=\'{"night":"/night.webp"}\'></div><img src="/later.webp">';
// 解析网页时不要真的去取样式和脚本，也不用为此报错
(window as unknown as { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
const flush = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

describe('走进方块温商：首页离场的画面', () => {
  it.each([0, .1, .5, 1])('从滚到 %s 的样子接着走，不跳；走完是整座没上色的白膜，字全收起', (at) => {
    const from = moment(at, 1);
    expect(departure(from, 0)).toEqual({ ...from, fly: from.fly });
    expect(departure(from, 1)).toEqual({ text: 0, scrim: 0, photo: 0, model: 1, turn: 1, fly: 1, grow: 1, lamps: 1, dye: 0, words: 0, marks: 0, tools: 0 });
  });
  it('一路往前，不来回闪；照片化完以前天空还在，不会露出空底', () => {
    const from = moment(0, 1), up: (keyof Moment)[] = ['turn', 'fly', 'grow', 'lamps'], down: (keyof Moment)[] = ['text', 'scrim', 'photo'];
    for (let i = 1; i <= 100; i++) {
      const [a, b] = [departure(from, (i - 1) / 100), departure(from, i / 100)];
      for (const key of up) expect(b[key]).toBeGreaterThanOrEqual(a[key]);
      for (const key of down) expect(b[key]).toBeLessThanOrEqual(a[key]);
      if (b.turn < .5) expect(b.photo).toBe(1);
    }
  });
  it('首页那把标尺和校园页的画框写的是同一套尺寸', () => {
    const home = file('styles/home.css'), campus = file('styles/campus.css');
    const sandbox = /\.sandbox \{([^}]*)\}/.exec(campus)![1]!, next = /\n\.stage-next \{([^}]*)\}/.exec(home)![1]!;
    for (const size of ['max(var(--m), calc((100vw - 1720px) / 2))', 'clamp(286px, 26vw, 392px)', 'clamp(18px, 2.6vw, 52px)', 'clamp(660px, 100svh, 1100px)']) { expect(sandbox).toContain(size); expect(next).toContain(size); }
    // 顶上：校园页留 20（矮屏 12），画框自己再让 34
    expect(sandbox).toContain('var(--nav-h) + 20px'); expect(campus).toContain('margin-top: 34px'); expect(next).toContain('var(--nav-h) + 54px');
    expect(campus).toMatch(/max-height: 830px\) \{ \.sandbox \{ padding-top: calc\(var\(--nav-top\) \+ var\(--nav-h\) \+ 12px\)/); expect(home).toContain('var(--nav-h) + 46px');
    expect(campus).toContain('"frame" 88vw'); expect(campus).toContain('width: 108vw'); expect(home).toMatch(/\.stage-next \{ left: -4vw; right: auto; width: 108vw; top: \d+px; height: 88vw; \}/);
  });
});

describe('提前取好校园页', () => {
  it('只取打开时先要用到的、本站的文件', () => {
    expect(neededBy(PAGE, 'https://site.test/campus.html')).toEqual(['https://site.test/_astro/a.css', 'https://site.test/f.woff2', 'https://site.test/_astro/a.js', 'https://site.test/still.webp']);
    expect(neededBy(PAGE, 'https://site.test/campus.html', 'night').at(-1)).toBe('https://site.test/night.webp');
    // 校园页的封面不写死地址，只列四种天色；<noscript> 里那张给没有脚本的人看，不算
    const cover = '<div class="still-3d"><img data-skies=\'{"day":"/still.webp","night":"/night.webp"}\'><noscript><img src="/plain.webp"></noscript></div>';
    for (const [sky, file] of [['day', 'still'], ['night', 'night'], ['rain', 'still']] as const) expect(neededBy(cover, 'https://site.test/campus.html', sky)).toEqual([`https://site.test/${file}.webp`]);
  });
  it('进度是真的：取完一个走一截，全部取完才到头', async () => {
    const waiting = new Map<string, () => void>();
    const get = vi.fn((address: string) => new Promise<Response>((done) => { waiting.set(new URL(address).pathname, () => done(new Response(address.endsWith('.html') ? PAGE : 'x'))); }));
    const now = load('https://site.test/campus.html', get as unknown as typeof fetch);
    expect(now.progress()).toBe(0);
    waiting.get('/campus.html')!(); await vi.waitFor(() => expect(waiting.size).toBe(5));
    let last = now.progress(); expect(last).toBeCloseTo(.1, 5);
    for (const path of ['/_astro/a.css', '/f.woff2', '/_astro/a.js', '/still.webp']) { waiting.get(path)!(); await vi.waitFor(() => expect(now.progress()).toBeGreaterThan(last + .1)); last = now.progress(); }
    await now.done; expect(now.progress()).toBeCloseTo(1, 5);
  });
  it('有一个取不到就算没取好，由调用的地方直接换页', async () => {
    await expect(load('https://site.test/campus.html', (() => Promise.resolve(new Response('', { status: 404 }))) as unknown as typeof fetch).done).rejects.toThrow();
  });
});

describe('点下去以后', () => {
  let go: ReturnType<typeof vi.fn<(url: string) => void>>, finish: () => void, fail: () => void;
  const link = (): HTMLAnchorElement => document.querySelector('a[data-enter]')!, panel = (): HTMLElement => document.querySelector('[data-enter-progress]')!;
  const click = (init: MouseEventInit = {}): MouseEvent => { const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }); link().dispatchEvent(event); return event; };
  beforeEach(() => {
    vi.useFakeTimers(); depart.mockClear(); stay.mockClear(); depart.mockImplementation(() => Promise.resolve());
    document.body.innerHTML = '<a href="https://site.test/campus.html" data-enter>走</a><div data-enter-progress hidden><i role="progressbar"></i></div>';
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((done, reject) => { finish = () => done(new Response('')); fail = () => reject(new Error('断网')); }));
    go = vi.fn(); initEnter(go);
  });
  afterEach(() => { vi.useRealTimers(); vi.mocked(fetch).mockRestore(); __setReducedMotion(false); document.body.innerHTML = ''; });

  it('已经取好：动画做完马上换页，不出现进度', async () => {
    link().dispatchEvent(new Event('pointerenter')); finish(); await vi.advanceTimersByTimeAsync(20);
    expect(click().defaultPrevented).toBe(true); await flush();
    expect(depart).toHaveBeenCalledTimes(1); expect(go).toHaveBeenCalledWith('https://site.test/campus.html'); expect(panel().hidden).toBe(true);
  });
  it('首屏安顿好就提前取，估成 3G 也取；2G 和省流量不取', async () => {
    const settle = async (connection: object): Promise<number> => {
      Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
      document.body.innerHTML = '<a href="https://site.test/campus.html" data-enter>走</a>'; vi.mocked(fetch).mockClear(); initEnter(go);
      document.dispatchEvent(new Event('opening:settled')); await vi.advanceTimersByTimeAsync(4100);
      return vi.mocked(fetch).mock.calls.length;
    };
    document.dispatchEvent(new Event('opening:settled')); await vi.advanceTimersByTimeAsync(4100); // 前面各处挂着的先用掉
    expect(await settle({ effectiveType: '2g' })).toBe(0); expect(await settle({ effectiveType: '4g', saveData: true })).toBe(0); expect(await settle({ effectiveType: '3g' })).toBe(1);
    Reflect.deleteProperty(navigator, 'connection');
  });
  it('省流量时指到按钮上才开始取', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' }, configurable: true });
    document.body.innerHTML = '<a href="https://site.test/campus.html" data-enter>走</a>'; vi.mocked(fetch).mockClear(); initEnter(go);
    await vi.advanceTimersByTimeAsync(5000); expect(fetch).not.toHaveBeenCalled(); link().dispatchEvent(new Event('focus')); expect(fetch).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, 'connection');
  });
  it('还没取好：露出进度，取完就走', async () => {
    click(); await vi.advanceTimersByTimeAsync(400);
    expect(panel().hidden).toBe(false); expect(go).not.toHaveBeenCalled();
    finish(); await vi.advanceTimersByTimeAsync(50);
    expect(go).toHaveBeenCalledTimes(1); expect(panel().hidden).toBe(true);
  });
  it('取不到、或者太久：不困住人，照样换页；换不成就把首页还原', async () => {
    click(); await vi.advanceTimersByTimeAsync(400); fail(); await vi.advanceTimersByTimeAsync(20);
    expect(go).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6100); expect(stay).toHaveBeenCalledTimes(1);
    click(); await vi.advanceTimersByTimeAsync(8300); expect(go).toHaveBeenCalledTimes(2);
  });
  it('桌面上文件取好以后，请浏览器在后台把整页打开；触屏上不抢着做', async () => {
    const rules = (): number => document.querySelectorAll('script[type="speculationrules"]').length, real = globalThis.matchMedia;
    Object.defineProperty(HTMLScriptElement, 'supports', { value: () => true, configurable: true });
    try {
      for (const roomy of [false, true]) {
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: roomy && query.includes('hover: hover'), addEventListener: () => undefined }));
        document.body.innerHTML = '<a href="https://site.test/campus.html" data-enter>走</a>'; initEnter(go);
        link().dispatchEvent(new Event('pointerenter')); expect(rules()).toBe(0); // 文件还在路上
        finish(); await vi.advanceTimersByTimeAsync(20);
        expect(rules()).toBe(roomy ? 1 : 0);
      }
    } finally { vi.stubGlobal('matchMedia', real); Reflect.deleteProperty(HTMLScriptElement, 'supports'); document.querySelectorAll('script[type="speculationrules"]').forEach((one) => one.remove()); }
  });
  it('离场走完直接换页，不叠整页的淡入；平常换页不动它', async () => {
    const skip = vi.fn(), swap = (): boolean => dispatchEvent(Object.assign(new Event('pageswap'), { viewTransition: { skipTransition: skip, ready: Promise.reject(new Error('跳过')) } }));
    link().dispatchEvent(new Event('pointerenter')); finish(); await vi.advanceTimersByTimeAsync(20);
    const before = skip.mock.calls.length; click(); await flush(); swap(); await flush();
    expect(skip.mock.calls.length).toBeGreaterThan(before);
  });
  it('等不及再点一次，按普通链接直接走', async () => { click(); await vi.advanceTimersByTimeAsync(300); expect(click().defaultPrevented).toBe(false); });
  it('想开新标签页、或者减少动态效果时不接手', () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) expect(click(init).defaultPrevented).toBe(false);
    expect(plain(new MouseEvent('click'), Object.assign(document.createElement('a'), { target: '_blank' }))).toBe(false);
    __setReducedMotion(true); document.body.innerHTML = '<a href="https://site.test/campus.html" data-enter>走</a>'; initEnter(go);
    expect(click().defaultPrevented).toBe(false); expect(depart).not.toHaveBeenCalled();
  });
});
