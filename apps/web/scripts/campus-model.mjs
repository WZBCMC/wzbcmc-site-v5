/**
 * 把社团 3D 地图（map-artifacts）变成网页沙盘用的轻量白膜。
 *
 *   node --max-old-space-size=8000 scripts/campus-model.mjs   （在 apps/web 下运行，约半分钟）
 *
 * 只读地图文件，结果写到 public/assets/model/：
 *   campus.bin   几何：每条记录是一块合并好的矩形墙面或地面（deflate 压缩）
 *   sun.webp     烘焙光照：每个方块面照到多少阳光
 *   sky.webp     烘焙光照：每个方块面看得到多少天空
 *   colour.webp  每个方块面的平均颜色，2D 平面图和选中楼宇时用
 *   lamp.webp    每个方块面的灯光亮度，夜里亮窗用
 *   shadow.webp  整座模型落在桌面上的影子
 *   still.webp、dusk-still.webp、night-still.webp、rain-still.webp
 *                白膜的静态封面，四种天色各一张：实时沙盘接上之前先显示它；没有脚本、显卡不支持或开了省流量时一直是它
 *
 * 步骤：读三角面 → 归到一米见方的格子 → 只留从外面看得见的面 → 逐面算光 → 合并成矩形、排进图集。
 * 地图更新以后重跑一次即可，坐标系不变（单位是方块，x 向东，z 向南）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

const WEB = path.resolve(import.meta.dirname, '..');
const MAP = path.resolve(WEB, '../../map-artifacts/campus-maps/3d/maps/campus');
const OUT = path.join(WEB, 'public/assets/model');

/** 格子范围：ground 是地面高度，下面留 14 格当底座，再下一格是桌面 */
const GRID = { x: -212, y: -76, z: -778, nx: 784, ny: 104, nz: 824, ground: -60 };
const { nx: NX, ny: NY, nz: NZ } = GRID;
const LAYER = NX * NZ;
const GROUND = GRID.ground - GRID.y;
const at = (x, y, z) => (y * NZ + z) * NX + x;
/** 六个朝向：西、东、下、上、北、南。朝下的面从来看不到，不参与。 */
const DIRS = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
const STEP = [-1, 1, -LAYER, LAYER, -NX, NX];
const DOWN = 2, UP = 3;
const KIND = { solid: 1, leaf: 2, water: 3, glass: 4, base: 5, table: 9 };

