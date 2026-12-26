import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../src/scripts/app';

const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

const pageMarkup = `
<header class="site-header">
  <button class="menu-button" aria-controls="navigation" aria-expanded="false">菜单 ＋</button>
  <nav class="navigation" id="navigation" aria-label="主导航"><a href="/index.html">首页</a></nav>
</header>
<main>
  <code class="address">mc.wzbcmc.cn</code>
  <button class="copy-button" data-copy="mc.wzbcmc.cn" data-status="copy-status">复制地址 ⧉</button>
  <div class="copy-status" id="copy-status" role="status"></div>
  <a href="/maps.html" data-dialog-open="map-dialog" aria-label="选择校园地图">地图</a>
  <dialog class="map-dialog service-dialog" id="map-dialog">
    <button data-dialog-close aria-label="关闭">×</button>
    <div class="map-options">
      <a href="/campus-maps/2d/">2D</a>
      <a href="/campus-maps/3d/">3D</a>
    </div>
    <div class="map-preview"><h3 id="map-title">2D 校园地图</h3><p id="map-description">俯瞰校园布局，查找建筑与地标。</p></div>
  </dialog>
</main>`;

describe('应用交互（014 等效行为）', () => {
  beforeEach(() => {
    document.body.innerHTML = pageMarkup;
    initApp();
  });

  it('菜单按钮切换展开状态并更新文案（关闭动画后完成）', async () => {
    const menu = document.querySelector('.menu-button') as HTMLButtonElement;
    const nav = document.querySelector('.navigation') as HTMLElement;
    menu.click();
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(nav.classList.contains('is-open')).toBe(true);
    expect(menu.textContent).toBe('关闭 −');
    menu.click();
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    await flush();
    expect(nav.classList.contains('is-open')).toBe(false);
  });

  it('Escape 关闭已打开的菜单', async () => {
    const menu = document.querySelector('.menu-button') as HTMLButtonElement;
    menu.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(document.querySelector('.navigation')?.classList.contains('is-open')).toBe(false);
  });

  it('剪贴板不可用时复制按钮给出错误反馈并恢复可用', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    const button = document.querySelector('.copy-button') as HTMLButtonElement;
    button.click();
    const status = document.getElementById('copy-status') as HTMLElement;
    await flush();
    expect(status.dataset.state).toBe('error');
    expect(status.textContent).toContain('复制未成功');
    expect(button.disabled).toBe(false);
  });

  it('地图入口展开后提供两个真实子域名链接', () => {
    const open = document.querySelector('[data-dialog-open]') as HTMLAnchorElement;
    open.click();
    const dialog = document.getElementById('map-dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect([...dialog.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['/campus-maps/2d/', '/campus-maps/3d/']);
  });
});

describe('顶栏滑过照片以后变样子', () => {
  it('有观察器时不读滚动位置：由哨兵告诉它；没有观察器才读一次，而且读在写前面', () => {
    const real = globalThis.IntersectionObserver, read = vi.spyOn(globalThis, 'scrollY', 'get').mockReturnValue(120), header = (): Element => document.querySelector('.site-header')!;
    let tell: (list: { boundingClientRect: { top: number } }[]) => void = () => undefined;
    globalThis.IntersectionObserver = class { constructor(callback: typeof tell) { tell = callback; } observe(): void {} unobserve(): void {} disconnect(): void {} } as unknown as typeof IntersectionObserver;
    document.body.innerHTML = pageMarkup; initApp(); expect(read).not.toHaveBeenCalled(); expect(header().classList.contains('is-scrolled')).toBe(false);
    tell([{ boundingClientRect: { top: -80 } }]); expect(header().classList.contains('is-scrolled')).toBe(true); tell([{ boundingClientRect: { top: 24 } }]); expect(header().classList.contains('is-scrolled')).toBe(false);
    Reflect.deleteProperty(globalThis, 'IntersectionObserver'); document.body.innerHTML = pageMarkup; initApp(); expect(read).toHaveBeenCalledTimes(1); expect(header().classList.contains('is-scrolled')).toBe(true);
    globalThis.IntersectionObserver = real; read.mockRestore();
  });
});

