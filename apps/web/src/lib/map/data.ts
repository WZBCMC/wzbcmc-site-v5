/**
 * 地图数据包（/campus-maps/ 下面的 manifest.json 等）和前端之间的唯一接口。
 * 页面、2D、3D 都只认这里整理好的 MapPack；以后数据包换版本，只改这一个文件。
 *
 * 现在对接的是 047-v8：
 *   manifest.json     build、layers（2D 分块）、chunks（3D 高清块：file、origin、min、max、zone、inst、slant、decoded）
 *   map-meta.json     origin、pixelsPerBlock、tileSize、worldToPixel、boxes（建筑外框）、polygon
 *   两边的 oblique    2D 底图（v8 是正北朝上的俯视图，v7 是斜视图）：manifest 列出四种天色各四级分块，map-meta 写明投影矩阵、点选图和立足点（契约见 infra/maps/offline/FORMAT.md）
 *   landmarks.json    每栋楼凑近看的机位（可以没有）
 *   materials.json    材质表：arrays[].levels[].raw 是逐级的原始像素，materials[].rgb 是底色，tints 是染色
 *   shell/            campus.bin 几何、atlas.bin 每格的材质和光；ground-height.bin 地面高度（可以没有）
 * 047-v6 和更早的包没有 oblique，或者 oblique 写得不完整：2D 照旧画早先那张平面图。
 * 更早的包没有实例块或轻壳：2D 照常能看，3D 会说明数据没到，不会报错。
 */
import type { Vec3 } from '../camera';
import { skyIds, type Sky } from '../sky';
import type { Matrix, Row } from './plane';

export const DATA = '/campus-maps/';
export interface Tile { readonly x: number; readonly z: number; readonly url: string }
export interface Flat {
  /** 画布西北角的方块坐标 */ readonly origin: readonly [x: number, z: number];
  /** 整张图多少像素、一格多少像素、分块边长 */ readonly width: number; readonly height: number; readonly density: number; readonly tile: number;
  /** 只列出真有内容的块；空白的地方从不请求 */ readonly day: readonly Tile[]; readonly night: readonly Tile[]; readonly thumb: string;
}
/** 固定一个角度的底图，不能转。v8 正北朝上、俯角 90°；v7 朝东北看、俯角 30° */
export interface Oblique {
  /** 方块坐标 → 最清楚那一级的像素 */ readonly matrix: Matrix; /** 最清楚那一级，一格方块占多少像素 */ readonly density: number;
  readonly heading: number; readonly el: number; readonly ground: number;
  readonly width: number; readonly height: number; /** 真正有画的范围 */ readonly content: readonly [left: number, top: number, right: number, bottom: number];
  readonly tile: number; /** 每一级相对最清楚那一级的大小，由粗到细 */ readonly levels: readonly number[];
  /** tiles 按级分开；没列出来的格位是透明的，从不请求 */ readonly skies: Readonly<Record<Sky, { readonly thumb: string; readonly tiles: readonly (readonly Tile[])[] }>>;
  /** 点选图：一个灰度值对应一栋楼 */ readonly hit?: { readonly url: string; readonly width: number; readonly height: number; readonly scale: number; readonly ids: readonly string[] };
  readonly anchors: Readonly<Record<string, readonly [u: number, v: number]>>;
}
export interface Chunk { readonly url: string; readonly origin: Vec3; readonly min: Vec3; readonly max: Vec3; readonly zone: number; /** 装进显卡占多少字节 */ readonly size: number }
/** 32 格见方的一片。同一片里可能有两个片区的块，要一起到、一起走，轻壳才不会露缝 */
export interface Cell { readonly key: number; readonly chunks: readonly Chunk[]; readonly size: number; readonly min: Vec3; readonly max: Vec3 }
export interface Grid { readonly x: number; readonly z: number; readonly width: number; readonly height: number; readonly step: 32 }
export interface Solid { readonly grid: Grid; readonly cells: readonly Cell[]; readonly shell: string; readonly atlas: string; readonly materials: string; readonly ground: string; readonly lamps: string }
export interface Box { readonly min: Vec3; readonly max: Vec3 }
export interface Closeup { readonly target: Vec3; readonly dist: number; readonly heading: number; readonly other?: { readonly heading: number; readonly dist: number; readonly el: number } }
export interface MapPack {
  readonly build: string; /** 地图西北角和宽高（方块） */ readonly origin: readonly [x: number, z: number]; readonly size: readonly [x: number, z: number];
  /** 校园的边线和中间空出来的地方（方块坐标）；清单里没写就是空的 */ readonly edge: readonly (readonly [x: number, z: number])[]; readonly holes: readonly (readonly (readonly [x: number, z: number])[])[];
  readonly boxes: readonly Box[]; readonly closeups: Readonly<Record<string, Closeup>>;
  readonly flat?: Flat; readonly oblique?: Oblique; readonly solid?: Solid;
  /** 数据包里的文件换成网址，带上版本号，换了新包不会用到旧缓存 */ url(file: string): string;
}

