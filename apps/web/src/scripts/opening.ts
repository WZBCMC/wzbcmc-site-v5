/**
 * 首页开场。
 * 站在操场上看到的大楼，随着往下滑一格一格化成白膜；镜头往后退、往上升，整座校园在桌上一栋栋立起来；
 * 最后颜色从画面中心一格一格推出去，白膜染回原色。
 *
 * 画面只由「滚到哪里」决定：往上滑就原路退回去，颜色向中心收拢、褪回白膜，再还原成照片；停在哪里都是停稳的样子，没有开关，也不会卡住。
 * 两条轨道，由素材登记表（lib/sky.ts 的 camera）决定走哪一条：
 *   field  和白天同一机位的照片，现在四种天色都是。照片是网页里的普通图层，白膜画在它上面的透明画布里，机位完全一致，所以大楼原地不动，照片一格一格化开。
 *   free   其他地点拍的照片，留给以后换素材用。对不上位置就不硬凑：照片先沉进桌面的颜色，白膜浮出来，颜色再从中心柔和地铺开。
 *
 * 它只管最上面这一段，再往下归画册的游标尺（ruler.ts）；进度都从 scroll.ts 来，单位是页面上量到的真实像素。
 * 长版式由 <html data-run> 开启，在 <head> 里决定（lib/sky.ts 的 skyBoot）；减少动态效果时首屏和模型上下排开，不走这里。
 */
import { CENTRE, cameraFor, overview, type FrameBox, type View } from '../lib/campus';
import { heroCamera, heroCrop, lerp, mixCamera, type Box } from '../lib/camera';
import { mixLook, skyLooks, type Look } from '../lib/looks';
import { isSky, narrowScreen, skyMedia, type Sky } from '../lib/sky';
import type { Model, ModelOptions } from './model';
import { follow } from './scroll';
import type { Stage } from './stage';
import { cellFor, dyeAt, reachFrom } from './tint';

const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));
const ease = (t: number): number => t * t * (3 - 2 * t);

/** 每一步从滚过全程的几成开始、到几成结束。全程有多长写在 home.css 的 --run（约 1.65 屏）。化成白膜占了将近一半：滚轮一格只化开一小片，看得清是一格一格化的 */
export const beats = {
  /** 首屏的字和状态条离场：第一下滚轮就有反应 */ text: [0, .12], /** 上下压暗的渐变撤掉 */ scrim: [0, .19],
  /** 同机位：照片一格一格化成白膜 */ turn: [.02, .5], /** 剩下的天空淡掉 */ sky: [.32, .5], /** 镜头后退 */ fly: [.5, .89],
  /** 其他机位：照片沉进桌面的颜色 */ sink: [.02, .2], /** 白膜浮出来 */ rise: [.1, .3], /** 镜头后退 */ drift: [.14, .84],
  /** 楼宇立起来 */ grow: [.44, .87], /** 夜里的灯 */ lamps: [.55, .87], /** 颜色从中心推出去 */ dye: [.61, .98],
  /** 标题与入口 */ words: [.8, .93], /** 照片标记 */ marks: [.88, .97], /** 右下角的两个小按钮 */ tools: [.86, .96]
} as const;
export interface Moment { text: number; scrim: number; photo: number; model: number; turn: number; fly: number; grow: number; lamps: number; dye: number; words: number; marks: number; tools: number }
/** 滚过全程的 at（0 到 1）时，各层应该是什么样子。field：这张照片和模型是不是同一机位，切换天色时在 0 与 1 之间过渡 */
export function moment(at: number, field: number): Moment {
  const part = ([from, to]: readonly [number, number]): number => clamp((at - from) / (to - from));
  return {
    text: 1 - part(beats.text), scrim: 1 - part(beats.scrim),
    photo: 1 - lerp(ease(part(beats.sink)), part(beats.sky), field), model: lerp(ease(part(beats.rise)), 1, field),
    turn: lerp(1, part(beats.turn), field), fly: ease(lerp(part(beats.drift), part(beats.fly), field)),
    // 照片里看得见的楼一开始就是全高（.3），其余的随镜头后退一圈圈立起来
    grow: lerp(.3, 1, part(beats.grow)), lamps: part(beats.lamps), dye: part(beats.dye),
    words: ease(part(beats.words)), marks: part(beats.marks), tools: ease(part(beats.tools))
  };
}