/** 环校道路围出的校园轮廓（方块坐标 x、z）。轮廓以外的地形和村子不进模型；校园扩建了就改这里 */
const RING = [[224, -746], [336, -746], [388, -692], [424, -607], [404, -593], [408, -550], [480, -479], [541, -422], [541, -415], [459, -329], [419, -291], [419, -237], [432, -236], [432, -205], [364, -140], [260, -140], [184, -197], [184, -141], [160, -85], [107, 13], [4, 13], [-50, -46], [-113, -69], [-178, -113], [-178, -151], [-170, -214], [-119, -302], [-42, -481], [-33, -487], [-33, -530], [-3, -531], [18, -572], [29, -574], [29, -608], [57, -608], [62, -602], [62, -618], [40, -626], [52, -634], [68, -635], [98, -665], [143, -693], [188, -713], [224, -729]];
const inRing = (x, z) => {
  let inside = false;
  for (let i = 0, j = RING.length - 1; i < RING.length; j = i++) {
    const [ax, az] = RING[i], [bx, bz] = RING[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
};

/** 光：下午从西北照过来的太阳（取一小片方向，影子边缘才柔和）加上整片天空 */
const SUN = { azimuth: -128, elevation: 42, spread: .07, rays: 24 };
const SKY_RAYS = 128;
/** 桌面影子图：比校园四周多留一圈，每像素 2 格 */
const SHADOW = { margin: 100, cell: 2 };

/* ------------------------------------------------------------------ 读地图 */

const ARRAYS = { 1: Float32Array, 3: Int8Array, 4: Int16Array, 6: Int32Array, 7: Uint8Array, 8: Uint16Array, 10: Uint32Array };
/** BlueMap 的 PRBM：未索引的三角面，后面跟着按材质分段的表 */
function readTile(file) {
  const buf = zlib.gunzipSync(fs.readFileSync(file));
  if (buf[1] >> 7 & 1 || buf[1] >> 5 & 1) throw new Error(`不认识的网格格式：${file}`);
  const count = buf[2] | buf[3] << 8 | buf[4] << 16;
  const attributes = {};
  let p = 8;
  for (let i = 0; i < (buf[1] & 31); i++) {
    const end = buf.indexOf(0, p), name = buf.toString('latin1', p, end), flags = buf[end + 1];
    p = Math.ceil((end + 2) / 4) * 4;
    const Type = ARRAYS[flags & 15], size = count * ((flags >> 4 & 3) + 1) * Type.BYTES_PER_ELEMENT;
    attributes[name] = new Type(buf.buffer.slice(buf.byteOffset + p, buf.byteOffset + p + size));
    p += size;
  }
  p = Math.ceil(p / 4) * 4;
  const groups = [];
  for (let material = buf.readInt32LE(p); material !== -1; material = buf.readInt32LE(p)) {
    groups.push({ material, start: buf.readInt32LE(p + 4), count: buf.readInt32LE(p + 8) });
    p += 12;
  }
  return { ...attributes, groups };
}
const tileFile = (x, z) => path.join(MAP, 'tiles/0', ...[['x', x], ['z', z]].map(([axis, value]) => axis + (value < 0 ? '-' : '') + [...String(Math.abs(value))].join('/'))) + '.prbm.gz';

/** 太小、太碎、离远了只会变成噪点的东西不进模型；它们发的光仍然算在灯光里 */
const SKIP = /lantern|end_rod|lever|torch|button|rail$|tripwire|short_grass|tall_grass|fern|dandelion|poppy|tulip|orchid|allium|daisy|cornflower|lily|bush|vine|chain|item_frame|redstone_dust|repeater|comparator|sapling|petals|dripleaf_stem|flower_pot|sunflower|peony|lilac|bell|candle|azure|bluet|seagrass|kelp|hanging_roots|cobweb|sign|tnt|command_block|string|cocoa/;
const kindOf = (name) => SKIP.test(name) ? 0 : /water/.test(name) ? KIND.water : /leaves|azalea|moss_carpet|cactus|bamboo_stalk|dripleaf_top/.test(name) ? KIND.leaf : /glass|iron_bars|door/.test(name) ? KIND.glass : KIND.solid;

/** 每个三角面归到它所在的一格，累计这一格六个朝向的颜色和面积 */
function readCells() {
  const materials = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(MAP, 'textures.json.gz')))).map((texture) => ({ kind: kindOf(texture.resourcePath.split('/').pop()), colour: texture.color.slice(0, 3).map((v) => v * 255) }));
  const index = new Int32Array(LAYER * NY).fill(-1);
  const max = 3e6, where = new Int32Array(max), kind = new Uint8Array(max), lamp = new Uint8Array(max), box = new Float32Array(max * 6), area = new Float32Array(max * 6), colour = new Float32Array(max * 18);
  let cells = 0;
  const { tileSize: [size], translate: [shift] } = JSON.parse(fs.readFileSync(path.join(MAP, 'settings.json'), 'utf8')).hires;
  for (let tx = Math.floor((GRID.x - shift) / size); tx * size + shift < GRID.x + NX; tx++) for (let tz = Math.floor((GRID.z - shift) / size); tz * size + shift < GRID.z + NZ; tz++) {
    const file = tileFile(tx, tz), ox = tx * size + shift - GRID.x, oz = tz * size + shift - GRID.z;
    let near = false;
    for (let a = 0; a <= size && !near; a += 8) for (let b = 0; b <= size && !near; b += 8) near = inRing(ox + GRID.x + a, oz + GRID.z + b);
    if (!near || !fs.existsSync(file)) continue;
    const { position: P, normal: N, color: C, blocklight: B, groups } = readTile(file);
    for (const group of groups) {
      const material = materials[group.material];
      if (!material.kind) continue;
      for (let v = group.start; v < group.start + group.count; v += 3) {
        const i = v * 3, n = [N[i] / 127, N[i + 1] / 127, N[i + 2] / 127];
        const mid = [0, 1, 2].map((k) => (P[i + k] + P[i + 3 + k] + P[i + 6 + k]) / 3 - n[k] * .02);
        const x = Math.floor(mid[0] + ox), y = Math.floor(mid[1] - GRID.y), z = Math.floor(mid[2] + oz);
        if (x < 0 || y < GROUND - 4 || z < 0 || x >= NX || y >= NY || z >= NZ) continue;
        const key = at(x, y, z);
        let c = index[key];
        if (c < 0) { c = index[key] = cells++; where[c] = key; box.set([9, 9, 9, -9, -9, -9], c * 6); }
        const e = [0, 1, 2].map((k) => P[i + 3 + k] - P[i + k]), f = [0, 1, 2].map((k) => P[i + 6 + k] - P[i + k]);
        const size2 = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
        if (kind[c] !== KIND.glass) kind[c] = kind[c] === KIND.solid && size2 <= .3 ? KIND.solid : material.kind;
        const local = [ox - x, -GRID.y - y, oz - z];
        for (let k = 0; k < 3; k++) for (let q = 0; q < 3; q++) {
          const value = P[i + q * 3 + k] + local[k];
          if (value < box[c * 6 + k]) box[c * 6 + k] = value;
          if (value > box[c * 6 + 3 + k]) box[c * 6 + 3 + k] = value;
        }
        const size1 = n.map(Math.abs), axis = size1[0] >= size1[1] && size1[0] >= size1[2] ? 0 : size1[1] >= size1[2] ? 1 : 2;
        const side = c * 6 + axis * 2 + (n[axis] > 0 ? 1 : 0);
        area[side] += size2;
        for (let k = 0; k < 3; k++) colour[side * 3 + k] += material.colour[k] * C[i + k] / 255 * size2;
        lamp[c] = Math.max(lamp[c], B[v], B[v + 1], B[v + 2]);
      }
    }
  }
  const solid = new Uint8Array(LAYER * NY), rgb = new Uint8Array(cells * 18);
  for (let c = 0; c < cells; c++) {
    const [x0, y0, z0, x1, y1, z1] = box.subarray(c * 6, c * 6 + 6);
    let total = 0;
    const sum = [0, 0, 0];
    for (let d = 0; d < 6; d++) { total += area[c * 6 + d]; for (let k = 0; k < 3; k++) sum[k] += colour[(c * 6 + d) * 3 + k]; }
    for (let d = 0; d < 6; d++) for (let k = 0; k < 3; k++) {
      const own = area[c * 6 + d];
      rgb[(c * 6 + d) * 3 + k] = Math.min(255, own > .2 ? colour[(c * 6 + d) * 3 + k] / own : sum[k] / total);
    }
    const flat = y1 - y0 < .3 && y0 < .3, thin = x1 - x0 < .45 && z1 - z0 < .45 && kind[c] !== KIND.glass;
    if (kind[c] === KIND.water || !(flat || thin || total < .35)) solid[where[c]] = kind[c];
  }
  return { index, rgb, lamp, solid, cells };
}