type Raw = Readonly<Record<string, unknown>>;
const isVec = (value: unknown, size: number): value is number[] => Array.isArray(value) && value.length === size && value.every((n) => typeof n === 'number' && Number.isFinite(n));
const list = (value: unknown): readonly Raw[] => (Array.isArray(value) ? value.filter((item): item is Raw => !!item && typeof item === 'object') : []);
/** 只认包里的相对路径 */
const safe = (value: unknown): value is string => typeof value === 'string' && /^[\w][\w./-]*$/.test(value) && !value.includes('..');
const mod = (value: number, by: number): number => ((value % by) + by) % by;

/** 一块装进显卡要多少：矩形每个 16 字节，斜面和花草每个 4 个顶点 28 字节 */
export const weigh = (inst: number, slant: number): number => inst * 16 + slant * 112;

export function gridOf(chunks: readonly Chunk[]): Grid {
  const [ox, , oz] = chunks[0]!.origin, lineX = mod(ox, 32), lineZ = mod(oz, 32);
  const down = (value: number, line: number): number => Math.floor((value - line) / 32) * 32 + line;
  const xs = chunks.map(({ origin }) => origin[0]), zs = chunks.map(({ origin }) => origin[2]), x = down(Math.min(...xs), lineX), z = down(Math.min(...zs), lineZ);
  return { x, z, width: (down(Math.max(...xs), lineX) - x) / 32 + 1, height: (down(Math.max(...zs), lineZ) - z) / 32 + 1, step: 32 };
}
/** 块按 32 格一片归拢。块的 origin 就是这一片的西北角 */
export function cellsOf(chunks: readonly Chunk[], grid: Grid): readonly Cell[] {
  const cells = new Map<number, Chunk[]>();
  for (const chunk of chunks) {
    const key = Math.floor((chunk.origin[2] - grid.z) / 32) * grid.width + Math.floor((chunk.origin[0] - grid.x) / 32);
    cells.set(key, [...(cells.get(key) ?? []), chunk]);
  }
  const edge = (group: readonly Chunk[], side: 'min' | 'max'): Vec3 => [0, 1, 2].map((k) => Math[side](...group.map((chunk) => chunk[side][k]!))) as unknown as Vec3;
  return [...cells].map(([key, group]) => ({ key, chunks: group, size: group.reduce((sum, { size }) => sum + size, 0), min: edge(group, 'min'), max: edge(group, 'max') }));
}

export class MapMissing extends Error {}