describe('「方块温商」的下拉菜单', () => {
  const group = (): HTMLElement => document.querySelector<HTMLElement>('[data-nav-group]')!;
  const toggle = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.nav-more')!;
  const links = (): HTMLAnchorElement[] => [...document.querySelectorAll<HTMLAnchorElement>('.nav-sub a')];
  const open = (): boolean => 'open' in group().dataset;
  const pointer = (type: string, pointerType = 'mouse'): void => { group().dispatchEvent(new PointerEvent(type, { pointerType })); };
  const key = (name: string): void => { (document.activeElement ?? group()).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); };
  const press = (detail: number): void => { toggle().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); };
  beforeEach(() => {
    document.body.innerHTML = `<header class="site-header"><button class="menu-button" aria-expanded="false">菜单 ＋</button><nav class="navigation"><a href="/index.html">首页</a>
<div data-nav-group><a href="/campus.html">方块温商</a><button class="nav-more" aria-expanded="false" aria-controls="nav-campus">更多</button><ul class="nav-sub" id="nav-campus"><li><a href="#sandbox">校园沙盘</a></li><li><a href="#album">校园画册</a></li><li><a href="#maps">2D·3D 地图</a></li></ul></div>
<a href="/servers.html">服务器</a></nav></header><main><button class="elsewhere">别处</button></main>`;
    initApp();
  });

  it('鼠标指上去展开，移开稍等一下才收起，中途移回来不闪', async () => {
    pointer('pointerenter');
    expect([open(), toggle().getAttribute('aria-expanded')]).toEqual([true, 'true']);
    pointer('pointerleave'); pointer('pointerenter');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(open()).toBe(true);
    pointer('pointerleave');
    expect(open()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect([open(), toggle().getAttribute('aria-expanded')]).toEqual([false, 'false']);
  });
  it('触屏或键盘按小箭头：按一下开，再按一下关', () => {
    pointer('pointerenter', 'touch'); expect(open()).toBe(false);
    press(0); expect(open()).toBe(true);
    press(0); expect(open()).toBe(false);
  });
  it('上下方向键逐项走，首尾相接；Esc 收起并回到小箭头', () => {
    toggle().focus();
    key('ArrowDown'); expect([open(), document.activeElement]).toEqual([true, links()[0]]);
    key('ArrowUp'); expect(document.activeElement).toBe(links()[2]);
    key('ArrowDown'); expect(document.activeElement).toBe(links()[0]);
    key('Escape'); expect([open(), document.activeElement]).toEqual([false, toggle()]);
  });
  it('焦点离开、点别处、点了其中一项，都会收起', () => {
    press(0); links()[0]!.focus(); document.querySelector<HTMLElement>('.elsewhere')!.focus();
    links()[0]!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.querySelector('.elsewhere') }));
    expect(open()).toBe(false);
    press(0); document.querySelector('.elsewhere')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(open()).toBe(false);
    press(0); links()[1]!.click();
    expect(open()).toBe(false);
  });
});

describe('顶栏的两个下拉', () => {
  const groups = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-nav-group]')];
  const state = (): boolean[] => groups().map((group) => 'open' in group.dataset);
  const expanded = (): (string | null)[] => groups().map((group) => group.querySelector('.nav-more')!.getAttribute('aria-expanded'));
  const pointer = (at: number, type: string): void => { groups()[at]!.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse' })); };
  const press = (at: number): void => { groups()[at]!.querySelector('.nav-more')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); };
  beforeEach(() => {
    const group = (id: string): string => `<div data-nav-group><a href="/${id}.html">${id}</a><button class="nav-more" aria-expanded="false" aria-controls="nav-${id}">更多</button><ul class="nav-sub" id="nav-${id}"><li><a href="#${id}-1">一</a></li><li><a href="#${id}-2">二</a></li></ul></div>`;
    document.body.innerHTML = `<header class="site-header"><nav class="navigation">${group('campus')}${group('servers')}</nav></header>`;
    initApp();
  });

  it('各开各的，不会一起展开', () => {
    press(0); expect(state()).toEqual([true, false]);
    press(0); expect(state()).toEqual([false, false]);
    press(1); expect(state()).toEqual([false, true]); expect(expanded()).toEqual(['false', 'true']);
  });
  it('鼠标从一个移到另一个，前一个马上收起，过一会儿也不会把后一个关掉', async () => {
    pointer(0, 'pointerenter'); pointer(0, 'pointerleave'); pointer(1, 'pointerenter');
    expect(state()).toEqual([false, true]); expect(expanded()).toEqual(['false', 'true']);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(state()).toEqual([false, true]);
    pointer(1, 'pointerleave'); pointer(0, 'pointerenter'); expect(state()).toEqual([true, false]);
  });
  it('方向键只在自己那一组里走；Esc 只收起自己，回到自己的小箭头', () => {
    const second = groups()[1]!, toggle = second.querySelector<HTMLButtonElement>('.nav-more')!;
    const key = (name: string): void => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); };
    toggle.focus(); key('ArrowDown'); expect(document.activeElement).toBe(second.querySelector('.nav-sub a')); expect(state()).toEqual([false, true]);
    key('ArrowUp'); expect(document.activeElement).toBe(second.querySelectorAll('.nav-sub a')[1]);
    key('Escape'); expect(state()).toEqual([false, false]); expect(document.activeElement).toBe(toggle);
  });
});

describe('手机上的次线路', () => {
  it('点小箭头展开，再点收起，读屏知道状态', () => {
    document.body.innerHTML = '<ul id="routes"></ul><button data-routes-more aria-expanded="false" aria-controls="routes"></button>';
    initApp();
    const button = document.querySelector<HTMLButtonElement>('[data-routes-more]')!, list = document.getElementById('routes')!;
    button.click(); expect([button.getAttribute('aria-expanded'), list.hasAttribute('data-open')]).toEqual(['true', true]);
    button.click(); expect([button.getAttribute('aria-expanded'), list.hasAttribute('data-open')]).toEqual(['false', false]);
  });
});
