import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { heroCrop } from '../src/lib/camera';
import { clockSky, isSky, narrowScreen, readSky, skyBoot, skyIds, skyMedia, skyStyle, skyTheme, SKY_KEEPS, SKY_KEY, weatherSky, type Clip, type Sky } from '../src/lib/sky';
import { stamped } from '../src/lib/stamp';
import { askWeather, initSky, WEATHER_PATIENCE } from '../src/scripts/sky';
import { __setReducedMotion } from './setup';
import { publicFile, webpSize } from './webp';

// happy-dom 不下载图片，也不真的播放视频：由测试决定什么时候“载入完成”“播起来”
Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => false });
HTMLMediaElement.prototype.play = () => Promise.resolve();

// 不用 vi.unstubAllGlobals()：它会把 setup.ts 里的 matchMedia 替身也撤掉
const globals = globalThis as unknown as Record<string, unknown>, before = new Map<string, unknown>();
const put = (name: string, value: unknown): void => { if (!before.has(name)) before.set(name, globals[name]); globals[name] = value; };
const putBack = (): void => { before.forEach((value, name) => { if (value === undefined) delete globals[name]; else globals[name] = value; }); before.clear(); };

const source = (path: string): string => readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const root = document.documentElement;
const MINUTE = 60_000, DAY = 86_400_000;
const beijing = (text: string): number => Date.parse(`${text}+08:00`);
const answer = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({ state: 'rain', is_day: true, temperature_c: 8.4, weather_code: 61, location: '温州·瓯海', observed_at: '2026-12-24T12:00:00+08:00', stale: false, source: 'open-meteo', attribution: { name: 'Open-Meteo', license: 'CC BY 4.0', url: 'https://open-meteo.com/' }, ...changes });
const reply = (body: unknown, init: ResponseInit = {}): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, ...init });
const clear = (): void => { sessionStorage.clear(); ['sky', 'skyFixed', 'run'].forEach((key) => { delete root.dataset[key]; }); document.head.innerHTML = '<meta name="theme-color" content="#601986">'; history.replaceState(null, '', '/index.html'); };

