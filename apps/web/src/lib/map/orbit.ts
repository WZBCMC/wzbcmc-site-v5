/**
 * 3D 地图的镜头：看着一点、离多远、朝哪边、往下看几度。
 * 走动时不穿墙、不钻地、不贴着墙：眼睛离墙面和地面至少留出一段，快碰到时靠近一点让过去，离开后再退回来。
 */
import { lerp, turn, type Vec3 } from '../camera';
import type { Box } from './data';
import { REACH } from './link';
import type { Plane, Frame, Inset } from './plane';
import { GROUND, type Pose } from './places';

export const FOV = 50;
const RAD = Math.PI / 180, TAN = Math.tan(FOV / 2 * RAD);
/** 离墙留多少格；离屋顶、地面留多少格 */
export const PAD = 1.75, RISE = 1.6;
export const NEAREST = 5, FARTHEST = 1900;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** 镜头朝前的方向 */
export const ahead = ({ heading, el }: Pick<Pose, 'heading' | 'el'>): Vec3 => { const h = heading * RAD, e = el * RAD; return [Math.sin(h) * Math.cos(e), -Math.sin(e), -Math.cos(h) * Math.cos(e)]; };
export const eyeOf = (pose: Pose): Vec3 => { const way = ahead(pose); return [0, 1, 2].map((k) => pose.target[k]! - way[k]! * pose.dist) as unknown as Vec3; };
/**
 * 镜头在世界里的矩阵（按列存放：右、上、后、位置），直接由机位算。
 * 不能用 three 的 lookAt：它按 matrixWorld 里的位置算方向，矩阵由我们自己写时那是上一帧的位置，镜头一动视线就偏，停下又弹回来。
 */
export const cameraMatrix = (pose: Pose): readonly number[] => {
  const [x, y, z] = ahead(pose), [ex, ey, ez] = eyeOf(pose), h = pose.heading * RAD, rx = Math.cos(h), rz = Math.sin(h);
  return [rx, 0, rz, 0, -rz * y, rz * x - rx * z, rx * y, 0, -x, -y, -z, 0, ex, ey, ez, 1];
};
/** 离得远时不让镜头趴到贴地：那样只剩一片屋顶和天 */
const lowest = (dist: number): number => 3 + 11 * clamp((dist - 40) / 200, 0, 1);
export const tidy = (pose: Pose): Pose => ({ target: [clamp(pose.target[0], REACH.west, REACH.east), clamp(pose.target[1], GROUND, 40), clamp(pose.target[2], REACH.north, REACH.south)], dist: clamp(pose.dist, NEAREST, FARTHEST), heading: ((pose.heading % 360) + 360) % 360, el: clamp(pose.el, lowest(pose.dist), 88) });

/** 每一格最高的实心面在多高（树叶不算），从轻壳里量出来。top[(z - z0) * width + x - x0] */
export interface Terrain { readonly x: number; readonly z: number; readonly width: number; readonly height: number; readonly top: Int16Array; /** 树冠从多高到多高，没有树的地方 crown 是 -99 */ readonly crown?: Int16Array; readonly skirt?: Int16Array }
export const topAt = (terrain: Terrain | undefined, x: number, z: number): number => {
  if (!terrain) return GROUND;
  const i = Math.floor(x) - terrain.x, j = Math.floor(z) - terrain.z;
  return i < 0 || j < 0 || i >= terrain.width || j >= terrain.height ? GROUND : terrain.top[j * terrain.width + i]!;
};
/** 这一点在不在树叶里 */
export const inLeaves = ({ x: x0, z: z0, width, height, crown, skirt }: Terrain, x: number, y: number, z: number): boolean => {
  const i = Math.floor(x) - x0, j = Math.floor(z) - z0, at = j * width + i;
  return !!crown && !!skirt && i >= 0 && j >= 0 && i < width && j < height && y < crown[at]! + .5 && y > skirt[at]! - .5;
};
/** 眼睛能不能待在这里。有高度图就逐格看（中庭、楼间能进）；还没有时先用建筑外框 */
export function blocked(eye: Vec3, terrain: Terrain | undefined, boxes: readonly Box[], pad = PAD, rise = RISE): boolean {
  const [x, y, z] = eye;
  if (y < GROUND + rise) return true;
  if (!terrain) return boxes.some(({ min, max }) => x > min[0] - pad && x < max[0] + pad && y < max[1] + rise && y > min[1] && z > min[2] - pad && z < max[2] + pad);
  if (y < topAt(terrain, x, z) + rise) return true;
  for (const dx of [-pad, 0, pad]) for (const dz of [-pad, 0, pad]) if ((dx || dz) && y < topAt(terrain, x + dx, z + dz) + .3) return true;
  return false;
}
export interface World { readonly terrain?: Terrain | undefined; readonly boxes: readonly Box[] }
/** 手动走动时的镜头：pose 是现在画的，want 是手想让它去的，tight 是刚被墙推近过、还没退回原来的远近 */
export interface Rig { readonly pose: Pose; readonly want: Pose; readonly tight: boolean }
/** 跟手有多快；碰过墙以后慢慢放回原来的远近，免得一伸一缩（毫秒） */
const SWIFT = 60, LOOSE = 480;
const bend = (from: number, to: number): number => turn(from, to) - from;
/**
 * 往 want 走一帧。分成小步，每步眼睛最多动一格多，所以画面总是连着的，不会一下跳到墙的另一边：
 * 前面有墙就靠近一点接着转，离开墙再慢慢退回原来的远近；实在过不去就贴着滑，或者停住。
 */
