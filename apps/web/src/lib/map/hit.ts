/**
 * 斜视图的点选图：和图面对齐的一张小灰度图，每个像素写着最靠前的那栋楼是几号，0 表示不是楼。
 * 没有登记名称的楼在图里也写 0；就算哪天写错了，这里也不认。
 */
import { namedBuildings } from '../buildings';
import type { Oblique } from './data';
import { idOf } from './places';

export interface Mask { readonly width: number; readonly height: number; /** 图面最清楚那一级 → 点选图 */ readonly scale: number; readonly data: Uint8Array; readonly ids: readonly string[] }
/** 图面上一点压着几号；在图外面、是空的都算 0 */
export const markAt = ({ width, height, scale, data }: Mask, u: number, v: number): number => { const x = Math.floor(u * scale), y = Math.floor(v * scale); return x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]!; };
/** 清单里的「b04」换成楼号；没登记名称的一律没有 */
export const houseOf = (ids: readonly string[], mark: number): number | undefined => { const no = Number(/^b(\d{2})$/.exec(ids[mark] ?? '')?.[1]); return namedBuildings.some((one) => one.no === no) ? no : undefined; };
/** 点中了哪一处（places.ts 的 id） */
export const itemAt = (mask: Mask, u: number, v: number): string | undefined => { const no = houseOf(mask.ids, markAt(mask, u, v)); return no === undefined ? undefined : idOf(no); };
/** 有的浏览器为了防跟踪会改读出来的像素。拿清单里的立足点对一遍，对不上就不用这张图 */
export const sound = (mask: Mask, anchors: Oblique['anchors']): boolean => { const own = Object.entries(anchors).filter(([id]) => mask.ids.includes(id)); return own.length > 0 && own.every(([id, [u, v]]) => mask.ids[markAt(mask, u, v)] === id); };

type Point = readonly [x: number, y: number];
/** 楼梯一样的边拉直：离直线不到 off 个像素的点都去掉 */
function straighten(points: readonly Point[], off: number): readonly Point[] {
  if (points.length < 3) return points;
  const [ax, ay] = points[0]!, [bx, by] = points.at(-1)!, long = Math.hypot(bx - ax, by - ay); let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) { const [x, y] = points[i]!, d = long ? Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / long : Math.hypot(x - ax, y - ay); if (d > far) { far = d; at = i; } }
  return far <= off ? [points[0]!, points.at(-1)!] : [...straighten(points.slice(0, at + 1), off).slice(0, -1), ...straighten(points.slice(at), off)];
}
/** 几号楼在图上的轮廓（点选图的像素坐标），一圈一圈；树挡出来的小洞和碎块不算 */
export function outlineOf({ width, height, data }: Mask, mark: number, off = 1.1, least = 60): readonly (readonly Point[])[] {
  if (!mark) return [];
  const is = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] === mark, next = new Map<number, number[]>(), wide = width + 1;
  const edge = (ax: number, ay: number, bx: number, by: number): void => { const key = ay * wide + ax, to = by * wide + bx; next.set(key, [...(next.get(key) ?? []), to]); };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (is(x, y)) { if (!is(x, y - 1)) edge(x, y, x + 1, y); if (!is(x + 1, y)) edge(x + 1, y, x + 1, y + 1); if (!is(x, y + 1)) edge(x + 1, y + 1, x, y + 1); if (!is(x - 1, y)) edge(x, y + 1, x, y); }
  const loops: (readonly Point[])[] = [];
  for (const start of [...next.keys()]) while (next.get(start)?.length) {
    const loop: Point[] = []; let at = start, area = 0;
    do { const to = next.get(at)!.pop()!, x = at % wide, y = Math.floor(at / wide); loop.push([x, y]); area += x * Math.floor(to / wide) - (to % wide) * y; at = to; } while (at !== start && next.get(at)?.length);
    if (Math.abs(area) / 2 < least) continue;
    const half = loop.reduce((best, [x, y], i) => { const d = Math.hypot(x - loop[0]![0], y - loop[0]![1]); return d > best[0] ? [d, i] : best; }, [0, 0])[1]!; // 从最远的一点分成两半再拉直，首尾不会缩成一条线
    loops.push([...straighten(loop.slice(0, half + 1), off).slice(0, -1), ...straighten([...loop.slice(half), loop[0]!], off).slice(0, -1)]);
  }
  return loops;
}
