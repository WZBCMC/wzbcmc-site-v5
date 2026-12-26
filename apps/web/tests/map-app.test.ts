import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { walk } from '../src/lib/campus';
import { mapItems } from '../src/lib/map/places';
import type { Goal, MapScene, SceneHost } from '../src/scripts/map/scene';
import type { MapSpot } from '../src/lib/map/link';

/** 画图的两边换成记账的假货：只看页面怎么指挥它们 */
interface Fake { view: '2d' | '3d'; goals: Goal[]; closed: boolean; host: SceneHost; skies: string[]; walks: (number | undefined)[]; at: MapSpot; moves: [number, number][]; resized: number }
const made: Fake[] = [], maps: unknown[] = [];
let broken = false, lean: MapScene['lean'], middle = { x: 50, y: 50 };
const fake = (view: '2d' | '3d', host: SceneHost, first: Goal): MapScene => {
  const one: Fake = { view, goals: [first], closed: false, host, skies: [], walks: [], moves: [], resized: 0, at: first.spot ?? (view === '2d' ? { x: 10, z: 20, scale: 2 } : { x: 30, z: 40, y: -50, dist: 200, heading: 90, el: 30 }) };
  made.push(one); queueMicrotask(() => host.onReady());
  return { view, ...(view === '2d' && lean && { lean }), go: (goal) => { one.goals.push(goal); host.onMove(); }, where: () => one.at, at: () => ({ ...middle, far: 1 }), zoom: () => undefined, heading: () => 0, turn: () => undefined, move: (x, y) => { one.moves.push([x, y]); one.at = { ...one.at, x: one.at.x! - x }; host.onMove(); }, drag: () => undefined, spin: (on) => on, sky: (id) => { one.skies.push(id); }, walk: (stop) => { one.walks.push(stop); }, mark: () => undefined, resize: () => { one.resized++; }, close: () => { one.closed = true; } };
};
vi.mock('../src/scripts/map/flat', () => ({ openFlat: (host: SceneHost, map: unknown, first: Goal) => { maps.push(map); return fake('2d', host, first); } }));
vi.mock('../src/scripts/map/solid', () => ({ openSolid: async (host: SceneHost, _a: unknown, _b: unknown, first: Goal) => { if (broken) throw new Error('没有 WebGL2'); return fake('3d', host, first); } }));

const page = (view: string, enabled = true): string => `<div data-map data-view="${view}" ${enabled ? 'data-enabled data-state="loading"' : 'data-state="off"'}>
<div data-frame tabindex="0"><div data-tags></div></div><nav class="map-home"><button data-fold aria-expanded="true" aria-controls="map-side">地点面板</button></nav><div class="map-top"><div class="map-switch"><a data-hop="2d" href="/campus-maps/2d/">2D</a><a data-hop="3d" href="/campus-maps/3d/">3D</a></div><button data-map-sky="night">晴夜</button><button data-walk>沿水渠走</button><button data-share>分享</button><button data-immerse aria-pressed="false">沉浸</button></div><button data-immerse-exit hidden>退出沉浸</button>
<aside data-side id="map-side"><button data-grip><i></i></button><form data-search><input type="search"><button type="button" data-clear hidden>×</button></form><div data-body>
${[...mapItems, ...walk].map(({ id }, i) => `<article data-card="${id}"><button data-near>凑近看</button>${i >= mapItems.length ? `<button data-step="${i - mapItems.length + 1}">往前走</button>` : ''}</article>`).join('')}
<div data-list><section data-group><ul>${mapItems.map(({ id, name }) => `<li data-item="${id}"><a href="#" data-go="${id}">${name}</a></li>`).join('')}</ul></section><p data-none hidden></p></div></div></aside><div data-pad></div><p data-toast hidden></p><svg data-needle></svg><button data-retry>再试一次</button></div>`;
const root = (): HTMLElement => document.querySelector('[data-map]')!, last = (): Fake => made.at(-1)!;
const click = (selector: string): void => { document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
const cards = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-card][data-on]')].map((card) => card.dataset.card!);
const until = async (ok: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => { setTimeout(done, 5); }); expect(ok()).toBe(true); };
const manifest = { build: 't', layers: { day: [{ x: 0, z: 0, file: 'day/0.webp' }], night: [], thumb: 'thumb.webp' }, chunks: [{ file: 'chunks/a.ci', origin: [0, 0, 0], min: [0, 0, 0], max: [1, 1, 1], zone: 1, inst: 1, slant: 0 }] };
const slant = { version: 1, matrix: { u: [8, 0, 8, 5040], v: [-4, -10, 4, 6904] }, heading: 45, elevation: 30, ground: -60, size: [512, 512], content: [0, 0, 512, 512], tileSize: 512, levels: [{ level: 0, scale: 1 }] };
const slanted = { ...manifest, layers: { ...manifest.layers, oblique: Object.fromEntries(['day', 'dusk', 'night', 'rain'].map((sky) => [sky, { thumb: { file: `${sky}/thumb.webp` }, tiles: [{ level: 0, x: 0, y: 0, file: `${sky}/0.webp` }] }])) } };
const serve = (files: Record<string, unknown>): void => { vi.stubGlobal('fetch', vi.fn(async (url: string) => { const found = files[url.split('/').at(-1)!.split('?')[0]!]; return found ? { ok: true, status: 200, json: async () => found } : { ok: false, status: 404, json: async () => { throw new Error('不是清单'); } }; })); };
const open = async (view: '2d' | '3d', hash = '', enabled = true): Promise<void> => { history.replaceState(null, '', `/campus-maps/${view}/${hash}`); document.title = `方块温商 ${view.toUpperCase()} 地图`; document.body.innerHTML = page(view, enabled); (await import('../src/scripts/map/app')).initMap(); };
const hooks: [string, EventListener][] = [], listen = globalThis.addEventListener;

