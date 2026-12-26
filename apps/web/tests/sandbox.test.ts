import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { namedBuildings } from '../src/lib/buildings';
import { buildings } from '../src/lib/massing';
import { buildingsIn, cameraFor, overview, planView, places, singles, targets, viewOf, walk, type FrameBox } from '../src/lib/campus';
import { project } from '../src/lib/camera';
import type { Frame } from '../src/scripts/model';
import { makeRoom, type Box } from '../src/lib/tags';
import { between, facing, initSandbox, pointAt, resume, type Scene } from '../src/scripts/sandbox';
import { __setReducedMotion } from './setup';

const ids = ['sign', 'track', 'plaza'];
const card = (id: string, extra = ''): string => `<article id="spot-${id}" data-spot="${id}"><img src="/assets/photos/${id}.webp" alt="">${extra}</article>`;
const markup = `
<section data-sandbox data-default="plaza">
  <div data-canvas data-version="0"></div>
  <input type="radio" name="sandbox-view" value="3d" checked><input type="radio" name="sandbox-view" value="2d">
  <a data-full="3d" href="/campus-maps/3d/">全屏 3D 地图</a><a data-full="2d" href="/campus-maps/2d/">全屏 2D 地图</a><a data-full="3d" data-off href="/maps.html#map-release-note">全屏 3D 地图</a>
  <div data-mark-tools inert><button role="switch" aria-checked="true">地标</button></div>
  <div data-frame><div data-marks><ol>${namedBuildings.map(({ no, name }) => `<li data-tag="${no}"><span>${name}</span></li>`).join('')}</ol><ol>${ids.map((id) => `<li data-for="${id}"><a href="#spot-${id}" data-pick="${id}">${id}</a></li>`).join('')}</ol></div></div>
  ${[...ids, 'canteen', 'white'].map((id) => card(id)).join('')}
  ${walk.map((stop, i) => card(stop.id, `<button data-step="-1"${i ? '' : ' disabled'}>上一站</button><button data-step="1">往前走</button>`)).join('')}
  <nav data-strip><button data-overview>全景</button>${ids.map((id) => `<a href="#spot-${id}" data-pick="${id}" data-for="${id}">${id}</a>`).join('')}<button data-walk-start>沿水渠走一趟</button></nav>
  <nav data-walk-strip hidden>${walk.map((_, i) => `<button data-stop="${i}">${i + 1}</button>`).join('')}<button data-walk-end>离开路线</button></nav>
</section>
<a class="outside" href="#spot-track" data-pick="track">页面别处的入口</a>`;
const root = (): HTMLElement => document.querySelector('[data-sandbox]')!;
const get = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const on = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-spot][data-on]')].map((item) => item.dataset.spot!);
const marked = (): string[] => [...new Set([...document.querySelectorAll<HTMLElement>('[data-for][data-on]')].map((mark) => mark.dataset.for!))];
const named = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-tag][data-on]')].map((tag) => tag.textContent!);
const tab = (id: string): HTMLElement => get(`[data-strip] [data-pick="${id}"]`);
/** 等照片“解码”完、卡片换好 */
const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
const click = (element: Element, init: MouseEventInit = {}): MouseEvent => { const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init }); element.dispatchEvent(event); return event; };

// 每个用例都会往窗口上挂监听（换页、改网址），用完摘掉，免得上一个沙盘还在跟着动
const hooks: [string, EventListener][] = [], listen = globalThis.addEventListener;
beforeEach(() => { vi.spyOn(globalThis, 'addEventListener').mockImplementation(((type: string, listener: EventListener, options?: AddEventListenerOptions) => { hooks.push([type, listener]); listen.call(globalThis, type, listener, options); }) as typeof listen); });
afterEach(() => { hooks.splice(0).forEach(([type, listener]) => removeEventListener(type, listener)); vi.restoreAllMocks(); });