/* ------------------------------------------------------------------ 收拾形状 */

function shape(solid) {
  // 树冠：2×2×2 一团，比单个方块干净，面数少三分之二
  for (let y = 0; y < NY - 1; y += 2) for (let z = 0; z < NZ - 1; z += 2) for (let x = 0; x < NX - 1; x += 2) {
    const group = [0, 1, NX, NX + 1, LAYER, LAYER + 1, LAYER + NX, LAYER + NX + 1].map((o) => at(x, y, z) + o);
    const leaves = group.filter((i) => solid[i] === KIND.leaf).length;
    if (leaves) for (const i of group) if (solid[i] === KIND.leaf || (leaves >= 3 && !solid[i])) solid[i] = leaves >= 3 ? KIND.leaf : 0;
  }
  const ring = new Uint8Array(LAYER);
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) ring[z * NX + x] = +inRing(x + GRID.x + .5, z + GRID.z + .5);
  const stack = new Int32Array(solid.length);
  /** 从天上往下灌，能灌到的空格才算室外 */
  const flood = () => {
    const air = new Uint8Array(solid.length);
    let top = 0;
    for (let k = 0; k < LAYER; k++) { const i = (NY - 1) * LAYER + k; if (!solid[i]) { air[i] = 1; stack[top++] = i; } }
    while (top) {
      const i = stack[--top], y = Math.floor(i / LAYER), rest = i % LAYER, z = Math.floor(rest / NX), x = rest % NX;
      for (let d = 0; d < 6; d++) {
        const [a, b, c] = DIRS[d];
        if (x + a < 0 || x + a >= NX || y + b < 1 || y + b >= NY || z + c < 0 || z + c >= NZ) continue;
        const j = i + STEP[d];
        if (!air[j] && !solid[j]) { air[j] = 1; stack[top++] = j; }
      }
    }
    return air;
  };
  // 先假设校园外面也有地面，找出地下真正埋住的格子，它们就是底座
  for (let k = 0; k < LAYER; k++) for (let y = 0; y < NY; y++) {
    if (!ring[k]) solid[y * LAYER + k] = y < GROUND ? KIND.table : 0;
    else if (y < GROUND - 3) solid[y * LAYER + k] = KIND.base;
  }
  const covered = flood();
  for (let y = 0; y < GROUND; y++) for (let k = 0; k < LAYER; k++) {
    const i = y * LAYER + k;
    if (!ring[k]) solid[i] = y < 1 ? KIND.table : 0;
    else if (!solid[i] && !covered[i]) solid[i] = KIND.base;
  }
  // 沿环路裁开以后悬在半空的零碎要去掉。先找出和地面连着的部分，剩下的一团团看：
  // 贴着裁切边的、或者大半是树叶的才是碎块；屋顶上的校名也是悬空的，要留下。
  const held = new Uint8Array(solid.length);
  let top = 0;
  const spread = (mark, each) => {
    while (top) {
      const i = stack[--top], y = Math.floor(i / LAYER), rest = i % LAYER, z = Math.floor(rest / NX), x = rest % NX;
      each?.(i, x, z);
      for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (let a = -1; a <= 1; a++) {
        if (x + a < 0 || x + a >= NX || y + b < GROUND - 4 || y + b >= NY || z + c < 0 || z + c >= NZ) continue;
        const j = i + b * LAYER + c * NX + a;
        if (solid[j] && !held[j]) { held[j] = mark; stack[top++] = j; }
      }
    }
  };
  for (let k = 0; k < LAYER; k++) if (ring[k]) { const i = (GROUND - 4) * LAYER + k; held[i] = 1; stack[top++] = i; }
  spread(1);
  let loose = 0;
  for (let i = GROUND * LAYER; i < solid.length; i++) if (solid[i] && !held[i]) {
    const group = [];
    let leaves = 0, cut = false;
    held[i] = 1; stack[top++] = i;
    spread(1, (j, x, z) => { group.push(j); if (solid[j] === KIND.leaf) leaves++; cut ||= [[-2, 0], [2, 0], [0, -2], [0, 2]].some(([a, c]) => !ring[(z + c) * NX + x + a]); });
    if (cut || leaves > group.length / 2 || group.length < 6) for (const j of group) { solid[j] = 0; loose++; }
  }
  const air = flood();
  const faces = [];
  for (let y = 1; y < NY; y++) for (let k = 0; k < LAYER; k++) {
    const i = y * LAYER + k;
    if (!solid[i] || !ring[k]) continue;
    const x = k % NX, z = Math.floor(k / NX);
    for (let d = 0; d < 6; d++) {
      if (d === DOWN) continue;
      const [a, b, c] = DIRS[d];
      if (x + a < 0 || x + a >= NX || z + c < 0 || z + c >= NZ || y + b >= NY) continue;
      if (air[i + STEP[d]]) faces.push(i, d);
    }
  }
  return { faces: Uint32Array.from(faces), loose };
}

