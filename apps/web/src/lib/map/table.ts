/**
 * 校园像一块沙盘摆在桌上：这里按校园的边界算出落在桌面上的影子，2D 和 3D 用同一份。
 * tight 贴着边、颜色深，是压在桌上的那道影；wide 散得很开，是四周的一圈光和暗。都是 0 到 255，一格代表 step 个方块。
 */
import type { MapPack } from './data';
type Point = readonly [x: number, z: number];
export interface Shade { readonly x: number; readonly z: number; readonly step: number; readonly width: number; readonly height: number; readonly tight: Uint8Array; readonly wide: Uint8Array }

/** 点在不在一圈边线里面 */
const crossings = (z: number, ring: readonly Point[]): number[] => ring.flatMap(([ax, az], i) => { const [bx, bz] = ring[(i + 1) % ring.length]!; return (az > z) !== (bz > z) ? [ax + (bx - ax) * (z - az) / (bz - az)] : []; });
/** 横竖各抹一遍，抹三次就很接近真正的柔化 */
function soften(from: Float32Array, width: number, height: number, by: number): Uint8Array {
  let a = from;
  for (let pass = 0; pass < 3; pass++) for (const [count, length, next, line] of [[height, width, 1, width], [width, height, width, 1]] as const) {
    const out = new Float32Array(a.length);
    for (let i = 0; i < count; i++) { let sum = 0; for (let j = -by; j < length; j++) { if (j + by < length) sum += a[i * line + (j + by) * next]!; if (j - by - 1 >= 0) sum -= a[i * line + (j - by - 1) * next]!; if (j >= 0) out[i * line + j * next] = sum / (by * 2 + 1); } }
    a = out;
  }
  return Uint8Array.from(a, (v) => Math.max(0, Math.min(255, Math.round(v * 255))));
}
export function shadeOf({ origin: [x0, z0], size, edge, holes }: Pick<MapPack, 'origin' | 'size' | 'edge' | 'holes'>, step = 4, margin = 192): Shade {
  const x = x0 - margin, z = z0 - margin, width = Math.ceil((size[0] + margin * 2) / step), height = Math.ceil((size[1] + margin * 2) / step), solid = new Float32Array(width * height);
  const rings = edge.length ? [edge, ...holes] : [[[x0, z0], [x0 + size[0], z0], [x0 + size[0], z0 + size[1]], [x0, z0 + size[1]]] as const];
  for (let j = 0; j < height; j++) { const cuts = rings.flatMap((ring) => crossings(z + (j + .5) * step, ring)).sort((a, b) => a - b); for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = Math.max(0, Math.ceil((cuts[k]! - x) / step - .5)); i < width && x + (i + .5) * step < cuts[k + 1]!; i++) solid[j * width + i] = 1; }
  return { x, z, step, width, height, tight: soften(solid, width, height, 2), wide: soften(solid, width, height, 14) };
}