describe('校园沙盘：选地点', () => {
  beforeEach(() => {
    __setReducedMotion(false);
    history.replaceState(null, '', '/campus.html');
    HTMLElement.prototype.scrollIntoView = vi.fn();
    (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => Promise.resolve();
    document.body.innerHTML = markup;
  });

  it('打开就有一处选中，标记、卡片和下方名称一致，卡片不会是空的', () => {
    initSandbox();
    expect(on()).toEqual(['plaza']);
    expect(marked()).toEqual(['plaza']);
    expect(tab('plaza').getAttribute('aria-current')).toBe('true');
    expect(root().dataset.js).toBe('');
  });

  it('带着地点地址进来时直接选中那一处，写错的地址不影响', () => {
    history.replaceState(null, '', '/campus.html#spot-sign');
    initSandbox();
    expect(on()).toEqual(['sign']);
    document.body.innerHTML = markup;
    history.replaceState(null, '', '/campus.html#spot-nowhere');
    initSandbox();
    expect(on()).toEqual(['plaza']);
  });

  it('点标记换卡片：地址跟着变，页面不跳', async () => {
    initSandbox();
    const event = click(get('ol [data-pick="sign"]'));
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(on()).toEqual(['sign']);
    expect(marked()).toEqual(['sign']);
    expect(location.hash).toBe('#spot-sign');
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('从页面别处点过来会回到沙盘；按住 Ctrl 等组合键时交给浏览器', async () => {
    initSandbox();
    expect(click(get('.outside'), { ctrlKey: true }).defaultPrevented).toBe(false);
    click(get('.outside'));
    await settle();
    expect(on()).toEqual(['track']);
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('名称条可以用左右方向键逐个看，首尾相接', async () => {
    initSandbox();
    const press = (key: string): void => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); };
    tab('plaza').focus();
    press('ArrowRight');
    await settle();
    expect(on()).toEqual(['sign']);
    expect(document.activeElement).toBe(tab('sign'));
    press('ArrowLeft');
    await settle();
    expect(on()).toEqual(['plaza']);
  });

  it('连点几处时只认最后一次', async () => {
    initSandbox();
    click(tab('sign')); click(tab('track'));
    await settle();
    expect(on()).toEqual(['track']);
  });

  it('3D / 2D 的选择写在区域上，给样式用', () => {
    initSandbox();
    expect(root().dataset.view).toBe('3d');
    const flat = get('input[value="2d"]') as HTMLInputElement;
    flat.checked = true; flat.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root().dataset.view).toBe('2d');
  });
});

describe('校园沙盘：从平面图回到立体', () => {
  const aim: Scene = { ...overview, height: 1, path: 0 }, turned: Scene = { ...aim, az: 131, el: 52, zoom: 1.6, target: [40, -50, -300], height: .4 };
  it('接着看压平之前的角度，高度按立体的来', () => { expect(resume(aim, turned)).toEqual({ ...aim, az: 131, el: 52, zoom: 1.6, target: [40, -50, -300] }); });
  it('中途换了地方，就用那一处自己的角度', () => { expect(resume(aim, undefined)).toBe(aim); });
});

describe('校园沙盘：沿水渠走一趟', () => {
  beforeEach(() => { history.replaceState(null, '', '/campus.html'); document.body.innerHTML = markup; });

  it('从第一站走到最后一站，走完回到全景；中途可以往回走', async () => {
    initSandbox();
    click(get('[data-walk-start]'));
    await settle();
    expect(on()).toEqual(['walk-1']);
    expect([root().hasAttribute('data-walk'), get('[data-strip]').hidden, get('[data-walk-strip]').hidden]).toEqual([true, true, false]);
    for (let i = 2; i <= walk.length; i++) {
      click(get('[data-spot][data-on] [data-step="1"]'));
      await settle();
      expect(on()).toEqual([`walk-${i}`]);
      expect(get(`[data-stop="${i - 1}"]`).getAttribute('aria-current')).toBe('step');
      expect(marked()).toEqual(ids.includes(walk[i - 1]!.place) ? [walk[i - 1]!.place] : []);
    }
    click(get('[data-spot][data-on] [data-step="-1"]'));
    await settle();
    expect(on()).toEqual([`walk-${walk.length - 1}`]);
    click(get(`[data-stop="${walk.length - 1}"]`));
    await settle();
    click(get('[data-spot][data-on] [data-step="1"]'));
    await settle();
    expect(on()).toEqual(['plaza']);
    expect([root().hasAttribute('data-walk'), get('[data-strip]').hidden, get('[data-walk-strip]').hidden]).toEqual([false, false, true]);
  });

  it('「全屏地图」带着现在看的地方过去：选中的楼、走到的那一站；没有随包提供地图时不改', async () => {
    initSandbox();
    const link = get('[data-full="3d"]') as HTMLAnchorElement, plan = get('[data-full="2d"]') as HTMLAnchorElement, off = get('[data-full="3d"][data-off]') as HTMLAnchorElement, aim = (one: HTMLElement): string => { one.dispatchEvent(new Event('pointerdown')); return one.getAttribute('href')!; };
    expect(aim(link)).toBe('/campus-maps/3d/');
    __setReducedMotion(true);
    click(tab('sign')); await settle(); expect(aim(link)).toBe('/campus-maps/3d/#spot=sign'); expect(aim(plan)).toBe('/campus-maps/2d/#spot=sign');
    click(get('[data-walk-start]')); await settle(); expect(aim(link)).toBe('/campus-maps/3d/#route=1');
    expect(aim(off)).toBe('/maps.html#map-release-note');
  });
  it('旧的步行路线地址 #route 直接开始走；点别的地点就离开路线', async () => {
    history.replaceState(null, '', '/campus.html#route');
    initSandbox();
    await settle();
    expect(on()).toEqual(['walk-1']);
    click(get('ol [data-pick="track"]'));
    await settle();
    expect(on()).toEqual(['track']);
    expect(root().hasAttribute('data-walk')).toBe(false);
  });

  it('用键盘连着按「往前走」「上一站」，焦点一直跟着卡片；走完回到入口', async () => {
    const step = (move: number): HTMLElement => get(`[data-spot][data-on] [data-step="${move}"]`), press = async (): Promise<void> => { click(document.activeElement!); await settle(); };
    initSandbox();
    get('[data-walk-start]').focus();
    await press();
    expect(document.activeElement).toBe(get('[data-stop="0"]'));
    step(1).focus();
    for (let i = 2; i <= walk.length; i++) { await press(); expect(on()).toEqual([`walk-${i}`]); expect(document.activeElement).toBe(step(1)); }
    step(-1).focus();
    for (let i = walk.length - 1; i > 1; i--) { await press(); expect(document.activeElement).toBe(step(-1)); }
    await press();
    expect(on()).toEqual(['walk-1']);
    expect(document.activeElement).toBe(step(1)); // 第一站的「上一站」按不了，落在旁边那个上
    click(get(`[data-stop="${walk.length - 1}"]`));
    await settle();
    step(1).focus();
    await press();
    expect(on()).toEqual(['plaza']);
    expect(document.activeElement).toBe(get('[data-walk-start]'));
  });

  it('等照片的时候人已经去了别处，焦点不抢回来', async () => {
    const image = HTMLImageElement.prototype as { decode?: () => Promise<void> };
    let decoded = (): void => undefined;
    initSandbox();
    click(get('[data-walk-start]'));
    await settle();
    image.decode = () => new Promise((resolve) => { decoded = resolve; });
    const next = get('[data-spot][data-on] [data-step="1"]');
    next.focus();
    click(next);
    get('[data-walk-end]').focus();
    decoded();
    await settle();
    expect(on()).toEqual(['walk-2']);
    expect(document.activeElement).toBe(get('[data-walk-end]'));
    image.decode = () => Promise.resolve();
  });
});

describe('校园沙盘：接上实时模型', () => {
  const drawn: Frame[] = [], dispose = vi.fn(), last = (): Frame => drawn.at(-1)!;
  const openModel = vi.fn((_host: HTMLElement) => Promise.resolve({ draw: (frame: Frame) => { drawn.push(frame); }, lamps: () => Promise.resolve(), dispose }));
  /** 现在有颜色的地点；整座都是原色时写「全部」 */
  const coloured = (): string[] | string => last().paint.colour === 1 ? '全部' : targets.filter((_, i) => last().paint.focus[i] === 1).map(({ id }) => id);
  const start = async (url = '/campus.html'): Promise<void> => {
    history.replaceState(null, '', url);
    document.body.innerHTML = markup;
    drawn.length = 0;
    initSandbox();
    await vi.waitFor(() => expect(root().hasAttribute('data-live')).toBe(true));
    await vi.waitFor(() => expect(drawn.length).toBeGreaterThan(0));
  };
  beforeEach(() => {
    vi.doMock('../src/scripts/model', () => ({ openModel })); __setReducedMotion(true); openModel.mockClear(); dispose.mockClear();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 1000, bottom: 720, width: 1000, height: 720, x: 0, y: 0, toJSON: () => ({}) });
  });
  afterEach(() => { dispatchEvent(new Event('pagehide')); __setReducedMotion(false); vi.doUnmock('../src/scripts/model'); });

  it('全景是整座原色；选中一处只留那一处；切回全景又染满', async () => {
    await start();
    expect(coloured()).toBe('全部'); // 减少动态效果时不先放白膜
    click(tab('sign'));
    await vi.waitFor(() => expect(coloured()).toEqual(['sign']));
    expect(last().camera.scale).toBeCloseTo(cameraFor(viewOf(places[0]!), { left: 0, top: 0, width: 1000, height: 720 }).scale, 5); // 镜头也推近了
    click(get('[data-overview]'));
    await vi.waitFor(() => expect(coloured()).toBe('全部'));
  });
  /** 在画面上点一下某栋楼的楼顶 */
  const tap = (no: number): void => {
    const { box: [west, east, north, south], height } = buildings[no - 1]!, host = get('[data-canvas]'), at = project(last().camera, [(west + east) / 2, height - 59, (north + south) / 2]);
    for (const type of ['pointerdown', 'pointerup']) host.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: at.x, clientY: at.y }));
  };
  it('点三食堂：单独选中这一栋，飞过去、只留它有颜色、楼名一直写着；八处的标记和名称条都不亮', async () => {
    await start();
    expect(named()).toEqual([]);
    tap(5);
    await vi.waitFor(() => expect(coloured()).toEqual(['canteen']));
    expect(location.hash).toBe('#spot-canteen');
    await vi.waitFor(() => expect(on()).toEqual(['canteen']));
    expect(named()).toEqual(['三食堂']); expect(marked()).toEqual([]);
    expect(last().camera.scale).toBeCloseTo(cameraFor(viewOf(singles[0]!), { left: 0, top: 0, width: 1000, height: 720 }).scale, 5);
    get('[data-canvas]').dispatchEvent(new PointerEvent('pointerleave')); expect(named()).toEqual(['三食堂']); // 指针离开也还写着
    click(get('[data-overview]')); expect(named()).toEqual([]);
  });
  it('点八处里的一栋楼：选中那一处，只写点到的这一栋；从名称条选就写那一处的每一栋', async () => {
    await start();
    tap(6);
    await vi.waitFor(() => expect(coloured()).toEqual(['white']));
    expect(named()).toEqual(['超豪2号楼']);
    click(tab('sign')); expect(named()).toEqual(['体育馆']);
    click(tab('track')); expect(named()).toEqual(['南校区操场']);
    click(get('[data-walk-start]')); expect(named()).toEqual([]);
    expect(buildingsIn('white')).toHaveLength(4); expect(buildingsIn('courts')).toEqual([]);
  });
  it('指着的楼罩一层紫；已经选中的那栋不罩，看得到它自己的颜色', async () => {
    await start('/campus.html#spot-canteen');
    const aim = (no: number): void => {
      const { box: [west, east, north, south], height } = buildings[no - 1]!, at = project(last().camera, [(west + east) / 2, height - 59, (north + south) / 2]);
      get('[data-canvas]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: at.x, clientY: at.y }));
    };
    aim(5); await vi.waitFor(() => expect(last().hot).toBe(5)); expect(last().hotness).toBe(0);
    aim(9); await vi.waitFor(() => expect(last().hot).toBe(9)); expect(last().hotness).toBe(1);
  });
  it('带着 #spot-canteen 打开时直接选中', async () => {
    await start('/campus.html#spot-canteen');
    expect(coloured()).toEqual(['canteen']); expect(named()).toEqual(['三食堂']);
  });
  it('走路线时颜色跟着走到的那一处；离开路线回到全景，整座都有颜色', async () => {
    await start();
    click(get('[data-walk-start]'));
    click(get('[data-stop="2"]'));
    await vi.waitFor(() => expect(coloured()).toEqual([walk[2]!.place]));
    click(get('[data-walk-end]'));
    await vi.waitFor(() => expect(coloured()).toBe('全部'));
    expect(on()).toEqual(['plaza']);
  });
  it('旧链接指向 12 号楼或写错的地点：静静回到全景，不报错', async () => {
    const error = vi.spyOn(console, 'error');
    for (const hash of ['#spot-12', '#spot-nowhere', '#building-12']) {
      await start(`/campus.html${hash}`);
      expect(coloured(), hash).toBe('全部');
      expect(on(), hash).toEqual(['plaza']);
      dispatchEvent(new Event('pagehide'));
    }
    await start('/campus.html#spot-sign');
    expect(coloured()).toEqual(['sign']);
    history.replaceState(null, '', '#spot-12'); dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect(coloured()).toBe('全部'));
    expect(error).not.toHaveBeenCalled();
  });
  it('网址里旧的 ?sandbox-mode=alt 不起作用，和平时一样', async () => {
    await start('/campus.html?sandbox-mode=alt');
    expect(coloured()).toBe('全部');
    expect(document.querySelector('[data-compare]')).toBeNull();
  });
  it('换到别的页面时放掉显存；后退回来再开一次，接着能用', async () => {
    await start();
    dispatchEvent(new Event('pagehide'));
    expect(dispose).toHaveBeenCalled();
    expect(root().hasAttribute('data-live')).toBe(false);
    openModel.mockClear();
    dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await vi.waitFor(() => expect(root().hasAttribute('data-live')).toBe(true));
    expect(openModel.mock.calls.some(([host]) => host === get('[data-canvas]'))).toBe(true);
    click(tab('track'));
    await vi.waitFor(() => expect(coloured()).toEqual(['track']));
  });
});