beforeEach(async () => {
  made.length = maps.length = 0; broken = false; lean = undefined; middle = { x: 50, y: 50 }; document.body.innerHTML = ''; await import('../src/scripts/map/app');
  vi.spyOn(globalThis, 'addEventListener').mockImplementation(((type: string, listener: EventListener, options?: AddEventListenerOptions) => { hooks.push([type, listener]); listen.call(globalThis, type, listener, options); }) as typeof listen);
  serve({ 'manifest.json': manifest, 'map-meta.json': { origin: [-178, -956] } });
  vi.stubGlobal('WebGL2RenderingContext', class {}); vi.stubGlobal('Worker', class {}); vi.stubGlobal('DecompressionStream', class {});
});
afterEach(() => { hooks.splice(0).forEach(([type, listener]) => removeEventListener(type, listener)); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('地图页', () => {
  it('打开就停在网址里写的那一处；认不得的编号（包括没有名称的那栋）照全景打开', async () => {
    await open('3d', '#spot=luoshan-1'); await until(() => root().dataset.state === 'ready');
    expect(cards()).toEqual(['luoshan-1']); expect(last().goals[0]!.item?.id).toBe('luoshan-1');
    await open('3d', '#spot=b12'); await until(() => made.length === 2 && root().dataset.state === 'ready'); expect(cards()).toEqual([]); expect(last().goals[0]!.item).toBeUndefined();
    expect(document.querySelector('[data-tags]')!.textContent).not.toContain('12号楼');
  });
  it('3D 换 2D：旧画面先关掉，新画面对着镜头看着的那一点；选中的楼还在', async () => {
    await open('3d', '#spot=b9'); await until(() => root().dataset.state === 'ready'); click('.map-switch [data-hop="2d"]'); await until(() => made.length === 2 && root().dataset.state === 'ready');
    expect(made[0]!.closed).toBe(true); expect(last().view).toBe('2d'); expect(last().goals[0]!.spot).toMatchObject({ x: 30, z: 40 }); expect(last().goals[0]!.spot!.scale).toBeGreaterThan(0);
    expect(location.pathname).toBe('/campus-maps/2d/'); expect(document.title).toContain('2D 地图'); expect(cards()).toEqual(['b9']);
    click('.map-switch [data-hop="3d"]'); await until(() => made.length === 3); expect(last().goals[0]!.spot).toMatchObject({ x: last().at.x, z: last().at.z }); expect(made[1]!.closed).toBe(true);
  });
  it('有斜视图就用斜视图；去立体图带上同一个角度', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600); lean = { heading: 45, el: 30 }; serve({ 'manifest.json': slanted, 'map-meta.json': { origin: [-178, -956], oblique: slant } });
    await open('2d', '#spot=canteen'); await until(() => root().dataset.state === 'ready'); expect(maps).toHaveLength(1); expect(maps[0]).toHaveProperty('matrix');
    click('.map-switch [data-hop="3d"]'); await until(() => made.length === 2); expect(last().view).toBe('3d'); expect(last().goals[0]!.spot).toMatchObject({ x: 10, z: 20, heading: 45, el: 30 }); expect(last().goals[0]!.spot!.dist).toBeGreaterThan(0);
  });
  it('斜视图的图取不到：换成旧的俯视图，还是去原来要去的地方，也不再试', async () => {
    serve({ 'manifest.json': slanted, 'map-meta.json': { origin: [-178, -956], oblique: slant } }); await open('2d', '#spot=canteen'); await until(() => made.length === 1);
    made[0]!.host.onBroken(); await until(() => made.length === 2 && root().dataset.state === 'ready'); expect(made[0]!.closed).toBe(true); expect(maps[1]).not.toHaveProperty('matrix'); expect(last().goals[0]!.item?.id).toBe('canteen');
    last().host.onBroken(); await new Promise((done) => { setTimeout(done, 20); }); expect(made).toHaveLength(2);
  });
  it('旧的 3D 链接在 2D 页面里也停在同一处', async () => { await open('2d', '#campus:392:-59:-409:26:1.2:1.2:0:0:perspective'); await until(() => made.length === 1); expect(last().goals[0]!.spot).toMatchObject({ x: 392, z: -409 }); });
  it('显卡掉线：旧画面丢掉，马上重开；一直掉就改请人看平面地图', async () => {
    await open('3d', '#spot=b9'); await until(() => root().dataset.state === 'ready'); last().host.onMove(); const time = performance.now(); last().host.onLost(); expect(root().dataset.state).toBe('lost');
    await until(() => made.length === 2 && root().dataset.state === 'ready'); expect(performance.now() - time).toBeLessThan(2000); expect(last().goals[0]!.spot).toMatchObject({ x: 30, z: 40 });
    for (const n of [3, 4]) { last().host.onLost(); await until(() => made.length === n && root().dataset.state === 'ready'); }
    last().host.onLost(); expect(root().dataset.state).toBe('weak');
  });
  it('没有 WebGL2、开不起来：换成说明，还能去平面地图', async () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined); await open('3d', '#spot=b9'); await until(() => root().dataset.state === 'weak'); expect(made).toHaveLength(0);
    click('.map-switch [data-hop="2d"]'); await until(() => root().dataset.state === 'ready'); expect(last().view).toBe('2d'); expect(last().goals[0]!.item?.id).toBe('b9');
    vi.stubGlobal('WebGL2RenderingContext', class {}); broken = true; click('.map-switch [data-hop="3d"]'); await until(() => root().dataset.state === 'weak');
  });
  it('没有数据包就说清楚，再试一次能接上；没带地图的构建一个请求也不发', async () => {
    serve({}); await open('2d'); await until(() => root().dataset.state === 'missing');
    serve({ 'manifest.json': manifest, 'map-meta.json': { origin: [-178, -956] } }); click('[data-retry]'); await until(() => root().dataset.state === 'ready');
    serve({}); const asked = vi.mocked(fetch); await open('3d', '', false); await new Promise((done) => { setTimeout(done, 20); }); expect(root().dataset.state).toBe('off'); expect(asked).not.toHaveBeenCalled();
  });
  it('输首字母回车就去第一个；路线一站一站走，走完回全景', async () => {
    await open('2d'); await until(() => root().dataset.state === 'ready'); const input = document.querySelector<HTMLInputElement>('input')!; input.value = 'sst'; input.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('[data-item]:not([hidden])').length).toBeLessThan(4); document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); expect(cards()).toEqual(['canteen']); expect(last().goals.at(-1)!.item?.id).toBe('canteen');
    click('.map-top [data-walk]'); expect(cards()).toEqual([walk[0]!.id]); expect(last().goals.at(-1)!.stop).toBe(0);
    for (let i = 1; i < walk.length; i++) { click(`[data-step="${i}"]`); expect(last().walks.at(-1)).toBe(i); } click(`[data-step="${walk.length}"]`); expect(last().walks.at(-1)).toBeUndefined(); expect(cards()).toEqual([]);
  });
  it('分享的链接带着现在的位置和天色；换天色两边都跟着变', async () => {
    await open('3d', '#spot=b9'); await until(() => root().dataset.state === 'ready'); click('[data-map-sky="night"]'); expect(last().skies.at(-1)).toBe('night');
    let copied = ''; vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async (text: string) => { copied = text; } } }); click('[data-share]'); await until(() => !!copied);
    const url = new URL(copied); expect(url.pathname).toBe('/campus-maps/3d/'); expect(url.searchParams.get('sky')).toBe('night'); expect(url.hash).toBe('#spot=b9&x=30&z=40&y=-50&d=200&h=90&e=30');
  });
  describe('收起左侧、沉浸', () => {
    const el = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!, inert = (): boolean[] => ['.map-home', '.map-top', '[data-pad]', '[data-side]'].map((one) => el(one).hasAttribute('inert'));
    const esc = (from: EventTarget = document.body): void => { from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };
    const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
    const begin = async (view: '2d' | '3d'): Promise<void> => {
      middle = { x: 0, y: 0 }; // 测试环境里画布没有大小，正中就是原点：表示镜头停着
      await open(view, '#spot=b9'); Object.defineProperty(el('[data-side]'), 'offsetWidth', { value: 348, configurable: true });
      await until(() => root().dataset.state === 'ready'); expect(last().host.inset()).toEqual({ left: 388, right: 40, top: 84, bottom: 30 });
    };
    it('收起左侧：按钮说得清开合，面板点不到，取景让出来的地方还给地图；再按一次回到原样，画面一直是同一个', async () => {
      await wait(500); // 前几条留下的地图可能还有一次没写完的网址，等它过去
      await begin('2d'); const key = el('[data-fold]'); el('[data-card="b9"] button').focus(); await until(() => /\/2d\/(\?sky=\w+)?#spot=b9&x=10&z=20&k=2$/.test(location.href)); const where = location.href; // 打开以后网址会先写好现在的位置
      click('[data-fold]'); expect([key.getAttribute('aria-expanded'), root().hasAttribute('data-folded')]).toEqual(['false', true]); expect(inert()).toEqual([false, false, false, true]);
      expect(document.activeElement).toBe(key); // 焦点原来在面板里，先挪到按钮上
      await until(() => last().host.inset().left === 40); expect(last().host.inset()).toEqual({ left: 40, right: 40, top: 84, bottom: 30 });
      const moved = (): number => last().moves.reduce((sum, [x]) => sum + x, 0); await until(() => Math.abs(moved() + 174) < 1e-6); // 正中往左挪了 348 的一半
      click('[data-fold]'); expect([key.getAttribute('aria-expanded'), document.activeElement]).toEqual(['true', key]); expect(inert()).toEqual([false, false, false, false]);
      await until(() => Math.abs(moved()) < 1e-6); expect(last().host.inset().left).toBe(388);
      await wait(520); expect(location.href).toBe(where); // 不改网址
      expect(made).toHaveLength(1); expect(made[0]!.closed).toBe(false);
    });
    it('沉浸：四块面板一起藏掉，只留「退出沉浸」；点它回到原样，焦点回到「沉浸」', async () => {
      await begin('3d'); const out = el('[data-immerse-exit]'); expect(out.hidden).toBe(true);
      click('[data-immerse]'); expect(inert()).toEqual([true, true, true, true]); expect([out.hidden, root().hasAttribute('data-bare'), document.activeElement]).toEqual([false, true, out]);
      await until(() => last().host.inset().left === 40); expect(last().host.inset()).toEqual({ left: 40, right: 40, top: 30, bottom: 30 });
      await until(() => last().resized > 0); expect(last().moves).toEqual([]); // 立体图自己对准新的正中，镜头不动
      click('[data-immerse-exit]'); expect(inert()).toEqual([false, false, false, false]); expect([out.hidden, document.activeElement]).toEqual([true, el('[data-immerse]')]);
      await until(() => last().host.inset().left === 388); expect(made).toHaveLength(1); expect(document.fullscreenElement ?? null).toBeNull();
    });
    it('Esc：搜索框里先清空、再离开；沉浸时先退出沉浸，收起的面板下一次才展开', async () => {
      await begin('2d'); const input = document.querySelector<HTMLInputElement>('input')!; click('[data-fold]'); click('[data-immerse]');
      esc(document.activeElement!); expect([root().hasAttribute('data-bare'), root().hasAttribute('data-folded')]).toEqual([false, true]); expect(inert()).toEqual([false, false, false, true]);
      esc(); expect(root().hasAttribute('data-folded')).toBe(false);
      click('[data-immerse]'); el('[data-frame]').focus(); esc(el('[data-frame]')); expect([root().hasAttribute('data-bare'), document.activeElement]).toEqual([false, el('[data-frame]')]); // 在地图上按的，焦点留在地图上
      input.focus(); input.value = 'bwl'; input.dispatchEvent(new Event('input')); esc(input); expect([input.value, document.activeElement]).toEqual(['', input]); esc(input); expect(document.activeElement).not.toBe(input); expect(inert()).toEqual([false, false, false, false]);
    });
    it('收起、沉浸时藏起来的面板不挡地图的拖动和滚轮，只在电脑宽度下生效', () => {
      const css = readFileSync(resolve(process.cwd(), 'src/styles/map.css'), 'utf8'), wide = css.split('@media (min-width: 861px) {')[1]!.split('\n}')[0]!;
      for (const panel of ['.map-app:is([data-folded], [data-bare]) .map-side', '.map-app[data-bare] :is(.map-home, .map-top)', '.map-app[data-bare] .map-pad']) expect(wide.split(`${panel} {`)[1]?.split('}')[0], panel).toMatch(/transform: .*opacity: 0; pointer-events: none;/);
    });
    it('手机上没有这两个按钮；网页里展开键、面板、退出键都写好了，退出键不在会被藏起来的面板里', () => {
      const shell = readFileSync(resolve(process.cwd(), 'src/components/MapApp.astro'), 'utf8'), css = readFileSync(resolve(process.cwd(), 'src/styles/map.css'), 'utf8');
      for (const hook of ['data-fold', 'data-immerse', 'data-immerse-exit']) expect(shell).toMatch(new RegExp(`class="[^"]*only-wide[^"]*"[^>]* ${hook}[ >]`));
      expect(shell).toMatch(/aria-controls="map-side"/); expect(shell).toMatch(/<aside[^>]* id="map-side"/); expect(shell).toMatch(/<\/div>\s*<button[^>]* data-immerse-exit hidden>退出沉浸</);
      expect(css).toContain('.only-wide { display: none !important; }'); expect(readFileSync(resolve(process.cwd(), 'src/scripts/map/app.ts'), 'utf8')).not.toContain('requestFullscreen');
    });
  });
  it('离开页面就把画面关掉', async () => { await open('3d'); await until(() => root().dataset.state === 'ready'); dispatchEvent(new Event('pagehide')); expect(last().closed).toBe(true); });
  it('手机抽屉：慢慢拖停在最近的一档，甩一下就走一档', async () => {
    const { restAt } = await import('../src/scripts/map/app'), heights = { low: 104, half: 380, full: 760 };
    expect(restAt(200, 0, heights, 'low')).toBe('low'); expect(restAt(300, 0, heights, 'low')).toBe('half'); expect(restAt(700, 0, heights, 'half')).toBe('full');
    expect(restAt(150, 1, heights, 'low')).toBe('half'); expect(restAt(700, -1, heights, 'full')).toBe('half'); expect(restAt(110, -1, heights, 'low')).toBe('low'); expect(heights.low / 844).toBeLessThan(.15);
  });
});
