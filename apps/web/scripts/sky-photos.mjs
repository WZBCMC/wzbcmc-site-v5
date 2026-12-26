/**
 * 把首屏用的原图裁好、压好（只读原图）。在 apps/web 下运行：
 *
 *   node scripts/sky-photos.mjs <天色> <截图>       处理一张新拍的同机位画面，天色写 day / dusk / night / rain
 *   node scripts/sky-photos.mjs photo <名称> <截图>  做一张页面里用的实景照片，写到 public/assets/photos/，四档宽度
 *
 * 【新拍的同机位画面】按白天那张的构图裁出电脑版和手机版，写到 public/assets/sky/；晴夜多做一份提亮的，
 * 给跟着鼠标走的灯光用。颜色不动，所以用视频第一帧当封面时，淡入不会变色。
 * 做完会打印要贴进 src/lib/sky.ts 的几行。拍摄要求见 docs/HERO-MEDIA.md。
 *
 * 【现在的晴夜和雨天】取自 photo/ 里 2025-12-25 录的两段同机位视频，各取第 45 帧（开头半秒游戏光影还在淡入）：
 *   ffmpeg -i <视频> -vf "select=eq(n\,45)" -frames:v 1 night.png && node scripts/sky-photos.mjs night night.png
 */
import path from 'node:path';
import sharp from 'sharp';

const WEB = path.resolve(import.meta.dirname, '..'), OUT = path.join(WEB, 'public/assets/sky');
const image = ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 3 } });
/** 提亮暗部，并给最暗的地方添一点紫 */
const lift = ({ data, width, height }, gamma, tint) => {
  const out = Buffer.alloc(data.length), curve = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** gamma);
  for (let i = 0; i < data.length; i += 3) {
    const shade = Math.max(0, 1 - (.3 * data[i] + .59 * data[i + 1] + .11 * data[i + 2]) / 255 * 3.2) * tint;
    [.045, .012, .085].forEach((add, c) => { out[i + c] = Math.max(0, Math.min(255, Math.round((curve[data[i + c]] + add * shade) * 255))); });
  }
  return { data: out, width, height };
};
const save = (picture, name, quality) => picture.webp({ quality, effort: 6 }).toFile(path.join(OUT, name));

/** 白天那张照片的构图：原图 2560×1494，电脑版取左边 1985，手机版从 873 起取 1002，高度都不裁 */
const FRAME = { width: 2560, height: 1494, wide: [0, 1985], narrow: [873, 1002] };
async function sameCamera(sky, file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // 竖直视场角相同，画面就只会往两边多出来；从正中取出和原图一样宽的一段
  const k = info.height / FRAME.height, spare = (info.width - FRAME.width * k) / 2;
  if (spare < -2) { console.error(`画面是 ${info.width}×${info.height}，太窄了，裁不出电脑版。请用 2560×1494 或 16:9 的窗口重截。`); process.exit(1); }
  const shot = { data, width: info.width, height: info.height }, tall = Math.min(info.height, FRAME.height), sizes = {};
  const cut = async (picture, [left, width], name, quality) => {
    const x = Math.max(0, Math.round(spare + left * k)), out = Math.round(width * tall / FRAME.height);
    await save(image(picture).extract({ left: x, top: 0, width: Math.min(info.width - x, Math.round(width * k)), height: info.height }).resize({ width: out, height: tall, fit: 'fill' }), name, quality);
    return `{ src: '/assets/sky/${name}', width: ${out}, height: ${tall} }`;
  };
  // 夜空和雨雾是大片渐变，压狠了会出现一圈圈色阶，也会和盖上去的视频对不上
  const fine = sky === 'night' || sky === 'rain' ? 10 : 0;
  // 白天满是树叶和草，最占地方；手机上缩着看，压到 70 看不出差别，能少两成
  const phone = sky === 'day' ? 70 : 80 + fine;
  sizes.poster = [await cut(shot, FRAME.wide, `${sky}.webp`, 82 + fine), await cut(shot, FRAME.narrow, `${sky}-m.webp`, phone)];
  if (sky === 'night') { const lit = lift(shot, .6, .4); sizes.glow = [await cut(lit, FRAME.wide, 'night-glow.webp', 88), await cut(lit, FRAME.narrow, 'night-glow-m.webp', 86)]; }
  console.log(`写好了。把 src/lib/sky.ts 里 ${sky} 那一条改成（alt 按画面重写）：\n\n    camera: 'field',`);
  for (const [name, [wide, narrow]] of Object.entries(sizes)) console.log(`    ${name}: { wide: ${wide}, narrow: ${narrow} },`);
  if (sky === 'rain') console.log("    ground: [.66, 1],\n    weatherOverlay: 'rain',   // 画面里已经有雨滴就写 'none'");
}

/** 页面里的实景照片：不裁不调色，只缩成 1920、1280、960、480 四档 */
const scenery = (name, file) => Promise.all([[1920, '', 82], [1280, '-1280', 80], [960, '-960', 80], [480, '-480', 78]].map(([width, tail, quality]) => sharp(file).removeAlpha().resize({ width }).webp({ quality, effort: 6 }).toFile(path.join(WEB, 'public/assets/photos', `${name}${tail}.webp`))));

const [sky, file, from] = process.argv.slice(2);
if (sky === 'photo' && file && from) await scenery(file, from);
else {
  if (!['day', 'dusk', 'night', 'rain'].includes(sky) || !file) { console.error('用法：node scripts/sky-photos.mjs <day|dusk|night|rain> <截图路径>，或 photo <名称> <截图路径>'); process.exit(1); }
  await sameCamera(sky, file);
}
