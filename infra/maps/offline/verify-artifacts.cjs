const { fs, p, assert, sharp } = require('./base.cjs'),
  z = require('zlib');
const { unpack } = require('./unpack.cjs'),
  { solar, hash } = require('./ci.cjs'),
  { field } = require('./sun.cjs'),
  { ids } = require('./instances.cjs');
function canonical(b) {
  const v = [];
  for (let i = 0; i < b.length; i += 112) v.push(b.subarray(i, i + 112));
  return Buffer.concat(v.sort(Buffer.compare));
}
async function verify(dir, root, mini = false) {
  const read = (f) => fs.readFileSync(p.join(root, f)),
    json = (f) => JSON.parse(read(f + '.json'));
  const m = json('manifest'),
    mats = json('materials'),
    spots = json('landmarks').items,
    meta = json('map-meta');
  assert.equal(m.build, require('../release.json').build);
  assert(!m.assets && !JSON.stringify(m).includes('windows.json'));
  for (let f of ['materials', 'landmarks', 'map-meta', 'routes', 'lamps'])
    assert.equal(json(f).build, m.build);
  assert.deepEqual(
    mats.materials.map((t) => t.id),
    ids,
  );
  for (let a of Object.values(mats.arrays))
    for (let l of a.levels) {
      const raw = read(l.raw);
      assert.equal(raw.length, l.width * l.height * 4 * a.layers);
      assert(
        (await sharp(read(l.file)).ensureAlpha().raw().toBuffer()).equals(raw),
      );
    }
  assert.equal(spots.length, mini ? 2 : 24);
  assert(!spots.some((v) => v.id === 'b12' || /12号楼/.test(v.name)));
  for (let {
    world: [x, z],
    pixel: [u, v],
  } of spots)
    assert(
      Math.hypot(x - meta.origin[0] - u / 2, z - meta.origin[1] - v / 2) <= 0.5,
    );
  const path = p.join(dir, m.mode),
    source = JSON.parse(fs.readFileSync(p.join(path, 'source.json')));
  const sun = field(
    new Int16Array(
      Uint8Array.from(fs.readFileSync(p.join(dir, 'top.bin'))).buffer,
    ),
  );
  assert.equal(source.chunks.length, m.chunks.length);
  let count = 0;
  for (let i = 0; i < m.chunks.length; i++) {
    const c = m.chunks[i],
      chunk = source.chunks[i],
      buf = read(c.file);
    assert(c.file.endsWith(hash(buf).slice(0, 20) + '.ci'));
    assert.equal(buf.length, c.decoded + 32);
    assert.equal(read(c.file + '.br').length, c.bytes);
    assert.deepEqual(c.origin, chunk.origin);
    const src = fs.readFileSync(p.join(path, chunk.file));
    solar(src, c.origin, sun);
    let at = 0;
    for (const [g, b] of unpack(buf).entries()) {
      assert.equal(b.length, chunk.counts[g] * 112);
      const ref = src.subarray(at, (at += b.length));
      assert(canonical(b).equals(canonical(ref)), c.file + ' ' + g);
      count += b.length / 112;
    }
    assert.equal(at, src.length);
  }
  assert.equal(count * 2, source.tri);
  console.log(m.mode, 'lossless', count);
  if (mini) return;
  await require('./verify-oblique.cjs').verifyOblique(root, m, meta, spots);
  for (let mode of ['day', 'night']) {
    assert.equal(m.layers[mode].length, 15);
    for (let t of m.layers[mode]) {
      assert(t.file.startsWith(mode + '/'));
      const a = await sharp(read(t.file)).metadata();
      assert(a.width === 512 && a.height === 512 && t.bytes === a.size);
    }
  }
  const { shell: s } = m,
    b = z.inflateRawSync(read(s.file)),
    h = b.readUInt32LE(0),
    data = b.subarray(4 + h),
    atlas = read(s.atlasFile);
  assert.equal(data.length, 8 * s.quads);
  assert.equal(atlas.length, s.atlas[0] * s.atlas[1] * 4);
  assert.equal(read(m.optional.ground.file).length, 1182 * 970);
  assert(read(m.optional.horizon.file).equals(Buffer.from(sun.horizon.buffer)));
  const n = s.quads,
    deck = new Set(json('map-meta').bridgeInfill.map((t) => t.join()));
  let ne = 0,
    main = 0,
    x = 0,
    y = 0,
    row = 0;
  for (let i = 0; i < n; i++) {
    const key = data[i] + 256 * data[i + n],
      d = key >> 12,
      plane = key & 4095,
      u = data[i + 2 * n] + 256 * data[i + 3 * n],
      v = data[i + 4 * n] + 256 * data[i + 5 * n],
      w = data[i + 6 * n],
      ht = data[i + 7 * n];
    if (x + w > 2048) {
      y += row;
      x = row = 0;
    }
    assert(w && ht && y + ht <= s.atlas[1]);
    for (let j = 0; j < ht; j++)
      for (let k = 0; k < w; k++) {
        const X = (d < 2 ? plane : u + k) - 178 + +(d === 1),
          Y = (d === 3 ? plane : v + j) - 66 + +(d === 3),
          Z = (d < 2 ? u + k : d === 3 ? v + j : plane) - 956 + +(d === 5);
        const q = ((y + j) * 2048 + x + k) * 4;
        assert(atlas[q] < ids.length);
        const U = +(d >= 2),
          V = +(d < 2),
          A = +(d !== 3),
          B = +(d === 3);
        assert.equal(
          atlas[q + 2] >> 4,
          Math.round(
            (sun(X, Y, Z) +
              sun(X + U, Y, Z + V) +
              sun(X, Y + A, Z + B) +
              sun(X + U, Y + A, Z + V + B)) /
              4,
          ),
        );
        if (d === 3) {
          if (X > 600 && Z < -700) ne++;
          if (Z > -500) main++;
          if (Y >= -58 && Z < -595 && Z > -650) deck.delete([X, Z].join());
        }
      }
    x += w;
    row = Math.max(row, ht);
  }
  console.log({ main, ne, missingBridge: deck.size });
  assert(main && ne && !deck.size);
  await verify(dir, p.join(root, 'sample'), true);
}
function checks(root) {
  const lines = [];
  for (let f of fs
    .readdirSync(root, { recursive: true })
    .map((t) => t.replaceAll('\\', '/'))
    .sort()) {
    const path = p.join(root, f);
    if (!fs.statSync(path).isFile()) continue;
    const b = fs.readFileSync(path);
    if (/\.(br|gz)$/.test(f))
      assert(
        (f.endsWith('.br')
          ? z.brotliDecompressSync(b)
          : z.gunzipSync(b)
        ).equals(fs.readFileSync(path.slice(0, -3))),
      );
    lines.push(hash(b) + '  ' + f);
  }
  return lines.join('\n') + '\n';
}
if (require.main === module)
  (async () => {
    let [, , dir, root, other] = process.argv;
    require('../verify-artifacts.cjs').verifyInventory(root);
    await verify(dir, root);
    const a = checks(root);
    if (other) {
      const b = checks(other);
      assert(a === b, 'second pass differs');
      fs.writeFileSync(other + '.SHA256SUMS', b);
    }
    fs.writeFileSync(root + '.SHA256SUMS', a);
    console.log('files', a.trim().split('\n').length, hash(a));
  })();
module.exports = { checks };