/* ------------------------------------------------------------------ 算光 */

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
function rays() {
  const az = SUN.azimuth * Math.PI / 180, el = SUN.elevation * Math.PI / 180;
  const sun = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const unit = (v) => { const l = Math.hypot(...v); return v.map((q) => q / l); };
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const right = unit(cross([0, 1, 0], sun)), above = cross(sun, right);
  const list = [];
  for (let i = 0; i < SUN.rays; i++) {
    const r = Math.sqrt((i + .5) / SUN.rays) * SUN.spread, a = i * GOLDEN;
    list.push([...unit(sun.map((v, k) => v + right[k] * Math.cos(a) * r + above[k] * Math.sin(a) * r)), true]);
  }
  for (let i = 0; i < SKY_RAYS; i++) {
    const r = Math.sqrt((i + .5) / SKY_RAYS) * .99, a = i * GOLDEN;
    list.push([Math.cos(a) * r, Math.sqrt(1 - r * r), Math.sin(a) * r, false]);
  }
  return list;
}
/** 从一个点沿一个方向走格子，走出范围还没撞上东西就是照得到 */
function reaches(solid, tops, px, py, pz, x, y, z, dx, dy, dz) {
  const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1, ix = Math.abs(1 / dx), iy = 1 / dy, iz = Math.abs(1 / dz);
  let tx = Math.max(0, (dx > 0 ? x + 1 - px : px - x) * ix), ty = (y + 1 - py) * iy, tz = Math.max(0, (dz > 0 ? z + 1 - pz : pz - z) * iz);
  for (;;) {
    if (x < 0 || z < 0 || x >= NX || z >= NZ || y >= NY) return true;
    const k = z * NX + x;
    if (y < tops[k] && solid[y * LAYER + k]) return false;
    if (tx < ty && tx < tz) { x += sx; tx += ix; } else if (ty < tz) { y++; ty += iy; } else { z += sz; tz += iz; }
  }
}
function work({ solidBuffer, topsBuffer, facesBuffer, litBuffer, shadowBuffer, turn, count, shadow }) {
  const solid = new Uint8Array(solidBuffer), tops = new Uint8Array(topsBuffer), faces = new Uint32Array(facesBuffer), lit = new Uint8Array(litBuffer), table = new Uint8Array(shadowBuffer), next = new Int32Array(turn);
  const directions = rays(), CHUNK = 2000;
  for (let from = Atomics.add(next, 0, CHUNK); from < count; from = Atomics.add(next, 0, CHUNK)) for (let f = from; f < Math.min(count, from + CHUNK); f++) {
    const i = faces[f * 2], n = DIRS[faces[f * 2 + 1]], y = Math.floor(i / LAYER), rest = i % LAYER, z = Math.floor(rest / NX), x = rest % NX;
    let sun = 0, sky = 0;
    for (const [dx, dy, dz, isSun] of directions) {
      const facing = n[0] * dx + n[1] * dy + n[2] * dz;
      if (facing <= .001 || !reaches(solid, tops, x + .5 + n[0] * .5, y + .5 + n[1] * .5, z + .5 + n[2] * .5, x + n[0], y + n[1], z + n[2], dx, dy, dz)) continue;
      if (isSun) sun += facing; else sky += facing;
    }
    lit[f * 2] = Math.min(255, Math.round(sun / SUN.rays * 255));
    lit[f * 2 + 1] = sky ? Math.max(1, Math.min(255, Math.round(sky / (SKY_RAYS * .66) * 255))) : 0; // 0 = 哪里都看不见，之后丢掉
  }
  // 桌面影子一行一行分着算
  for (let row = Atomics.add(next, 1, 1); row < shadow.height; row = Atomics.add(next, 1, 1)) for (let column = 0; column < shadow.width; column++) {
    const px = (column + .5) * SHADOW.cell - SHADOW.margin, pz = (row + .5) * SHADOW.cell - SHADOW.margin;
    let light = 0, full = 0;
    for (const [dx, dy, dz, isSun] of directions) {
      const weight = dy * (isSun ? 1.15 / SUN.rays : 1 / SKY_RAYS);
      full += weight;
      // 先走到格子范围里，再开始逐格走
      let t = 0;
      if (px < 0 || px >= NX || pz < 0 || pz >= NZ) {
        const enterX = px < 0 ? (dx > 0 ? -px / dx : Infinity) : px >= NX ? (dx < 0 ? (NX - .001 - px) / dx : Infinity) : 0;
        const enterZ = pz < 0 ? (dz > 0 ? -pz / dz : Infinity) : pz >= NZ ? (dz < 0 ? (NZ - .001 - pz) / dz : Infinity) : 0;
        t = Math.max(enterX, enterZ) + 1e-4;
      }
      const x = px + dx * t, y = 1.02 + dy * t, z = pz + dz * t;
      if (!Number.isFinite(t) || y >= NY || x < 0 || z < 0 || x >= NX || z >= NZ || reaches(solid, tops, x, y, z, Math.floor(x), Math.floor(y), Math.floor(z), dx, dy, dz)) light += weight;
    }
    table[row * shadow.width + column] = Math.round((1 - light / full) * 255);
  }
}
async function bake(solid, faces) {
  const share = (view) => { const buffer = new SharedArrayBuffer(view.byteLength); new view.constructor(buffer).set(view); return buffer; };
  const tops = new Uint8Array(LAYER), count = faces.length / 2;
  for (let y = 0; y < NY; y++) for (let k = 0; k < LAYER; k++) if (solid[y * LAYER + k]) tops[k] = y + 1;
  const shadow = { width: Math.ceil((NX + SHADOW.margin * 2) / SHADOW.cell), height: Math.ceil((NZ + SHADOW.margin * 2) / SHADOW.cell) };
  const data = { solidBuffer: share(solid), topsBuffer: share(tops), facesBuffer: share(faces), litBuffer: new SharedArrayBuffer(count * 2), shadowBuffer: new SharedArrayBuffer(shadow.width * shadow.height), turn: new SharedArrayBuffer(8), count, shadow };
  const threads = Math.max(2, os.availableParallelism() - 2);
  await Promise.all(Array.from({ length: threads }, () => new Promise((done, fail) => { new Worker(new URL(import.meta.url), { workerData: data }).on('exit', done).on('error', fail); })));
  return { lit: Buffer.from(data.litBuffer), shadow: { ...shadow, data: Buffer.from(data.shadowBuffer) } };
}

