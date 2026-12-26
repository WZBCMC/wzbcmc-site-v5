/**
 * 晴夜的一处动态：同一张夜景提亮的版本，只在指针附近那一圈显露，像打着手电走过去。
 * 只在晴夜、首屏可见、页面在前台时运行。指针离开画面，光圈回到屋顶的校名那里停住；停稳以后不再占用动画帧，减少动态效果时一直停在校名那里。
 */
import { narrowScreen } from '../lib/sky';

export function initNight(stage: HTMLElement): void {
  const glow = stage.querySelector<HTMLElement>('.night-glow'), picture = glow?.querySelector('img');
  if (!glow || !picture || !('IntersectionObserver' in window)) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const isNight = (): boolean => document.documentElement.dataset.sky === 'night';
  const lamp = (): [number, number] => (matchMedia(narrowScreen).matches ? [.5, .42] : [.69, .42]);
  let visible = false, frame = 0, last = 0, [x, y] = lamp(), aimX = x, aimY = y;
  /** 照片的位置只量一次，改窗口大小或重新露面时再量，不跟着指针一次次量。长版式里照片钉在屏幕上，平时跟着页面走，两种情况用各自的坐标 */
  const pinned = 'run' in document.documentElement.dataset;
  let box: { left: number; top: number; width: number; height: number } | null = null;
  const measure = (): NonNullable<typeof box> => { const { left, top, width, height } = picture.getBoundingClientRect(); return { left: left + (pinned ? 0 : scrollX), top: top + (pinned ? 0 : scrollY), width, height }; };
  const place = (): void => {
    glow.style.setProperty('--lx', `${(x * 100).toFixed(2)}%`);
    glow.style.setProperty('--ly', `${(y * 100).toFixed(2)}%`);
  };
  /** 往下滑，照片沉下去以后（opening.ts 会把它藏起来）就不用再算光圈了 */
  const shown = (): boolean => stage.style.visibility !== 'hidden';
  const running = (): boolean => isNight() && visible && shown() && !document.hidden && !reduced.matches;
  const tick = (now: number): void => {
    const pull = Math.min(.07 * Math.min((now - (last || now - 16.7)) / 16.7, 3), 1);
    last = now;
    x += (aimX - x) * pull; y += (aimY - y) * pull;
    const arrived = Math.abs(aimX - x) + Math.abs(aimY - y) < .0008;
    if (arrived) { x = aimX; y = aimY; last = 0; }
    place();
    frame = arrived || !running() ? 0 : requestAnimationFrame(tick);
  };
  const go = (toX: number, toY: number): void => { aimX = toX; aimY = toY; if (!frame && running()) frame = requestAnimationFrame(tick); };
  const sync = (): void => {
    cancelAnimationFrame(frame);
    frame = 0; last = 0; box = null;
    if (!isNight() || !visible || document.hidden) return;
    if (reduced.matches) { [x, y] = lamp(); place(); return; }
    place(); go(...lamp());
  };
  const stale = (): void => { box = null; };
  addEventListener('resize', stale);
  stage.parentElement?.addEventListener('animationend', stale); // 入场的缩放放完，位置才是最终的
  addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || !running()) return;
    box ??= measure(); // 同机位的照片比首屏大，光圈按照片自己的边算
    if (box.width) go(((pinned ? event.clientX : event.pageX) - box.left) / box.width, ((pinned ? event.clientY : event.pageY) - box.top) / box.height);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { if (running()) go(...lamp()); });
  document.addEventListener('sky:change', sync);
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener?.('change', sync);
  new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); sync(); }).observe(stage);
}
