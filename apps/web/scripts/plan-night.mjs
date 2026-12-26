/**
 * 画册「05 总平面」的两张夜景：素模、上色各一张，亮着和沙盘夜里同一批窗灯。在 apps/web 下运行，约十秒：
 *
 *   node scripts/plan-night.mjs
 *
 * 从正上方看不见竖着的窗，看得见的是窗里的光落在楼前地面上。灯的位置和亮度直接取自沙盘的
 * campus.bin 与 lamp.webp：每一面亮着的墙，把光往外洒到楼脚下，离得越远越淡，窗越高到地面越弱；
 * 屋顶挡着的地方照不到。光在线性空间里乘上地面本来的颜色再加上去，路面、草地的纹理都还在。
 *
 * 光直接画进图里，网页上不叠图层，也不用滤镜，所以换色、滚动和白天一样轻。
 * 白天的两张图或者沙盘模型更新以后重跑一次。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { runnerImport } from 'vite';

const WEB = path.resolve(import.meta.dirname, '..'), ALBUM = path.join(WEB, 'public/assets/album'), MODEL = path.join(WEB, 'public/assets/model');
/** 总平面图的左上角对应哪一格、一格几个像素（和 lib/campus.ts 的 stills['2d'] 是同一张图） */
const PLAN = { x: -250, z: -805, dot: 2, width: 1720, height: 1760 };
const W = PLAN.width / PLAN.dot, H = PLAN.height / PLAN.dot;
/** 光洒出去多远（格）、窗每高多少格弱到四成 */
const REACH = 22, FADE = 9;
/** 一间房大约几格宽。有的房间亮、有的暗，光才是一片一片的，不会沿着楼描一圈边 */
const ROOM = 5;

const { module: { readMesh } } = await runnerImport(path.join(WEB, 'src/scripts/model.ts'), { root: WEB, configFile: false, logLevel: 'error' });
const packed = zlib.inflateRawSync(fs.readFileSync(path.join(MODEL, 'campus.bin')));
const { header, data } = readMesh(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.length));
const { data: lamp, info } = await sharp(path.join(MODEL, 'lamp.webp')).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
const [ox, oy, oz] = header.origin, ground = header.ground + 1 - oy;

/** 每一格最上面那个面有多高（从地面算）；每面亮着的墙；朝上的灯（路灯、地灯） */
const top = new Int16Array(W * H).fill(-1), walls = [], spots = [];
const cell = (x, z) => { const i = Math.floor(x + ox - PLAN.x), j = Math.floor(z + oz - PLAN.z); return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; };
for (let n = 0; n < data.length; n += 8) {
  const [key, u, v, , w, h, ax, ay] = data.subarray(n, n + 8), side = key >> 12, plane = key & 4095;
  for (let q = 0; q < h; q++) for (let p = 0; p < w; p++) {
    const glow = lamp[(ay + q) * info.width + ax + p] / 255;
    if (side === 3) { const at = cell(u + p, v + q); if (at >= 0) top[at] = Math.max(top[at], plane + 1 - ground); if (glow > .2) spots.push([u + p, v + q, plane + 1 - ground, glow]); }
    else if (side !== 2 && glow > .2) walls.push(side < 2 ? [plane + (side ? 1 : -1) + .5, u + p + .5, side ? 1 : -1, 0, v + q - ground, glow] : [u + p + .5, plane + (side & 1 ? 1 : -1) + .5, 0, side & 1 ? 1 : -1, v + q - ground, glow]);
  }
}
console.log(`亮着的墙面 ${walls.length} 格，朝上的灯 ${spots.length} 格`);

/** 同一间房总是同样亮：0.12 到 1，暗的多一些 */
const mood = (x, z) => { const v = Math.sin(Math.floor(x / ROOM) * 127.1 + Math.floor(z / ROOM) * 311.7) * 43758.5453; return .12 + .88 * (v - Math.floor(v)) ** 1.6; };
const spill = new Float32Array(W * H), near = new Float32Array(W * H);
const shine = (x, z, dx, dz, power, high) => {
  for (let j = -REACH; j <= REACH; j++) for (let i = -REACH; i <= REACH; i++) {
    const ahead = i * dx + j * dz, away = Math.hypot(i, j);
    if (away > REACH || ((dx || dz) && ahead < 0)) continue;
    const at = cell(x + i, z + j);
    if (at < 0 || top[at] < 0) continue;
    const roof = Math.max(0, top[at] - 1), soft = (1 - away / REACH) ** 2.4 * ((dx || dz) ? .35 + .65 * ahead / Math.max(1, away) : 1);
    // 比窗还高的地方照不到；树冠、台阶按高矮打折
    if (roof > high + 2) continue;
    spill[at] += power * soft / (1 + (away / 4.5) ** 2) * Math.exp(-roof / 9);
    if (away < 1) near[at] = Math.max(near[at], power * Math.exp(-roof / 9));
  }
};
for (const [x, z, dx, dz, high, glow] of walls) shine(x, z, dx, dz, glow * mood(x, z) * Math.exp(-Math.max(0, high) / FADE), high);
for (const [x, z, high, glow] of spots) if (high < 14) shine(x + .5, z + .5, 0, 0, glow * 1.6, high);
if (process.argv[2] === 'look') await sharp(Buffer.from(spill.map((v) => Math.min(255, v * 60))), { raw: { width: W, height: H, channels: 1 } }).png().toFile(process.argv[3]);

const linear = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2), smooth = (map, x, y) => {
  const fx = Math.min(W - 1.001, Math.max(0, x / PLAN.dot - .5)), fy = Math.min(H - 1.001, Math.max(0, y / PLAN.dot - .5)), i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, at = j * W + i;
  return (map[at] * (1 - a) + map[at + 1] * a) * (1 - b) + (map[at + W] * (1 - a) + map[at + W + 1] * a) * b;
};
/** moon：月光下每个颜色分量剩多少；warm：灯光的颜色；grey：先往灰里收多少 */
async function night(name, moon, warm, grey) {
  const { data: plan } = await sharp(path.join(ALBUM, `${name}.webp`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), out = Buffer.from(plan);
  for (let y = 0; y < PLAN.height; y++) for (let x = 0; x < PLAN.width; x++) {
    const i = (y * PLAN.width + x) * 4;
    if (!plan[i + 3]) continue;
    const own = [0, 1, 2].map((c) => linear[plan[i + c]]), flat = own[0] * .2126 + own[1] * .7152 + own[2] * .0722;
    const light = 1 - Math.exp(-smooth(spill, x, y) * .17), core = smooth(near, x, y);
    for (let c = 0; c < 3; c++) {
      const base = own[c] + (flat - own[c]) * grey, lit = base * moon[c] + (base * .9 + .035) * warm[c] * (light + core * .5);
      out[i + c] = Math.round(Math.min(1, lit) ** (1 / 2.2) * 255);
    }
  }
  for (const [width, tail] of [[1720, ''], [900, '-900']]) {
    const file = path.join(ALBUM, `${name}-night${tail}.webp`);
    await sharp(out, { raw: { width: PLAN.width, height: PLAN.height, channels: 4 } }).resize({ width }).webp({ quality: 80, alphaQuality: 80, effort: 6 }).toFile(file);
    console.log(path.basename(file), `${Math.round(fs.statSync(file).size / 1024)} KB`);
  }
}
await Promise.all([night('plan-clay', [.115, .096, .265], [1.2, .56, .17], .3), night('plan-color', [.17, .16, .29], [1.35, .68, .24], .12)]);
