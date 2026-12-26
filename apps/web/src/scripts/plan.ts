/**
 * 「05 总平面」的素模 ↔ 上色：上色时颜色从图中央往外扩散，约 0.6 秒铺满；褪色时原路往中央收拢，露出底下的素模。
 * 素模始终垫在底下，颜色那一面始终装在上面的圆洞里，所以两个方向是同一段动画正着放和倒着放，边走边反悔也只是掉头。
 * 圆形的柔边是一张固定不变的遮罩，只放大它外面那层；里面的图反方向缩回去，所以图自己纹丝不动。
 * 整个过程只有显卡在缩放两层图，没有逐帧重画。边上带一圈淡淡的亮光，两种颜色交接的地方不会发灰。
 * 素模从半路起慢慢放手：两张图的楼影都是半透明的，叠着会更黑，等铺满了再撤，影子会突然浅一下。
 * 没有脚本或减少动态效果时直接换（campus.css）。
 *
 * 两张大图、圆洞和光圈在滚到跟前之前就备好：取回、解码、交给显卡，之后一直留着，只是看不见。
 * 第一次点「上色」时不用现场解码、现场上传，不会卡一下。滚远了就撤掉，把显存还回去。
 * 夜里换成另外两张图（标签里的 data-night）：月色和窗灯已经画在图里（scripts/plan-night.mjs），不叠图层也不用滤镜。
 */
import { isSky } from '../lib/sky';

export const PLAN_TIME = 580;
/** 遮罩那一层从多小放到多大（倍数）。放到最大时，柔边要整个退到图外面 */
const FROM = .1, TO = 2.8;
const STEPS = 48;
/** 颜色铺到哪里，底下的素模开始淡掉 */
const LET_GO = .45;

/** 外层放大多少、里层就缩小多少，两边在同一时刻取样，乘起来始终是 1 */
export function planFrames(steps = STEPS): { hole: Keyframe[]; fill: Keyframe[] } {
  const hole: Keyframe[] = [], fill: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, scale = FROM + (TO - FROM) * t ** 1.5; // 起步轻一点，之后匀速往外化开
    hole.push({ offset: t, transform: `scale(${scale.toFixed(5)})` });
    fill.push({ offset: t, transform: `scale(${(1 / scale).toFixed(5)})` });
  }
  return { hole, fill };
}