/** 斜视图两份清单对得上才用；缺一种天色、缺一级、版本不认识，都当作没有，改画俯视图 */
function readOblique(layer: unknown, info: unknown, url: (file: string) => string): Oblique | undefined {
  const by = layer as Raw | null | undefined, o = info as Raw | null | undefined;
  if (!by || typeof by !== 'object' || !o || typeof o !== 'object' || o.version !== 1) return undefined;
  const { u, v } = (o.matrix ?? {}) as Raw, { size, content, tileSize: tile, ground, heading, elevation } = o;
  if (!isVec(u, 4) || !isVec(v, 4) || !isVec(size, 2) || !isVec(content, 4) || ![tile, ground, heading, elevation].every((n) => typeof n === 'number' && Number.isFinite(n)) || !(tile as number > 0) || Math.abs(u[0]! * v[2]! - u[2]! * v[0]!) < 1e-6) return undefined;
  const levels = list(o.levels).map(({ level, scale }, i) => (level === i && typeof scale === 'number' && scale > 0 ? scale : 0));
  if (!levels.length || levels.includes(0) || levels.at(-1) !== 1 || levels.some((scale, i) => i && scale !== levels[i - 1]! * 2)) return undefined;
  const skies: Partial<Record<Sky, { thumb: string; tiles: Tile[][] }>> = {};
  for (const sky of skyIds) {
    const own = by[sky] as Raw | undefined, thumb = (own?.thumb as Raw | undefined)?.file, tiles: Tile[][] = levels.map(() => []);
    if (!safe(thumb)) return undefined;
    for (const { level, x, y, file } of list(own?.tiles)) if (Number.isInteger(level) && tiles[level as number] && Number.isInteger(x) && Number.isInteger(y) && (x as number) >= 0 && (y as number) >= 0 && safe(file)) tiles[level as number]!.push({ x: x as number, z: y as number, url: url(file) });
    if (tiles.some(({ length }) => !length)) return undefined;
    skies[sky] = { thumb: url(thumb), tiles };
  }
  const hit = o.hit as Raw | undefined, anchors: Record<string, readonly [number, number]> = {};
  for (const [id, one] of Object.entries((o.anchors ?? {}) as Record<string, Raw>)) if (isVec(one?.pixel, 2)) anchors[id] = one.pixel as [number, number];
  return {
    matrix: { u: u as unknown as Row, v: v as unknown as Row }, density: Math.hypot(u[0]!, u[2]!), heading: heading as number, el: elevation as number, ground: ground as number, width: size[0]!, height: size[1]!, content: content as [number, number, number, number], tile: tile as number, levels, skies: skies as Oblique['skies'], anchors,
    ...(hit && safe(hit.file) && isVec(hit.size, 2) && typeof hit.scale === 'number' && Number.isFinite(hit.scale) && hit.scale > 0 && Array.isArray(hit.ids) && { hit: { url: url(hit.file), width: hit.size[0]!, height: hit.size[1]!, scale: hit.scale, ids: hit.ids.map((id) => (typeof id === 'string' ? id : '')) } })
  };
}

