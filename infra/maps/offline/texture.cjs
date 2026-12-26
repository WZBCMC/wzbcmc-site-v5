const { sharp, textures, assert } = require('./base.cjs');
const png = (t) => Buffer.from(t.texture.split(',')[1], 'base64');
const name = (i) => textures[i].resourcePath.split('/').pop();
const group = (i) =>
  /^(water_|bubble_column)/.test(name(i))
    ? 2
    : /stained_glass/.test(name(i))
      ? 3
      : /glass|leaves|iron_bars|lantern|chain|door|grass_block_side_overlay|short_grass|tall_grass|fern|dripleaf|ladder|redstone|torch|cobweb|sapling|tripwire|lever|end_rod|beacon|lightning_rod|signs/.test(
            name(i),
          ) || textures[i].halfTransparent
        ? 1
        : 0;
const groups = ['Opaque', 'Cutout', 'Water', 'StainedGlass'];
function bleed(b, w, h) {
  const q = [],
    seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++)
    if (b[i * 4 + 3]) {
      seen[i] = 1;
      q.push(i);
    }
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    for (let j of [a - w, a + w, a - 1, a + 1])
      if (j >= 0 && j < w * h && !seen[j] && Math.abs((a % w) - (j % w)) <= 1) {
        seen[j] = 1;
        q.push(j);
        b.copy(b, j * 4, a * 4, a * 4 + 3);
      }
  }
}
function down(src, w, h, coverage) {
  const W = Math.max(1, w >> 1),
    H = Math.max(1, h >> 1),
    buf = Buffer.alloc(W * H * 4),
    rank = [];
  for (let i = 0; i < W * H; i++) {
    let a = 0,
      r = 0,
      g = 0,
      b = 0;
    for (let k = 0; k < 4; k++) {
      const j =
          (Math.min(w - 1, 2 * (i % W) + (k % 2)) +
            w * Math.min(h - 1, 2 * Math.floor(i / W) + (k >> 1))) *
          4,
        v = src[j + 3];
      a += v;
      r += v * src[j];
      g += v * src[j + 1];
      b += v * src[j + 2];
    }
    if (a) {
      buf[i * 4] = Math.round(r / a);
      buf[i * 4 + 1] = Math.round(g / a);
      buf[i * 4 + 2] = Math.round(b / a);
    }
    buf[i * 4 + 3] = Math.round(a / 4);
    rank.push(i * 4 + 3);
  }
  if (coverage != null && rank.length > 1) {
    rank.sort((a, b) => buf[b] - buf[a]);
    const n = Math.min(
      rank.length - 1,
      Math.max(1, Math.round(coverage * rank.length)),
    );
    rank.forEach(
      (j, i) =>
        (buf[j] = i < n ? Math.max(buf[j], 128) : Math.min(buf[j], 127)),
    );
  }
  bleed(buf, W, H);
  return buf;
}
async function pack(used, emit) {
  const arrays = {},
    materials = [];
  for (let id of [...used].sort((a, b) => a - b)) {
    const t = textures[id],
      src = png(t),
      {
        data,
        info: { width: w, height: h },
      } = await sharp(src)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    const anim = t.animation,
      H = anim ? w : h,
      n = h / H;
    assert(Number.isInteger(n));
    const key = w + 'x' + H,
      set = (arrays[key] ??= { width: w, height: H, layers: 0, levels: [] });
    const frames = [],
      base = set.layers;
    for (let f = 0; f < n; f++) {
      let buf = Buffer.from(data.subarray(f * w * H * 4, (f + 1) * w * H * 4)),
        a = w,
        b = H,
        l = 0;
      let cover = 0;
      for (let i = 3; i < buf.length; i += 4) cover += +(buf[i] >= 128);
      cover /= w * H;
      bleed(buf, w, H);
      for (;;) {
        (set.levels[l++] ??= []).push(buf);
        if (a === 1 && b === 1) break;
        buf = down(
          buf,
          a,
          b,
          /leaves/.test(name(id)) && cover && cover < 1 ? cover : null,
        );
        a = Math.max(1, a >> 1);
        b = Math.max(1, b >> 1);
      }
      set.layers++;
    }
    for (let v of anim?.frames || Array.from({ length: n }, (_, i) => i)) {
      const index = v.index ?? v;
      assert(index >= 0 && index < n);
      frames.push({
        layer: base + index,
        ticks: v.time || anim?.frametime || 1,
      });
    }
    materials.push({
      id,
      name: t.resourcePath,
      group: groups[group(id)],
      array: key,
      frames,
      fps: anim ? 20 / (anim.frametime || 1) : 0,
      interpolate: false,
    });
  }
  for (let [key, set] of Object.entries(arrays)) {
    set.levels = await Promise.all(
      set.levels.map(async (layers, i) => {
        const width = Math.max(1, set.width >> i),
          height = Math.max(1, set.height >> i);
        const data = Buffer.concat(layers);
        const png = await sharp(data, {
          raw: { width, height: height * layers.length, channels: 4 },
        })
          .png({ compressionLevel: 9 })
          .toBuffer();
        assert((await sharp(png).ensureAlpha().raw().toBuffer()).equals(data));
        return {
          width,
          height,
          bytes: data.length,
          raw: emit('textures/' + key + '-' + i + '.bin', data),
          file: emit('textures/' + key + '-' + i + '.png', png),
        };
      }),
    );
  }
  return { arrays, materials, groups };
}
module.exports = { pack, name, group, groups, bleed, down };
