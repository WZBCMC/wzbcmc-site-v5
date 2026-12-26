/**
 * 画面精度管理。
 * 画布的大小从头到尾只有一种：动起来、停下来、指着楼、换颜色，画的都是同一个清晰度。
 * 以前动的时候降一档、停稳再补清晰的那张，每换一次都要重新分配画布，看上去就是「一点就糊一下」，还会顿一下。
 *
 * 只有真的一直画不过来的机器才退到屏幕本来的像素数，再低就看得出糊了，所以到此为止。
 * 刚开始的几帧、偶尔的一次卡顿都不算数。后来连着一段时间都画得过来，停下来的时候再换回最清晰的，
 * 要是换回去又画不动，下次就多等一倍的时间再试，不来回跳。
 *
 * 画面和上一次一模一样就不画；滚出画面以后一帧都不画，显卡彻底歇着。
 * 画布多大只在它变化时量一次：画的时候再去读，浏览器得当场把样式重算一遍，滚动就不顺了。
 */
import type { Frame, Model, Size } from './model';

export interface Stage { paint(frame: Frame): void; /** 滚出画面：停住，也不换精度 */ rest(): void; /** 贴图换过了：镜头没动也要重画一张 */ stale(): void; /** 模型要拿走了 */ close(): void }

/** 停多久才算停稳。只有退过一档的机器用得到 */
const SETTLE = 260;
/** 普通屏幕多画一点边缘才细；再往上到两倍屏为止，更高眼睛看不出来，显卡却要多画一倍多 */
const FINE = 1.5, MOST = 2;
/** 一帧最多画这么多像素：再大的窗口也不超过它 */
const AREA = 4.4e6;
/** 间隔超过它就不是连着的动画，重新数 */
const APART = 120;
/** 连着动起来的头几帧不算：着色器、贴图第一次用到时本来就慢 */
const WARMING = 10;
/** 一帧平均超过 SLOW 毫秒算画不过来；低于 QUICK 才算画得过来 */
const SLOW = 27, QUICK = 20;

export function createStage(host: HTMLElement, model: Model): Stage {
  let pace = 16, last = -Infinity, run = 0, timer: ReturnType<typeof setTimeout> | undefined, shown: Frame | undefined;
  /** 退过一档没有；画得过来的帧攒了多少；攒够多少才换回去 */
  let eased = false, good = 0, need = 90;
  /** 画布上现在是哪一张、画得多细 */
  let known = '', drawn = 0;
  let size: Size = { width: host.clientWidth, height: host.clientHeight };
  const density = (): number => {
    const screen = devicePixelRatio || 1, cap = Math.sqrt(AREA / Math.max(1, size.width * size.height));
    return Math.max(.6, Math.min(eased ? Math.max(1, screen) : Math.max(FINE, screen), MOST, cap));
  };
  const put = (frame: Frame): void => { drawn = density(); model.draw(frame, size, drawn); };
  const rest = (): void => { clearTimeout(timer); timer = undefined; };
  /** 停稳了：攒够了就换回最清晰的，补画一张 */
  const settle = (): void => {
    timer = undefined;
    if (!eased || good < need || !shown) return;
    eased = false; good = 0; pace = 16; need *= 2;
    if (density() !== drawn) put(shown);
  };
  /** 看看显卡跟不跟得上。单独一帧再慢也按 48 毫秒算，不会被一次卡顿带偏 */
  const gauge = (gap: number): void => {
    if (gap > APART) { run = 0; pace = 16; return; }
    if (++run <= WARMING) return;
    pace += (Math.min(48, model.pace?.() || gap) - pace) * .06; // 在后台线程里画时，动画帧的间隔看不出显卡慢不慢，要问它
    if (!eased && pace > SLOW) { eased = true; good = 0; pace = 16; run = 0; }
    else if (eased) good = pace < QUICK ? good + 1 : 0;
  };
  const watch = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (width === size.width && height === size.height) return;
    size = { width, height };
    if (shown) put(shown);
  });
  watch.observe(host);
  return {
    paint(frame) {
      const key = JSON.stringify(frame);
      if (key === known) return;
      const now = performance.now();
      gauge(now - last);
      last = now; shown = frame; known = key;
      put(frame);
      if (!eased) return;
      clearTimeout(timer);
      timer = setTimeout(settle, SETTLE);
    },
    rest,
    stale() { known = ''; },
    close() { rest(); watch.disconnect(); shown = undefined; known = ''; }
  };
}
