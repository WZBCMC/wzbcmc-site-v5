/**
 * 校园沙盘。
 * 点照片标记、点楼、点下方名称、带着 #spot-… 打开页面，都走同一个 pick()；
 * 镜头、压平、路线写在一份 Scene 里，由 fly() 从当前样子过渡到目标；哪里有颜色由 tint.ts 管。两边都能随时打断。
 * 楼都点得中：在八处地点里的，选中那一处；三食堂和罗山三栋单独成一处（campus.ts 的 singles）。选中的楼一直写着楼名。
 * 全景是整座校园的原色；选中一处时，周围褪回白膜，只留这一处有颜色。
 * 引擎（model.ts）单独下载；没到之前、或者浏览器跑不了时，页面显示静态封面，其余功能照常。
 */
import { namedBuildings } from '../lib/buildings';
import { buildings } from '../lib/massing';
import { hitBox, lerp, project, ray, turn, type Camera, type Vec3 } from '../lib/camera';
import { buildingsIn, cameraFor, overview, places, planView, targetAt, targets, viewOf, viewOfStop, walk, walked, type FrameBox, type View } from '../lib/campus';
import { fromSandbox } from '../lib/map/carry';
import { linkTo, viewPath, type MapView } from '../lib/map/link';
import { idOf } from '../lib/map/places';
import { mixLook, skyLooks } from '../lib/looks';
import { isSky } from '../lib/sky';
import { GROUND, makeRoom, roofOf, type Box, type Shift } from '../lib/tags';
import type { Model } from './model';
import { onStage, unseen } from './prerender';
import type { Stage } from './stage';
import { cellFor, createTint, reachFrom, type Paint } from './tint';

const PREFIX = '#spot-';
/** 照片迟迟没解码好就不等了，先换文字和位置 */
const PATIENCE = 500;

export interface Scene { readonly target: Vec3; readonly az: number; readonly el: number; readonly zoom: number; /** 1 = 立体，0 = 压平 */ readonly height: number; /** 游览路线走到多长 */ readonly path: number }

const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));
const ease = (t: number): number => t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;

/** 从一个样子过渡到另一个。镜头走完全程；压平在镜头抬起来以后才开始，立起来则走在前面。 */
export function between(from: Scene, to: Scene, t: number): Scene {
  if (t >= 1) return to;
  const move = ease(t), fold = to.height < from.height ? ease(clamp((t - .3) / .7)) : ease(clamp(t / .75));
  // 去远处时先拉开一点，再推近，看得清是从哪里飞到哪里
  const far = Math.hypot(to.target[0] - from.target[0], to.target[2] - from.target[2]), dip = 1 - Math.min(.3, far / 1400) * Math.sin(Math.PI * move) * (from.zoom > 1.2 && to.zoom > 1.2 ? 1 : 0);
  return {
    target: [lerp(from.target[0], to.target[0], move), lerp(from.target[1], to.target[1], move), lerp(from.target[2], to.target[2], move)],
    az: lerp(from.az, turn(from.az, to.az), move), el: lerp(from.el, to.el, move), zoom: from.zoom * (to.zoom / from.zoom) ** move * dip,
    height: lerp(from.height, to.height, fold), path: lerp(from.path, to.path, move)
  };
}

/** 从平面图回到立体：中途没换地方，就接着看压平之前的那个角度 */
export const resume = (aim: Scene, kept: Scene | undefined): Scene => kept ? { ...aim, target: kept.target, az: kept.az, el: kept.el, zoom: kept.zoom } : aim;

/** 指着哪栋楼、哪处地点。登记成 hidden 的楼照样挡住后面的，但指上去什么都不是 */
export function pointAt(camera: Camera, x: number, y: number): { building: number; place?: string | undefined } {
  const line = ray(camera, x, y);
  let best = Infinity, building = 0;
  for (const { no, box, height } of buildings) {
    const at = hitBox(line, [box[0], GROUND, box[2]], [box[1], GROUND + height, box[3]]);
    if (at < best) { best = at; building = no; }
  }
  if (building) { const { box, hidden } = buildings.find((item) => item.no === building)!; return hidden ? { building: 0 } : { building, place: targetAt((box[0] + box[1]) / 2, (box[2] + box[3]) / 2) }; }
  const t = (GROUND - line.from[1]) / line.to[1];
  return { building: 0, place: t > 0 ? targetAt(line.from[0] + line.to[0] * t, line.from[2] + line.to[2] * t) : undefined };
}