describe('校园沙盘：没有实时模型', () => {
  it('引擎跑不起来时不标成实时模式，静态图和选地点照常可用', async () => {
    history.replaceState(null, '', '/campus.html');
    document.body.innerHTML = markup;
    initSandbox();
    for (let i = 0; i < 20; i++) await settle(); // 等引擎那段代码载入；测试环境没有显卡，会退回静态图
    expect(root().hasAttribute('data-live')).toBe(false);
    click(tab('sign'));
    await settle();
    expect(on()).toEqual(['sign']);
  });
});

describe('镜头过渡', () => {
  const solid: Scene = { ...overview, height: 1, path: 0 }, flat: Scene = { ...planView, height: 0, path: 0 };
  const steps = Array.from({ length: 21 }, (_, i) => i / 20);

  it('变平面图：镜头先抬起来，楼再压平；变回来时楼先立起来', () => {
    const down = steps.map((t) => between(solid, flat, t)), up = steps.map((t) => between(flat, solid, t));
    expect(down.at(-1)).toBe(flat); expect(up.at(-1)).toBe(solid);
    expect(down[6]!.el).toBeGreaterThan(solid.el); expect(down[6]!.height).toBe(1);
    expect(up[15]!.height).toBe(1); expect(up[15]!.el).toBeGreaterThan(solid.el);
    for (let i = 1; i < steps.length; i++) { expect(down[i]!.height).toBeLessThanOrEqual(down[i - 1]!.height); expect(up[i]!.height).toBeGreaterThanOrEqual(up[i - 1]!.height); }
  });
  it('从一处飞到另一处时先拉开一点，再推近', () => {
    const [a, b] = [viewOf(places[2]!), viewOf(places[5]!)].map((view) => ({ ...solid, ...view })) as [Scene, Scene];
    const middle = between(a, b, .5);
    expect(middle.zoom).toBeLessThan(Math.min(a.zoom, b.zoom));
  });
});

