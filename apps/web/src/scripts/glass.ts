/**
 * 玻璃折射（Hyalite）。只给看得见、背后真有画面、又不会一直待在屏幕上的几块小面积玻璃用：
 * 首屏的两个按钮和服务器状态条。
 * 导航不用折射：它一直压在滚动的画面上，每一帧都要重算，换成同样颜色的磨砂看不出差别，滚起来轻得多。
 * 手机、触屏、降低透明度、提高对比度，以及不支持的浏览器，一律保留普通磨砂。
 */
import type { HyaliteOptions } from '../vendor/hyalite/hyalite';
import hyaliteUrl from '../vendor/hyalite/hyalite.js?url';

type HyaliteApi = { attach(el: Element, opts?: HyaliteOptions): void; detach(el: Element): void; supported(): boolean };
const api = (): HyaliteApi | undefined => (window as unknown as { Hyalite?: HyaliteApi }).Hyalite;

const BASE: HyaliteOptions = { shape: 'squircle', slope: 1.9, blur: 1.4, dispersion: 1.1, shade: .34, rim: 1.2, edge: .5, light: -140, smooth: 1, sat: 1, materialize: 420, settle: 160 };
export const LENSES: Readonly<Record<string, HyaliteOptions>> = {
  btn: { bevel: 18, thickness: 40 },
  /** 主按钮：染了色的厚玻璃，边缘弯得更明显，中间多磨一点，字才清楚 */ main: { bevel: 22, thickness: 58, blur: 3.5, rim: 1.7, edge: .8 },
  bar: { bevel: 30, thickness: 64 }
};

/**
 * 折射图画好以后要整张读回来。画布默认放在显卡上，读回来得排队：刚打开网页时显卡正忙，能把整页堵上一秒。
 * 生成的这一下（同步做完）先说明「会常读」，画布就留在内存里，不经过显卡。
 */
const inMemory = (work: () => void): void => {
  const canvas = HTMLCanvasElement.prototype, plain = canvas.getContext;
  canvas.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) { return plain.call(this, kind, { ...options, willReadFrequently: true }); } as typeof plain;
  try { work(); } finally { canvas.getContext = plain; }
};

/** 首页的模型也要用显卡，而且更要紧。等它就位（或者确定来不了）再生成折射图，不然两边排队，网页会停住一下；在那之前是同样颜色的磨砂 */
const afterOpening = (): Promise<void> => new Promise((resolve) => {
  const opening = document.querySelector<HTMLElement>('[data-opening]');
  if (!opening || !('run' in document.documentElement.dataset) || 'settled' in opening.dataset) { resolve(); return; }
  document.addEventListener('opening:settled', () => resolve(), { once: true });
  setTimeout(resolve, 5000);
});

export function initGlass(): void {
  const surfaces = [...document.querySelectorAll<HTMLElement>('[data-lens]')];
  if (!surfaces.length || !('IntersectionObserver' in window)) return;
  const gates = [matchMedia('(min-width: 861px)'), matchMedia('(hover: hover) and (pointer: fine)')];
  const blocks = [matchMedia('(prefers-reduced-transparency: reduce)'), matchMedia('(prefers-contrast: more)')];
  const open = (): boolean => gates.every((query) => query.matches) && !blocks.some((query) => query.matches);
  const wanted = new Set<HTMLElement>();
  const attached = new Set<HTMLElement>();
  let loading: Promise<void> | undefined;
  let scheduled = false;
  const load = (): Promise<void> => {
    if (api()) return Promise.resolve();
    loading ??= new Promise((resolve) => {
      const tag = document.createElement('script');
      tag.src = hyaliteUrl;
      tag.onload = () => resolve();
      tag.onerror = () => resolve(); // 取不到就保留磨砂
      document.head.append(tag);
    });
    return loading;
  };
  const release = (el: HTMLElement): void => { try { api()?.detach(el); } catch { /* 保留磨砂 */ } attached.delete(el); };
  const mount = async (): Promise<void> => {
    try {
      await afterOpening();
      if (!open() || !wanted.size) return;
      await load();
      const lib = api();
      if (!lib?.supported()) return;
      for (const el of wanted) {
        if (attached.has(el) || !open()) continue;
        try { inMemory(() => lib.attach(el, { ...BASE, ...LENSES[el.dataset.lens ?? ''] })); attached.add(el); } catch { release(el); }
        await new Promise((done) => { setTimeout(done, 0); }); // 一次只做一块，中间让别的事先走
      }
    } finally { scheduled = false; }
  };
  const sync = (): void => {
    if (!open()) { [...attached].forEach(release); return; }
    if (scheduled || ![...wanted].some((el) => !attached.has(el))) return;
    scheduled = true;
    if ('requestIdleCallback' in window) window.requestIdleCallback(() => { void mount(); }, { timeout: 800 });
    else setTimeout(() => { void mount(); }, 200);
  };
  const near = new IntersectionObserver((entries) => {
    entries.forEach((entry) => { const el = entry.target as HTMLElement; if (entry.isIntersecting) wanted.add(el); else wanted.delete(el); });
    sync();
  }, { rootMargin: '160px 0px' });
  surfaces.forEach((el) => near.observe(el));
  [...gates, ...blocks].forEach((query) => query.addEventListener?.('change', sync));
  sync();
}
initGlass();