export function initPlan(): void {
  const plan = document.querySelector<HTMLElement>('.plan'), view = plan?.querySelector<HTMLElement>('[data-plan-view]');
  const clay = view?.querySelector<HTMLImageElement>('.is-clay'), colour = view?.querySelector<HTMLImageElement>('.is-color'), choice = plan?.querySelector<HTMLInputElement>('#plan-color');
  const modes = [...(plan?.querySelectorAll<HTMLInputElement>('input[name="plan-mode"]') ?? [])];
  if (!plan || !view || !clay || !colour || !choice || typeof view.animate !== 'function') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // 洞（带柔边）里永远是上色的那一面；光圈跟着洞的边走
  const make = (name: string): HTMLElement => Object.assign(document.createElement('div'), { className: name });
  const hole = make('plan-hole'), fill = make('plan-fill'), ring = make('plan-ring');
  hole.append(fill);
  const frames = planFrames();
  hole.style.transform = `scale(${FROM})`; fill.style.transform = `scale(${1 / FROM})`; // 备着的时候和动画第一帧一样大，显卡里的那份才能直接用
  let showing = choice.checked, playing: { animations: Animation[]; to: boolean } | null = null;
  const mark = (on: boolean): void => { plan.dataset.plan = on ? 'color' : 'clay'; };
  mark(showing);

  const finish = (on: boolean): void => {
    const ended = playing?.animations;
    playing = null; showing = on;
    mark(on);
    delete view.dataset.moving; // 圆洞和光圈留着备用，只是看不见
    ended?.forEach((animation) => animation.cancel()); // 之后哪一面露出来由样式决定，不留着动画压住它
  };
  const watch = (animations: Animation[], to: boolean): void => {
    const run = { animations, to };
    playing = run;
    Promise.all(animations.map((animation) => animation.finished)).then(() => { if (playing === run) finish(run.to); }, () => undefined);
  };

  // —— 备图 ——
  // 圆洞里的那一张先空着，等快滚到了才给地址：不在页面里的图不认懒加载，一给地址就会马上下载整张大图
  const picture = document.createElement('img');
  picture.sizes = colour.sizes; picture.alt = colour.alt; picture.setAttribute('aria-hidden', 'true'); picture.width = colour.width; picture.height = colour.height; picture.decoding = 'async'; picture.dataset.night = colour.dataset.night ?? '';
  const images = [clay, colour, picture], day = [clay, colour, colour].map((image): readonly [string, string] => [image.getAttribute('src') ?? '', image.srcset]);
  const decoded = (image: HTMLImageElement): Promise<void> => { image.loading = 'eager'; return image.decode().catch(() => undefined); };
  const wear = (image: HTMLImageElement, i: number, sky: string | undefined): void => {
    const [src, srcset] = sky === 'night' && image.dataset.night ? image.dataset.night.split('|') as [string, string] : day[i]!;
    if ((image === picture && !ready) || image.getAttribute('src') === src) return;
    image.srcset = srcset; image.src = src;
  };
  const skyNow = (): string | undefined => { const { sky } = document.documentElement.dataset; return isSky(sky) ? sky : undefined; };
  let ready: Promise<unknown> | undefined;
  /** 备好并留在页面里 */
  const warm = (): Promise<unknown> => {
    if (ready) return ready;
    ready = Promise.resolve().then(() => { wear(picture, 2, skyNow()); return Promise.all(images.map(decoded)); }).then(() => { if (!ready) return; fill.replaceChildren(picture); view.append(hole, ring); view.dataset.warm = ''; });
    return ready;
  };
  const cool = (): void => { if (playing) return; ready = undefined; hole.remove(); ring.remove(); delete view.dataset.warm; };
  images.forEach((image, i) => wear(image, i, skyNow()));
  document.addEventListener('sky:change', () => {
    const sky = skyNow();
    if (!ready) { images.forEach((image, i) => wear(image, i, sky)); return; }
    // 正看着的时候换：先在旁边备好新的，再一起换上去，中间不会空一下
    const next = images.map((image, i) => { const copy = image.cloneNode() as HTMLImageElement; wear(copy, i, sky); return decoded(copy); });
    void Promise.all(next).then(() => { if (skyNow() === sky) images.forEach((image, i) => wear(image, i, sky)); });
  });
  if (typeof IntersectionObserver === 'function') new IntersectionObserver((list) => { if (list.at(-1)?.isIntersecting) void warm(); else cool(); }, { rootMargin: '120% 0px' }).observe(view);

  const start = async (on: boolean): Promise<void> => {
    await warm();
    if (choice.checked !== on || playing || on === showing) return;
    view.dataset.moving = '';
    mark(false); // 路上底下垫的都是素模
    const timing: KeyframeAnimationOptions = { duration: PLAN_TIME, easing: 'linear', fill: 'both' };
    const animations = [
      hole.animate(frames.hole, timing), fill.animate(frames.fill, timing),
      ring.animate(frames.hole.map((frame, i) => { const t = i / STEPS; return { ...frame, opacity: Math.sin(Math.PI * Math.min(1, t * 1.15)) * .75 }; }), timing),
      clay.animate([{ opacity: 1 }, { opacity: 1, offset: LET_GO, easing: 'ease-in-out' }, { opacity: 0 }], timing)
    ];
    if (!on) animations.forEach((animation) => { animation.currentTime = PLAN_TIME; animation.reverse(); }); // 褪色：同一段倒着放
    watch(animations, on);
  };
  modes.forEach((input) => input.addEventListener('change', () => {
    const on = choice.checked;
    if (reduced.matches) { finish(on); return; }
    if (!playing) { if (on !== showing) void start(on); return; }
    // 走到一半反悔：掉头；再反悔就再掉头
    const { animations } = playing;
    animations.forEach((animation) => animation.reverse());
    watch(animations, on);
  }));
}
initPlan();
