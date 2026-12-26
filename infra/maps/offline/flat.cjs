const { fs, p, sharp, flat, assert } = require('./base.cjs');
const { origin, width: W, height: H, mask } = require('./area.cjs');
const { grid } = require('./mesh.cjs');
const raw = (buf, width, height) =>
  sharp(buf, { raw: { width, height, channels: 4 } });
async function draw(s, emit) {
  const day = Buffer.alloc(W * H * 4),
    night = Buffer.alloc(day.length),
    top = new Int16Array(Uint8Array.from(Buffer.from(s.top, 'base64')).buffer);
  const energy = new Float32Array(W * H),
    source = new Float32Array(W * H);
  for (let {
    at: [x, y, z],
    level,
  } of [...s.bake.lamps, ...s.bake.windows]) {
    const i = grid(Math.floor(x), Math.floor(z));
    if (!level || mask[i] === 5 || y < -61) continue;
    const v = (level / 15) ** 2 / (1 + ((y + 58) / 11) ** 2);
    source[i] = Math.max(source[i], v);
  }
  for (let i = 0; i < source.length; i++)
    if (source[i] > 0.008) {
      for (let z = -13; z <= 13; z++)
        for (let x = -13; x <= 13; x++) {
          const j = i + z * W + x,
            r = x * x + z * z;
          if (
            !mask[j] ||
            mask[j] === 5 ||
            r > 169 ||
            Math.abs((i % W) - (j % W)) > 13 ||
            top[j] > -50
          )
            continue;
          energy[j] += source[i] * Math.exp(-r * 0.028) * 0.22;
        }
    }
  const tiles = new Map();
  for (let z = 0; z < H; z++)
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      if (!mask[i]) continue;
      const X = x + origin[0],
        Z = z + origin[1],
        file = Math.floor(X / 512) + '_' + Math.floor(Z / 512) + '.png';
      if (!tiles.has(file))
        tiles.set(
          file,
          await sharp(p.join(flat, file)).ensureAlpha().raw().toBuffer(),
        );
      const a = tiles.get(file),
        k = ((Z & 511) * 512 + (X & 511)) * 4;
      a.copy(day, i * 4, k, k + 4);
    }
  for (let [x, z] of s.bridge) day.set([65, 70, 74, 255], 4 * grid(x, z));
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      const k = i * 4,
        x = (i % W) + origin[0],
        z = Math.floor(i / W) + origin[1];
      const north = mask[i] === 5,
        edge =
          north &&
          top[i] > -54 &&
          (top[i - 1] < top[i] - 2 || top[i - W] < top[i] - 2);
      const road =
        north &&
        ((Math.abs(x - 602) < 4 && z < -646) ||
          (Math.abs(z + 656) < 4 && x >= 478 && x <= 842) ||
          (Math.abs(z + 620 + (x - 444) * 0.75) < 7 && x >= 414 && x < 474));
      const glow = north
        ? road
          ? 0.32
          : 0
        : Math.round(Math.min(1, energy[i]) * 40) / 40;
      for (let c = 0; c < 3; c++) {
        const base = day[k + c] / 255,
          sky = (north ? [0.2, 0.24, 0.39] : [0.23, 0.31, 0.48])[c];
        night[k + c] = Math.min(
          255,
          Math.round(
            255 *
              Math.sqrt(
                (base * sky) ** 2 +
                  glow * (base + 0.1) * [0.61, 0.265, 0.055][c],
              ) +
              (edge ? [6, 8, 18][c] : 0),
          ),
        );
      }
      night[k + 3] = day[k + 3];
    }
  const layers = { day: [], night: [] };
  for (let [mode, buf] of Object.entries({ day, night })) {
    for (let z = 0; z < H; z += 256)
      for (let x = 0; x < W; x += 256) {
        let count = 0;
        const tile = Buffer.alloc(256 * 256 * 4);
        for (let r = 0; r < 256 && z + r < H; r++)
          for (let c = 0; c < 256 && x + c < W; c++) {
            const k = ((z + r) * W + x + c) * 4;
            if (!buf[k + 3]) continue;
            tile.writeUInt32LE(buf.readUInt32LE(k), 4 * (r * 256 + c));
            count++;
          }
        if (!count) continue;
        const webp = await raw(tile, 256, 256)
          .resize(512, 512, { kernel: 'nearest' })
          .webp({ lossless: true, effort: 6 })
          .toBuffer();
        const file = emit(mode + '/' + x / 256 + '_' + z / 256 + '.webp', webp);
        layers[mode].push({ x: x / 256, z: z / 256, file, bytes: webp.length });
      }
  }
  for (let n = 192; n < 900; n += 8) {
    const buf = await raw(day, W, H)
      .resize(n)
      .webp({ lossless: true, effort: 5 })
      .toBuffer();
    if (buf.length >= 40000) {
      assert(buf.length <= 60000);
      layers.thumb = {
        file: emit('thumb.webp', buf),
        bytes: buf.length,
        width: n,
      };
      break;
    }
  }
  assert(layers.thumb);
  return layers;
}
module.exports = { draw };
