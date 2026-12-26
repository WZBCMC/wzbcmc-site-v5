/**
 * 2D 地图的取景：画面中心对着图上哪里、一格占多少像素。纯计算，不碰网页。
 *
 * 平移、缩放都在「图面」上算，图面的长度单位是一格方块。正俯视的图面就是方块坐标 (x, z)；
 * 斜视的图面由数据包给的矩阵投出来：同一点在图上的位置还跟它的高度 y 有关，反算时要把高度一起给出来。
 */
import type { Vec3 } from '../camera';
import type { Box, Flat, Tile } from './data';
/** [x 系数, y 系数, z 系数, 常数] */
export type Row = readonly [x: number, y: number, z: number, shift: number];
export interface Matrix { readonly u: Row; readonly v: Row }
/** 正俯视：图面就是方块坐标 */
export const TOP: Matrix = { u: [1, 0, 0, 0], v: [0, 0, 1, 0] };
/** 世界里的一点画在图上哪里 */
export const project = ({ u, v }: Matrix, [x, y, z]: Vec3): readonly [u: number, v: number] => [u[0] * x + u[1] * y + u[2] * z + u[3], v[0] * x + v[1] * y + v[2] * z + v[3]];
/** 反过来：图上一点，在高度 y 那一层是世界里的哪一格 */
export const unproject = ({ u: [a, b, c, d], v: [e, f, g, h] }: Matrix, u: number, v: number, y: number): readonly [x: number, z: number] => { const p = u - b * y - d, q = v - f * y - h, det = a * g - c * e; return [(p * g - c * q) / det, (a * q - p * e) / det]; };
/** 图上的长度单位从像素换成格 */
export const shrink = ({ u, v }: Matrix, by: number): Matrix => { const each = (row: Row): Row => [row[0] / by, row[1] / by, row[2] / by, row[3] / by]; return { u: each(u), v: each(v) }; };
/** 某一层高度上的 (x, z) 到画布的六个系数，直接交给 setTransform 或 SVG 的 matrix() */
export const layAt = ({ u, v }: Matrix, y: number, scale: number, left: number, top: number): readonly [a: number, b: number, c: number, d: number, e: number, f: number] => [u[0] * scale, v[0] * scale, u[2] * scale, v[2] * scale, left + (u[1] * y + u[3]) * scale, top + (v[1] * y + v[3]) * scale];
/** 图上这一点朝里看过去，最先碰到这个方盒子的多高处；碰不到返回 undefined。镜头在上面，所以越高越先碰到 */
export const strike = (matrix: Matrix, u: number, v: number, { min, max }: Box): number | undefined => {
  let low = min[1], high = max[1]; const from = unproject(matrix, u, v, 0), one = unproject(matrix, u, v, 1);
  for (const [k, axis] of [[0, 0], [1, 2]] as const) {
    const start = from[k], step = one[k] - start;
    if (Math.abs(step) < 1e-9) { if (start < min[axis] || start > max[axis]) return undefined; continue; }
    const a = (min[axis] - start) / step, b = (max[axis] - start) / step; low = Math.max(low, Math.min(a, b)); high = Math.min(high, Math.max(a, b));
  }
  return high >= low ? high : undefined;
};
export interface Plane { readonly x: number; readonly z: number; readonly scale: number }
/** 画面大小；x、y 是没被面板挡住的那块的正中，不填就是整个画面的正中 */
export interface Frame { readonly width: number; readonly height: number; readonly x?: number; readonly y?: number }
/** 四边被面板占掉多少 */
export interface Inset { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export const NONE: Inset = { left: 0, top: 0, right: 0, bottom: 0 };
export const toScreen = (view: Plane, frame: Frame, x: number, z: number): { x: number; y: number } => ({ x: (x - view.x) * view.scale + frame.width / 2, y: (z - view.z) * view.scale + frame.height / 2 });
export const toBlock = (view: Plane, frame: Frame, x: number, y: number): { x: number; z: number } => ({ x: (x - frame.width / 2) / view.scale + view.x, z: (y - frame.height / 2) / view.scale + view.z });
/** 以屏幕上某一点为中心缩放：那一点下面的方块不动 */
export function zoomAt(view: Plane, frame: Frame, factor: number, x: number, y: number, limits: readonly [number, number]): Plane {
  const scale = Math.min(limits[1], Math.max(limits[0], view.scale * factor)), at = toBlock(view, frame, x, y);
  return { scale, x: at.x - (x - frame.width / 2) / scale, z: at.z - (y - frame.height / 2) / scale };
}
/** 某一块地方放进没被面板挡住的画面里 */
export function fitTo(frame: Frame, inset: Inset, x: number, z: number, width: number, height: number): Plane {
  const w = Math.max(80, frame.width - inset.left - inset.right), h = Math.max(80, frame.height - inset.top - inset.bottom), scale = Math.min(w / width, h / height);
  return { scale, x: x - (inset.left - inset.right) / 2 / scale, z: z - (inset.top - inset.bottom) / 2 / scale };
}
/** 画面中心不离开地图 */
export const keepIn = (view: Plane, flat: Pick<Flat, 'origin' | 'width' | 'height' | 'density'>): Plane => {
  const [x, z] = flat.origin, hold = (value: number, low: number, size: number): number => Math.min(low + size / flat.density, Math.max(low, value));
  return { ...view, x: hold(view.x, x, flat.width), z: hold(view.z, z, flat.height) };
};
/** 画面里看得到的分块，离中心近的在前。清单里没有的块本来就是空白，不会出现 */
export function tilesIn(tiles: readonly Tile[], flat: Pick<Flat, 'origin' | 'density' | 'tile'>, view: Plane, frame: Frame): readonly Tile[] {
  const size = flat.tile / flat.density, a = toBlock(view, frame, 0, 0), b = toBlock(view, frame, frame.width, frame.height);
  const left = (tile: Tile): number => flat.origin[0] + tile.x * size, top = (tile: Tile): number => flat.origin[1] + tile.z * size;
  return tiles.filter((tile) => left(tile) < b.x && left(tile) + size > a.x && top(tile) < b.z && top(tile) + size > a.z)
    .sort((p, q) => Math.hypot(left(p) + size / 2 - view.x, top(p) + size / 2 - view.z) - Math.hypot(left(q) + size / 2 - view.x, top(q) + size / 2 - view.z));
}
export const between = (from: Plane, to: Plane, t: number): Plane => {
  // 走远路时先拉高一点再落下，看得清是从哪里到哪里
  const far = Math.hypot(to.x - from.x, to.z - from.z) * Math.min(from.scale, to.scale), dip = 1 - Math.min(.45, far / 3000) * Math.sin(Math.PI * t);
  return { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t, scale: from.scale * (to.scale / from.scale) ** t * dip };
};