/* ------------------------------------------------------------------ 合并与打包 */

const ATLAS = 1024;
/** 同一平面上相邻的面合并成尽量大的矩形，再从高到矮一层层排进图集 */
function pack(faces, lit) {
  const planes = new Map();
  let visible = 0;
  for (let f = 0; f < faces.length / 2; f++) {
    if (!lit[f * 2 + 1]) continue;
    visible++;
    const i = faces[f * 2], d = faces[f * 2 + 1], y = Math.floor(i / LAYER), rest = i % LAYER, z = Math.floor(rest / NX), x = rest % NX;
    const [plane, u, v] = d < 2 ? [x, z, y] : d < 4 ? [y, x, z] : [z, x, y];
    const key = d << 12 | plane;
    if (!planes.has(key)) planes.set(key, new Map());
    planes.get(key).set(v * 1024 + u, f);
  }
  const quads = [];
  for (const [key, cells] of planes) for (const start of [...cells.keys()].sort((a, b) => a - b)) {
    if (!cells.has(start)) continue;
    let w = 1, h = 1;
    while (w < 255 && cells.has(start + w)) w++;
    grow: while (h < 255) { for (let q = 0; q < w; q++) if (!cells.has(start + h * 1024 + q)) break grow; h++; }
    const own = [];
    for (let j = 0; j < h; j++) for (let q = 0; q < w; q++) { const cell = start + j * 1024 + q; own.push(cells.get(cell)); cells.delete(cell); }
    quads.push({ key, u: start % 1024, v: Math.floor(start / 1024), w, h, own });
  }
  quads.sort((a, b) => b.h - a.h || b.w - a.w || a.key - b.key || a.v - b.v || a.u - b.u);
  // 浏览器按同样的规则重排一遍就能得到位置，所以图集坐标不用存
  let x = 0, y = 0, row = 0;
  for (const quad of quads) {
    if (x + quad.w > ATLAS) { x = 0; y += row; row = 0; }
    if (!row) row = quad.h;
    quad.x = x; quad.y = y; x += quad.w;
  }
  return { quads, visible, height: Math.ceil((y + row) / 16) * 16 };
}