const WINDS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'] as const;
/** 镜头朝哪边看；沙盘的方位角记的是镜头在哪一侧，正好相反 */
export const facing = (az: number): { degrees: number; name: string } => {
  const degrees = ((-az % 360) + 360) % 360;
  return { degrees, name: WINDS[Math.round(degrees / 45) % 8]! };
};

const ready = (image: HTMLImageElement | null | undefined): Promise<unknown> => {
  if (!image || typeof image.decode !== 'function') return Promise.resolve();
  image.loading = 'eager';
  return Promise.race([image.decode().catch(() => undefined), new Promise((resolve) => { setTimeout(resolve, PATIENCE); })]);
};

export function initSandbox(): void {
  const root = document.querySelector<HTMLElement>('[data-sandbox]');
  if (!root) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pickOne = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const cards = [...root.querySelectorAll<HTMLElement>('[data-spot]')];
  const ids = cards.map((card) => card.dataset.spot ?? '').filter((id) => targets.some((target) => target.id === id) || !walk.some((stop) => stop.id === id));
  const marks = [...root.querySelectorAll<HTMLElement>('[data-for]')], labels = [...root.querySelectorAll<HTMLElement>('[data-tag]')];
  const strip = pickOne<HTMLElement>('[data-strip]'), walkStrip = pickOne<HTMLElement>('[data-walk-strip]');
  const tabs = [...(strip?.querySelectorAll<HTMLAnchorElement>('[data-pick]') ?? [])], stops = [...(walkStrip?.querySelectorAll<HTMLButtonElement>('[data-stop]') ?? [])];
  const views = [...root.querySelectorAll<HTMLInputElement>('input[name="sandbox-view"]')];
  let shown = cards.find((card) => 'on' in card.dataset)?.dataset.spot ?? '', wanted = '', step = -1;
  /** 镜头是贴着某一处，还是在看全景 */
  let close = false;

  const fromHash = (): string | undefined => {
    const id = location.hash.startsWith(PREFIX) ? location.hash.slice(PREFIX.length) : '';
    return ids.includes(id) ? id : undefined;
  };
  const flat = (): boolean => root.dataset.view === '2d';
  const centre = (bar: HTMLElement | null, tab: HTMLElement | undefined, smooth: boolean): void => {
    if (!bar || !tab || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2, behavior: smooth && !reduced.matches ? 'smooth' : 'instant' });
  };
  /** 换卡片与各处的选中状态 */
  const card = async (id: string, place: string): Promise<void> => {
    wanted = id;
    const next = cards.find((item) => item.dataset.spot === id);
    marks.forEach((mark) => mark.toggleAttribute('data-on', mark.dataset.for === place));
    tabs.forEach((tab) => { if (tab.dataset.pick === place) tab.setAttribute('aria-current', 'true'); else tab.removeAttribute('aria-current'); });
    if (shown && shown !== id) await ready(next?.querySelector('img'));
    if (wanted !== id || !next) return; // 等照片的时候又点了别处，就只认最后一次
    if (shown !== id) next.dataset.fresh = '';
    cards.forEach((item) => { item.toggleAttribute('data-on', item === next); if (item !== next) delete item.dataset.fresh; });
    shown = id;
  };

  // —— 目标样子 ——
  const here = (): (typeof targets)[number] => targets.find((item) => item.id === (step >= 0 ? walk[step]!.place : wanted)) ?? targets[0]!;
  const goal = (): Scene => {
    const place = here(), view: View = step >= 0 ? viewOfStop(walk[step]!) : close ? viewOf(place) : overview, path = step >= 0 ? Math.max(6, walked(walk[step]!.at)) : 0;
    if (!flat()) return { target: view.target, az: view.az, el: view.el, zoom: view.zoom, height: 1, path };
    return { target: close || step >= 0 ? view.target : planView.target, az: 0, el: 90, zoom: close || step >= 0 ? Math.min(view.zoom, 2.4) * .9 : 1, height: 0, path };
  };
  let now: Scene = goal(), from = now, to = now, began = 0, span = 0, frame = 0, awake = true;
  let render: ((scene: Scene, paint: Paint) => boolean) | undefined;
  /** 整座校园一格一格染色时，方格多大由画框决定（mount 里量） */
  let cell = 16;
  const tint = createTint(targets.length);
  const tick = (time: number): void => {
    const t = span ? clamp((time - began) / span) : 1;
    now = between(from, to, t);
    const busy = tint.step(time), moving = render?.(now, tint.read());
    frame = awake && (t < 1 || busy || moving) ? requestAnimationFrame(tick) : 0;
  };
  const run = (): void => {
    if (reduced.matches || !render) tint.settle();
    if (!render) { now = to; return; }
    if (awake && unseen()) { tick(performance.now()); return; } // 后台打开着时没有动画帧，直接画好
    if (awake && !frame) frame = requestAnimationFrame(tick);
  };
  const fly = (next: Scene, duration = 950): void => { from = now; to = next; began = performance.now(); span = reduced.matches ? 0 : duration; run(); };
  /** 直接改成某个样子（拖动时用） */
  const set = (next: Scene): void => { now = from = to = next; span = 0; run(); };
  /** 让颜色跟上现在的选择：贴近某一处就只留那一处，全景就从画面中心往外染满 */
  const dye = (): void => {
    if (close || step >= 0) tint.only(targets.indexOf(here()));
    else tint.spread(now.target[0], now.target[2], cell, reachFrom(now.target[0], now.target[2]));
  };

  /** 选中的楼一直写着楼名：点了哪栋就写哪栋，从标记、名称条选的写那一处的每一栋 */
  const name = (chosen: readonly number[]): void => labels.forEach((label) => label.toggleAttribute('data-on', chosen.includes(Number(label.dataset.tag))));
  const pick = (id: string, smooth = true, building = 0): void => {
    if (!ids.includes(id)) return;
    leave();
    close = true;
    centre(strip, tabs.find((tab) => tab.dataset.pick === id), smooth);
    void card(id, id);
    name(building ? [building] : buildingsIn(id));
    dye();
    if (!smooth) tint.settle();
    fly(goal(), smooth ? 950 : 0);
  };
  const all = (): void => { close = false; name([]); dye(); fly(goal()); };

  // —— 沿水渠走一趟 ——
  const stopAt = (index: number): Promise<void> => {
    if (index >= walk.length) { const home = root.dataset.default ?? ''; leave(); const done = card(home, home); all(); return done; }
    const first = step < 0, stop = walk[Math.max(0, index)]!;
    step = Math.max(0, index);
    root.dataset.walk = ''; name([]);
    if (strip) strip.hidden = true;
    if (walkStrip) walkStrip.hidden = false;
    stops.forEach((button, i) => { if (i === step) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current'); button.toggleAttribute('data-past', i < step); });
    centre(walkStrip, stops[step], !first);
    const done = card(stop.id, stop.place);
    dye();
    fly(goal(), first ? 1200 : 1100);
    return done;
  };
  function leave(): void {
    if (step < 0) return;
    step = -1;
    delete root!.dataset.walk;
    if (strip) strip.hidden = false;
    if (walkStrip) walkStrip.hidden = true;
  }

  // —— 各处入口 ——
  const start = fromHash();
  wanted = start ?? (shown || root.dataset.default || ids[0] || '');
  root.dataset.js = '';
  if (start) { close = true; name(buildingsIn(start)); void card(start, start); centre(strip, tabs.find((tab) => tab.dataset.pick === start), false); }
  else { void card(wanted, wanted); }
  now = from = to = goal();
  if (close) dye(); else tint.fade(1);
  tint.settle();

  document.querySelectorAll<HTMLAnchorElement>('[data-pick]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const id = link.dataset.pick ?? '';
      history.replaceState(null, '', PREFIX + id);
      pick(id);
      if (!root.contains(link)) root.scrollIntoView({ behavior: reduced.matches ? 'instant' : 'smooth', block: 'start' });
    });
  });
  pickOne('[data-overview]')?.addEventListener('click', () => { leave(); all(); });
  const begin = pickOne<HTMLElement>('[data-walk-start]');
  begin?.addEventListener('click', () => { void stopAt(0); stops[0]?.focus({ preventScroll: true }); });
  pickOne('[data-walk-end]')?.addEventListener('click', () => { void stopAt(walk.length); begin?.focus({ preventScroll: true }); });
  stops.forEach((button, index) => button.addEventListener('click', () => { void stopAt(index); }));
  root.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((button) => button.addEventListener('click', async () => {
    const move = button.dataset.step ?? '1', held = document.activeElement === button;
    await stopAt(step + Number(move));
    // 按过的按钮跟着旧卡片收起了，把焦点接到新卡片上，键盘才能连着按；等照片时人已经去了别处就不抢
    if (!held || (document.activeElement !== button && document.activeElement !== document.body)) return;
    const next = cards.find((item) => 'on' in item.dataset), same = next?.querySelector<HTMLElement>(`[data-step="${move}"]:not([disabled])`) ?? next?.querySelector<HTMLElement>('[data-step]:not([disabled])');
    (step < 0 ? begin : same)?.focus({ preventScroll: true });
  }));
  for (const bar of [strip, walkStrip]) bar?.addEventListener('keydown', (event) => {
    const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0, items: HTMLElement[] = bar === strip ? tabs : stops;
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (!move || at < 0) return;
    event.preventDefault();
    const next = items[(at + move + items.length) % items.length];
    next?.focus({ preventScroll: true });
    next?.click();
  });
  addEventListener('hashchange', () => {
    const id = fromHash();
    if (id) { if (!close || step >= 0 || wanted !== id) pick(id); } // 已经选着这一处就不重来，点中的是哪栋楼也还记着
    else if (location.hash === '#route') void stopAt(0);
    else if (location.hash.startsWith(PREFIX)) { leave(); all(); } // 认不得的旧链接：回到全景，不报错
  });
  let kept: { where: string; scene: Scene } | undefined;
  views.forEach((input) => input.addEventListener('change', () => {
    const next = views.find((item) => item.checked)?.value ?? '3d', where = `${step} ${close} ${wanted}`;
    if (next === '2d' && !flat()) kept = { where, scene: to };
    root.dataset.view = next;
    fly(next === '3d' ? resume(goal(), kept?.where === where ? kept.scene : undefined) : goal(), 1150);
  }));
  root.dataset.view = views.find((input) => input.checked)?.value ?? '3d'; // 浏览器后退时会恢复上次的选择
  // 「全屏地图」打开时停在沙盘正看着的地方：选中的楼、走到的那一站，自己转过的方向也带过去
  root.querySelectorAll<HTMLAnchorElement>('[data-full]').forEach((link) => {
    if (!link.getAttribute('href')?.startsWith(viewPath('2d').slice(0, -3))) return; // 没有随包提供地图：还是指向说明
    const aim = (): void => {
      const to = link.dataset.full as MapView, named = labels.filter((label) => 'on' in label.dataset);
      link.href = linkTo(to, fromSandbox(now, goal(), step >= 0 ? { stop: step } : close ? { spot: named.length === 1 ? idOf(Number(named[0]!.dataset.tag)) : wanted } : {}, to));
    };
    for (const type of ['pointerenter', 'pointerdown', 'focus', 'click']) link.addEventListener(type, aim);
  });
  root.addEventListener('marks:change', run); // 右下角的地标开关（marks.ts）
  if (location.hash === '#route') void stopAt(0);

  void mount(root, {
    scene: () => now, goal, set, fly, pick, flat, far: () => !close && step < 0, reduced: () => reduced.matches,
    listen(paint, size) { render = paint; if (size) cell = size; if (paint) run(); },
    wake() { run(); },
    pause(off) { awake = !off; if (off) { cancelAnimationFrame(frame); frame = 0; } else run(); },
    // 打开页面先是白膜，和静态封面一样；第一次看见时再从中心染满
    pale() { if (reduced.matches || close || step >= 0 || flat()) return; tint.fade(0); tint.settle(); },
    bloom() { if (!close && step < 0) { dye(); run(); } }
  });
}