/**
 * 点「走进方块温商」离场：从现在的样子 from 出发，t 从 0 到 1，走到校园页打开时的样子——整座白膜，没有颜色，也没有字。
 * 先化开，再后退；两段叠着走，不到一秒做完。
 */
export function departure(from: Moment, t: number): Moment {
  const part = (start: number, end: number): number => clamp((t - start) / (end - start)), out = (value: number, start: number, end: number): number => value * (1 - part(start, end)), up = (value: number, start: number, end: number): number => lerp(value, 1, part(start, end));
  return {
    text: out(from.text, 0, .24), scrim: out(from.scrim, 0, .4), words: out(from.words, 0, .24), marks: out(from.marks, 0, .2), tools: out(from.tools, 0, .2),
    turn: up(from.turn, 0, .52), photo: out(from.photo, .3, .62), model: up(from.model, 0, .3), dye: out(from.dye, 0, .5),
    fly: lerp(from.fly, 1, ease(part(.24, 1))), grow: up(from.grow, .22, .9), lamps: up(from.lamps, .3, .9)
  };
}

/** 不同机位时，镜头从低处斜着看过去开始 */
const LOW: View = { target: [210, -40, -420], az: -96, el: 13, zoom: 1.7 };
/** 引擎刚到时，从静态封面换成实时画面用多久 */
const ARRIVE = 420, CHANGE = 900, IDLE = 1200;
/** 模型就位以后，把离场时才用到的画法先走几帧（淡到 .998，看不出来）：显卡第一次遇到要现场编译，不能等人点了才编 */
const REHEARSE = 260;
/** 离场用多久 */
const LEAVE = 640;

/** 照片化成白膜、镜头退到校园页的位置；做完才兑现。模型还没就位时什么也不做，马上兑现 */
export let depart: () => Promise<void> = () => Promise.resolve();
/** 没走成，或者从校园页后退回来：还原成滚动位置该有的样子 */
export let stay: () => void = () => undefined;

