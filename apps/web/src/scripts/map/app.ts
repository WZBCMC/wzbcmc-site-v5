/**
 * 地图页。找地方、介绍、路线、天色、分享、手机抽屉都在这里，2D 和 3D 共用；画地图的是 flat.ts 和 solid.ts，换的时候只留一个。
 * 电脑上能收起左侧面板，或者把所有面板一起藏掉（沉浸）：只挪画面中心，不重开画面，也不改网址。
 * 网址一直跟着画面走（#spot=…&x=…），刷新、分享、换 2D/3D 都停在原处。
 */
import { namedBuildings, nameLines } from '../../lib/buildings';
import type { Vec3 } from '../../lib/camera';
import { walk } from '../../lib/campus';
import { across } from '../../lib/map/carry';
import { MapMissing, openPack, type MapPack } from '../../lib/map/data';
import { linkTo, readSpot, viewPath, writeSpot, type MapSpot, type MapView } from '../../lib/map/link';
import { pickTags, type Room, type Tag } from '../../lib/map/labels';
import { GROUND, findItems, itemOf, mapItems, type MapItem } from '../../lib/map/places';
import type { Inset } from '../../lib/map/plane';
import { thisDevice, tierFor } from '../../lib/map/tier';
import { onStage } from '../prerender';
import type { Rain } from '../rain';
import type { Goal, MapScene, SceneHost } from './scene';
import { pickSky, skyNow, skyPicked } from './skies';

