/**
 * 2D 地图：正北朝上、从正上方垂直看下去，楼影和明暗都画在图里，看着有高低；只能移动、缩放，不能转。
 * 底图由 art.ts 画。数据包给的是带投影矩阵的图（lib/map/plane.ts），斜着看的旧图也认，差别只在 angled；更早的数据包没有这种图，照旧画普通俯视图。手势、取景、标记都走同一套。
 * 桌面上有跟着地图走的格线、压在桌上的影子和一圈透上来的光。
 * 路线、地点范围、选中的楼画在 SVG 里，和画布用同一个变换，拖动缩放时不会错开。
 */
import type { Vec3 } from '../../lib/camera';
import { namedBuildings } from '../../lib/buildings';
import { places, targetAt, walk, walked, walkPath } from '../../lib/campus';
import type { Box, Flat, Oblique } from '../../lib/map/data';
import { itemAt, markAt, outlineOf, sound, type Mask } from '../../lib/map/hit';
import { REACH } from '../../lib/map/link';
import { buildings } from '../../lib/massing';
import { ease } from '../../lib/map/orbit';
import { GROUND, itemOf, mapItems } from '../../lib/map/places';
import { between, fitTo, keepIn, layAt, project, shrink, strike, toBlock, toScreen, TOP, unproject, zoomAt, type Plane } from '../../lib/map/plane';
import { shadeOf } from '../../lib/map/table';
import type { Sky } from '../../lib/sky';
import { Shelf, slantArt, topArt } from './art';
import { listen } from './gesture';
import type { Goal, MapScene, SceneHost } from './scene';

const SVG = 'http://www.w3.org/2000/svg';
/** 东北新区沿路和河边围出来的范围（方块坐标） */
export const northEastOutline: readonly (readonly [number, number])[] = [[333, -752], [332, -858], [424, -860], [460, -908], [477, -905], [478, -870], [628, -954], [792, -840], [850, -826], [901, -755], [1003, -691], [954, -632], [900, -551], [777, -506], [700, -455], [591, -459], [594, -478], [508, -578], [485, -624], [463, -645], [428, -675], [419, -692], [378, -726], [357, -757]];
export const inOutline = (x: number, z: number, outline = northEastOutline): boolean => {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) { const [ax, az] = outline[i]!, [bx, bz] = outline[j]!; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit; }
  return hit;
};
/** 从起点走出多远的那一截路 */
export const pathTo = (length: number, path = walkPath): readonly (readonly [number, number])[] => {
  const out: (readonly [number, number])[] = [path[0]!]; let left = length;
  for (let i = 1; i < path.length && left > 0; i++) { const [ax, az] = path[i - 1]!, [bx, bz] = path[i]!, size = Math.hypot(bx - ax, bz - az), k = Math.min(1, left / size); out.push([ax + (bx - ax) * k, az + (bz - az) * k]); left -= size; }
  return out;
};
/** 点在哪栋楼、哪处地点上。没有名称的楼什么都不是 */
export const flatPick = (x: number, z: number): string | undefined => {
  const building = namedBuildings.find(({ box: [west, east, north, south], label }) => !label && x >= west && x <= east && z >= north && z <= south);
  return building ? mapItems.find(({ no }) => no === building.no)?.id : itemOf(targetAt(x, z))?.id ?? (inOutline(x, z) ? 'northeast' : undefined);
};

/** 不是单栋楼的地点，选中时把整片范围圈出来 */
const areaOf = (id: string): readonly (readonly (readonly [number, number])[])[] => (id === 'northeast' ? [northEastOutline] : mapItems.find((item) => item.id === id)?.kind === 'building' ? [] : places.find((place) => place.id === id)?.area ?? []);

const boxOf = ({ box: [west, east, north, south], height }: (typeof buildings)[number]): Box => ({ min: [west, GROUND, north], max: [east, GROUND + height, south] });
const cornersOf = ({ min, max }: Box): readonly Vec3[] => [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z): Vec3 => [x, y, z])));