/* ------------------------------------------------------------------ 静态封面 */

/** 用同一份数据、同一套公式在内存里画一张图，和浏览器里实时画的第一帧重合 */
function still({ quads, light, shadow }, { camera, look, width, height, grain = 2 }) {
  const W = width * grain, H = height * grain, depth = new Float32Array(W * H).fill(Infinity), out = new Float32Array(W * H * 4);
  const { target } = camera, a = camera.az * Math.PI / 180, e = camera.el * Math.PI / 180;
  const R = [Math.cos(a), 0, -Math.sin(a)], U = [-Math.sin(a) * Math.sin(e), Math.cos(e), -Math.cos(a) * Math.sin(e)], B = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  const place = (x, y, z) => {
    const d = [x - target[0], y - target[1], z - target[2]], dot = (v) => v[0] * d[0] + v[1] * d[1] + v[2] * d[2], w = 1 - dot(B) * camera.depth;
    return [(camera.x + camera.scale * dot(R) / w) * grain, (camera.y - camera.scale * dot(U) / w) * grain, w, -dot(B)];
  };
  const film = (x) => Math.min(1, Math.max(0, (x * (2.35 * x + .03)) / (x * (2.25 * x + .55) + .12))), smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  /** 四个角按双线性参数铺开：把屏幕上的点解回矩形内的位置 */
  const fill = (corners, shade) => {
    const [p, q, r] = corners, w4 = q[2] + r[2] - p[2], fourth = [0, 1].map((k) => (q[k] * q[2] + r[k] * r[2] - p[k] * p[2]) / w4), xs = [p[0], q[0], r[0], fourth[0]], ys = [p[1], q[1], r[1], fourth[1]];
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    if (x0 > x1 || y0 > y1) return;
    // 平面到屏幕是投影变换：解一个 3×3，得到每个像素对应的 (s, t)
    const [m00, m10, m20] = [q[0] * q[2] - p[0] * p[2], q[1] * q[2] - p[1] * p[2], q[2] - p[2]], [m01, m11, m21] = [r[0] * r[2] - p[0] * p[2], r[1] * r[2] - p[1] * p[2], r[2] - p[2]], [m02, m12, m22] = [p[0] * p[2], p[1] * p[2], p[2]];
    const c00 = m11 * m22 - m12 * m21, c01 = m02 * m21 - m01 * m22, c02 = m01 * m12 - m02 * m11, c10 = m12 * m20 - m10 * m22, c11 = m00 * m22 - m02 * m20, c12 = m02 * m10 - m00 * m12, c20 = m10 * m21 - m11 * m20, c21 = m01 * m20 - m00 * m21, c22 = m00 * m11 - m01 * m10;
    if (Math.abs(m00 * c00 + m01 * c10 + m02 * c20) < 1e-9) return;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const X = x + .5, Y = y + .5, k = c20 * X + c21 * Y + c22, s = (c00 * X + c01 * Y + c02) / k, t = (c10 * X + c11 * Y + c12) / k;
      if (s < -.002 || s > 1.002 || t < -.002 || t > 1.002) continue;
      shade(y * W + x, Math.min(.9999, Math.max(0, s)), Math.min(.9999, Math.max(0, t)), p[3] + (q[3] - p[3]) * s + (r[3] - p[3]) * t);
    }
  };
  for (const quad of quads) {
    const d = quad.key >> 12, plane = (quad.key & 4095) + (d & 1), at = (u, v) => d < 2 ? place(GRID.x + plane, GRID.y + v, GRID.z + u) : d < 4 ? place(GRID.x + u, GRID.y + plane, GRID.z + v) : place(GRID.x + u, GRID.y + v, GRID.z + plane);
    if ((d & 1 ? 1 : -1) * B[d >> 1] < -.12) continue;
    fill([at(quad.u, quad.v), at(quad.u + quad.w, quad.v), at(quad.u, quad.v + quad.h)], (pixel, s, t, z) => {
      if (z >= depth[pixel]) return;
      depth[pixel] = z;
      const u = s * quad.w, v = t * quad.h, cell = (quad.y + Math.floor(v)) * ATLAS + quad.x + Math.floor(u);
      const soft = (map) => { const fu = Math.min(quad.w - 1, Math.max(0, u - .5)), fv = Math.min(quad.h - 1, Math.max(0, v - .5)), iu = Math.floor(fu), iv = Math.floor(fv), du = fu - iu, dv = fv - iv, read = (i, j) => map[(quad.y + Math.min(quad.h - 1, iv + j)) * ATLAS + quad.x + Math.min(quad.w - 1, iu + i)]; return ((read(0, 0) * (1 - du) + read(1, 0) * du) * (1 - dv) + (read(0, 1) * (1 - du) + read(1, 1) * du) * dv) / 255; };
      const sun = soft(light.sun), sky = soft(light.sky), lamp = soft(light.lamp) ** 2.6, own = [0, 1, 2].map((k) => (light.colour[cell * 3 + k] / 255) ** 2.2);
      const clay = .7 + .38 * smooth((own[0] * .2126 + own[1] * .7152 + own[2] * .0722) / .6);
      for (let k = 0; k < 3; k++) {
        const base = look.clay[k] * clay, lit = look.sun[k] * sun + look.sky[k] * sky * .66 + look.fill[k] * (.7 + .3 * sky) + look.lamp[k] * lamp;
        out[pixel * 4 + k] = film(base * lit * look.exposure) ** (1 / 2.2);
      }
      out[pixel * 4 + 3] = 1;
    });
  }
  // 桌面影子：只落在模型没挡住的地方
  const left = GRID.x - SHADOW.margin, top = GRID.z - SHADOW.margin, wide = shadow.width * SHADOW.cell, tall = shadow.height * SHADOW.cell, level = GRID.y + 1;
  fill([place(left, level, top), place(left + wide, level, top), place(left, level, top + tall)], (pixel, s, t) => {
    if (out[pixel * 4 + 3]) return;
    const fx = Math.min(shadow.width - 1.001, Math.max(0, s * shadow.width - .5)), fy = Math.min(shadow.height - 1.001, Math.max(0, t * shadow.height - .5)), ix = Math.floor(fx), iy = Math.floor(fy), du = fx - ix, dv = fy - iy, read = (i, j) => shadow.data[(iy + j) * shadow.width + ix + i];
    const k = ((read(0, 0) * (1 - du) + read(1, 0) * du) * (1 - dv) + (read(0, 1) * (1 - du) + read(1, 1) * du) * dv) / 255 * look.shadow * smooth(Math.min(s, 1 - s, t, 1 - t) / .1);
    out[pixel * 4] = .12; out[pixel * 4 + 1] = .07; out[pixel * 4 + 2] = .2; out[pixel * 4 + 3] = k;
  });
  // 缩回原尺寸，边缘自然抗锯齿
  const final = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0, 0];
    for (let j = 0; j < grain; j++) for (let i = 0; i < grain; i++) { const p = ((y * grain + j) * W + x * grain + i) * 4, alpha = out[p + 3]; for (let k = 0; k < 3; k++) sum[k] += out[p + k] * alpha; sum[3] += alpha; }
    const p = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) final[p + k] = sum[3] ? Math.round(Math.min(1, sum[k] / sum[3]) * 255) : 0;
    final[p + 3] = Math.round(sum[3] / grain / grain * 255);
  }
  return final;
}

