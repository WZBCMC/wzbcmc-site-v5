/**
 * 以方块为尺：画册封面和旁边那把游标尺。
 * 1. 指针停在屏幕中段，刻度随页面滚过去；读数是从尺子顶上量下来的方块数，一格刻度就是一个方块。
 * 2. 封面露头时，标题的几个字一块接一块落稳，照片边上的白刻度跟着滑下来对齐。
 *
 * 两样都从 scroll.ts 拿同一份进度，各管自己那一段：首页上，开场只到 2.15 屏，尺子从画册那页纸才开始量；
 * 校园页上，封面从露头到铺满算一屏，指针管到画册结束。只动位移、透明度和读数，不劫持滚轮，也不和别处抢。
 */
import { follow } from './scroll';

/** 刻度间距（像素），和 home.css、campus.css 里画的一致 */
const BLOCK = 9;
/** 指针停在屏幕多高的地方，和样式里的 top: 52svh 一致 */
const HAND = .52;
const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));
/** 落到位时轻轻过一点头，再贴住 */
const drop = (t: number): number => { const s = 1 - t; return 1 - s * s * s + .28 * t * s * s * 3; };
const topOf = (el: Element): number => el.getBoundingClientRect().top + scrollY;

/** 封面露出 at 屏时，第 i 个字落了多少（0 → 1） */
export const settled = (at: number, i: number): number => clamp((at - .1 - i * .055) / .24);

export function initRuler(): void {
  document.querySelectorAll<HTMLElement>('[data-ruler]').forEach((ruler) => {
    const value = ruler.querySelector<HTMLElement>('[data-ruler-value]');
    if (!value) return;
    // 只改字，不换节点：换一次节点，浏览器就要把整条导航的样式重新核对一遍
    const text = value.firstChild instanceof Text ? value.firstChild : value.appendChild(new Text('0'));
    let last = 0, blocks = 0;
    follow(ruler, {
      range: () => { last = Math.floor(ruler.offsetHeight / BLOCK); return { from: topOf(ruler) - innerHeight * HAND, size: BLOCK }; },
      draw(at) { const next = clamp(Math.round(at), 0, last); if (next !== blocks) text.data = String(blocks = next); }
    });
  });

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll<HTMLElement>('[data-cover]').forEach((cover) => {
    const letters = [...cover.querySelectorAll<HTMLElement>('[data-cover-letters] > i')], edge = cover.querySelector<HTMLElement>('[data-cover-edge]');
    let done = -1;
    follow(cover, {
      range: () => ({ from: topOf(cover) - innerHeight, size: innerHeight || 1 }),
      draw(at) {
        const now = clamp(at, 0, .62);
        if (now === done) return;
        done = now;
        letters.forEach((letter, i) => {
          const t = settled(now, i);
          letter.style.transform = t < 1 ? `translateY(${((drop(t) - 1) * .7).toFixed(3)}em)` : '';
          letter.style.opacity = t < 1 ? Math.min(1, t * 1.8).toFixed(3) : '';
        });
        const slide = drop(clamp((now - .06) / .5));
        if (edge) { edge.style.transform = slide < 1 ? `translateY(${((slide - 1) * 72).toFixed(1)}px)` : ''; edge.style.opacity = slide < 1 ? slide.toFixed(3) : ''; }
      }
    });
  });
}
initRuler();