interface Desk {
  scene(): Scene; goal(): Scene; set(scene: Scene): void; fly(scene: Scene, duration?: number): void; pick(id: string, smooth?: boolean, building?: number): void; flat(): boolean; far(): boolean; reduced(): boolean;
  /** 接上画面；paint 返回 true 表示还没停稳，下一帧接着叫。cell 是一格一格染色时方格的边长 */
  listen(paint: ((scene: Scene, tint: Paint) => boolean) | undefined, cell?: number): void;
  wake(): void; pause(off: boolean): void; pale(): void; bloom(): void;
}

/** 换页的淡入和这一页自己的入场都放完了没有。都在静态封面前面动，这时候让显卡去建模型，动画就会停住 */
async function entered(root: HTMLElement): Promise<void> {
  if (document.readyState !== 'complete') await new Promise((done) => { addEventListener('load', done, { once: true }); });
  const moving = typeof root.getAnimations === 'function' ? root.getAnimations({ subtree: true }).filter((one) => one.effect?.getComputedTiming().endTime !== Infinity) : [];
  await Promise.race([Promise.allSettled(moving.map((one) => one.finished)), new Promise((done) => { setTimeout(done, 1500); })]);
}

/** 接上实时引擎：取景、标记跟随、拖动、指着高亮。换页时放掉显存，后退回来再开一次 */
async function mount(root: HTMLElement, desk: Desk): Promise<void> {
  const host = root.querySelector<HTMLElement>('[data-canvas]'), space = root.querySelector<HTMLElement>('[data-frame]'), layer = root.querySelector<HTMLElement>('[data-marks]');
  if (!host || !space || !layer || typeof ResizeObserver !== 'function') return;
  const nook = root.querySelector<HTMLElement>('[data-mark-tools]');
  let model: Model | null = null, stage: Stage | undefined, gone = false;
  /** 右下角的地标开关等模型显出来再露面；没有实时画面时马上就给 */
  const offer = (after: number): void => { setTimeout(() => { if (nook) nook.inert = false; root.dataset.tools = ''; }, desk.reduced() ? 0 : after); };
  const close = (): void => { desk.listen(undefined); stage?.close(); stage = undefined; model?.dispose(); model = null; delete root.dataset.live; };
  const open = async (): Promise<boolean> => {
    try {
      const [{ openModel }, { createStage }, parts] = await Promise.all([import('./model'), import('./stage'), unseen() ? undefined : import('./remote').then(({ fetchParts }) => fetchParts(host.dataset.version ?? ''))]); // 后台打开着的页面里，线程要等露面才开工；反正没人在看，就在页面里做
      if (!unseen()) await entered(root); // 在后台提前打开的页面没有人在看，不用等
      if (gone) return false;
      const made = await openModel(host, { onLost: close, parts });
      if (made && gone) made.dispose();
      if (!made || gone) return false;
      model = made; stage = createStage(host, made);
      return true;
    } catch (error) { console.info('沙盘改用静态图。', error); return false; }
  };
  addEventListener('pagehide', () => { gone = true; close(); });
  addEventListener('pageshow', (event) => { if (!event.persisted) return; gone = false; void open().then((ok) => { if (ok) show(); }); });

  // —— 取景 ——
  // under：画框顶上被按钮占去多高。立体图四角是空的，不用让；平面图撑满画框，要整个让开
  let box: FrameBox = { left: 0, top: 0, width: 1, height: 1 }, shift = { x: 0, y: 0 }, under = 0, bar: Box | undefined, corner: Box | undefined, head = 62, camera: Camera | undefined;
  const measure = (): void => {
    const c = host.getBoundingClientRect(), f = space.getBoundingClientRect(), m = layer.getBoundingClientRect();
    box = { left: f.left - c.left, top: f.top - c.top, width: f.width, height: f.height };
    shift = { x: m.left - c.left, y: m.top - c.top };
    const tools = root.querySelector('.sand-tools')?.getBoundingClientRect();
    under = tools ? Math.max(0, tools.bottom + 8 - f.top) : 0;
    const around = (r: DOMRect | undefined): Box | undefined => (r?.width ? { x: (r.left + r.right) / 2 - m.left, y: (r.top + r.bottom) / 2 - m.top, w: r.width, h: r.height } : undefined);
    bar = around(tools); corner = around(nook?.getBoundingClientRect());
    head = layer.querySelector<HTMLElement>('[data-for] a')?.offsetHeight ?? head;
    for (const tag of tags) { const label = tag.el.firstElementChild as HTMLElement | null; tag.w = label?.offsetWidth ?? 0; tag.h = label?.offsetHeight ?? 0; }
  };
  const pins = [...layer.querySelectorAll<HTMLElement>('[data-for]')].map((el) => ({ el, at: places.find((place) => place.id === el.dataset.for)?.at }));
  const tags = [...layer.querySelectorAll<HTMLElement>('[data-tag]')].map((el) => { const item = namedBuildings.find(({ no }) => no === Number(el.dataset.tag)); return { el, no: item?.no ?? 0, at: item && roofOf(item), w: 0, h: 0, dx: 0, dy: 0, seen: false, to: undefined as Shift | undefined }; });
  const tape = root.querySelector<HTMLElement>('[data-tape]');
  let hot = 0, glow = 0, lastTags = 0;

  interface Spot { x: number; y: number; out: boolean }
  /** 某一点现在画在哪里。room、half：标记往上占多高、往两边占多宽；顶出画框、或者会盖住顶上和右下角的按钮，就先收起来 */
  const spot = (el: HTMLElement, at: Vec3, scene: Scene, room: number, half: number): Spot => {
    const flatAt: Vec3 = [at[0], GROUND + (at[1] - GROUND) * Math.max(.03, scene.height), at[2]], p = project(camera!, flatAt), x = p.x - shift.x, y = p.y - shift.y;
    const beside = (one: Box | undefined): boolean => !!one && Math.abs(x - one.x) < one.w / 2 + half;
    const behind = (beside(bar) && y - room < bar!.y + bar!.h / 2 + 2) || (beside(corner) && y > corner!.y - corner!.h / 2 - 2), out = behind || x < -6 || y - room < -10 || x > box.width + 6 || y > box.height + 10;
    el.style.zIndex = String(Math.round(2000 - p.w * 1000));
    el.toggleAttribute('data-out', out);
    return { x, y, out };
  };
  const move = (el: HTMLElement, x: number, y: number): void => { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; };
  /** 摆好照片标记和楼名（选中的、正指着的）；楼名还在互相让开就返回 true */
  const place = (scene: Scene): boolean => {
    const fixed: Box[] = [bar, corner].filter((one) => !!one), time = performance.now(), named = tags.some(({ el }) => 'on' in el.dataset || 'hot' in el.dataset), bare = 'noPins' in root.dataset;
    for (const { el, at } of pins) {
      if (!at) continue;
      const { x, y, out } = spot(el, at, scene, head, head / 2);
      move(el, x, y);
      if (named && !out && !bare) fixed.push({ x, y: y - head / 2, w: head * .86, h: head });
    }
    const shown = tags.flatMap((tag) => (tag.at ? [{ tag, ...spot(tag.el, tag.at, scene, tag.h / 2, tag.w / 2) }] : [])), open = shown.filter(({ tag: { el }, out }) => !out && ('on' in el.dataset || 'hot' in el.dataset));
    const away = makeRoom(open.map(({ tag, x, y }) => ({ x, y, w: tag.w, h: tag.h })), fixed, [4 - shift.x, host.clientWidth - shift.x - 4], open.map(({ tag }) => tag.to));
    const glide = desk.reduced() ? 1 : 1 - Math.exp(-Math.min(64, time - lastTags) / 90);
    let busy = false;
    for (const item of shown) {
      // 刚写出来的直接到位，之后慢慢跟上，转动时名字不会一跳一跳
      const { tag } = item, step = tag.seen ? glide : 1, [toX, toY] = (tag.to = away[open.indexOf(item)]) ?? [0, 0];
      tag.seen = open.includes(item);
      tag.dx += (toX - tag.dx) * step; tag.dy += (toY - tag.dy) * step;
      if (Math.abs(toX - tag.dx) + Math.abs(toY - tag.dy) > .4) busy = true; else { tag.dx = toX; tag.dy = toY; }
      move(tag.el, item.x + tag.dx, item.y + tag.dy);
    }
    lastTags = time;
    return busy;
  };
  // —— 光线跟着天色走，和首页一样；晴夜、傍晚、雨天亮着窗灯 ——
  const skyNow = (): (typeof skyLooks)[keyof typeof skyLooks] => { const id = document.documentElement.dataset.sky; return skyLooks[isSky(id) ? id : 'day']; };
  let look = skyNow().clay, lit = skyNow().lit, lookFrom = look, litFrom = lit, lookAim = look, litAim = lit, changed = -Infinity;
  const lamps = (): void => { if (lookAim.lamp[0] > 0) void model?.lamps().then(() => { stage?.stale(); desk.wake(); }, () => undefined); };
  document.addEventListener('sky:change', (event) => {
    const { clay, lit: next } = skyNow();
    if (clay === lookAim) return;
    lookFrom = look; litFrom = lit; lookAim = clay; litAim = next; changed = desk.reduced() || (event as CustomEvent<{ now?: boolean } | null>).detail?.now ? -Infinity : performance.now();
    lamps(); desk.wake();
  });
  const paint = (scene: Scene, tint: Paint): boolean => {
    const t = clamp((performance.now() - changed) / 900);
    look = mixLook(lookFrom, lookAim, ease(t)); lit = mixLook(litFrom, litAim, ease(t));
    const roomy = under * (1 - scene.height);
    camera = cameraFor(scene, { ...box, top: box.top + roomy, height: box.height - roomy });
    // 选中的那栋已经有自己的颜色，鼠标停在上面也不再罩一层紫
    const chosen = tags.some(({ el, no }) => no === hot && 'on' in el.dataset);
    stage?.paint({ camera, look, lit, paint: tint, grow: 1, height: scene.height, hot, hotness: chosen ? 0 : glow, path: scene.path });
    const busy = place(scene) || t < 1;
    if (tape) {
      const { degrees, name } = facing(camera.az);
      tape.style.setProperty('--turn', degrees.toFixed(1));
      tape.setAttribute('aria-valuenow', String(Math.round(degrees))); tape.setAttribute('aria-valuetext', `朝${name}看`);
    }
    return busy;
  };
  const show = (): void => { measure(); desk.listen(paint, cellFor(cameraFor(overview, box).scale)); root.dataset.live = ''; lamps(); };
  if (unseen()) { // 露面的第一帧就要齐全：照片先取好、当场解码，模型不再淡入；标记重新量一次位置，画布补画一张，字和卡片在模型周围淡进来
    root.dataset.ready = '';
    root.querySelectorAll<HTMLImageElement>('.spot[data-on] img, .pins img').forEach((image) => { image.loading = 'eager'; image.decoding = 'sync'; });
    void onStage().then(() => { root.dataset.seen = ''; if (stage) measure(); stage?.stale(); desk.wake(); });
  }
  if (!await open()) { offer(0); return; }
  desk.pale();
  show(); offer(620);
  new ResizeObserver(() => { measure(); desk.wake(); }).observe(root);
  // 滚出画面就停，滚回来接着画
  if (typeof IntersectionObserver === 'function') new IntersectionObserver((list) => { const off = !list.at(-1)?.isIntersecting; desk.pause(off); if (off) stage?.rest(); }, { rootMargin: '4% 0px' }).observe(host);

  // —— 拖着转（平面图里是平移），双指或 Ctrl + 滚轮缩放 ——
  const pointers = new Map<number, { x: number; y: number }>();
  let grab: { scene: Scene; x: number; y: number; moved: boolean; gap: number } | undefined, speed = 0, lastX = 0, lastTime = 0;
  const local = (event: PointerEvent | MouseEvent): { x: number; y: number } => { const r = host.getBoundingClientRect(); return { x: event.clientX - r.left, y: event.clientY - r.top }; };
  const spread = (): number => { const [a, b] = [...pointers.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  const regrab = (): void => { const p = [...pointers.values()][0]; grab = p ? { scene: desk.scene(), x: p.x, y: p.y, moved: grab?.moved ?? false, gap: spread() } : undefined; };
  host.addEventListener('pointerdown', (event) => {
    if (event.button > 0) return;
    pointers.set(event.pointerId, local(event));
    host.setPointerCapture?.(event.pointerId);
    if (pointers.size === 1) grab = undefined;
    regrab(); speed = 0; lastX = event.clientX; lastTime = event.timeStamp;
  });
  host.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) { if (event.pointerType === 'mouse') point(local(event)); return; }
    pointers.set(event.pointerId, local(event));
    const first = [...pointers.values()][0];
    if (!grab || !first || !camera) return;
    const dx = first.x - grab.x, dy = first.y - grab.y;
    if (!grab.moved && pointers.size === 1 && Math.hypot(dx, dy) < 6) return;
    grab.moved = true;
    root.dataset.grab = '';
    const zoom = pointers.size > 1 && grab.gap ? clamp(grab.scene.zoom * spread() / grab.gap, .8, 6) : grab.scene.zoom;
    if (desk.flat()) {
      desk.set({ ...grab.scene, zoom, target: [clamp(grab.scene.target[0] - dx / camera.scale, -120, 480), grab.scene.target[1], clamp(grab.scene.target[2] - dy / camera.scale, -720, -10)] });
    } else {
      if (event.timeStamp > lastTime) speed = speed * .6 + (event.clientX - lastX) / (event.timeStamp - lastTime) * .4;
      desk.set({ ...grab.scene, zoom, az: grab.scene.az - dx * .36, el: event.pointerType === 'touch' ? grab.scene.el : clamp(grab.scene.el + dy * .22, 14, 74) });
    }
    lastX = event.clientX; lastTime = event.timeStamp;
  });
  const release = (event: PointerEvent): void => {
    if (!pointers.delete(event.pointerId)) return;
    const was = grab;
    if (pointers.size) { regrab(); return; }
    grab = undefined; delete root.dataset.grab;
    if (!was) return;
    if (!was.moved) { if (event.type === 'pointerup' && camera) { const { place, building } = pointAt(camera, was.x, was.y); if (place) { history.replaceState(null, '', PREFIX + place); desk.pick(place, true, building); } } return; }
    // 松手以后再滑一小段
    if (!desk.flat() && Math.abs(speed) > .15 && event.timeStamp - lastTime < 80 && !desk.reduced()) desk.fly({ ...desk.scene(), az: desk.scene().az - clamp(speed, -2.5, 2.5) * 34 }, 700);
  };
  host.addEventListener('pointerup', release);
  host.addEventListener('pointercancel', release);
  host.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return; // 普通滚轮留给页面
    event.preventDefault();
    const scene = desk.scene();
    desk.set({ ...scene, zoom: clamp(scene.zoom * Math.exp(-event.deltaY * .006), .8, 6) });
  }, { passive: false });

  // —— 指着的楼亮起来，旁边写出楼名 ——
  const point = (at: { x: number; y: number } | null): void => {
    const found = at && camera ? pointAt(camera, at.x, at.y) : { building: 0 };
    host.style.cursor = found.building || ('place' in found && found.place) ? 'pointer' : '';
    if (found.building === hot && glow === (hot ? 1 : 0)) return;
    hot = found.building; glow = hot ? 1 : 0;
    tags.forEach(({ el, no }) => el.toggleAttribute('data-hot', no === hot && hot > 0));
    desk.wake();
  };
  host.addEventListener('pointerleave', () => { if (!pointers.size) point(null); });

  // —— 方位尺：拖、点方向、左右键都能转 ——
  if (tape) {
    let held: { x: number; az: number; moved: boolean } | undefined;
    const turnTo = (degrees: number): void => { const scene = desk.scene(); desk.fly({ ...scene, az: turn(scene.az, -degrees) }, 700); };
    tape.addEventListener('pointerdown', (event) => { held = { x: event.clientX, az: desk.scene().az, moved: false }; tape.setPointerCapture?.(event.pointerId); });
    tape.addEventListener('pointermove', (event) => {
      if (!held || desk.flat()) return;
      const dx = event.clientX - held.x;
      if (Math.abs(dx) > 4) held.moved = true;
      if (held.moved) desk.set({ ...desk.scene(), az: held.az + dx / 2.4 });
    });
    tape.addEventListener('pointerup', (event) => {
      const was = held; held = undefined;
      if (!was || was.moved || desk.flat()) return;
      const r = tape.getBoundingClientRect();
      turnTo(Math.round((facing(desk.scene().az).degrees + (event.clientX - r.left - r.width / 2) / 2.4) / 45) * 45);
    });
    tape.addEventListener('pointercancel', () => { held = undefined; });
    tape.addEventListener('keydown', (event) => {
      const move = ({ ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15 } as Record<string, number>)[event.key];
      if (event.key === 'Home') { event.preventDefault(); desk.fly(desk.goal()); return; }
      if (!move || desk.flat()) return;
      event.preventDefault();
      turnTo(facing(desk.scene().az).degrees + move);
    });
  }

  // 第一次看见时：颜色从中心一格一格染满，同时轻轻转一点，提示这是能转的；人先动了手就只染色、不转
  if (desk.reduced()) return;
  await onStage(); await entered(root); // 换页的淡入放完再染色
  let touched = false;
  for (const type of ['pointerdown', 'keydown', 'click']) root.addEventListener(type, () => { touched = true; }, { once: true, capture: true });
  new IntersectionObserver(([entry], watch) => {
    if (!entry?.isIntersecting) return;
    watch.disconnect();
    desk.bloom();
    if (!touched && desk.far() && !desk.flat()) desk.fly({ ...desk.scene(), az: desk.scene().az + 9 }, 1500);
  }, { threshold: .4 }).observe(host);
}
initSandbox();
