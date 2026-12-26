// Compare the original PRBM detail vertices to actual decoded CI buffers, independently of greedy packing.
const { fs, p, assert, readTile, files, textures } = require('./base.cjs');
const { buildings, zone } = require('./area.cjs');
const { unpack } = require('./unpack.cjs');
const root = p.resolve(process.argv[2] || 'dist-campus-map');
const m = JSON.parse(fs.readFileSync(p.join(root, 'manifest.json')));
const key = (id, x, y, z) =>
  [id, Math.round(x * 256), Math.round(y * 256), Math.round(z * 256)].join();
async function check(label, X, Z, material, filter) {
  const f = files.find((f) => f.x === X && f.z === Z);
  const d = readTile(f.file),
    wanted = new Set(),
    ids = new Set();
  for (const g of d.groups)
    if (material.test(textures[g.material].resourcePath)) {
      ids.add(g.material);
      for (let v = g.start; v < g.start + g.count; v += 6) {
        const i = v * 3,
          P = d.position;
        if (
          !filter(
            (P[i] + P[i + 6]) / 2 + X,
            (P[i + 1] + P[i + 7]) / 2,
            (P[i + 2] + P[i + 8]) / 2 + Z,
          )
        )
          continue;
        for (let j = i; j < i + 18; j += 3)
          wanted.add(key(g.material, P[j] + X, P[j + 1], P[j + 2] + Z));
      }
    }
  const n = wanted.size;
  for (let t of m.chunks) {
    if (
      t.min[0] > X + 33 ||
      t.min[2] > Z + 33 ||
      t.max[0] < X - 1 ||
      t.max[2] < Z - 1
    )
      continue;
    const [x, y, z] = t.origin;
    if (x !== X || z !== Z) continue;
    for (let b of unpack(fs.readFileSync(p.join(root, t.file)))) {
      for (let i = 0; i < b.length; i += 28) {
        const id = b.readUInt16LE(i + 24);
        if (ids.has(id))
          wanted.delete(
            key(
              id,
              x + b.readInt16LE(i) / 256,
              y + b.readInt16LE(i + 2) / 256,
              z + b.readInt16LE(i + 4) / 256,
            ),
          );
      }
    }
  }
  console.log(label, n, 'missing', wanted.size);
  assert(n > 0 && wanted.size === 0, label);
}
(async () => {
  for (let b of buildings.filter((b) => b.height >= 70 && !b.hidden)) {
    const [l, r, n] = b.box,
      x = Math.floor(((l + r) / 2 - 2) / 32) * 32 + 2,
      z = Math.floor((n - 2) / 32) * 32 + 2;
    await check(b.name, x, z, /iron_bars/, (X, Y, Z) => Z < n + 6 && Y > -56);
  }
  await check(
    'Luoshan 1 balcony bars',
    34,
    -126,
    /iron_bars/,
    (x, y, z) => z <= -119 || z >= -96,
  );
  await check(
    'Luoshan 1 corridor window',
    34,
    -126,
    /iron_bars/,
    (x, y, z) => x < 37 && z >= -110 && z <= -105,
  );
  await check('Bowen plaza panes', 354, -446, /glass_pane_top/, () => true);
  await check(
    'Bowen courtyard slabs',
    386,
    -414,
    /smooth_stone_slab_side/,
    () => true,
  );
  await check('west canal facade', 34, -414, /black_stained_glass/, () => true);
})();