export function follow({ pose, want: asked, tight }: Rig, ms: number, { terrain, boxes }: World): Rig {
  const want = tidy(asked);
  const free = (one: Pose, more = 0): boolean => !blocked(eyeOf(one), terrain, boxes, PAD + more, RISE + more);
  const k = 1 - Math.exp(-ms / SWIFT), turned = bend(pose.heading, want.heading) * k, raised = (want.el - pose.el) * k, moved = [0, 1, 2].map((i) => (want.target[i]! - pose.target[i]!) * k), further = Math.log(want.dist / pose.dist);
  const zoomed = further > 0 && tight ? further * (1 - Math.exp(-ms / LOOSE)) : further * k, reach = pose.dist * RAD;
  if (Math.hypot(...moved) + (Math.abs(turned) + Math.abs(raised)) * reach + Math.abs(zoomed) * pose.dist < .0015 && Math.abs(turned) + Math.abs(raised) < .002) {
    return { pose: free(want) || !free(pose) ? want : pose, want, tight };
  }
  if (!free(pose)) { const out = tidy({ target: pose.target.map((v, i) => v + moved[i]!) as unknown as Vec3, dist: pose.dist * Math.exp(zoomed), heading: pose.heading + turned, el: pose.el + raised }); return { pose: out, want, tight }; } // 本来就卡在里面（比如数据刚到），让人走得出来
  const count = Math.min(48, Math.max(1, Math.ceil((Math.hypot(...moved) + Math.hypot(turned, raised) * reach + Math.abs(zoomed) * pose.dist) / 1.2)));
  let one = pose, hit = false;
  for (let i = 0; i < count; i++) {
    const next = tidy({ target: one.target.map((v, j) => v + moved[j]! / count) as unknown as Vec3, dist: one.dist * Math.exp(zoomed / count), heading: one.heading + turned / count, el: one.el + raised / count });
    // 刚碰过墙时，要多留出半格才往回放，贴着凹凸不平的墙转也不会一颤一颤
    if (free(next, next.dist > one.dist && tight ? .5 : 0)) { one = next; continue; }
    const held = { ...next, dist: Math.min(next.dist, one.dist) }, closer = (by: number): boolean => held.dist * by >= NEAREST && free({ ...held, dist: held.dist * by });
    hit = hit || !free(next);
    if (free(held)) { one = held; continue; }
    const by = [.996, .988, .975].find(closer);
    if (by) { one = { ...held, dist: held.dist * by }; continue; }
    // 要靠近很多才转得过去：先原地往前挪，挪够了再转，不一下跳过去
    const inward = { ...one, dist: one.dist * .982 };
    if ([.94, .88, .8, .72, .64, .56, .48, .4].some(closer) && free(inward)) { one = inward; continue; }
    const slide = [{ ...one, el: next.el }, { ...one, heading: next.heading }, { ...one, target: [next.target[0], one.target[1], one.target[2]] as Vec3 }, { ...one, target: [one.target[0], one.target[1], next.target[2]] as Vec3 }].find((side) => eyeGap(side, one) > 1e-4 && free(side));
    if (!slide) break;
    one = slide;
  }
  if (!hit) return { pose: one, want, tight: tight && one.dist < want.dist * .995 };
  // 被墙拦下的那部分只记一点点，松手以后不会自己再走一大截
  const lag = [0, 1, 2].map((i) => want.target[i]! - one.target[i]!), far = Math.hypot(...lag), most = 4 + one.dist * .12, part = far > most ? most / far : 1;
  return { pose: one, tight: true, want: { target: one.target.map((v, i) => v + lag[i]! * part) as unknown as Vec3, dist: want.dist, heading: one.heading + clamp(bend(one.heading, want.heading), -24, 24), el: one.el + clamp(want.el - one.el, -10, 10) } };
}
/** 两个机位的眼睛离多远 */
export const eyeGap = (a: Pose, b: Pose): number => { const p = eyeOf(a), q = eyeOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
/** 换个朝向：被墙挡住就靠近一点，再不行才抬高 */
export const facing = (pose: Pose, world: World): Pose => [1, .9, .8, .7, .6, .5, .4].map((by) => tidy({ ...pose, dist: pose.dist * by })).find((one) => one.dist >= NEAREST && !blocked(eyeOf(one), world.terrain, world.boxes)) ?? settle(pose, world);
/** 直接跳到某个机位（链接、2D 换过来）时用：要是落在楼里，先往上抬，再往后退，直到露天 */
export function settle(pose: Pose, { terrain, boxes }: World): Pose {
  const aim = tidy(pose), free = (one: Pose): boolean => !blocked(eyeOf(one), terrain, boxes);
  for (let grow = 1; grow < 6; grow *= 1.35) for (let el = aim.el; el <= 80; el += 4) { const one = tidy({ ...aim, el, dist: aim.dist * grow }); if (free(one)) return one; }
  return { ...aim, el: 80, dist: Math.max(aim.dist, 160) };
}
/** 从眼睛看过去，中间有没有楼和树挡着。走进要看的那栋楼（inside）就算看到了 */
export function sees(eye: Vec3, to: Vec3, { terrain }: Pick<World, 'terrain'>, inside?: Box, leaves = true): boolean {
  if (!terrain) return true;
  const [ex, ey, ez] = eye, dx = to[0] - ex, dy = to[1] - ey, dz = to[2] - ez, steps = Math.ceil(Math.hypot(dx, dy, dz) / 1.4); // 换地方时一次要量上千条线，这里不建数组
  for (let i = 0; i < steps - 1; i++) {
    const x = ex + dx * i / steps, y = ey + dy * i / steps, z = ez + dz * i / steps;
    if (inside && x > inside.min[0] - 2 && x < inside.max[0] + 2 && z > inside.min[2] - 2 && z < inside.max[2] + 2 && y < inside.max[1] + 2) return true;
    if (y < topAt(terrain, x, z) || leaves && inLeaves(terrain, x, y, z)) return false;
  }
  return true;
}
/** 镜头跟前空不空：画面四角、四边的方向上，走到目标的六成远还没碰到东西的占几成 */
export function roomy(pose: Pose, world: World): number {
  const eye = eyeOf(pose), way = ahead(pose), h = pose.heading * RAD, right: Vec3 = [Math.cos(h), 0, Math.sin(h)], reach = pose.dist * .6;
  const tries = [-.6, -.3, .3, .6].flatMap((u) => [-.3, .15].map((v) => [0, 1, 2].map((k) => eye[k]! + (way[k]! + right[k]! * u + (k === 1 ? v : 0)) * reach) as unknown as Vec3));
  return tries.filter((to) => sees(eye, to, world)).length / tries.length;
}
/** 给定的机位要是被挡住，就在旁边找一个看得清的：先微微转、微微抬，实在不行再绕远一点 */
export function clearView(tries: readonly Pose[], points: readonly Vec3[], world: World, inside?: Box, turns: readonly number[] = [0, 15, -15, 30, -30, 45, -45, 65, -65, 90, -90, 135, -135, 180], lifts: readonly number[] = [0, 7, 14, 24, 36]): Pose {
  let best = settle(tries[0]!, world), most = -Infinity;
  tries.forEach((one, i) => { for (const by of turns) for (const up of lifts) {
    const cost = i * .06 + Math.abs(by) / 15 * .035 + up / 7 * .045, pose = tidy({ ...one, heading: one.heading + by, el: Math.min(78, one.el + up) }), eye = eyeOf(pose);
    if (1 - cost <= most || blocked(eye, world.terrain, world.boxes) || (world.terrain && [-1.5, 1.5].some((k) => inLeaves(world.terrain!, eye[0] + k, eye[1], eye[2] + k)))) continue;
    const score = points.filter((point) => sees(eye, point, world, inside)).length / points.length + (roomy(pose, world) - 1) * .5 - cost;
    if (score > most) { most = score; best = pose; }
  } });
  return best;
}
/** 调远近、挪一挪，让这些点刚好都在没被面板挡住的那块画面里 */
export function frameUp(pose: Pose, points: readonly Vec3[], frame: Frame, inset: Inset): Pose {
  let one = pose;
  const wide = Math.max(80, frame.width - inset.left - inset.right), high = Math.max(80, frame.height - inset.top - inset.bottom), middle = { ...frame, x: inset.left + wide / 2, y: inset.top + high / 2 };
  for (let i = 0; i < 60; i++) { // 近处的点动得比远处快，一次只走六成，慢慢靠拢
    const seen = points.map((point) => onScreen(one, middle, point)).filter((at) => at !== null);
    if (seen.length < points.length) { one = { ...one, dist: one.dist * 1.4 }; continue; }
    const xs = seen.map(({ x }) => x), ys = seen.map(({ y }) => y), left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const k = 2 * TAN * one.dist / frame.height, side = ((left + right) / 2 - middle.x) * k * .6, front = (middle.y - (top + bottom) / 2) * k * .6 / Math.max(.35, Math.sin(one.el * RAD)), h = one.heading * RAD;
    one = { ...one, dist: one.dist * Math.max((right - left) / wide, (bottom - top) / high) ** .6, target: [one.target[0] + side * Math.cos(h) + front * Math.sin(h), one.target[1], one.target[2] + side * Math.sin(h) - front * Math.cos(h)] };
  }
  return { ...one, dist: Math.min(FARTHEST, one.dist * 1.03) };
}
export const ease = (t: number): number => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
export const between = (from: Pose, to: Pose, t: number): Pose => {
  const far = Math.hypot(to.target[0] - from.target[0], to.target[2] - from.target[2]), hop = Math.min(1, far / 260) * Math.sin(Math.PI * t);
  return {
    target: [0, 1, 2].map((k) => lerp(from.target[k]!, to.target[k]!, t)) as unknown as Vec3,
    dist: from.dist * (to.dist / from.dist) ** t + hop * Math.min(240, far * .35), heading: lerp(from.heading, turn(from.heading, to.heading), t), el: lerp(from.el, to.el, t) + hop * 14
  };
};

/** 眼睛抬高 by 格，还看着同一点 */
const lift = (pose: Pose, by: number): Pose => { if (by < .01) return pose; const flat = pose.dist * Math.cos(pose.el * RAD), high = pose.dist * Math.sin(pose.el * RAD) + by; return { ...pose, dist: Math.hypot(flat, high), el: Math.atan2(high, flat) / RAD }; };
/** 镜头这会儿走得多快（每毫秒）：dist 是远近的对数 */
export interface Drift { readonly target: Vec3; readonly dist: number; readonly heading: number; readonly el: number }
export const STILL: Drift = { target: [0, 0, 0], dist: 0, heading: 0, el: 0 };
export const driftOf = (from: Pose, to: Pose, ms: number): Drift => ms <= 0 ? STILL : { target: [0, 1, 2].map((i) => (to.target[i]! - from.target[i]!) / ms) as unknown as Vec3, dist: Math.log(to.dist / from.dist) / ms, heading: bend(from.heading, to.heading) / ms, el: (to.el - from.el) / ms };
/**
 * 从 from 飞到 to，返回第几毫秒在哪里。
 * 半路改主意时带着原来的速度拐过去（drift），不会先顿一下；路上有楼就从楼顶上面过，不从楼里穿。
 */
export function flightTo(from: Pose, to: Pose, span: number, { terrain, boxes }: World, drift: Drift = STILL): (ms: number) => Pose {
  const FADE = 120, STEPS = 72;
  const plain = (ms: number): Pose => {
    if (ms >= span) return to;
    const glide = FADE * (1 - Math.exp(-ms / FADE));
    return between({ target: from.target.map((v, i) => v + drift.target[i]! * glide) as unknown as Vec3, dist: from.dist * Math.exp(drift.dist * glide), heading: from.heading + drift.heading * glide, el: clamp(from.el + drift.el * glide, 3, 88) }, to, ease(Math.max(0, ms / span)));
  };
  // 先把一路上哪里要抬多高量好，再往两边摊匀，升降才平缓
  const need = Array.from({ length: STEPS + 1 }, (_, i) => {
    const eye = eyeOf(plain(span * i / STEPS)), [x, y, z] = eye;
    if (!blocked(eye, terrain, boxes, PAD, RISE)) return 0;
    const roofs = terrain ? [-3, 0, 3].flatMap((dx) => [-3, 0, 3].map((dz) => topAt(terrain, x + dx, z + dz))) : boxes.filter(({ min, max }) => x > min[0] - 3 && x < max[0] + 3 && z > min[2] - 3 && z < max[2] + 3).map(({ max }) => max[1]);
    return Math.max(0, Math.max(GROUND, ...roofs) + RISE + 2 - y);
  });
  const around = (list: readonly number[], i: number, by: number): readonly number[] => list.slice(Math.max(0, i - by), i + by + 1), wide = need.map((_, i) => Math.max(...around(need, i, 6)));
  const raise = need.map((_, i) => { const near = around(wide, i, 6); return near.reduce((sum, v) => sum + v, 0) / near.length * Math.min(1, i / 5, (STEPS - i) / 5); });
  return (ms) => { if (ms >= span) return to; const at = Math.max(0, ms / span * STEPS), i = Math.min(STEPS - 1, Math.floor(at)); return lift(plain(ms), lerp(raise[i]!, raise[i + 1]!, at - i)); };
}

/** 看得到的高度换算成镜头远近：2D 和 3D 互换时画面里装下的范围差不多大 */
export const distFor = (blocks: number): number => blocks / 2 / TAN;
/** 3D → 2D：用镜头看着的那一点，不是镜头自己站的地方 */
export const toPlane = (pose: Pose, frame: Frame): Plane => ({ x: pose.target[0], z: pose.target[2], scale: clamp(frame.height / (2 * TAN * pose.dist), .3, 10) });
/** 2D → 3D：用画面中心；那里要是一栋楼，就看着楼顶，镜头抬到楼外面 */
export function toPose(plane: Plane, frame: Frame, world: World, heading = 0): Pose {
  const top = world.terrain ? topAt(world.terrain, plane.x, plane.z) : Math.max(GROUND, ...world.boxes.filter(({ min, max }) => plane.x > min[0] && plane.x < max[0] && plane.z > min[2] && plane.z < max[2]).map(({ max }) => max[1]));
  return settle({ target: [plane.x, top > GROUND + 6 ? top : GROUND + 2, plane.z], dist: Math.max(28, distFor(frame.height / plane.scale)), heading, el: 48 }, world);
}
// —— 手势：都是「现在的机位 + 手的动作 → 想去的机位」，手原路退回，机位也原路退回 ——
/** 横着、竖着拖一个像素转几度 */
const TURN = .28, TILT = .2;
/** 拖着转：近处的楼跟着手走，和沙盘一致。往右拖，朝向变大；往下拖，抬高往下看 */
export const swung = (pose: Pose, dx: number, dy: number): Pose => ({ ...pose, heading: pose.heading + dx * TURN, el: pose.el + dy * TILT });
/** 屏幕上拖多远，地面就跟着走多远；以画面正中为准，height 是画面多高 */
export const panned = (pose: Pose, height: number, dx: number, dy: number): Pose => {
  const k = 2 * TAN * pose.dist / height, h = pose.heading * RAD, side = -dx * k, front = dy * k / Math.max(.35, Math.sin(pose.el * RAD)), [x, y, z] = pose.target;
  return { ...pose, target: [x + side * Math.cos(h) + front * Math.sin(h), y, z + side * Math.sin(h) - front * Math.cos(h)] };
};
/** 缩放时不动的那一点：屏幕上这里看到的地面或楼。太远的取到四倍远近为止，朝着天就没有 */
export function pivotAt(pose: Pose, frame: Frame, x: number, y: number, terrain?: Terrain): Vec3 | undefined {
  const { from, to } = rayAt(pose, frame, x, y), reach = pose.dist * 4, at = (t: number): Vec3 => [from[0] + to[0] * t, from[1] + to[1] * t, from[2] + to[2] * t];
  const under = (t: number): boolean => { const [px, py, pz] = at(t); return py <= Math.max(GROUND, topAt(terrain, px, pz)); };
  for (let last = 0, t = 1; last < reach; last = t, t = Math.min(reach, t + Math.max(1, t * .012))) {
    if (!under(t)) continue;
    let near = last, far = t; for (let i = 0; i < 16; i++) { const half = (near + far) / 2; if (under(half)) far = half; else near = half; } // 找准，不然一进一出会差一点
    return at(far);
  }
  return to[1] < 0 ? at(reach) : undefined;
}
/** 拉近 factor 倍（小于 1 是拉远），pivot 在屏幕上不动；不给就朝画面正中。先放大再缩小同样的倍数，回到原样 */
export function zoomed(pose: Pose, factor: number, pivot?: Vec3): Pose {
  const dist = clamp(pose.dist / factor, NEAREST, FARTHEST), by = dist / pose.dist;
  if (!pivot) return { ...pose, dist };
  const target = pose.target.map((v, i) => pivot[i]! + (v - pivot[i]!) * by) as unknown as Vec3, way = ahead(pose), slide = (clamp(target[1], GROUND, 40) - target[1]) / way[1]; // 看着的点出了上下限，就沿着视线挪回来，画面不变
  return Math.abs(slide) < 1e-9 ? { ...pose, dist, target } : { ...pose, dist: Math.max(NEAREST, dist + slide), target: target.map((v, i) => v + way[i]! * slide) as unknown as Vec3 };
}
/** 松手以后滑多远：慢慢松手照手的速度，甩得再快也不超过 most（像素每毫秒） */
export const coast = (vx: number, vy: number, most: number): readonly [vx: number, vy: number] => { const fast = Math.hypot(vx, vy), k = fast ? most * Math.tanh(fast / most) / fast : 0; return [vx * k, vy * k]; };
/** 滑行每过这么多毫秒慢到三分之一左右；转最多再转 36° 上下，移动最多再走 270 像素上下 */
export const GLIDE = 170, FLING = { turn: 36 / TURN / GLIDE, move: 1.6 };

/** 从眼睛穿过屏幕上一点的方向 */
export function rayAt(pose: Pose, frame: Frame, x: number, y: number): { readonly from: Vec3; readonly to: Vec3 } {
  const way = ahead(pose), h = pose.heading * RAD, right: Vec3 = [Math.cos(h), 0, Math.sin(h)];
  const up: Vec3 = [right[1] * way[2] - right[2] * way[1], right[2] * way[0] - right[0] * way[2], right[0] * way[1] - right[1] * way[0]];
  const k = 2 * TAN / frame.height, u = (x - (frame.x ?? frame.width / 2)) * k, v = ((frame.y ?? frame.height / 2) - y) * k;
  return { from: eyeOf(pose), to: [0, 1, 2].map((k) => way[k]! + right[k]! * u + up[k]! * v) as unknown as Vec3 };
}
/** 空间里一点画在屏幕哪里；在背后返回 null */
export function onScreen(pose: Pose, frame: Frame, point: Vec3): { readonly x: number; readonly y: number; readonly far: number } | null {
  const way = ahead(pose), eye = eyeOf(pose), h = pose.heading * RAD, right: Vec3 = [Math.cos(h), 0, Math.sin(h)], up: Vec3 = [right[1] * way[2] - right[2] * way[1], right[2] * way[0] - right[0] * way[2], right[0] * way[1] - right[1] * way[0]];
  const d = [0, 1, 2].map((k) => point[k]! - eye[k]!), dot = (v: Vec3): number => d[0]! * v[0] + d[1]! * v[1] + d[2]! * v[2], far = dot(way);
  return far < 1 ? null : { x: (frame.x ?? frame.width / 2) + dot(right) / far / TAN * frame.height / 2, y: (frame.y ?? frame.height / 2) - dot(up) / far / TAN * frame.height / 2, far };
}