/** 另一套公式（Spencer 1971）算出来的日出日落，单位是北京时间当天的分钟数，用来核对 clockSky */
function almanac(date: string): { rise: number; set: number } {
  const start = Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`), g = 2 * Math.PI * ((Date.parse(`${date}T00:00:00Z`) - start) / DAY) / 365;
  const drift = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const tilt = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
  const lat = 27.92 * Math.PI / 180, half = Math.acos(Math.cos(90.833 * Math.PI / 180) / (Math.cos(lat) * Math.cos(tilt)) - Math.tan(lat) * Math.tan(tilt)) * 180 / Math.PI;
  const noon = 720 - 4 * 120.7 - drift + 480;
  return { rise: noon - 4 * half, set: noon + 4 * half };
}

describe('按北京时间定天色', () => {
  it.each(['2026-01-15', '2026-03-20', '2026-05-01', '2026-06-21', '2026-08-10', '2026-09-23', '2026-11-05', '2026-12-22', '2028-02-29'])('%s：日出、日落前后半小时都和天文公式对得上', (date) => {
    const midnight = beijing(`${date}T00:00:00`), turns: number[] = [];
    let last: string = clockSky(midnight);
    expect(last).toBe('night');
    const order = [last];
    for (let minute = 1; minute < 1440; minute++) { const next = clockSky(midnight + minute * MINUTE); if (next !== last) { turns.push(minute); order.push(next); last = next; } }
    expect(order).toEqual(['night', 'day', 'dusk', 'night']);
    const { rise, set } = almanac(date);
    [rise, set - 30, set + 30].forEach((expected, i) => expect(Math.abs(turns[i]! - expected), `第 ${i + 1} 次变化`).toBeLessThan(4));
  });
  it('全年每天正午是白天、半夜是晴夜，和访客自己的时区无关', () => {
    for (let day = 0; day < 366; day++) { const at = beijing('2026-01-01T00:00:00') + day * DAY; expect(clockSky(at + 12 * 60 * MINUTE)).toBe('day'); expect(clockSky(at)).toBe('night'); }
  });
});

describe('接口的回答', () => {
  it('真观测、没过期、状态认得，才采用', () => {
    for (const state of skyIds) expect(weatherSky(answer({ state }))).toBe(state);
  });
  it.each([['时间推算的结果', { source: 'clock-fallback' }], ['过期数据', { stale: true }], ['没写是否过期', { stale: undefined }], ['不认得的状态', { state: 'snow' }], ['没有观测时间', { observed_at: null }]])('%s 不采用', (_name, changes) => { expect(weatherSky(answer(changes))).toBeNull(); });
  it.each([null, undefined, 'rain', 3, []])('奇怪的内容不采用：%j', (value) => { expect(weatherSky(value)).toBeNull(); });
  it('只认四种天色', () => { expect(skyIds).toEqual(['day', 'dusk', 'night', 'rain']); expect(isSky('snow')).toBe(false); expect(isSky(undefined)).toBe(false); });
});

describe('问一次天气', () => {
  afterEach(() => { putBack(); vi.useRealTimers(); });
  const asks = (response: () => Response | Promise<Response>): ReturnType<typeof vi.fn> => { const fake = vi.fn(async () => response()); put('fetch', fake); return fake; };
  it('只问本站接口，不带登录信息', async () => {
    const fake = asks(() => reply(answer()));
    expect(await askWeather()).toBe('rain');
    expect(fake.mock.calls[0]![0]).toBe('/api/v1/weather');
    expect((fake.mock.calls[0]![1] as RequestInit).credentials).toBe('omit');
  });
  it.each<[string, () => Response | Promise<Response>]>([
    ['接口报错', () => reply({ error: 'demo_static' }, { status: 503 })],
    ['返回网页', () => reply('<html></html>', { headers: { 'content-type': 'text/html' } })],
    ['内容不完整', () => reply('{"state":')],
    ['内容太大', () => reply(answer({ location: 'x'.repeat(9000) }))],
    ['网络断开', () => Promise.reject(new TypeError('network'))]
  ])('%s：安静地返回空', async (_name, response) => { asks(response); expect(await askWeather()).toBeNull(); });
  it('最多等 1.5 秒', async () => {
    vi.useFakeTimers();
    expect(WEATHER_PATIENCE).toBe(1500);
    put('fetch', vi.fn((_url: string, { signal }: RequestInit) => new Promise((_ok, no) => { signal!.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))); })));
    let done: Sky | null | undefined;
    void askWeather().then((sky) => { done = sky; });
    await vi.advanceTimersByTimeAsync(1490);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20);
    expect(done).toBeNull();
  });
});

describe('第一帧之前定天色', () => {
  const boot = (): void => { new Function(skyBoot())(); };
  const preload = (): string | null | undefined => document.head.querySelector('link[rel="preload"]')?.getAttribute('href');
  beforeEach(() => { clear(); __setReducedMotion(false); });
  afterEach(() => { vi.restoreAllMocks(); putBack(); clear(); });
  it.each(['2026-12-24T09:00:00', '2026-12-24T17:10:00', '2026-12-24T22:00:00', '2026-06-21T18:50:00', '2026-06-21T04:00:00'])('%s：与脚本里的判断一致，并预取对应的照片', (time) => {
    vi.spyOn(Date, 'now').mockReturnValue(beijing(time));
    boot();
    const sky = root.dataset.sky as Sky;
    expect(sky).toBe(clockSky(beijing(time)));
    expect(preload()).toBe(skyMedia[sky].poster.wide.src);
    expect('skyFixed' in root.dataset).toBe(false);
  });
  it('网址里写 ?sky=rain 就固定成雨天；写错的值不理会', () => {
    history.replaceState(null, '', '/index.html?sky=rain'); boot();
    expect([root.dataset.sky, 'skyFixed' in root.dataset, preload()]).toEqual(['rain', true, '/assets/sky/rain.webp']);
    for (const wrong of ['snow', 'days', 'constructor', '']) {
      clear(); history.replaceState(null, '', `/index.html?sky=${wrong}`); boot();
      expect(isSky(root.dataset.sky), wrong).toBe(true); expect('skyFixed' in root.dataset).toBe(false);
    }
  });
  it('长版式开场要条件都够才打开；减少动态效果时一定不开', () => {
    boot(); expect('run' in root.dataset).toBe(false); // 测试环境没有 WebGL2
    put('WebGL2RenderingContext', class {}); put('DecompressionStream', class {});
    clear(); boot(); expect('run' in root.dataset).toBe(true);
    clear(); __setReducedMotion(true); boot(); expect('run' in root.dataset).toBe(false);
  });
  it('预取的网址和页面上显示的是同一个，都带内容指纹', () => {
    history.replaceState(null, '', '/index.html?sky=dusk'); new Function(skyBoot(stamped))();
    expect(preload()).toBe(stamped(skyMedia.dusk.poster.wide.src));
    expect(preload()).toMatch(/^\/assets\/sky\/dusk\.webp\?v=[0-9a-f]{8}$/);
    expect(source('layouts/Layout.astro')).toContain('skyBoot(stamped, home)');
    for (const still of ['poster.wide', 'poster.narrow', 'glow.wide', 'glow.narrow', 'clip']) expect(source('components/HeroSky.astro')).toContain(`stamped(${still}.src)`);
  });
  it('每个页面都定天色、换浏览器顶栏的颜色；只有首页预取大照片、打开长版式', () => {
    put('WebGL2RenderingContext', class {}); put('DecompressionStream', class {});
    for (const id of skyIds) {
      clear(); history.replaceState(null, '', `/servers.html?sky=${id}`); new Function(skyBoot(undefined, false))();
      expect([root.dataset.sky, document.querySelector('meta')!.content]).toEqual([id, skyTheme[id].colours.bar]);
      expect([preload(), 'run' in root.dataset]).toEqual([undefined, false]);
    }
    const layout = source('layouts/Layout.astro'), head = layout.slice(layout.indexOf('<head>'), layout.indexOf('</head>'));
    expect(head.indexOf('skyStyle()')).toBeGreaterThan(0); expect(head.indexOf('skyStyle()')).toBeLessThan(head.indexOf('skyBoot('));
    for (const page of ['campus', 'servers', 'join', 'skin', 'maps', 'invite', 'school', 'launcher', '404']) expect(source(`pages/${page}.astro`), page).not.toMatch(/skyBoot|\shome[\s>]/);
    expect(source('pages/index.astro')).toMatch(/<Layout[^>]*\shome[\s>]/);
  });
  it('从别的页面点过来时沿用那边的天色；手动指定的一直算数，问到的天气过了 40 分钟就重新按时间算', () => {
    const now = beijing('2026-12-24T12:00:00'); vi.spyOn(Date, 'now').mockReturnValue(now);
    const arrive = (kept: string): [string | undefined, boolean] => { clear(); sessionStorage.setItem(SKY_KEY, kept); boot(); return [root.dataset.sky, 'skyFixed' in root.dataset]; };
    expect(arrive(`rain ${now - 5 * MINUTE}`)).toEqual(['rain', false]);
    expect(arrive(`rain ${now - SKY_KEEPS - MINUTE}`)).toEqual(['day', false]);
    expect(arrive(`night ${now - DAY} !`)).toEqual(['night', true]);
    for (const broken of ['snow 1', 'rain', 'rain x', '']) expect(arrive(broken), broken).toEqual(['day', false]);
    clear(); sessionStorage.setItem(SKY_KEY, `rain ${now} !`); history.replaceState(null, '', '/index.html?sky=dusk'); boot();
    expect(root.dataset.sky).toBe('dusk'); expect(readSky(now)).toEqual({ sky: 'dusk', at: now, fixed: true }); // 网址里写的最优先，并且记下来
  });
  it('手机版照片的裁法和白膜用的是同一份登记', () => {
    const style = skyStyle(), { wide, narrow } = heroCrop, [, left, width] = /--crop-l:([\d.]+);--crop-w:([\d.]+)\}\}$/.exec(style)!.map(Number);
    expect(left! * wide.width).toBeCloseTo(narrow.left - wide.left, 1); expect(width! * wide.width).toBeCloseTo(narrow.width, 1);
    expect(style).toContain(`@media ${narrowScreen}{`);
    expect(source('components/HeroSky.astro')).toContain('narrowScreen'); expect(source('scripts/opening.ts')).toContain('matchMedia(narrowScreen)');
    expect(source('styles/home.css')).toContain('var(--crop-l)');
  });
  it('只用自己带的东西，不引用函数外面的变量', () => {
    expect(skyBoot()).not.toMatch(/import|require|__vite|skyMedia|skyIds/);
    expect(skyBoot().length).toBeLessThan(3000);
  });
});

const clips = { wide: [{ src: '/assets/sky/video/dusk.webm', type: 'video/webm' }, { src: '/assets/sky/video/dusk.mp4', type: 'video/mp4' }] };
const markup = `<div data-sky-stage>${skyIds.map((id) => `<div class="sky-${id}" data-sky-layer="${id}"><picture><img src="/assets/sky/${id}.webp" alt=""></picture>${id === 'dusk' ? `<video data-clips='${JSON.stringify(clips)}' muted loop playsinline preload="none"></video>` : ''}</div>`).join('')}</div>`;
const loaded = (): void => { document.querySelectorAll('img').forEach((img) => img.dispatchEvent(new Event('load'))); };

describe('换天色', () => {
  let stop: (() => void) | undefined;
  const begin = (sky?: Sky): NonNullable<ReturnType<typeof initSky>> => { if (sky) root.dataset.sky = sky; const controller = initSky()!; stop = controller.stop; return controller; };
  beforeEach(() => { vi.useFakeTimers(); __setReducedMotion(false); clear(); document.body.innerHTML = markup; });
  afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); putBack(); });

  it('照片没准备好之前不换，准备好以后一次换过去', async () => {
    const sky = begin('day'), seen: string[] = [];
    const record = (event: Event): void => { seen.push((event as CustomEvent<{ sky: string }>).detail.sky); };
    document.addEventListener('sky:change', record);
    void sky.show('rain');
    await vi.advanceTimersByTimeAsync(50);
    expect(root.dataset.sky).toBe('day');
    loaded();
    await vi.advanceTimersByTimeAsync(0);
    expect([root.dataset.sky, sky.current()]).toEqual(['rain', 'rain']);
    expect(seen).toEqual(['rain']);
    document.removeEventListener('sky:change', record);
  });
  it('照片一直取不回来也会放行；中途又变了，只认最后一次', async () => {
    const sky = begin('day');
    void sky.show('night'); void sky.show('dusk');
    await vi.advanceTimersByTimeAsync(8000);
    expect(sky.current()).toBe('dusk');
  });
  it('照片还没到又改选别的：前一种马上放弃，那一层收起来；挑回现在这种也一样', async () => {
    const sky = begin('day'), layer = (id: string): HTMLElement => document.querySelector(`[data-sky-layer="${id}"]`)!;
    void sky.show('night'); expect('ready' in layer('night').dataset).toBe(true);
    void sky.show('rain'); expect(['ready' in layer('night').dataset, 'ready' in layer('rain').dataset]).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(30); layer('night').querySelector('img')!.dispatchEvent(new Event('load')); await vi.advanceTimersByTimeAsync(30);
    expect(sky.current()).toBe('day'); // 迟到的旧照片不算数
    void sky.show('day'); expect('ready' in layer('rain').dataset).toBe(false); loaded(); await vi.advanceTimersByTimeAsync(9000); expect(sky.current()).toBe('day');
    void sky.show('rain'); await vi.advanceTimersByTimeAsync(30); loaded(); await vi.advanceTimersByTimeAsync(0);
    expect(sky.current()).toBe('rain'); expect('ready' in layer('day').dataset).toBe(true); // 换下来的那张留着淡出
  });
  it('点下去按钮先亮，换照片等下一帧；换天色时不读版面尺寸', () => {
    const demo = source('components/SkyDemo.astro'), script = source('scripts/sky.ts');
    expect(demo.indexOf('mark(); // ')).toBeGreaterThan(0); expect(demo.indexOf('mark(); // ')).toBeLessThan(demo.indexOf("new CustomEvent('sky:pick'"));
    expect(script).not.toMatch(/void \w+\.offset|getBoundingClientRect|getClientRects/);
  });
  it('静态演示不请求接口，到点自己换', async () => {
    const fake = vi.fn(); put('fetch', fake);
    vi.setSystemTime(beijing('2026-12-24T16:30:00'));
    const sky = begin(clockSky(Date.now()));
    expect(sky.current()).toBe('day');
    await vi.advanceTimersByTimeAsync(10 * MINUTE + 9000);
    expect(sky.current()).toBe('dusk');
    await vi.advanceTimersByTimeAsync(70 * MINUTE);
    expect(sky.current()).toBe('night');
    expect(fake).not.toHaveBeenCalled();
  });
  it('网址固定了天色时不再自己变', async () => {
    vi.setSystemTime(beijing('2026-12-24T16:30:00')); root.dataset.skyFixed = '';
    const sky = begin('rain');
    await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE);
    expect(sky.current()).toBe('rain');
  });
  it('首屏的临时按钮：点哪种换哪种，不再自己变；点「自动」回到按时间判断，之后照常到点自己换', async () => {
    vi.setSystemTime(beijing('2026-12-24T16:30:00')); root.dataset.skyFixed = '';
    const sky = begin('day');
    const pick = async (to: Sky | null): Promise<void> => {
      if (to) root.dataset.skyFixed = ''; else delete root.dataset.skyFixed;
      document.dispatchEvent(new CustomEvent('sky:pick', { detail: { sky: to } }));
      await vi.advanceTimersByTimeAsync(10); loaded(); await vi.advanceTimersByTimeAsync(30); // 新的一层先排好一帧版，再开始淡入
    };
    for (const id of ['dusk', 'night', 'rain'] as const) { await pick(id); expect([sky.current(), root.dataset.sky]).toEqual([id, id]); expect(readSky()).toMatchObject({ sky: id, fixed: true }); }
    await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE); // 已经是晚上七点半
    expect(sky.current()).toBe('rain');
    await pick(null);
    expect(sky.current()).toBe('night');
    await vi.advanceTimersByTimeAsync(14 * 60 * MINUTE); // 第二天早上
    expect(sky.current()).toBe('day');
    expect(readSky()).toMatchObject({ sky: 'day', fixed: false }); // 点到别的页面时接着用
  });
});

describe('接通接口以后', () => {
  afterEach(() => { vi.unstubAllEnvs(); putBack(); vi.useRealTimers(); vi.resetModules(); });
  const live = async (): Promise<typeof import('../src/scripts/sky')> => {
    vi.stubEnv('PUBLIC_DEPLOYMENT_MODE', 'integrated'); vi.stubEnv('PUBLIC_STATUS_API_ENABLED', 'true'); vi.resetModules();
    clear(); document.body.innerHTML = ''; const module = await import('../src/scripts/sky');
    document.body.innerHTML = markup; vi.useFakeTimers(); vi.setSystemTime(beijing('2026-12-24T12:00:00')); root.dataset.sky = 'day';
    return module;
  };
  it('下雨就换成雨天；十五分钟问一次；一直问不到，过一阵子回到时间推算', async () => {
    const module = await live(); let wet = true;
    const fake = vi.fn(async () => { if (!wet) throw new TypeError('network'); return reply(answer()); }); put('fetch', fake);
    const sky = module.initSky()!;
    await vi.advanceTimersByTimeAsync(10); loaded(); await vi.advanceTimersByTimeAsync(30);
    expect(sky.current()).toBe('rain');
    expect(fake).toHaveBeenCalledTimes(1);
    wet = false;
    await vi.advanceTimersByTimeAsync(16 * MINUTE);
    expect(fake).toHaveBeenCalledTimes(2);
    expect(sky.current()).toBe('rain');
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(sky.current()).toBe('day');
    sky.stop();
  });
  it('接口给的是时间推算或过期数据时，不闪一下', async () => {
    const module = await live(); put('fetch', vi.fn(async () => reply(answer({ stale: true }))));
    const changes = vi.fn(), sky = module.initSky()!;
    document.addEventListener('sky:change', changes);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sky.current()).toBe('day'); expect(changes).not.toHaveBeenCalled();
    document.removeEventListener('sky:change', changes); sky.stop();
  });
  it('天气可以单独关掉，不影响服务器状态', async () => {
    vi.stubEnv('PUBLIC_DEPLOYMENT_MODE', 'integrated'); vi.stubEnv('PUBLIC_STATUS_API_ENABLED', 'true'); vi.stubEnv('PUBLIC_WEATHER_API_ENABLED', 'false'); vi.resetModules();
    const flags = await import('../src/lib/demo');
    expect([flags.statusApiEnabled, flags.weatherApiEnabled]).toEqual([true, false]);
  });
});

describe('循环视频', () => {
  let sky: ReturnType<typeof initSky>;
  const video = (): HTMLVideoElement => document.querySelector('video')!;
  const network = (connection?: { saveData?: boolean; effectiveType?: string }): void => { Object.defineProperty(navigator, 'connection', { value: connection, configurable: true }); };
  const start = (at: Sky): void => { root.dataset.sky = at; root.dataset.skyFixed = ''; sky = initSky(); };
  beforeEach(() => { __setReducedMotion(false); network(); clear(); document.body.innerHTML = markup; });
  afterEach(() => { sky?.stop(); network(); });

  it('轮到这种天色才去取视频；播起来以后盖在封面上，封面一直留着', () => {
    start('day');
    expect(video().childElementCount).toBe(0);
    sky?.stop(); start('dusk');
    expect([...video().querySelectorAll('source')].map((item) => item.getAttribute('src'))).toEqual(clips.wide.map((clip) => clip.src));
    expect(video().muted).toBe(true);
    expect('playing' in video().dataset).toBe(false);
    video().dispatchEvent(new Event('playing'));
    expect('playing' in video().dataset).toBe(true);
    expect(document.querySelector('.sky-dusk img')).not.toBeNull();
  });
  it('减少动态效果、省流量、网速很慢时不取视频，停在封面', () => {
    __setReducedMotion(true); start('dusk'); expect(video().childElementCount).toBe(0);
    __setReducedMotion(false);
    for (const connection of [{ saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }]) { sky?.stop(); network(connection); document.body.innerHTML = markup; start('dusk'); expect(video().childElementCount).toBe(0); }
  });
  it('文件取不到或播不了时回到封面，也不反复重试', () => {
    start('dusk');
    video().dispatchEvent(new Event('playing'));
    video().querySelector('source:last-child')!.dispatchEvent(new Event('error'));
    expect(['failed' in video().dataset, 'playing' in video().dataset]).toEqual([true, false]);
    const play = vi.spyOn(video(), 'play');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).not.toHaveBeenCalled();
  });
});

describe('网页端的雨', () => {
  afterEach(() => { vi.doUnmock('../src/scripts/rain'); vi.resetModules(); clear(); });
  const pour = async (query: string, at: Sky): Promise<ReturnType<typeof vi.fn>> => {
    const createRain = vi.fn(() => ({ run: vi.fn(), dispose: vi.fn() }));
    vi.resetModules(); vi.doMock('../src/scripts/rain', () => ({ canRain: () => true, createRain }));
    clear(); document.body.innerHTML = ''; const module = await import('../src/scripts/sky');
    document.body.innerHTML = markup; history.replaceState(null, '', `/index.html${query}`); root.dataset.sky = at; root.dataset.skyFixed = '';
    const sky = module.initSky()!; await new Promise((done) => { setTimeout(done, 20); }); sky.stop();
    return createRain;
  };
  it('只有雨天由网页画雨：别的天色不硬贴雨丝', async () => {
    for (const id of skyIds) expect(skyMedia[id].weatherOverlay, id).toBe(id === 'rain' ? 'rain' : 'none');
    for (const id of ['day', 'dusk', 'night'] as const) expect(await pour(`?sky=${id}`, id)).not.toHaveBeenCalled();
  });
  it('雨画在雨天那一层上，水圈只落在登记的地面范围里', async () => {
    const createRain = await pour('?sky=rain', 'rain');
    expect(createRain).toHaveBeenCalledTimes(1);
    const [layer, ground] = createRain.mock.calls[0] as unknown as [HTMLElement, readonly [number, number]];
    expect(layer.dataset.skyLayer).toBe('rain');
    expect(ground).toEqual(skyMedia.rain.ground);
  });
  it('照片整张化开以后雨就停笔，照片回来再接着下', async () => {
    const run = vi.fn();
    vi.resetModules(); vi.doMock('../src/scripts/rain', () => ({ canRain: () => true, createRain: () => ({ run, dispose: vi.fn() }) }));
    clear(); document.body.innerHTML = ''; const module = await import('../src/scripts/sky');
    document.body.innerHTML = markup; history.replaceState(null, '', '/index.html?sky=rain'); root.dataset.sky = 'rain'; root.dataset.skyFixed = '';
    const sky = module.initSky()!, stage = document.querySelector<HTMLElement>('[data-sky-stage]')!;
    await vi.waitFor(() => expect(run).toHaveBeenLastCalledWith(true));
    stage.style.visibility = 'hidden'; stage.dispatchEvent(new Event('photo:seen'));
    await vi.waitFor(() => expect(run).toHaveBeenLastCalledWith(false));
    stage.style.visibility = ''; stage.dispatchEvent(new Event('photo:seen'));
    await vi.waitFor(() => expect(run).toHaveBeenLastCalledWith(true));
    sky.stop();
  });
});

describe('首屏素材登记表', () => {
  it.each(skyIds)('%s：封面都在，尺寸和登记的一致，有文字说明', (id) => {
    const { poster, alt, camera } = skyMedia[id];
    for (const still of [poster.wide, poster.narrow]) expect(webpSize(still.src), still.src).toEqual([still.width, still.height]);
    expect(statSync(publicFile(poster.wide.src)).size).toBeLessThan(420 * 1024);
    expect(alt.length).toBeGreaterThan(8);
    // 和白天同机位的照片必须是同一种裁法，否则白膜对不上大楼。大小可以不同，比例差千分之几看不出来
    if (camera === 'field') for (const [still, ratio] of [[poster.wide, 1985 / 1494], [poster.narrow, 1002 / 1494]] as const) expect(Math.abs(still.width / still.height / ratio - 1), still.src).toBeLessThan(.003);
  });
  it('灯圈里的画面和封面是同一张照片、同一种裁法', () => {
    const { poster, glow } = skyMedia.night;
    for (const size of ['wide', 'narrow'] as const) if (glow) { expect([glow[size].width, glow[size].height]).toEqual([poster[size].width, poster[size].height]); expect(webpSize(glow[size].src)).toEqual([glow[size].width, glow[size].height]); }
    expect(source('components/HeroSky.astro')).not.toMatch(/\/assets\//); // 图片地址只写在登记表里
  });
  it('登记了视频就要有文件、格式对得上、不超过说明里的大小', () => {
    for (const id of skyIds) {
      const video = skyMedia[id].video;
      for (const [list, limit] of [[video?.wide, 4], [video?.narrow, 1.5]] as [readonly Clip[] | undefined, number][]) for (const clip of list ?? []) {
        expect(existsSync(publicFile(clip.src)), clip.src).toBe(true);
        expect(clip.type).toBe(clip.src.endsWith('.webm') ? 'video/webm' : 'video/mp4');
        expect(statSync(publicFile(clip.src)).size / 1048576, clip.src).toBeLessThan(limit);
      }
    }
  });
  it('封面用普通图片，视频默认静音、循环、不预载，也不抢读屏', () => {
    const hero = source('components/HeroSky.astro');
    expect(hero).toMatch(/<video data-clips=\{[^>]*\} muted loop playsinline preload="none"/);
    expect(hero).toContain('aria-hidden="true"');
    expect(hero.indexOf('<picture>')).toBeLessThan(hero.indexOf('<video'));
  });
});

describe('手动开关只有首屏那一排临时按钮', () => {
  it('首页其余各部分都没有天色切换，也没有旧的「晴日 / 雨夜」字样', () => {
    for (const file of ['pages/index.astro', 'components/HomeOpening.astro', 'components/HeroSky.astro', 'components/HomeServers.astro', 'components/SiteHeader.astro', 'components/SiteFooter.astro']) expect(source(file), file).not.toMatch(/type="radio"|data-sky-switch|晴日|雨夜/);
    expect(existsSync(resolve(process.cwd(), 'src/components/SkySwitch.astro'))).toBe(false);
  });
  it('页尾只有版权和备案号；天气数据的署名留在素材清单和接口文档里', () => {
    const footer = source('components/SiteFooter.astro'), legal = /<div class="footer-legal">([\s\S]*?)<\/div>/.exec(footer)![1]!;
    expect(legal.replace(/<[^>]+>/g, '').trim().split(/\s*\n\s*/)).toEqual(['© 2026 WZBC MC · 温州商学院 Minecraft 社团', '浙ICP备2024074800号-1']);
    expect(legal).toContain('href="https://beian.miit.gov.cn/"'); expect(footer).not.toMatch(/open-meteo|creativecommons|weather|天色|天气/i);
    expect(source('pages/index.astro')).toContain('<SiteFooter />');
    for (const file of ['../../ASSET_RIGHTS.md', 'public/api-docs.md']) { const text = readFileSync(resolve(process.cwd(), file), 'utf8'); expect(text, file).toContain('Open-Meteo'); expect(text, file).toContain('CC BY 4.0'); }
  });
  it('首页只有一个 H1，读屏念得出社团全名，SEO 脚本也靠它', () => {
    const titles = source('pages/index.astro').match(/<h1\b[^>]*>/g)!; expect(titles).toHaveLength(1);
    expect(titles[0]).toContain('aria-label="温州商学院 Minecraft 社团官网 · 方块温商（校园复建）"');
  });
});