/** 把数据包的几份清单整理成 MapPack。缺了必要的就抛 MapMissing，由页面换成说明 */
export function readPack(manifest: unknown, meta: unknown, landmarks: unknown = null, base = DATA): MapPack {
  const m = manifest as Raw | null, info = meta as Raw | null;
  if (!m || typeof m !== 'object' || !info || typeof info !== 'object' || !isVec(info.origin, 2)) throw new MapMissing('清单不完整');
  const build = typeof m.build === 'string' ? m.build : 'dev', url = (file: string): string => `${base}${file}?v=${encodeURIComponent(build)}`;
  const [x0, z0] = info.origin as [number, number], density = typeof info.pixelsPerBlock === 'number' ? info.pixelsPerBlock : 2, tile = typeof info.tileSize === 'number' ? info.tileSize : 512;
  const ring = (value: unknown): [number, number][] => (Array.isArray(value) ? value.filter((point): point is [number, number] => isVec(point, 2)) : []), edges = ring(info.polygon);
  const size: [number, number] = edges.length ? [Math.ceil(Math.max(...edges.map(([x]) => x!)) - x0) + 1, Math.ceil(Math.max(...edges.map(([, z]) => z!)) - z0) + 1] : [1182, 970];
  const layers = (m.layers ?? {}) as Raw, tiles = (value: unknown): Tile[] => list(value).filter(({ x, z, file }) => Number.isInteger(x) && Number.isInteger(z) && safe(file)).map(({ x, z, file }) => ({ x: x as number, z: z as number, url: url(file as string) }));
  const day = tiles(layers.day), night = tiles(layers.night), thumb = typeof layers.thumb === 'object' && layers.thumb ? (layers.thumb as Raw).file : layers.thumb;
  const oblique = readOblique(layers.oblique, info.oblique, url);
  const chunks: Chunk[] = list(m.chunks).filter(({ file, origin, min, max }) => safe(file) && file.endsWith('.ci') && isVec(origin, 3) && isVec(min, 3) && isVec(max, 3))
    .map(({ file, origin, min, max, zone, inst, slant, decoded }) => ({ url: url(file as string), origin: origin as unknown as Vec3, min: min as unknown as Vec3, max: max as unknown as Vec3, zone: Number(zone) || 0, size: typeof inst === 'number' ? weigh(inst, Number(slant) || 0) : Number(decoded) || 0 }));
  const grid = chunks.length ? gridOf(chunks) : undefined;
  const closeups: Record<string, Closeup> = {};
  for (const { id, target3d, dist, heading, alternate } of list((landmarks as Raw | null)?.items)) {
    if (typeof id !== 'string' || !isVec(target3d, 3) || typeof dist !== 'number' || typeof heading !== 'number') continue;
    const other = alternate as Raw | undefined;
    closeups[id] = { target: target3d as unknown as Vec3, dist, heading, ...(other && typeof other.heading === 'number' && typeof other.dist === 'number' && typeof other.el === 'number' && { other: { heading: other.heading, dist: other.dist, el: other.el } }) };
  }
  return {
    build, origin: [x0, z0], size, url, closeups, edge: edges, holes: (Array.isArray(info.holes) ? info.holes : []).map(ring).filter(({ length }) => length > 2),
    boxes: list(info.boxes).filter(({ min, max }) => isVec(min, 3) && isVec(max, 3)) as unknown as Box[],
    ...(day.length && safe(thumb) && { flat: { origin: [x0, z0], width: size[0] * density, height: size[1] * density, density, tile, day, night, thumb: url(thumb) } }),
    ...(oblique && { oblique }),
    ...(grid && { solid: { grid, cells: cellsOf(chunks, grid), shell: url('shell/campus.bin'), atlas: url('shell/atlas.bin'), materials: url('materials.json'), ground: url('ground-height.bin'), lamps: url('lamps.json') } })
  };
}

/** 取一份清单。没有数据包时，有的服务器会拿 404 网页顶上，看内容类型和能不能解析才算数 */
const take = async (file: string, signal?: AbortSignal): Promise<unknown> => {
  const answer = await fetch(DATA + file, { cache: 'no-cache', ...(signal && { signal }) });
  if (!answer.ok) throw new MapMissing(`${file} ${answer.status}`);
  try { return await answer.json(); } catch { throw new MapMissing(`${file} 不是清单`); }
};
export async function openPack(signal?: AbortSignal): Promise<MapPack> {
  const [manifest, meta, landmarks] = await Promise.all([take('manifest.json', signal), take('map-meta.json', signal), take('landmarks.json', signal).catch(() => null)]);
  return readPack(manifest, meta, landmarks);
}

/** 方块坐标和 2D 图上的像素互换 */
export const toPixel = (flat: Pick<Flat, 'origin' | 'density'>, x: number, z: number): readonly [u: number, v: number] => [(x - flat.origin[0]) * flat.density, (z - flat.origin[1]) * flat.density];
export const toWorld = (flat: Pick<Flat, 'origin' | 'density'>, u: number, v: number): readonly [x: number, z: number] => [u / flat.density + flat.origin[0], v / flat.density + flat.origin[1]];