describe('指着哪里', () => {
  const box: FrameBox = { left: 0, top: 0, width: 1000, height: 720 };
  it('指着楼顶认得出是哪栋楼，指着空地认得出是哪处地点', () => {
    const camera = cameraFor(overview, box);
    for (const { no, box: [west, east, north, south], height } of namedBuildings) {
      const roof = project(camera, [(west + east) / 2, height - 59, (north + south) / 2]);
      expect(pointAt(camera, roof.x, roof.y).building, `${no} 号`).toBe(no);
    }
    const pitch = project(camera, [186, -59, -540]);
    expect(pointAt(camera, pitch.x, pitch.y)).toEqual({ building: 0, place: 'track' });
    expect(pointAt(camera, 4, 4)).toEqual({ building: 0, place: undefined });
  });
  it('每一栋有名称的楼都点得中，都有对应的卡片', () => {
    const camera = cameraFor(overview, box);
    for (const { no, name, box: [west, east, north, south], height } of namedBuildings) {
      const roof = project(camera, [(west + east) / 2, height - 59, (north + south) / 2]), { place } = pointAt(camera, roof.x, roof.y);
      expect(targets.some(({ id }) => id === place), `${no} ${name}`).toBe(true);
    }
    expect(places).toHaveLength(8);
    expect(singles.map(({ name }) => name)).toEqual(['三食堂', '罗山1号楼', '罗山2号楼', '罗山3号楼']);
  });
  it('12 号楼从哪个角度指上去都没有反应，也不会点中它背后的楼', () => {
    const [west, east, north, south] = buildings[11]!.box;
    for (let az = 0; az < 360; az += 15) for (const el of [20, 38, 60, 90]) {
      const camera = cameraFor({ ...overview, az, el }, box), roof = project(camera, [(west + east) / 2, buildings[11]!.height - 59, (north + south) / 2]);
      const found = pointAt(camera, roof.x, roof.y);
      if (found.building === 0) expect(found.place).toBeUndefined(); // 正对着它，什么也不是
      else expect(buildings[found.building - 1]!.hidden).toBeUndefined(); // 别的楼挡在它前面
    }
    const above = cameraFor(planView, box), spot = project(above, [(west + east) / 2, 11, (north + south) / 2]);
    expect(pointAt(above, spot.x, spot.y)).toEqual({ building: 0 });
  });
  it('方位尺写的是镜头朝着的方向', () => {
    expect(facing(0)).toEqual({ degrees: 0, name: '北' });
    expect(facing(-70).name).toBe('东');
    expect(facing(90)).toEqual({ degrees: 270, name: '西' });
    expect(facing(725).name).toBe('北');
  });
});