export function initOpening(): void {
  const page = document.documentElement, root = document.querySelector<HTMLElement>('[data-opening]');
  if (!root || !('run' in page.dataset)) return;
  const find = <T extends HTMLElement>(name: string): T => root.querySelector<T>(`[data-${name}]`)!;
  const stage = find('stage'), sky = find('sky-stage'), scrim = find('scrim'), host = find('model'), mark = find('field'), beyond = find('next'), space = find('desk-frame'), desk = find('desk'), still = find('desk-still'), words = find('desk-words'), marks = find('desk-marks'), tools = find('desk-tools');
  // 首屏的字和按钮：边淡边往上走。两个按钮由外面那层带着走（lift），自己只管淡出（fade）——按钮本身有悬停上浮的过渡，每帧改它的位置会不停重新起步
  const leaving = [...root.querySelectorAll<HTMLElement>('[data-leave]')], slim = matchMedia(narrowScreen);

  let box: FrameBox = { left: 0, top: 0, width: 1, height: 1 }, next = box, photo: Box = { left: 0, top: 0, width: 1 }, crop: { left: number; width: number } = heroCrop.wide, start = 0, run = 1;
  const range = (): { from: number; size: number } => {
    const d = desk.getBoundingClientRect(), f = space.getBoundingClientRect(), css = getComputedStyle(mark);
    box = { left: f.left - d.left, top: f.top - d.top, width: f.width, height: f.height };
    next = { left: beyond.offsetLeft, top: beyond.offsetTop, width: beyond.offsetWidth || 1, height: beyond.offsetHeight || 1 };
    // 照片摆在哪里只看排版结果，不看屏幕上的样子：入场那 1.7 秒照片还在缩放，量屏幕会差出好几个像素
    photo = { left: parseFloat(css.left) || 0, top: parseFloat(css.top) || 0, width: parseFloat(css.width) || 1 };
    crop = slim.matches ? heroCrop.narrow : heroCrop.wide;
    start = root.getBoundingClientRect().top + scrollY; run = Math.max(1, root.offsetHeight - stage.offsetHeight);
    return { from: start, size: run };
  };

  const skyNow = (): Sky => (isSky(page.dataset.sky) ? page.dataset.sky : 'day');
  const match = (id: Sky): number => (skyMedia[id].camera === 'field' ? 1 : 0);
  let id = skyNow(), look: Look = skyLooks[id].clay, lit: Look = skyLooks[id].lit, from = look, litFrom = lit, fieldness = match(id), fieldFrom = fieldness, changed = -Infinity, arrived = -Infinity;
  let model: Model | null = null, view: Stage | undefined, wantsLamps = false, painted = false;
  /** 正在离场：从什么样子、什么时候开始的，做完叫谁 */
  let leave: { from: Moment; at: number; done: () => void } | undefined, last: Moment | undefined;

  // 样式没变就不写，省得浏览器白算一遍
  const written = new Map<HTMLElement, Record<string, string>>();
  const put = (el: HTMLElement, name: 'opacity' | 'visibility' | 'translate', value: string): void => {
    const known = written.get(el) ?? {};
    if (known[name] === value) return;
    written.set(el, { ...known, [name]: value });
    el.style[name] = value;
  };
  const show = (el: HTMLElement, value: number): void => { put(el, 'opacity', value.toFixed(3)); put(el, 'visibility', value < .004 ? 'hidden' : ''); };
  /** 看不见的时候也不能用键盘走到；焦点已经在里面就先不收 */
  const reach = (el: HTMLElement, on: boolean): void => { const off = !on && !el.contains(document.activeElement); if (el.inert !== off) el.inert = off; };
  const draw = (at: number, now: number): boolean => {
    const t = clamp((now - changed) / CHANGE), here = clamp(at), live = view ? ease(clamp((now - arrived) / ARRIVE)) : 0;
    look = mixLook(from, skyLooks[id].clay, ease(t)); lit = mixLook(litFrom, skyLooks[id].lit, ease(t)); fieldness = lerp(fieldFrom, match(id), ease(t));
    const rehearsing = !!view && !leave && here === 0 && live >= 1 && now - arrived < ARRIVE + REHEARSE;
    const gone = leave ? clamp((now - leave.at) / LEAVE) : 0, m = leave ? departure(leave.from, gone) : moment(here, fieldness);
    last = m;
    if (rehearsing) { m.text = m.scrim = .998; }
    root.toggleAttribute('data-moving', !!leave || here > .004 || rehearsing);
    leaving.forEach((el) => { if (el.dataset.leave !== 'lift') show(el, m.text); if (el.dataset.leave !== 'fade') put(el, 'translate', `0 ${((1 - m.text) * -28).toFixed(1)}px`); });
    show(scrim, m.scrim);
    const seen = sky.style.visibility !== 'hidden';
    show(sky, lerp(1 - ease(clamp((here - .1) / .3)), m.photo, live));
    if (seen === (sky.style.visibility === 'hidden')) sky.dispatchEvent(new Event('photo:seen')); // 照片收起或又露出来：雨和视频跟着停、跟着走（sky.ts）
    show(still, lerp(ease(clamp((here - .3) / .26)), 0, live));
    show(words, m.words); show(marks, m.marks); show(tools, m.tools);
    put(words, 'translate', `0 ${((1 - m.words) * 26).toFixed(1)}px`);
    reach(desk, m.words >= .5); reach(tools, m.tools >= .5);
    if (view) {
      const drawn = m.model > 0 && m.turn > 0;
      put(host, 'opacity', (m.model * live).toFixed(3)); put(host, 'visibility', drawn ? '' : 'hidden');
      if (drawn || painted) { // 刚藏起来时再画一张空的：画布在后台线程里，下次露面时不能还留着上一张
        painted = drawn;
        const same = heroCamera(photo, crop), begin = fieldness >= 1 ? same : fieldness <= 0 ? cameraFor(LOW, box) : mixCamera(cameraFor(LOW, box), same, fieldness), end = cameraFor(overview, leave ? next : box);
        const lamps = (one: Look): Look => ({ ...one, lamp: [one.lamp[0] * m.lamps, one.lamp[1] * m.lamps, one.lamp[2] * m.lamps] });
        view.paint({
          camera: mixCamera(begin, end, m.fly), look: lamps(look), lit: lamps(lit), grow: m.grow, height: 1, hot: 0, hotness: 0, path: 0, turn: m.turn,
          paint: dyeAt(m.dye, CENTRE[0], CENTRE[2], cellFor(end.scale), reachFrom(CENTRE[0], CENTRE[2]), fieldness < .5)
        });
      }
    }
    if (leave && gone >= 1) leave.done();
    return t < 1 || rehearsing || (!!view && live < 1) || (!!leave && gone < 1);
  };
  depart = () => new Promise((done) => {
    if (!view || !last || leave) { done(); return; }
    leave = { from: last, at: performance.now(), done };
    setTimeout(done, LEAVE + 400); // 页面切到后台时动画帧会停，别一直等
    follower.wake();
  });
  stay = () => { if (!leave) return; leave = undefined; follower.wake(); };
  const follower = follow(root, { range, draw, glide: true, seen: (visible) => { if (!visible) view?.rest(); } });
  // 给验收脚本看的：照片化完、镜头还没动的那一刻在全程的几成（拿白膜和照片比对位置）
  root.dataset.met = String(beats.turn[1]);

  // —— 引擎：等首屏安顿好再下载；已经开始往下滑就马上取。换页时放掉显存，后退回来再开一次 ——
  let asked = false, gone = false;
  const lampsOn = (): void => { view?.stale(); follower.wake(); };
  const close = (): void => { view?.close(); view = undefined; model?.dispose(); model = null; delete root.dataset.live; };
  const load = async (): Promise<void> => {
    if (asked) return;
    asked = true;
    try {
      const [{ openRemote }, { createStage }] = await Promise.all([import('./remote'), import('./stage')]);
      const options: ModelOptions = { seed: [318, -640, 250, 640], onLost: () => { close(); follower.wake(); } };
      // 平时在后台线程里画；浏览器不支持才在网页里画
      const made = await openRemote(host, options) ?? await (await import('./model')).openModel(host, options);
      if (!made) return;
      if (gone) { made.dispose(); return; }
      model = made; view = createStage(host, made);
      painted = true; // 先照画布的实际大小画一张空的：显卡把这么大的画面备好，真正动起来的第一帧不用等
      arrived = performance.now(); root.dataset.live = '';
      if (wantsLamps) void made.lamps().then(lampsOn, () => undefined);
      follower.wake();
    } catch (error) { console.info('首页模型改用静态图。', error); }
    finally { root.dataset.settled = ''; document.dispatchEvent(new Event('opening:settled')); } // 模型来了，或者确定来不了：玻璃的折射图排在它后面（glass.ts）
  };
  const lamps = (): void => { if (skyLooks[id].clay.lamp[0] > 0) { wantsLamps = true; void model?.lamps().then(lampsOn, () => undefined); } };

  document.addEventListener('sky:change', () => {
    const next = skyNow();
    if (next === id) return;
    from = look; litFrom = lit; fieldFrom = fieldness; id = next; changed = performance.now();
    lamps(); follower.wake();
  });
  addEventListener('scroll', () => void load(), { passive: true, once: true });
  addEventListener('pagehide', () => { gone = true; close(); });
  addEventListener('pageshow', (event) => { if (!event.persisted) return; gone = false; asked = false; void load(); follower.wake(); });
  // 键盘走到桌面上的链接时，把页面带到它露出来的位置
  desk.addEventListener('focusin', (event) => { if ((event.target as Element).matches(':focus-visible') && scrollY < start + run * beats.tools[1]) scrollTo({ top: start + run, behavior: 'instant' }); });
  root.dataset.js = '';
  lamps();
  // 省流量和 2G 那样慢的网络不自己去取模型，真往下滑了再取；滑之前是静态图
  const { connection: net } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
  if (net?.saveData === true || /2g/.test(net?.effectiveType ?? '')) return;
  const idle = (): void => { if ('requestIdleCallback' in window) requestIdleCallback(() => void load(), { timeout: IDLE }); else setTimeout(() => void load(), 300); };
  if (document.readyState === 'complete') idle(); else addEventListener('load', idle, { once: true });
}

if (typeof document !== 'undefined' && document.querySelector('[data-opening]')) initOpening();