type State = 'loading' | 'ready' | 'missing' | 'weak' | 'lost' | 'off';
const SHEETS = ['low', 'half', 'full'] as const;
type Sheet = (typeof SHEETS)[number];
/** 松手时抽屉停在哪一档：甩得快就按方向走一档，不然停在最近的一档 */
export function restAt(height: number, speed: number, heights: Readonly<Record<Sheet, number>>, from: Sheet): Sheet {
  if (Math.abs(speed) > .45) return SHEETS[Math.max(0, Math.min(2, SHEETS.indexOf(from) + (speed > 0 ? 1 : -1)))]!;
  return [...SHEETS].sort((a, b) => Math.abs(heights[a] - height) - Math.abs(heights[b] - height))[0]!;
}
export function initMap(): void {
  const found = document.querySelector<HTMLElement>('[data-map]');
  if (found && 'enabled' in found.dataset) runMap(found);
}
function runMap(root: HTMLElement): void {
  const all = <T extends HTMLElement = HTMLElement>(selector: string): T[] => [...root.querySelectorAll<T>(selector)], one = <T extends HTMLElement = HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const frame = one('[data-frame]'), side = one('[data-side]'), body = one('[data-body]'), tags = one('[data-tags]'), toast = one('[data-toast]'), input = one<HTMLInputElement>('[data-search] input'), clear = one<HTMLButtonElement>('[data-clear]'), grip = one('[data-grip]'), needle = root.querySelector<SVGElement>('[data-needle]')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = matchMedia('(max-width: 860px)');
  let view = (root.dataset.view === '3d' ? '3d' : '2d') as MapView, scene: MapScene | undefined, pack: MapPack | undefined, opening = 0, losses: number[] = [], drops = 0;
  let chosen: string | undefined, near = false, stop: number | undefined, sheet: Sheet = 'low', dragMode: 'turn' | 'move' = 'turn', spinning = false;

  const state = (next: State): void => { root.dataset.state = next; };
  const say = (text: string): void => { toast.textContent = text; toast.hidden = false; clearTimeout(saying); saying = setTimeout(() => { toast.hidden = true; }, 2600); };
  let saying: ReturnType<typeof setTimeout> | undefined;

  // —— 名称牌：楼名、地点、路线上的站 ——
  const names = mapItems.map((item) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'map-tag'; el.dataset.kind = item.kind; el.tabIndex = -1;
    const building = namedBuildings.find(({ no }) => no === item.no); el.append(...(building ? nameLines(building).flatMap((part, i) => (i ? [document.createElement('wbr'), part] : [part])) : [item.name]));
    el.addEventListener('click', () => choose(item.id)); tags.append(el);
    return { id: item.id, el, at: item.at, item, w: 0, h: 0, on: false };
  });
  const stops = walk.map(({ at: [x, z], name }, i) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'map-tag is-stop'; el.tabIndex = -1; el.textContent = String(i + 1); el.setAttribute('aria-label', `第 ${i + 1} 站，${name}`);
    el.addEventListener('click', () => walkTo(i)); tags.append(el);
    return { id: `stop-${i}`, el, at: [x, GROUND + 3, z] as Vec3, w: 30, h: 34, on: false };
  });
  const measure = (): void => { for (const tag of [...names, ...stops]) { tag.w = tag.el.offsetWidth; tag.h = tag.el.offsetHeight; } };
  const bars = [one('.map-home'), one('.map-top'), one('[data-pad]')], exit = one<HTMLButtonElement>('[data-immerse-exit]'), foldKey = one('[data-fold]'), immerseKey = one('[data-immerse]');
  let folded = false, bare = false;
  let room: Room = { left: 0, top: 0, right: 1, bottom: 1 }, taken: Room[] = [], edges: Inset = { left: 40, right: 40, top: 84, bottom: 30 };
  /** 面板占着哪些地方。读一次记下来，每一帧取景都用记下的，不再去量 */
  const survey = (): void => {
    const box = frame.getBoundingClientRect(); room = { left: 8, top: 8, right: box.width - 8, bottom: box.height - 8 };
    const there = bare ? [exit] : folded ? bars : [...bars, side];
    // 电脑上收起、展开带着位移，量摆放的位置，不受动画影响；手机抽屉本来就靠位移露出来，量看得见的样子
    taken = there.map((el): Room => {
      if (!narrow.matches) return { left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth, top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight };
      const r = el.getBoundingClientRect(); return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top };
    }).filter(({ left, right }) => right > left);
    if (!narrow.matches) edges = { left: bare || folded ? 40 : side.offsetWidth + 40, right: 40, top: bare ? 30 : 84, bottom: 30 };
  };
  let nigh = false, again: ReturnType<typeof setTimeout> | undefined, written: ReadonlySet<string> = new Set(); const changed = new Map<string, number>(), asked = new Map<string, number>();
  const later = (): void => { again ??= setTimeout(() => { again = undefined; place(); }, 170); }; // 画面停住了也要把等着的牌子补上
  const place = (): void => {
    if (!scene) return;
    const spot = scene.where(), now = performance.now(), slip = nigh ? 1.08 : .92; // 远近两套名称的分界留一段余地，停在边上不会来回换
    nigh = view === '2d' ? (spot.scale ?? 1) * slip > (scene.brink?.() ?? 1.05) : (spot.dist ?? 999) < 430 * slip;
    const list: Tag[] = [], where = new Map<string, { x: number; y: number; far: number }>();
    for (const tag of [...names, ...stops]) {
      const item = 'item' in tag ? tag.item as MapItem : undefined, at = scene.at((view === '2d' && item?.pin) || tag.at);
      if (!at || (item ? false : stop === undefined)) continue;
      // 离远了只写八处地点；近了换成一栋一栋的楼名，几栋合称的就让开
      const picked = item?.id === chosen, group = item?.kind === 'place' && (item.id === 'white' || item.id === 'pink' || item.id === 'plaza'), solo = item?.kind === 'building' && !['sign', 'track', 'redwhite'].includes(item.id);
      if (item && !picked && (at.behind || (nigh ? group : solo))) continue;
      if (!picked && !written.has(tag.id) && now - (changed.get(tag.id) ?? -1e4) < 420) { later(); continue; } // 刚收起来的，过一会儿才再露面
      where.set(tag.id, at);
      list.push({ id: tag.id, x: at.x, y: at.y, w: tag.w, h: tag.h, order: picked ? 0 : item ? 1000 + at.far : 10 });
    }
    const shown = pickTags(list, room, taken, 6, written), first = !written.size; written = shown;
    for (const tag of [...names, ...stops]) {
      const at = where.get(tag.id);
      let on = shown.has(tag.id);
      // 要连着排得下一小会儿才写出来：转动时一晃而过的空当不算
      if (!on) asked.delete(tag.id); else if (!tag.on && !first && tag.id !== chosen) { if (!asked.has(tag.id)) asked.set(tag.id, now); if (now - asked.get(tag.id)! < 160) { on = false; later(); } }
      if (at && shown.has(tag.id)) tag.el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%) scale(${tag.id === chosen ? 1 : Math.max(.84, Math.min(1, 1.08 - at.far / 4200)).toFixed(2)})`;
      if (on !== tag.on) { tag.on = on; if (!on) changed.set(tag.id, now); tag.el.toggleAttribute('data-shown', on); }
    }
    needle.style.transform = `rotate(${-scene.heading()}deg)`;
  };
  // 网址跟着画面走；停下来一会儿再写，不然拖动时浏览器会嫌太勤
  let writing: ReturnType<typeof setTimeout> | undefined;
  const here = (): MapSpot => ({ ...(stop !== undefined ? { stop } : chosen && { spot: chosen }), ...scene?.where() });
  const address = (): string => { const url = new URL(viewPath(view), location.origin), sky = skyPicked(), pool = new URLSearchParams(location.search).get('pool'); if (sky) url.searchParams.set('sky', sky); if (pool) url.searchParams.set('pool', pool); return url.href + writeSpot(here()); };
  const note = (): void => { clearTimeout(writing); writing = setTimeout(() => { if (scene && root.dataset.state === 'ready') history.replaceState(history.state, '', address()); }, 450); };
  let stood = '';
  const onMove = (): void => { place(); const now = writeSpot(here()); if (now !== stood) { stood = now; if (!sliding) note(); } }; // 水面在动、镜头没动时不用重写

  // —— 抽屉（手机）——
  const heights = (): Record<Sheet, number> => { const h = root.clientHeight, card = all('[data-card]').find((el) => 'on' in el.dataset); const low = h <= 520 ? 58 : 104; return { low, half: Math.min(h * .62, card ? low + card.offsetHeight + 8 : h * .46), full: h - 76 }; }; // 横着的手机矮，收起时只留搜索框
  const pull = (to: Sheet, instant = false): void => {
    sheet = to; root.dataset.sheet = to; grip.setAttribute('aria-expanded', String(to !== 'low'));
    if (!narrow.matches) { side.style.removeProperty('--pull'); survey(); return; }
    if (folded || bare) arrange(false, false); // 窗口拉窄了，改用抽屉
    const tall = heights()[to];
    edges = { left: 14, right: 14, top: 74, bottom: Math.min(tall, root.clientHeight * .5) + 10 };
    side.toggleAttribute('data-still', instant);
    side.style.setProperty('--pull', `${tall}px`);
    if (to !== 'full') body.scrollTop = 0;
    setTimeout(() => { survey(); place(); }, 340);
  };
  let pulling: { id: number; y: number; from: number; height: number; time: number; speed: number; moved: boolean } | undefined;
  const top = one('[data-search]');
  for (const handle of [grip, top]) handle.addEventListener('pointerdown', (event) => { if (!narrow.matches || event.button > 0) return; const height = heights()[sheet]; pulling = { id: event.pointerId, y: event.clientY, from: height, height, time: event.timeStamp, speed: 0, moved: false }; });
  addEventListener('pointermove', (event) => {
    if (pulling?.id !== event.pointerId) return;
    const next = Math.max(80, Math.min(heights().full, pulling.from + pulling.y - event.clientY));
    if (!pulling.moved && Math.abs(event.clientY - pulling.y) < 6) return;
    pulling.moved = true; pulling.speed = pulling.speed * .5 + (next - pulling.height) / Math.max(1, event.timeStamp - pulling.time) * .5; pulling.height = next; pulling.time = event.timeStamp;
    side.dataset.still = ''; side.style.setProperty('--pull', `${next}px`);
  });
  const letGo = (event: PointerEvent): void => { if (pulling?.id !== event.pointerId) return; const { height, speed, moved } = pulling; pulling = undefined; if (moved) { settled = event.timeStamp; pull(restAt(height, speed, heights(), sheet)); } };
  let settled = 0;
  addEventListener('pointerup', letGo); addEventListener('pointercancel', letGo);
  grip.addEventListener('click', (event) => { if (event.timeStamp - settled < 300) return; pull(sheet === 'low' ? (chosen || stop !== undefined ? 'half' : 'full') : sheet === 'half' ? 'full' : 'low'); });
  const inset = (): Inset => edges;

  // —— 收起左侧、沉浸（电脑）——
  /** 看得见的那块换了地方，画面还差多少没挪过去；sliding 时名称跟着走，网址不写 */
  let owed = { x: 0, y: 0 }, sliding = 0, calming: ReturnType<typeof setTimeout> | undefined;
  const SLIDE = 320;
  const slide = (): void => {
    cancelAnimationFrame(sliding); sliding = 0;
    if (!scene) { owed = { x: 0, y: 0 }; return; }
    if (view === '3d') { owed = { x: 0, y: 0 }; scene.resize(); return; } // 立体图自己会慢慢对准新的正中
    const whole = owed, began = performance.now(); let done = 0, waited = 0;
    const step = (): void => {
      sliding = 0;
      if (!scene || view === '3d') { owed = { x: 0, y: 0 }; return; }
      const spot = scene.where(), at = scene.at([spot.x ?? 0, spot.y ?? GROUND, spot.z ?? 0]);
      // 正往选中的地方飞：等它落地再挪，不半路打断
      if (at && (Math.abs(at.x - frame.clientWidth / 2) > 3 || Math.abs(at.y - frame.clientHeight / 2) > 12) && performance.now() - began < 1600) { waited = performance.now() - began; sliding = requestAnimationFrame(step); return; }
      const t = reduced ? 1 : Math.min(1, (performance.now() - began - waited) / SLIDE), next = 1 - (1 - t) ** 3;
      sliding = t < 1 ? requestAnimationFrame(step) : -1;
      scene.move(whole.x * (next - done), whole.y * (next - done)); done = next;
      owed = { x: whole.x * (1 - done), y: whole.y * (1 - done) };
      if (t === 1) requestAnimationFrame(() => { if (sliding === -1) sliding = 0; });
    };
    step();
  };
  /** 面板换一种摆法。读位置集中在下一帧做一次，再下一帧才动画面和名称；动画走完再对一遍 */
  function arrange(fold: boolean, hide: boolean): void {
    folded = fold; bare = hide;
    root.toggleAttribute('data-folded', folded); root.toggleAttribute('data-bare', bare);
    side.toggleAttribute('inert', folded || bare); bars.forEach((el) => el.toggleAttribute('inert', bare)); exit.hidden = !bare;
    foldKey.setAttribute('aria-expanded', String(!folded)); immerseKey.setAttribute('aria-pressed', String(bare));
    clearTimeout(calming);
    if (narrow.matches) return;
    requestAnimationFrame(() => {
      const before = edges; survey();
      owed = { x: owed.x + (edges.left - before.left - edges.right + before.right) / 2, y: owed.y + (edges.top - before.top - edges.bottom + before.bottom) / 2 };
      requestAnimationFrame(() => { slide(); place(); });
    });
    calming = setTimeout(() => { survey(); place(); }, SLIDE + 80);
  }
  const fold = (on: boolean): void => { if (on && side.contains(document.activeElement)) foldKey.focus({ preventScroll: true }); arrange(on, bare); }; // 先把焦点移出来，再收
  const immerse = (on: boolean): void => {
    const held = document.activeElement;
    arrange(folded, on);
    if (on) { exit.focus({ preventScroll: true }); say('已进入沉浸模式，按 Esc 可退出。'); } else if (held === exit || held === document.body || !held) immerseKey.focus({ preventScroll: true }); // 焦点在地图上就留在地图上
  };
  // 搜索框里的 Esc 由它自己处理（先清空，再离开）；其余时候先退出沉浸，再展开收起的面板
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.target === input || narrow.matches) return;
    if (bare) immerse(false); else if (folded) fold(false);
  });

  // —— 选中一处 ——
  const show = (id: string | undefined): void => {
    const picked = document.activeElement instanceof HTMLElement && body.contains(document.activeElement);
    all('[data-card]').forEach((card) => card.toggleAttribute('data-on', card.dataset.card === id));
    root.toggleAttribute('data-picked', !!id); clear.hidden = !id && !input.value;
    all('[data-near]').forEach((button) => { button.setAttribute('aria-pressed', String(near)); button.textContent = near ? '查看全貌' : '近距查看'; });
    all('[data-go]').forEach((link) => { if (link.dataset.go === id) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); });
    names.forEach(({ el, id: own }) => el.toggleAttribute('data-on', own === chosen));
    stops.forEach(({ el }, i) => { el.toggleAttribute('data-on', i === stop); el.toggleAttribute('data-past', stop !== undefined && i < stop); });
    all('[data-walk]').forEach((button) => button.setAttribute('aria-pressed', String(stop !== undefined)));
    measure();
    if (picked && id) all('[data-card]').find((card) => card.dataset.card === id)?.querySelector<HTMLElement>('.is-main:not([hidden]), button, a')?.focus({ preventScroll: true });
  };
  const goalNow = (): Goal => (stop !== undefined ? { stop } : { item: itemOf(chosen), near });
  const rest = (): void => { spinning = false; all('[data-spin]').forEach((button) => button.setAttribute('aria-pressed', 'false')); };
  function choose(id: string | undefined, move = true): void {
    rest(); chosen = itemOf(id)?.id; near = false; stop = undefined; input.value = ''; filter('');
    show(chosen); scene?.walk(undefined); scene?.mark(chosen);
    if (narrow.matches) pull(chosen ? 'half' : 'low');
    if (move) scene?.go(goalNow());
    note();
  }
  function walkTo(index: number | undefined): void {
    rest(); chosen = undefined; near = false; stop = index === undefined || index >= walk.length ? undefined : Math.max(0, index); input.value = ''; filter('');
    show(stop === undefined ? undefined : walk[stop]!.id); scene?.mark(undefined); scene?.walk(stop);
    if (narrow.matches) pull(stop === undefined ? 'low' : 'half');
    scene?.go(goalNow()); note();
  }
  const reset = (): void => { choose(undefined); };

  // —— 找地方 ——
  let found = mapItems;
  function filter(text: string): void {
    found = findItems(text); const ids = found.map(({ id }) => id);
    all('[data-item]').forEach((item) => { item.hidden = !ids.includes(item.dataset.item!); });
    all('[data-group]').forEach((group) => { group.hidden = ![...group.querySelectorAll<HTMLElement>('[data-item]')].some((item) => !item.hidden); });
    one('[data-none]').hidden = found.length > 0; root.toggleAttribute('data-finding', !!text.trim()); clear.hidden = !text && !root.hasAttribute('data-picked');
  }
  input.addEventListener('input', () => filter(input.value));
  input.addEventListener('focus', () => { if (narrow.matches) pull('full'); });
  one('[data-search]').addEventListener('submit', (event) => { event.preventDefault(); if (input.value.trim() && found[0]) { input.blur(); choose(found[0].id); } });
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { if (input.value) { input.value = ''; filter(''); } else input.blur(); } else if (event.key === 'ArrowDown') { event.preventDefault(); all('[data-item]:not([hidden]) a')[0]?.focus(); } });
  one('[data-list]').addEventListener('keydown', (event) => { const links = all('[data-item]:not([hidden]) a'), at = links.indexOf(document.activeElement as HTMLElement), by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0; if (!by || at < 0) return; event.preventDefault(); (at + by < 0 ? input : links[Math.min(links.length - 1, at + by)])?.focus(); });
  clear.addEventListener('click', () => { if (input.value) { input.value = ''; filter(''); input.focus(); } else { choose(undefined, false); if (narrow.matches) pull('full'); } });

  // —— 换 2D / 3D ——
  const mark = (): void => {
    root.dataset.view = view; document.title = document.title.replace(/[23]D 地图/, `${view.toUpperCase()} 地图`);
    all<HTMLAnchorElement>('[data-hop]').forEach((link) => {
      if ('hopOther' in link.dataset) { const to: MapView = view === '2d' ? '3d' : '2d'; link.dataset.hop = to; link.href = linkTo(to); link.textContent = to === '2d' ? '切至 2D 俯瞰' : '切至 3D 立体'; } else if (link.closest('.map-switch')) { if (link.dataset.hop === view) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); }
    });
  };
  const plain = (event: MouseEvent): boolean => !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button);
  const hop = (to: MapView): void => {
    if (to === view && scene) return;
    const from = scene?.where();
    const spot = from && across(from, to, frame.clientHeight, scene?.lean);
    view = to; near = false; mark(); show(stop === undefined ? chosen : walk[stop]!.id);
    history.replaceState(history.state, '', viewPath(view) + location.search + location.hash);
    void open(spot ? { spot } : goalNow());
  };
  const share = async (): Promise<void> => {
    const url = address();
    try { await navigator.clipboard.writeText(url); say('链接已复制，发送给他人即可看到当前画面。'); return; } catch { /* 旧浏览器走下面的办法 */ }
    const field = document.createElement('textarea'); field.value = url; field.style.cssText = 'position:fixed;opacity:0'; document.body.append(field); field.select();
    let done = false; try { done = document.execCommand('copy'); } catch { /* 复制不了 */ }
    field.remove(); say(done ? '链接已复制，发送给他人即可看到当前画面。' : '复制失败，请直接复制浏览器地址栏。');
  };
  root.addEventListener('click', (event) => {
    const el = (event.target as Element).closest<HTMLElement>('[data-hop], [data-go], [data-share], [data-reset], [data-walk], [data-walk-end], [data-step], [data-near], [data-map-sky], [data-zoom], [data-compass], [data-drag], [data-spin], [data-retry], [data-fold], [data-immerse], [data-immerse-exit]');
    if (!el) return;
    const { hop: to, go, step, mapSky, zoom } = el.dataset;
    if (el instanceof HTMLAnchorElement) { if (!plain(event)) return; event.preventDefault(); }
    if (to) hop(to as MapView);
    else if (go) choose(go);
    else if ('share' in el.dataset) void share();
    else if ('reset' in el.dataset) reset();
    else if ('walk' in el.dataset) walkTo(stop === undefined ? 0 : undefined);
    else if ('walkEnd' in el.dataset) walkTo(undefined);
    else if (step !== undefined) walkTo(Number(step));
    else if ('near' in el.dataset) { rest(); near = !near; show(chosen); scene?.go(goalNow()); }
    else if (mapSky !== undefined) { pickSky(mapSky as ReturnType<typeof skyPicked>); note(); }
    else if (zoom) scene?.zoom(Number(zoom));
    else if ('compass' in el.dataset) { const now = scene?.heading() ?? 0; rest(); scene?.turn(now > 180 ? 360 - now : -now); }
    else if ('drag' in el.dataset) { dragMode = dragMode === 'turn' ? 'move' : 'turn'; scene?.drag(dragMode); el.setAttribute('aria-pressed', String(dragMode === 'move')); say(dragMode === 'move' ? '当前拖动为移动，双指旋转视角。' : '当前拖动为旋转视角，双指移动。'); }
    else if ('spin' in el.dataset) { spinning = scene?.spin(!spinning) ?? false; el.setAttribute('aria-pressed', String(spinning)); }
    else if ('fold' in el.dataset) fold(!folded);
    else if ('immerse' in el.dataset) immerse(true);
    else if ('immerseExit' in el.dataset) immerse(false);
    else if ('retry' in el.dataset) { losses = []; void open(goalNow()); }
  });
  frame.addEventListener('pointerdown', rest); frame.addEventListener('wheel', rest, { passive: true });
  frame.addEventListener('keydown', (event) => {
    if (event.target !== frame || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, shiftKey } = event, way = ({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[key];
    if (way) { rest(); if (shiftKey && way[0]) scene?.turn(way[0] * -15); else scene?.move(way[0] * 70, way[1] * 70); } else if (key === '+' || key === '=') scene?.zoom(1); else if (key === '-') scene?.zoom(-1); else if (key === '0') reset(); else return;
    event.preventDefault();
  });

  // —— 天色 ——
  // 雨天画面上再下一层细雨。只在电脑上，画不动就自己停（scripts/rain.ts）
  let rain: Promise<Rain | null> | undefined;
  const wetter = (): void => {
    const on = skyNow() === 'rain'; frame.toggleAttribute('data-raining', on);
    if (on && !rain && matchMedia('(hover: hover) and (pointer: fine)').matches) rain = import('../rain').then(({ canRain, createRain }) => { if (!canRain() || thisDevice().saveData) return null; const layer = document.createElement('div'); layer.className = 'map-rain'; layer.setAttribute('aria-hidden', 'true'); tags.before(layer); return createRain(layer, [.3, 1]); }, () => null);
    void rain?.then((one) => one?.run(skyNow() === 'rain' && !document.hidden));
  };
  document.addEventListener('visibilitychange', wetter);
  const markSky = (): void => { const picked = skyPicked(), now = skyNow(); all('[data-map-sky]').forEach((button) => { button.setAttribute('aria-pressed', String(button.dataset.mapSky === picked)); button.toggleAttribute('data-now', !picked && button.dataset.mapSky === now); }); };
  document.addEventListener('sky:change', () => { markSky(); wetter(); scene?.sky(skyNow()); });
  markSky(); wetter();

  // —— 打开 ——
  const close = (): void => { scene?.close(); scene = undefined; };
  async function open(goal: Goal): Promise<void> {
    const turn = ++opening, able = typeof WebGL2RenderingContext === 'function' && typeof Worker === 'function' && typeof DecompressionStream === 'function';
    close(); state('loading');
    // 画图的脚本和清单一起取，不排队；这里先不管取没取到，用到时再报
    const flat = view === '2d' ? import('./flat') : undefined, solid = view === '3d' && able ? import('./solid') : undefined;
    void flat?.catch(() => undefined); void solid?.catch(() => undefined);
    try { pack ??= await openPack(); } catch (error) { if (turn === opening) { state('missing'); if (!(error instanceof MapMissing)) console.info('地图清单没取到。', error); } return; }
    if (turn !== opening) return;
    let last = goal;
    const host: SceneHost = {
      frame, pack, inset, still: () => !!pulling, reduced, saveData: thisDevice().saveData === true, onMove,
      onPick: (id) => { if (id) choose(id); else if (!input.value && chosen) choose(undefined, false); else if (narrow.matches && sheet === 'full') pull('low'); },
      onReady: () => { if (turn === opening) { state('ready'); survey(); measure(); place(); } },
      onBroken: () => { if (turn !== opening || !pack?.oblique) return; const { oblique: _, ...rest } = pack; pack = rest; void open(goal); }, // 还没画出来就换：照原来要去的地方重开
      onLost: () => { // 显卡掉线：两秒内重新接上；一分钟里断了三次就不硬撑，改看 2D 地图
        if (turn !== opening) return;
        const time = performance.now(); losses = [...losses.filter((at) => time - at < 60_000), time]; drops = Math.min(2, losses.length - 1);
        scene = undefined;
        if (losses.length > 3) { state('weak'); return; }
        state('lost'); setTimeout(() => { if (turn === opening) void open(last); }, 160);
      }
    };
    try {
      let made: MapScene;
      if (flat) { const sheet = pack.oblique ?? pack.flat; if (!sheet) { state('missing'); return; } made = (await flat).openFlat(host, sheet, goal, skyNow()); } else {
        if (!pack.solid) { state('missing'); return; }
        if (!solid) { state('weak'); return; }
        made = await (await solid).openSolid(host, pack.solid, tierFor(thisDevice(), location.search, drops), goal, skyNow());
      }
      if (turn !== opening) { made.close(); return; }
      scene = made; scene.drag(dragMode); scene.walk(stop); scene.mark(chosen); scene.sky(skyNow(), true);
      // 记着最后停在哪里：掉线重开时回到原处
      const where = scene.where; Object.assign(host, { onMove: () => { last = { spot: where() }; onMove(); } });
      place(); note();
    } catch (error) { if (turn !== opening || (error instanceof DOMException && error.name === 'AbortError')) return; console.info('立体地图没能打开。', error); close(); state(view === '3d' ? 'weak' : 'missing'); }
  }
  const start = (): void => {
    const spot = readSpot(location.hash);
    if (spot?.stop !== undefined) stop = Math.min(walk.length - 1, spot.stop); else chosen = itemOf(spot?.spot)?.id;
    mark(); show(stop === undefined ? chosen : walk[stop]!.id); filter('');
    pull(narrow.matches && (chosen || stop !== undefined) ? 'half' : 'low', true); survey();
    void open(spot?.x !== undefined ? { spot } : goalNow());
  };
  addEventListener('hashchange', () => { const spot = readSpot(location.hash); if (!spot) return; if (spot.stop !== undefined) walkTo(spot.stop); else { choose(spot.spot, spot.x === undefined); if (spot.x !== undefined) scene?.go({ spot }); } });
  // 换页、后退时把显存放掉；从浏览器的往返缓存里回来再开一次
  let away: MapSpot | undefined;
  addEventListener('pagehide', () => { away = scene?.where(); opening++; close(); });
  addEventListener('pageshow', (event) => { if (event.persisted) void open(away ? { spot: away } : goalNow()); });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { pull(sheet, true); measure(); scene?.resize(); }).observe(root);
  void document.fonts?.ready.then(() => { measure(); place(); });
  void onStage().then(start);
}
if (typeof document !== 'undefined') initMap();
