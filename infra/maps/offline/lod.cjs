const { fs, p, assert, textures } = require('./base.cjs');
const { mask, width: W, height: H, origin } = require('./area.cjs');
const { index, dirs, grid } = require('./shell.cjs');
const { MAT, TINTS } = require('./instances.cjs');
const { field } = require('./sun.cjs'),
  { emit } = require('./ci.cjs');
const zlib = require('zlib'),
  A = 2048;
function model(dir) {
  const path = p.join(dir, 'full');
  const { chunks } = JSON.parse(fs.readFileSync(p.join(path, 'source.json')));
  const top = new Int16Array(
    Uint8Array.from(fs.readFileSync(p.join(dir, 'top.bin'))).buffer,
  );
  const sun = field(top),
    vox = new Uint32Array(mask.length * 128),
    scores = new Uint8Array(vox.length);
  let end = 0;
  const face = new Uint32Array(6000000 * 7);
  const sky = new Int16Array(mask.length).fill(-128);
  const skip =
    /lantern$|end_rod|torch|tripwire|lever|grass_block_side_overlay|short_grass|tall_grass|fern|redstone|chain|cobweb/;
  for (const ch of chunks) {
    const b = fs.readFileSync(p.join(path, ch.file)),
      [X, Y, Z] = ch.origin;
    for (let i = 0; i < b.length; i += 112) {
      const id = b.readUInt16LE(i + 24),
        name = textures[id].resourcePath;
      if (skip.test(name) && !name.includes('sea_lantern')) continue;
      const x0 = b.readInt16LE(i) / 256 + X,
        y0 = b.readInt16LE(i + 2) / 256 + Y,
        z0 = b.readInt16LE(i + 4) / 256 + Z;
      const x1 = b.readInt16LE(i + 56) / 256 + X,
        y1 = b.readInt16LE(i + 58) / 256 + Y,
        z1 = b.readInt16LE(i + 60) / 256 + Z;
      const nx = b.readInt8(i + 12),
        ny = b.readInt8(i + 13),
        nz = b.readInt8(i + 14);
      const x = Math.floor(
          Math.min(x0, x1) + (x0 === x1 ? -nx / 6400 : 0.00001),
        ),
        y = Math.floor(Math.min(y0, y1) + (y0 === y1 ? -ny / 6400 : 0.00001)),
        z = Math.floor(Math.min(z0, z1) + (z0 === z1 ? -nz / 6400 : 0.00001));
      const w = Math.max(1, Math.round(Math.abs(x0 - x1))),
        h = Math.max(1, Math.round(Math.abs(y0 - y1))),
        l = Math.max(1, Math.round(Math.abs(z0 - z1)));
      const tint = Math.max(
        0,
        TINTS.indexOf((b[i + 20] << 16) | (b[i + 21] << 8) | b[i + 22]),
      );
      const score =
        (ny > 0 ? 48 : ny === 0 ? 32 : 16) + b[i + 16] + (b[i + 18] ? 16 : 0);
      const packed =
        MAT.get(id) |
        (b[i + 16] << 12) |
        (b[i + 17] << 8) |
        (b[i + 18] << 16) |
        ((b[i + 19] >> 4) << 24) |
        (tint << 28);
      for (let u = x; u < x + w; u++)
        for (let v = z; v < z + l; v++) {
          const j = grid(u, v);
          if (!mask[j]) continue;
          for (let a = y; a < y + h; a++) {
            if (a < -64 || a > 24) continue;
            const k = j * 128 + a + 66;
            if (!vox[k]) {
              vox[k] = ++end * 7;
              assert(vox[k] + 6 < face.length);
            }
            const direction =
              nx === -128
                ? 0
                : nx === 127
                  ? 1
                  : ny === -128
                    ? 2
                    : ny === 127
                      ? 3
                      : nz === -128
                        ? 4
                        : nz === 127
                          ? 5
                          : 6;
            if (direction !== 6) face[vox[k] + direction] = packed;
            if (score > scores[k]) {
              scores[k] = score;
              face[vox[k] + 6] = packed;
              sky[j] = Math.max(sky[j], a);
            }
          }
        }
    }
  }
  // Build a far silhouette from exterior-facing texels. Preserve all upper surfaces and courtyards.
  const quads = [],
    pixels = [],
    seen = new Uint8Array(vox.length);
  const D = [-128, 128, -1, 1, -128 * W, 128 * W];
  for (let d of [0, 1, 3, 4, 5]) {
    seen.fill(0);
    const step = D[d],
      du = d < 2 ? W * 128 : 128,
      dv = d === 3 ? W * 128 : 1;
    for (let j = 0; j < mask.length; j++)
      if (mask[j]) {
        for (let k = j * 128 + 2; k <= j * 128 + sky[j] + 66; k++) {
          if (!scores[k] || scores[k + step]) continue;
          const y = (k & 127) - 66,
            other = (k + step) >> 7;
          if (
            (d === 3 && y === sky[j]) ||
            y >= sky[other] - 1 ||
            !mask[other]
          ) {
            seen[k] = 1;
            continue;
          }
          if (y < -59) continue;
          // Side views reach beneath canopies and eaves without drawing sealed rooms.
          for (let side of [-128, 128, -W * 128, W * 128]) {
            let t = k + step;
            for (let n = 0; n < 12; n++, t += side) {
              if (scores[t]) break;
              if (sky[t >> 7] < y) {
                seen[k] = 1;
                break;
              }
            }
            if (seen[k]) break;
          }
        }
      }
    for (let j = 0; j < mask.length; j++)
      if (mask[j]) {
        for (let k = j * 128 + 2; k <= j * 128 + sky[j] + 66; k++)
          if (seen[k]) {
            let w = 1,
              h = 1;
            while (w < 255 && seen[k + du * w]) w++;
            grow: while (h < 255) {
              for (let a = 0; a < w; a++)
                if (!seen[k + a * du + h * dv]) break grow;
              h++;
            }
            const x = j % W,
              y = k & 127,
              z = Math.floor(j / W),
              plane = d < 2 ? x : d < 4 ? y : z;
            const q = {
              key: (d << 12) | plane,
              u: d < 2 ? z : x,
              v: d === 3 ? z : y,
              w,
              h,
              start: pixels.length,
            };
            quads.push(q);
            for (let r = 0; r < h; r++)
              for (let t = 0; t < w; t++) {
                const m = k + r * dv + t * du;
                seen[m] = 0;
                const xx = ((m >> 7) % W) + origin[0] + +(d === 1),
                  yy = (m & 127) - 66 + +(d === 3),
                  zz = Math.floor((m >> 7) / W) + origin[1] + +(d === 5);
                const ux = +(d >= 2),
                  uz = +(d < 2),
                  vy = +(d !== 3),
                  vz = +(d === 3);
                const solar = Math.round(
                  (sun(xx, yy, zz) +
                    sun(xx + ux, yy, zz + uz) +
                    sun(xx, yy + vy, zz + vz) +
                    sun(xx + ux, yy + vy, zz + uz + vz)) /
                    4,
                );
                pixels.push(
                  (face[vox[m] + d] || face[vox[m] + 6]) | (solar << 20),
                );
              }
          }
      }
  }
  quads.sort(
    (a, b) => b.h - a.h || b.w - a.w || a.key - b.key || a.v - b.v || a.u - b.u,
  );
  let x = 0,
    y = 0,
    row = 0;
  for (let q of quads) {
    if (x + q.w > A) {
      x = 0;
      y += row;
      row = 0;
    }
    row ||= q.h;
    q.x = x;
    q.y = y;
    x += q.w;
  }
  const height = Math.ceil((y + row) / 16) * 16,
    atlas = Buffer.alloc(A * height * 4);
  const n = quads.length,
    bytes = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) {
    const q = quads[i];
    for (let v = 0; v < q.h; v++)
      for (let u = 0; u < q.w; u++)
        atlas.writeUInt32LE(
          pixels[q.start + v * q.w + u] >>> 0,
          4 * ((q.y + v) * A + q.x + u),
        );
    [q.key, q.key >> 8, q.u, q.u >> 8, q.v, q.v >> 8, q.w, q.h].forEach(
      (b, t) => (bytes[t * n + i] = b),
    );
  }
  const header = {
    build: require('../release.json').build,
    quads: n,
    atlas: [A, height],
    origin: [origin[0], -66, origin[1]],
    ground: -60,
    table: -65,
    shadow: { x: origin[0], z: origin[1], width: W, height: H },
  };
  const json = Buffer.from(JSON.stringify(header)),
    size = Buffer.alloc(4);
  size.writeUInt32LE(json.length);
  return {
    header,
    data: zlib.deflateRawSync(Buffer.concat([size, json, bytes]), { level: 9 }),
    atlas,
  };
}
async function run(dir, out) {
  const { header, data, atlas } = model(dir);
  const path = p.join(out, 'shell');
  fs.mkdirSync(path, { recursive: true });
  fs.writeFileSync(p.join(path, 'campus.bin'), data);
  const br = await emit(p.join(path, 'atlas.bin'), atlas);
  const stats = {
    ...header,
    bytes: br + data.length,
    decoded: atlas.length + 16 * header.quads,
  };
  fs.writeFileSync(p.join(dir, 'shell.json'), JSON.stringify(stats));
  console.log(stats);
}
module.exports = { run };
if (require.main === module) run(...process.argv.slice(2));
