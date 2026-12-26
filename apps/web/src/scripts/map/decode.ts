/**
 * 高清块（.ci）和轻壳的解码。在后台线程里跑，这里只有计算，测试直接调用。
 *
 * .ci：开头 32 字节是四种材质各有几个矩形、几个斜面；后面逐种材质按列存放：
 *   矩形：每个 16 字节（四个 u32），已经按六个朝向排好
 *   斜面、花草：每个 4 个顶点，每个顶点 28 字节
 */
import type { Terrain } from '../../lib/map/orbit';

export interface Slants { readonly count: number; readonly place: Int16Array<ArrayBuffer>; readonly uv: Int16Array<ArrayBuffer>; readonly normal: Int8Array<ArrayBuffer>; readonly light: Uint8Array<ArrayBuffer>; readonly tone: Uint8Array<ArrayBuffer>; readonly tile: Uint16Array<ArrayBuffer> }
export interface Group { /** 0 不透明，1 镂空，2 水，3 染色玻璃 */ readonly kind: number; readonly quads: Uint32Array<ArrayBuffer>; /** 六个朝向各从第几个开始，最后一个是总数 */ readonly turns: readonly number[]; readonly slants?: Slants }
const VERT = 28;

export function readChunk(buffer: ArrayBuffer): readonly Group[] {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 32) throw new Error('高清块不完整');
  const head = new Uint32Array(buffer, 0, 8);
  let at = 32;
  for (let kind = 0; kind < 4; kind++) at += head[kind * 2]! * 16 + head[kind * 2 + 1]! * 4 * VERT;
  if (at !== bytes.length) throw new Error('高清块长度不对');
  at = 32;
  const groups: Group[] = [];
  for (let kind = 0; kind < 4; kind++) {
    const n = head[kind * 2]!, m = head[kind * 2 + 1]! * 4, packed = new Uint8Array(n * 16);
    for (let column = 0; column < 16; column++, at += n) for (let i = 0, k = column; i < n; i++, k += 16) packed[k] = bytes[at + i]!;
    const quads = new Uint32Array(packed.buffer), turns = [0];
    for (let i = 0; i < n; i++) { const side = quads[i * 4 + 1]! >>> 20 & 7; while (turns.length <= side) turns.push(i); }
    while (turns.length < 7) turns.push(n);
    let slants: Slants | undefined;
    if (m) {
      const start = at, weave = <T extends Int16Array | Int8Array | Uint8Array | Uint16Array>(target: T, from: number, width: number, stride = width): T => {
        const out = new Uint8Array(target.buffer);
        for (let k = 0; k < width; k++) { const column = start + (from + k) * m; for (let i = 0, p = k; i < m; i++, p += stride) out[p] = bytes[column + i]!; }
        return target;
      };
      // 第 6、7 字节跟着位置一起放：第 6 字节是阳光
      slants = { count: m / 4, place: weave(new Int16Array(m * 4), 0, 8), uv: weave(new Int16Array(m * 2), 8, 4), normal: weave(new Int8Array(m * 4), 12, 4), light: weave(new Uint8Array(m * 4), 16, 4), tone: weave(new Uint8Array(m * 4), 20, 4), tile: weave(new Uint16Array(m * 2), 24, 4) };
      at += m * VERT;
    }
    if (n || m) groups.push({ kind, quads, turns, ...(slants && { slants }) });
  }
  return groups;
}

export interface Shell { readonly count: number; /** 每个矩形 8 个 u16：朝向和平面、两个坐标、空、宽、高、图集位置 */ readonly quads: Uint16Array<ArrayBuffer>; readonly origin: readonly [number, number, number]; readonly width: number; readonly height: number; readonly atlas: Uint8Array<ArrayBuffer>; readonly terrain: Terrain }

/** 展开轻壳，同时量出每一格最高的实心面。leaves：哪些材质是树叶（可以穿过去）；ground：地面高度图，补上树底下看不见的地方 */
export function readShell(data: ArrayBuffer, atlas: ArrayBuffer, leaves: readonly number[], ground?: ArrayBuffer): Shell {
  const bytes = new Uint8Array(data), size = new DataView(data).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))) as { quads: number; origin: [number, number, number]; atlas: [number, number]; shadow?: { width: number; height: number } };
  const { quads: n, origin, atlas: [width, height] } = head, body = bytes.subarray(4 + size), pixels = new Uint8Array(atlas), quads = new Uint16Array(n * 8);
  if (body.length !== n * 8 || pixels.length !== width * height * 4) throw new Error('轻壳长度不对');
  const w0 = head.shadow?.width ?? 1182, h0 = head.shadow?.height ?? 970, top = new Int16Array(w0 * h0).fill(-60), leafy = new Set(leaves), crown = new Int16Array(w0 * h0).fill(-99), skirt = new Int16Array(w0 * h0).fill(99), floor = ground && ground.byteLength === w0 * h0 ? new Uint8Array(ground) : undefined;
  if (floor) for (let i = 0; i < floor.length; i++) if (floor[i]) top[i] = floor[i]! - 66;
  const leaf = (at: number, y0: number): void => { if (y0 + 1 > crown[at]!) crown[at] = y0 + 1; if (y0 < skirt[at]!) skirt[at] = y0; };
  let x = 0, y = 0, row = 0;
  for (let i = 0; i < n; i++) {
    const of = (k: number): number => body[k * n + i]!, a = of(0) | of(1) << 8, u = of(2) | of(3) << 8, v = of(4) | of(5) << 8, w = of(6), h = of(7);
    if (x + w > width) { x = 0; y += row; row = 0; }
    if (!row) row = h;
    quads.set([a, u, v, 0, w, h, x, y], i * 8);
    if (a >> 12 === 3) { // 朝上的面
      const level = origin[1] + (a & 4095) + 1;
      for (let q = 0; q < h; q++) for (let p = 0; p < w; p++) {
        const at = (v + q) * w0 + u + p;
        if (leafy.has(pixels[((y + q) * width + x + p) * 4]!)) leaf(at, level - 1); else if (level > top[at]!) top[at] = level;
      }
    } else if (a >> 12 !== 2 && leafy.size) { // 树冠侧面：量出叶子最低长到哪里
      for (let q = 0; q < h; q++) for (let p = 0; p < w; p++) if (leafy.has(pixels[((y + q) * width + x + p) * 4]!)) leaf(a >> 12 < 2 ? (u + p) * w0 + (a & 4095) : (a & 4095) * w0 + u + p, origin[1] + v + q);
    }
    x += w;
  }
  return { count: n, quads, origin, width, height, atlas: pixels, terrain: { x: origin[0], z: origin[2], width: w0, height: h0, top, crown, skirt } };
}
export const buffersOf = (groups: readonly Group[]): ArrayBuffer[] => groups.flatMap(({ quads, slants }) => [quads.buffer, ...(slants ? [slants.place.buffer, slants.uv.buffer, slants.normal.buffer, slants.light.buffer, slants.tone.buffer, slants.tile.buffer] : [])]);
