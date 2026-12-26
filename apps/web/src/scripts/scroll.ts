/**
 * 全站唯一的滚动进度。
 * 整页只有这里监听 scroll。要跟着滚动走的动画来这里登记：归我管的是哪一段、走到哪里该画成什么样。
 * 大家在同一个动画帧里依次画，看的是同一个滚动位置，谁也不会抢谁的。
 *
 * 滚轮一格一格跳，画面是滑过去的。滑法有两种：
 *   平时   一点点阻尼（约 30 毫秒），刻度、读数这类贴着页面走的东西几乎不落后；
 *   glide  像拖着一根不会回弹的弹簧：慢慢起步、慢慢停，一格约 240 毫秒走到九成。整幅画面都在变的首页开场用它。
 *          比单纯把阻尼拉长更顺：起步不猛，连着滚几格时相邻两帧的快慢也几乎一样。
 * 手指直接拖着页面走，两种都不加，画面贴着手。
 * 页面本身照常滚动，不劫持滚轮，也不装平滑滚动的库。
 * 看不见的那一段既不算也不画，动画帧也跟着停；一下子跳得很远（点锚点、按 End）就直接到位，不把中间放一遍。
 */
export interface Track {
  /** 从哪个滚动位置（像素）开始归它管，滚过多少像素算 1。版面变了会重新问 */
  range(): { readonly from: number; readonly size: number };
  /** 走到了 at：开始之前是负数，走过头会大于 1。还有别的动画没走完就返回 true，下一帧接着叫 */
  draw(at: number, now: number): boolean | void;
  /** 用弹簧的滑法，见文件开头 */
  readonly glide?: boolean;
  /** 滚进画面、滚出画面时通知一声，需要暂停别的东西时用 */
  seen?(visible: boolean): void;
}
export interface Follower { /** 内容变了，重画一帧 */ wake(): void; stop(): void }

/** 平时的阻尼（毫秒）；弹簧的快慢（每毫秒），越大越跟手 */
const DAMP = 30, SPRING = .016;
const touch = matchMedia('(hover: none), (pointer: coarse)');
/** 一次跳过这么多屏就不再滑过去 */
const LEAP = 1.6;
interface Entry { readonly el: Element; readonly track: Track; from: number; size: number; visible: boolean; awake: boolean; at: number; /** 画到了哪个滚动位置、正以多快的速度走（像素每毫秒） */ shown: number; speed: number }

const entries = new Set<Entry>();
let target = 0, frame = 0, last = 0, watch: IntersectionObserver | undefined, resize: ResizeObserver | undefined;

const now = (): number => performance.now();
const paint = (entry: Entry, y: number, time: number): void => {
  entry.at = (y - entry.from) / entry.size;
  entry.awake = false;
  if (entry.track.draw(entry.at, time) === true) entry.awake = true;
};
const settle = (entry: Entry): void => { entry.shown = target; entry.speed = 0; };
/** 往目标走一步。两种滑法都按经过的时间精确算，掉帧或高刷新率下走的路一样 */
const advance = (entry: Entry, step: number): void => {
  const gap = entry.shown - target;
  if (touch.matches || (Math.abs(gap) < .5 && Math.abs(entry.speed) < .02)) { settle(entry); return; }
  if (!entry.track.glide) { entry.shown = target + gap * Math.exp(-step / DAMP); return; }
  const push = (entry.speed + SPRING * gap) * step, left = Math.exp(-SPRING * step);
  entry.shown = target + (gap + push) * left; entry.speed = (entry.speed - SPRING * push) * left;
};
const tick = (time: number): void => {
  const step = Math.min(64, time - (last || time - 16));
  last = time;
  let busy = false;
  for (const entry of entries) {
    if (!entry.visible) { settle(entry); continue; }
    advance(entry, step);
    if (entry.awake || (entry.shown - entry.from) / entry.size !== entry.at) paint(entry, entry.shown, time);
    busy ||= entry.awake || entry.shown !== target;
  }
  frame = busy ? requestAnimationFrame(tick) : 0;
  if (!frame) last = 0;
};
const run = (): void => { if (!frame) frame = requestAnimationFrame(tick); };
const onScroll = (): void => {
  target = Math.max(0, scrollY);
  for (const entry of entries) {
    if (!entry.visible || Math.abs(target - entry.shown) > innerHeight * LEAP) settle(entry);
    if (entry.visible) run();
  }
};
const measure = (): void => {
  target = Math.max(0, scrollY);
  for (const entry of entries) { Object.assign(entry, entry.track.range()); entry.awake = true; if (entry.visible) run(); }
};
const onSight = (list: readonly IntersectionObserverEntry[]): void => {
  for (const { target: el, isIntersecting } of list) for (const entry of entries) {
    if (entry.el !== el || entry.visible === isIntersecting) continue;
    settle(entry); // 刚露面就从准确的位置开始，不从上次停下的地方追过来
    entry.visible = isIntersecting;
    entry.track.seen?.(isIntersecting);
    // 离开画面时停在准确的位置上，下次滚回来第一眼就是对的
    if (isIntersecting) { entry.awake = true; run(); } else paint(entry, target, now());
  }
};

/** 登记一段跟着滚动走的动画。el 看不见时整段停下 */
export function follow(el: Element, track: Track): Follower {
  if (!entries.size) {
    target = Math.max(0, scrollY);
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', measure);
    if (typeof IntersectionObserver === 'function') watch = new IntersectionObserver(onSight, { rootMargin: '4% 0px' });
    if (typeof ResizeObserver === 'function') { resize = new ResizeObserver(measure); resize.observe(document.body); }
  }
  const entry: Entry = { el, track, ...track.range(), visible: !watch, awake: false, at: NaN, shown: target, speed: 0 };
  entries.add(entry);
  paint(entry, target, now());
  watch?.observe(el);
  return {
    wake() { entry.awake = true; if (entry.visible) run(); },
    stop() {
      entries.delete(entry);
      watch?.unobserve(el);
      if (entries.size) return;
      removeEventListener('scroll', onScroll); removeEventListener('resize', measure);
      watch?.disconnect(); resize?.disconnect(); watch = resize = undefined;
      cancelAnimationFrame(frame); frame = 0; last = 0;
    }
  };
}