async function main() {
  const started = performance.now(), say = (...text) => console.log(`${((performance.now() - started) / 1000).toFixed(1)}s`, ...text);
  const { index, rgb, lamp, solid, cells } = readCells();
  say('格子', cells);
  const { faces, loose } = shape(solid);
  say('朝外的面', faces.length / 2, '去掉悬空零碎', loose);
  const { lit, shadow } = await bake(solid, faces);
  say('光照算完');
  const { quads, visible, height } = pack(faces, lit);
  say('看得见的面', visible, '合并成矩形', quads.length, `图集 ${ATLAS}×${height}`);

  const pixels = ATLAS * height, sun = Buffer.alloc(pixels), sky = Buffer.alloc(pixels), glow = Buffer.alloc(pixels), colour = Buffer.alloc(pixels * 3, 200);
  // 填实的树冠格子没有自己的颜色，向旁边借一个
  const around = [0, -LAYER, LAYER, -1, 1, -NX, NX, -LAYER - 1, -LAYER + 1, -LAYER - NX, -LAYER + NX, 1 + NX, 1 - NX, -1 + NX, -1 - NX, LAYER + 1 + NX];
  for (const { x, y, w, own } of quads) own.forEach((f, q) => {
    const i = faces[f * 2], d = faces[f * 2 + 1], t = (y + Math.floor(q / w)) * ATLAS + x + q % w, cell = around.map((o) => index[i + o]).find((c) => c >= 0) ?? -1;
    sun[t] = lit[f * 2]; sky[t] = lit[f * 2 + 1];
    if (cell < 0) return;
    colour.set(rgb.subarray((cell * 6 + d) * 3, (cell * 6 + d) * 3 + 3), t * 3);
    // 屋顶上照明用的灯只留一点余光，夜里亮的应该是窗
    glow[t] = lamp[cell] * 17 * (d === UP && i >= (GROUND + 8) * LAYER ? .3 : 1);
  });

  // 按列存放：同类数字挨在一起，压缩率高一倍
  const columns = [(q) => q.key & 255, (q) => q.key >> 8, (q) => q.u & 255, (q) => q.u >> 8, (q) => q.v & 255, (q) => q.v >> 8, (q) => q.w, (q) => q.h];
  const body = Buffer.concat(columns.map((pick) => Buffer.from(quads.map(pick))));
  const header = Buffer.from(JSON.stringify({ quads: quads.length, atlas: [ATLAS, height], origin: [GRID.x, GRID.y, GRID.z], ground: GRID.ground, table: GRID.y + 1, shadow: { x: GRID.x - SHADOW.margin, z: GRID.z - SHADOW.margin, width: shadow.width * SHADOW.cell, height: shadow.height * SHADOW.cell } }));
  const size = Buffer.alloc(4); size.writeUInt32LE(header.length);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'campus.bin'), zlib.deflateRawSync(Buffer.concat([size, header, body]), { level: 9 }));
  const { default: sharp } = await import('sharp');
  const steps = (data, count) => Buffer.from(data.map((value) => Math.round(Math.round(value / 255 * count) / count * 255)));
  const save = (name, data, w, h, channels, options) => sharp(data, { raw: { width: w, height: h, channels } }).webp({ effort: 6, ...options }).toFile(path.join(OUT, name));
  await Promise.all([
    // 颜色、阳光、灯光的取值很少，无损压缩更小，也不会把颜色串到隔壁的面上；天光是连续的，用有损
    save('sun.webp', steps(sun, 24), ATLAS, height, 1, { lossless: true }),
    save('sky.webp', sky, ATLAS, height, 1, { quality: 68 }),
    save('colour.webp', colour, ATLAS, height, 3, { lossless: true }),
    save('lamp.webp', steps(glow, 12), ATLAS, height, 1, { lossless: true }),
    save('shadow.webp', shadow.data, shadow.width, shadow.height, 1, { quality: 70 })
  ]);
  // 视角和光线直接读站点代码里的那份，封面才能和实时画面的第一帧重合
  const { runnerImport } = await import('vite');
  const read = async (file) => (await runnerImport(path.join(WEB, 'src/lib', file), { root: WEB, configFile: false, logLevel: 'error' })).module;
  const [{ cameraFor, overview, stills }, { skyLooks }] = await Promise.all([read('campus.ts'), read('looks.ts')]);
  const { file, skies, box, bleed, width } = stills['3d'], k = width / (box[0] * (1 + bleed * 2)), tall = Math.round(box[1] * (1 + bleed * 2) * k);
  const camera = cameraFor(overview, { left: box[0] * bleed * k, top: box[1] * bleed * k, width: box[0] * k, height: box[1] * k });
  for (const [id, name] of Object.entries({ day: file, ...skies })) {
    const picture = still({ quads, light: { sun: steps(sun, 24), sky, lamp: glow, colour }, shadow }, { camera, look: skyLooks[id].clay, width, height: tall }), cover = path.join(WEB, 'public', name);
    await sharp(picture, { raw: { width, height: tall, channels: 4 } }).webp({ quality: 80, alphaQuality: 80, effort: 6 }).toFile(cover);
    say(path.basename(cover), `${width}×${tall}`, `${Math.round(fs.statSync(cover).size / 1024)} KB`);
  }
  for (const name of ['campus.bin', 'sun.webp', 'sky.webp', 'colour.webp', 'lamp.webp', 'shadow.webp']) say(name, `${Math.round(fs.statSync(path.join(OUT, name)).size / 1024)} KB`);
}

if (isMainThread) await main();
else work(workerData);
