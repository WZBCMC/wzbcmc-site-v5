/**
 * 用真正的地图底图做两张封面图：
 *   map-2d.webp        摆在浅色桌面上的整座校园，给地图入口的卡片用
 *   map-2d-cover.webp  同一座校园，背景透明，地图页打开时先垫在桌面上，任何屏幕比例都放得下全景
 * 图从地图数据包的晴日底图拼出来，影子和边上的厚度按校园的外形现算；换了数据包就重跑一次：
 *   node scripts/map-shots.mjs <地图数据包目录>
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const pack = process.argv[2];
if (!pack) throw Error('用法：node scripts/map-shots.mjs <地图数据包目录>');
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/maps');
const { oblique } = JSON.parse(await readFile(path.join(pack, 'map-meta.json'), 'utf8'));
const LEVEL = 1, { scale, size: [width, height] } = oblique.levels.find(({ level }) => level === LEVEL), tile = oblique.tileSize;

/** 拼好的整张图，裁到真正有画的范围 */
const folder = path.join(pack, 'oblique/day', String(LEVEL));
const tiles = (await readdir(folder)).map((name) => { const [x, z] = name.match(/\d+/g).map(Number); return { input: path.join(folder, name), left: x * tile, top: z * tile }; });
const blank = (w, h, background = '#0000') => sharp({ create: { width: w, height: h, channels: 4, background } });
const whole = await blank(Math.ceil(width / tile) * tile, Math.ceil(height / tile) * tile).composite(tiles).png().toBuffer();
const [l, t, r, b] = oblique.content.map((n) => Math.round(n * scale));
const campus = await sharp(whole).extract({ left: l, top: t, width: r - l, height: b - t }).png().toBuffer();

/** 把校园放进一块画布：下面先是散开的影子，再是贴边的影子，然后是边上的厚度 */
async function lay({ w, h, wide, file, desk, quality }) {
  const tall = Math.round(wide * (b - t) / (r - l)), left = Math.round((w - wide) / 2), top = Math.round((h - tall) / 2 - wide * .004);
  const island = await sharp(campus).resize(wide, tall, { kernel: 'lanczos3' }).png().toBuffer();
  const shape = await blank(w, h).composite([{ input: island, left, top }]).extractChannel(3).raw().toBuffer();
  const cast = async (colour, dx, dy, alpha, soft) => {
    const moved = Buffer.alloc(w * h);
    for (let y = Math.max(0, dy); y < h; y++) for (let x = Math.max(0, dx); x < w; x++) moved[y * w + x] = shape[(y - dy) * w + x - dx] * alpha;
    const mask = soft ? await sharp(moved, { raw: { width: w, height: h, channels: 1 } }).blur(soft).extractChannel(0).raw().toBuffer() : moved;
    return { input: await sharp({ create: { width: w, height: h, channels: 3, background: colour } }).joinChannel(mask, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer() };
  };
  const k = wide / 1000, step = Math.max(3, Math.round(6 * k));
  const layers = [await cast('#1c2a5c', Math.round(14 * k), Math.round(20 * k), .42, 16 * k), await cast('#141d45', Math.round(5 * k), Math.round(9 * k), .5, 5 * k)];
  for (let y = step; y > 0; y--) layers.push(await cast('#59607c', 0, y, 1, 0));
  const base = desk ? await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><radialGradient id="g" cx=".5" cy=".42" r=".72"><stop offset="0" stop-color="#eef2fb"/><stop offset="1" stop-color="#b9c4de"/></radialGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>`)).png().toBuffer() : await blank(w, h).png().toBuffer();
  const done = await sharp(base).composite([...layers, { input: island, left, top }]).png().toBuffer();
  const info = await (desk ? sharp(done).removeAlpha() : sharp(done)).webp({ quality, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(path.join(out, file));
  console.log(file, `${info.width}×${info.height}`, `${(info.size / 1024).toFixed(1)} KB`);
}
await Promise.all([
  lay({ w: 1440, h: 810, wide: 924, file: 'map-2d.webp', desk: true, quality: 80 }),
  lay({ w: 1280, h: 1072, wide: 1180, file: 'map-2d-cover.webp', desk: false, quality: 72 })
]);
