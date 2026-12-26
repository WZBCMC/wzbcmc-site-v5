import { initScrollReveals } from './scroll-reveal';

/**
 * 动效入口。首屏以上的入场全部写在 CSS 里，首页开场和沙盘各有自己的脚本，这里只管两件事：
 * 1. 首屏以下的区块滚动到视野里时轻轻浮现（scroll-reveal）；
 * 2. 带循环动画的装饰只在看得见时才转（.motion-running）。
 * 没有脚本或减少动态效果时，页面直接是最终样子。
 */
const preference = matchMedia('(prefers-reduced-motion: reduce)');
const loops = [...document.querySelectorAll<HTMLElement>('.line-scene,[data-loop]')];
const visible = new Set<Element>();

const sync = (): void => {
  loops.forEach((el) => el.classList.toggle('motion-running', visible.has(el) && !document.hidden && !preference.matches));
};

export function initMotion(): void {
  initScrollReveals();
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); });
    sync();
  });
  loops.forEach((el) => observer.observe(el));
}

initMotion();

if (preference.addEventListener) preference.addEventListener('change', sync);
else preference.addListener?.(sync);
document.addEventListener('visibilitychange', sync);
window.addEventListener('pageshow', sync);