describe('楼名互相让开', () => {
  const box = (x: number, y: number, w = 80, h = 26): Box => ({ x, y, w, h });
  const edges = [0, 1000] as const;
  const overlap = (a: Box, b: Box): number => Math.max(0, (a.w + b.w) / 2 - Math.abs(a.x - b.x)) * Math.max(0, (a.h + b.h) / 2 - Math.abs(a.y - b.y));
  const moved = (tags: Box[], by: readonly (readonly [number, number])[]): Box[] => tags.map((tag, i) => ({ ...tag, x: tag.x + by[i]![0], y: tag.y + by[i]![1] }));
  it('本来就不挤时一动不动', () => { expect(makeRoom([box(100, 100), box(300, 100)], [], edges)).toEqual([[0, 0], [0, 0]]); });
  it('两个名字压在一起时各让一点，让开以后不再重叠，也不会互相换位置', () => {
    const tags = [box(300, 100), box(330, 108)], now = moved(tags, makeRoom(tags, [], edges));
    expect(overlap(now[0]!, now[1]!)).toBe(0);
    tags.forEach((tag, i) => { const other = tags[1 - i]!; expect(Math.hypot(now[i]!.x - tag.x, now[i]!.y - tag.y)).toBeLessThan(Math.hypot(now[i]!.x - other.x, now[i]!.y - other.y)); });
  });
  it('照片标记不动，名字绕开它；靠边时整个留在屏幕里', () => {
    const pin = box(500, 100, 40, 40), tags = [box(505, 104), box(20, 300)], now = moved(tags, makeRoom(tags, [pin], edges));
    expect(overlap(now[0]!, pin)).toBe(0);
    expect(now[1]!.x - now[1]!.w / 2).toBeGreaterThanOrEqual(0);
  });
  it('转动时名字留在刚才让开的位置附近，不来回跳', () => {
    const tags = [box(300, 100), box(330, 108)], first = makeRoom(tags, [], edges), next = makeRoom(tags.map((tag) => ({ ...tag, x: tag.x + 1 })), [], edges, first);
    next.forEach(([x, y], i) => expect(Math.hypot(x - first[i]![0], y - first[i]![1])).toBeLessThan(9));
  });
});

describe('没有脚本时', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/campus.css'), 'utf8'), page = readFileSync(resolve(process.cwd(), 'src/components/CampusSandbox.astro'), 'utf8');
  it('点标记靠锚点换卡片，3D / 2D 靠单选框换图', () => {
    expect(css).toContain('.sandbox:not([data-js]) .spot:target { display: block; }');
    expect(css).toContain(':has(#view-2d:checked)');
    expect(page).toContain('href={`#spot-${place.id}`}');
    expect(page).toContain('type="radio" name="sandbox-view" value="2d" id="view-2d"');
  });
});