export function openFlat(host: SceneHost, map: Flat | Oblique, first: Goal, sky: Sky): MapScene {
  const slant = 'matrix' in map ? map : undefined, lens = slant ? shrink(slant.matrix, slant.density) : TOP;
  /** 是不是斜着看：斜着看进深会压扁，校园的边也已经画在图里；从正上方看两样都没有 */
  const angled = !!slant && slant.el < 75;
  // 图面也用「格」作单位；四周的留白不算在地图里
  const flat: Pick<Flat, 'origin' | 'width' | 'height' | 'density'> = 'matrix' in map ? { origin: [map.content[0] / map.density, map.content[1] / map.density], width: map.content[2] - map.content[0], height: map.content[3] - map.content[1], density: map.density } : map;
  const { frame } = host, canvas = document.createElement('canvas'), pen = canvas.getContext('2d')!;
  canvas.className = 'map-canvas';
  const svg = document.createElementNS(SVG, 'svg'), world = document.createElementNS(SVG, 'g');
  svg.setAttribute('class', 'map-lines'); svg.setAttribute('aria-hidden', 'true');
  const make = (name: string, attributes: Record<string, string | number>, parent: Element = world): SVGElement => { const el = document.createElementNS(SVG, name); for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value)); parent.append(el); return el; };
  const line = (points: readonly (readonly [number, number])[], shut = false): string => `M${points.map((point) => point.join(' ')).join('L')}${shut ? 'Z' : ''}`;
  if (!slant) { // 新的底图里在建的楼已经画出来了，不再打斜线；选中的楼按点选图描边
    const defs = make('defs', {}, svg), hatch = make('pattern', { id: 'map-hatch', width: 14, height: 14, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    make('path', { d: 'M0 0V14', class: 'hatch-line' }, hatch);
    make('path', { d: line(northEastOutline, true), class: 'map-northeast' });
    for (const { no, box: [west, east, north, south], label } of namedBuildings) if (!label) make('rect', { x: west, y: north, width: east - west, height: south - north, rx: 3, class: 'map-house', 'data-house': mapItems.find((item) => item.no === no)!.id });
  }
  const spotline = make('path', { d: '', class: 'map-area' }), trail = make('g', { class: 'map-trail' });
  make('path', { d: line(walkPath), class: 'trail-base' }, trail);
  const gone = make('path', { d: '', class: 'trail-done' }, trail);
  const pane = document.createElementNS(SVG, 'g'), rings = ['map-ring is-wide', 'map-ring'].map((name) => make('path', { d: '', class: name }, pane)); // 按图面坐标画的：选中那栋楼的轮廓
  svg.append(world, pane); frame.append(canvas, svg);

  let size = { width: 1, height: 1 }, density = 1, view: Plane = { x: 0, z: 0, scale: 1 }, limits: [number, number] = [.3, 12], pending = 0, closed = false, ready = false;
  let flight: { from: Plane; to: Plane; at: number; span: number } | undefined, goal = first, touched = false, zooming = 0, zx = 0, zy = 0, vx = 0, vy = 0, last = 0;
  let gait = { from: 0, to: 0, at: -Infinity }, gaitNow = 0, marked: string | undefined;
  const stir = (): void => { if (!pending && !closed) pending = requestAnimationFrame(tick); };
  const small = host.saveData || matchMedia('(pointer: coarse)').matches; // 手机上少存一些、一次少解几张，头一次放大时不顿
  const shelf = new Shelf(small ? 90 : 180, () => {
    if (!ready && art.broken()) { host.onBroken(); return; }
    if (!ready && art.ready()) { ready = true; host.onReady(); }
    stir();
  }, small ? 3 : 6);
  const art = 'matrix' in map ? slantArt(pen, shelf, map, sky, host.saveData) : topArt(pen, shelf, map, sky);

  // —— 点在哪栋楼上、落在多高处 ——
  let mask: Mask | undefined;
  if (slant?.hit) {
    const { url, width, height, scale, ids } = slant.hit, image = new Image(); image.src = url;
    image.decode().then(() => {
      const board = document.createElement('canvas'); board.width = width; board.height = height;
      const brush = board.getContext('2d', { willReadFrequently: true })!; brush.drawImage(image, 0, 0);
      const { data } = brush.getImageData(0, 0, width, height), one: Mask = { width, height, scale, ids, data: Uint8Array.from({ length: width * height }, (_, i) => data[i * 4]!) };
      if (closed || !sound(one, slant.anchors)) return; // 读不准就按楼的外框来算
      mask = one; trace(); stir();
    }, () => undefined);
  }
  /** 没登记名称的楼、在建的楼，只有外框 */
  const others = host.pack.boxes.filter(({ min, max }) => { const x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2; return !namedBuildings.some(({ box: [west, east, north, south] }) => x > west && x < east && z > north && z < south); });
  /** 图面上这一点（像素）看到的东西有多高：楼就是墙上或者屋顶，不是楼就是地面 */
  const heightAt = (u: number, v: number): number => {
    if (!slant) return GROUND;
    const no = mask && Number((mask.ids[markAt(mask, u, v)] ?? '').slice(1)), own = no ? buildings.find((one) => one.no === no) : undefined;
    const near = (own ? [boxOf(own)] : mask ? others : buildings.map(boxOf).concat(others)).map((box) => strike(slant.matrix, u, v, box) ?? slant.ground);
    return Math.max(slant.ground, ...near);
  };
  const pick = (x: number, z: number): string | undefined => {
    if (!slant) return flatPick(x, z);
    const u = x * slant.density, v = z * slant.density;
    if (mask) return itemAt(mask, u, v);
    let best = -Infinity, id: string | undefined; // 点选图还没到：按外框找最靠前的
    for (const one of buildings) { const y = strike(slant.matrix, u, v, boxOf(one)); if (y !== undefined && y > best) { best = y; id = one.name ? mapItems.find((item) => item.no === one.no)?.id : undefined; } }
    return id;
  };
  /** 选中的这一处是哪几栋楼：合称的地点（超豪1–4号楼）把里面每一栋都算上；球场、水渠没有楼 */
  const housesOf = (id: string | undefined): readonly number[] => { const item = itemOf(id); return !item || item.kind === 'area' ? [] : item.no ? [item.no] : namedBuildings.filter(({ box: [west, east, north, south], label }) => !label && areaOf(item.id).some((zone) => inOutline((west + east) / 2, (north + south) / 2, zone))).map(({ no }) => no); };
  /** 楼沿着看得见的轮廓描边；没有楼的地点圈出地上那一片 */
  const trace = (): void => {
    const houses = slant ? housesOf(marked) : [], loops = mask ? houses.flatMap((no) => outlineOf(mask!, mask!.ids.indexOf(`b${String(no).padStart(2, '0')}`))) : [];
    for (const one of rings) one.setAttribute('d', loops.map((loop) => line(loop, true)).join(''));
    spotline.setAttribute('d', marked && !houses.length ? areaOf(marked).map((zone) => line(zone, true)).join('') : '');
  };

  // —— 沙盘的底：格线、影子、边上的厚度 ——
  const { edge, holes } = host.pack, cast = shadeOf(host.pack), under = document.createElement('canvas'), haze = document.createElement('canvas'), slab = typeof Path2D === 'function' && edge.length ? new Path2D([edge, ...holes].map((ring) => line(ring, true)).join('')) : undefined;
  for (const one of [under, haze]) { one.width = cast.width; one.height = cast.height; }
  let ink = { line: '#0000', side: '#0000', rim: '#0000', veil: '' }, soaked = '', fresh = -Infinity; // 颜色跟着天色走；换天色那一秒里每帧重取，平时不取
  const soak = (time: number): void => {
    if (soaked && time > fresh) return;
    const style = getComputedStyle(frame), of = (name: string): string => style.getPropertyValue(name).trim(), glow = of('--map-glow'), dark2 = of('--map-cast');
    ink = { line: of('--hair'), side: dark2, rim: of('--map-rim'), veil: slant ? '' : of('--map-veil') };
    if (soaked === glow + dark2) return;
    soaked = glow + dark2;
    for (const [one, colour, from] of [[under, dark2, cast.tight], [haze, glow, cast.wide]] as const) { // 把灰度的影子染成这种天色的颜色
      const brush = one.getContext('2d'); if (!brush?.createImageData) continue;
      brush.globalCompositeOperation = 'source-over'; const mask = brush.createImageData(cast.width, cast.height); from.forEach((v, i) => { mask.data[i * 4 + 3] = v; }); brush.putImageData(mask, 0, 0);
      brush.globalCompositeOperation = 'source-in'; brush.fillStyle = colour; brush.fillRect(0, 0, cast.width, cast.height);
    }
  };
  /** 桌面比校园地面低一点：斜着看时校园的边有六格厚；从正上方看，厚度由下面的 table() 补画 */
  const bed = angled ? slant!.ground - 6 : GROUND;
  const table = (s: number, left: number, top: number): void => {
    const lay = layAt(lens, bed, s, left, top), [a, b, c, d, e, f] = lay, on = (x: number, z: number): [number, number] => [a * x + c * z + e, b * x + d * z + f];
    const [x0, z0] = host.pack.origin, [wide, tall] = host.pack.size, [px, py] = on(x0 + wide / 2, z0 + tall / 2), far = Math.max(flat.width, flat.height) / flat.density * s * (angled ? 1.35 : 1.05);
    // 格线对着方块坐标走，粗的每四格一条；离校园远了就化掉
    let every = 32; while (every * view.scale < 30) every *= 2; while (every * view.scale > 170 && every > 4) every /= 2;
    const fade = pen.createRadialGradient(px, py, far * .29, px, py, far); fade.addColorStop(0, ink.line); fade.addColorStop(1, '#0000');
    const seen = [[0, 0], [canvas.width, 0], [0, canvas.height], [canvas.width, canvas.height]].map(([u, v]) => unproject(lens, (u! - left) / s, (v! - top) / s, bed)), xs = seen.map(([x]) => x), zs = seen.map(([, z]) => z);
    const west = Math.min(...xs), east = Math.max(...xs), north = Math.min(...zs), south = Math.max(...zs), snap = (at: number, straight: boolean): number => (straight ? Math.round(at) + .5 : at);
    pen.strokeStyle = fade; pen.lineWidth = density;
    for (const [step, alpha] of [[every, .34], [every * 4, .62]] as const) {
      pen.globalAlpha = alpha; pen.beginPath();
      const rule = (from: readonly [number, number], to: readonly [number, number]): void => { const up = Math.abs(from[0] - to[0]) < .01, flatly = Math.abs(from[1] - to[1]) < .01; pen.moveTo(snap(from[0], up), snap(from[1], flatly)); pen.lineTo(snap(to[0], up), snap(to[1], flatly)); };
      for (let x = Math.ceil(west / step) * step; x < east; x += step) rule(on(x, north), on(x, south));
      for (let z = Math.ceil(north / step) * step; z < south; z += step) rule(on(west, z), on(east, z));
      pen.stroke();
    }
    const drop = (one: HTMLCanvasElement, dx: number, dz: number, alpha: number): void => { pen.globalAlpha = alpha; pen.setTransform(...lay); pen.drawImage(one, cast.x + dx, cast.z + dz, cast.width * cast.step, cast.height * cast.step); pen.setTransform(1, 0, 0, 1, 0, 0); };
    pen.imageSmoothingEnabled = true; const deep = Math.min(15, 4 + view.scale * 3.2);
    drop(haze, 0, 0, .95);
    // 太阳在西北，影子往东南落；斜着看就是往右
    if (angled) { drop(under, 15, 15, .3); drop(under, 5, 5, .46); } else { drop(under, deep / view.scale * .9, deep / view.scale * 2, .34); drop(under, deep / view.scale * .3, deep / view.scale * 1.05, .4); }
    pen.globalAlpha = 1;
    if (angled || !slab) return; // 斜着看的图，厚度已经画在里面
    const put = (dy: number): void => { pen.setTransform(a, b, c, d, e, f + dy * density); }; // 图面的原点不一定是方块坐标的原点，要用同一个投影
    pen.fillStyle = ink.side; for (let y = deep; y > 0; y -= 1.5) { put(y); pen.globalAlpha = y > deep - 1.6 ? 1 : .9; pen.fill(slab, 'evenodd'); }
    put(0); pen.globalAlpha = .8; pen.strokeStyle = ink.rim; pen.lineWidth = 1.6 / view.scale; pen.stroke(slab);
    pen.setTransform(1, 0, 0, 1, 0, 0); pen.globalAlpha = 1;
  };

  /** 返回要不要接着画下一帧 */
  const paint = (time = performance.now()): boolean => {
    soak(time);
    const s = view.scale * density, left = canvas.width / 2 - view.x * s, top = canvas.height / 2 - view.z * s;
    pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, canvas.width, canvas.height);
    table(s, left, top);
    const more = art.paint({ view, size, density, heading: flight?.to ?? view, rushing: Math.abs(zooming) > .3 }, time), { veil } = ink;
    if (veil && veil !== 'none') { pen.globalCompositeOperation = 'source-atop'; pen.fillStyle = veil; pen.fillRect(0, 0, canvas.width, canvas.height); pen.globalCompositeOperation = 'source-over'; }
    const x0 = size.width / 2 - view.x * view.scale, y0 = size.height / 2 - view.z * view.scale;
    world.setAttribute('transform', `matrix(${layAt(lens, GROUND, view.scale, x0, y0).join(' ')})`);
    if (slant?.hit) { const k = view.scale / slant.density / slant.hit.scale; pane.setAttribute('transform', `matrix(${k} 0 0 ${k} ${x0} ${y0})`); }
    host.onMove();
    return more;
  };
  const tick = (time: number): void => {
    pending = 0;
    if (closed) return;
    const step = Math.min(50, last ? time - last : 16); let moving = false;
    last = time;
    if (flight) {
      const t = Math.min(1, Math.max(0, (time - flight.at) / flight.span));
      view = t < 1 ? between(flight.from, flight.to, ease(t)) : flight.to;
      if (t === 1) flight = undefined; moving = true;
    } else {
      if (Math.abs(zooming) > .001) { const part = zooming * (1 - Math.exp(-step / 65)); zooming -= part; view = hold(zoomAt(view, size, Math.exp(part), zx, zy, limits)); moving = true; } else zooming = 0;
      if (Math.hypot(vx, vy) > .02) { view = hold({ ...view, x: view.x - vx * step / view.scale, z: view.z - vy * step / view.scale }); const fade = Math.exp(-step / 190); vx *= fade; vy *= fade; moving = true; } else vx = vy = 0;
    }
    if (gaitNow !== gait.to) { gaitNow = gait.from + (gait.to - gait.from) * ease(Math.min(1, (time - gait.at) / 900)); gone.setAttribute('d', line(pathTo(gaitNow))); moving = true; }
    if (time < fresh) moving = true;
    if (paint(time)) moving = true;
    if (moving) stir(); else last = 0;
  };
  /** 画面中心不离开地图，也不离开网址写得出来的范围，不然分享出去会偏 */
  const hold = (next: Plane): Plane => {
    const held = keepIn(next, flat); if (!slant) return held;
    const [x, z] = unproject(lens, held.x, held.z, slant.ground), [u, v] = project(lens, [Math.min(REACH.east, Math.max(REACH.west, x)), slant.ground, Math.min(REACH.south, Math.max(REACH.north, z))]);
    return { ...held, x: u, z: v };
  };
  const calm = (): void => { flight = undefined; zooming = vx = vy = 0; };
  const home = (): Plane => fitTo(size, host.inset(), flat.origin[0] + flat.width / flat.density / 2, flat.origin[1] + flat.height / flat.density / 2, flat.width / flat.density, flat.height / flat.density);
  const planeFor = ({ item, stop, spot }: Goal): Plane => {
    const cap = (plane: Plane): Plane => ({ ...plane, scale: Math.min(limits[1], plane.scale) });
    /** 站在地上看这一片；斜着看，进深会压扁 */
    const near = (at: Vec3, span: number): Plane => { const [x, z] = project(lens, at); return cap(fitTo(size, host.inset(), x, z, span, angled ? span * .62 : span)); };
    if (stop !== undefined) { const { at: [x, z] } = walk[stop]!; return near([x, GROUND, z], 190); }
    if (spot?.x !== undefined && spot.z !== undefined) { const [x, z] = project(lens, [spot.x, spot.y ?? GROUND, spot.z]); return { x, z, scale: Math.min(limits[1], Math.max(limits[0], spot.scale ?? 2)) }; }
    if (!item) return home();
    const own = slant && namedBuildings.find(({ no, label }) => no === item.no && !label); // 有高有低的楼，连屋顶一起装进来
    if (!own) return near([item.at[0], item.kind === 'building' || !slant ? item.at[1] : GROUND, item.at[2]], item.span);
    const points = cornersOf(boxOf(own)).map((point) => project(lens, point)), us = points.map(([u]) => u), vs = points.map(([, v]) => v), [l, r, t, b] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    return cap(fitTo(size, host.inset(), (l + r) / 2, (t + b) / 2, (r - l) * 1.45, (b - t) * 1.45));
  };
  const go = (next: Goal, instant = false): void => {
    goal = next; calm();
    const to = hold(planeFor(next));
    if (instant || host.reduced) view = to; else flight = { from: view, to, at: performance.now(), span: 620 + Math.min(700, Math.hypot(to.x - view.x, to.z - view.z)) };
    stir();
  };
  const unlisten = listen(frame, {
    start() { touched = true; calm(); },
    drag(dx, dy) { view = hold({ ...view, x: view.x - dx / view.scale, z: view.z - dy / view.scale }); stir(); },
    pinch(factor, _turn, dx, dy, x, y) { view = hold(zoomAt({ ...view, x: view.x - dx / view.scale, z: view.z - dy / view.scale }, size, factor, x, y, limits)); stir(); },
    wheel(factor, x, y) { touched = true; flight = undefined; vx = vy = 0; zx = x; zy = y; zooming += Math.log(factor); stir(); },
    tap(x, y) { const at = toBlock(view, size, x, y); host.onPick(pick(at.x, at.z)); },
    twice(x, y) { flight = { from: view, to: hold(zoomAt(view, size, 2, x, y, limits)), at: performance.now(), span: host.reduced ? 1 : 320 }; stir(); },
    end(x, y) { if (host.reduced) return; vx = x; vy = y; stir(); }
  });
  /** 画布最多两倍：三倍屏上看不出差别，要取的图却多一倍多 */
  const sharp = (): number => Math.min(2, devicePixelRatio || 1);
  const resize = (): void => {
    if (ready && size.width === frame.clientWidth && size.height === frame.clientHeight && density === sharp()) { stir(); return; }
    size = { width: Math.max(1, frame.clientWidth), height: Math.max(1, frame.clientHeight) }; density = sharp();
    canvas.width = Math.round(size.width * density); canvas.height = Math.round(size.height * density);
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    limits = [home().scale * .7, slant ? 24 : 12];
    if (!touched) view = hold(planeFor(goal));
    if (ready) paint(); // 改大小会清空画布，当场补画，不闪
    stir();
  };
  resize(); go(first, true);
  return {
    view: '2d', go, resize, ...(slant && { lean: { heading: slant.heading, el: Math.min(88, slant.el) } }),
    // 斜着看，名称只排得下一层，比全景再放大一半才一栋一栋写；从正上方看排得开，稍微放大就写
    brink: () => (slant ? home().scale * (angled ? 1.5 : 1.1) : 1.05),
    where: () => {
      const { x: u, z: v, scale } = flight?.to ?? view; if (!slant) return { x: u, z: v, scale };
      const y = heightAt(u * slant.density, v * slant.density), [x, z] = unproject(lens, u, v, y); return { x, z, scale, ...(y > slant.ground + .5 && { y }) };
    },
    at: (point: Vec3) => { const [u, v] = project(lens, point); return { ...toScreen(view, size, u, v), far: 0 }; },
    zoom(by) { touched = true; flight = undefined; zx = size.width / 2; zy = size.height / 2; if (host.reduced) view = hold(zoomAt(view, size, 2 ** by, zx, zy, limits)); else zooming += by * Math.LN2 * .8; stir(); },
    heading: () => slant?.heading ?? 0, turn() { /* 只有一个角度 */ }, move(x, y) { touched = true; calm(); view = hold({ ...view, x: view.x - x / view.scale, z: view.z - y / view.scale }); stir(); }, drag() { /* 只有移动 */ }, spin: () => false,
    sky(id, instant = false) { art.sky(id, instant || host.reduced); fresh = performance.now() + 1000; stir(); },
    walk(stop) { trail.toggleAttribute('data-on', stop !== undefined); if (stop === undefined) return; gait = { from: gaitNow, to: Math.max(3, walked(walk[stop]!.at)), at: host.reduced ? -Infinity : performance.now() }; stir(); },
    mark(id) { marked = id; trace(); for (const house of world.querySelectorAll('[data-house]')) house.toggleAttribute('data-on', house.getAttribute('data-house') === id); },
    close() { closed = true; cancelAnimationFrame(pending); unlisten(); shelf.close(); canvas.width = canvas.height = 0; canvas.remove(); svg.remove(); }
  };
}
