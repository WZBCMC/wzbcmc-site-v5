const { fs, p, files, assert, textures } = require('./base.cjs');
const { tile, state } = require('./mesh.cjs');
const { index } = require('./shell.cjs');
const { sample } = require('./area.cjs');
const { Batch } = require('./glb.cjs');
function extract(dir, mode) {
  const mini = mode === 'sample',
    s = state(),
    chunks = [],
    d = p.join(dir, mode);
  fs.mkdirSync(d, { recursive: true });
  const meta = JSON.parse(fs.readFileSync(p.join(dir, 'scan.json')));
  s.cells = fs.readFileSync(p.join(dir, 'cells.bin'));
  s.windows = new Map(meta.windows);
  s.raw = mode === 'raw';
  function output(zone, parts, f) {
    const list = parts.filter((a) => a?.m);
    if (!list.length) return;
    const min = [0, 1, 2].map((i) => Math.min(...list.map((a) => a.min[i]))),
      max = [0, 1, 2].map((i) => Math.max(...list.map((a) => a.max[i])));
    const body = [],
      counts = [],
      origin = list[0].origin;
    for (let g = 0; g < 4; g++) {
      const a = parts[g];
      counts.push(a ? a.m / 6 : 0);
      if (!a) continue;
      assert(a.maxError < 0.01 ** 2 && a.uvError <= 1 / 1024);
      assert.equal(a.n * 6, a.m * 4);
      for (let i = 0; i < a.m; i += 6) {
        const k = (i / 6) * 4;
        assert(
          a.idx[i] === k &&
            a.idx[i + 1] === k + 1 &&
            a.idx[i + 2] === k + 2 &&
            a.idx[i + 3] === k &&
            a.idx[i + 4] === k + 2 &&
            a.idx[i + 5] === k + 3,
        );
      }
      body.push(a.v.subarray(0, a.n * 28));
    }
    const file = zone + '_' + f.x + '_' + f.z + '.raw';
    fs.writeFileSync(p.join(d, file), Buffer.concat(body));
    chunks.push({ file, zone, origin, min, max, counts });
  }
  for (let f of files)
    if (f.x >= -210 && f.z >= -988 && f.x < 1004 && f.z < 14)
      tile(f, s, mini, output);
  if (!mini) {
    const id = textures.findIndex(
        (t) => t.resourcePath === 'minecraft:block/gray_concrete',
      ),
      b = new Batch([450, -32, -620]);
    for (let [x, z] of meta.bridge) {
      const k = b.n;
      for (let [u, v] of [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ])
        b.push(
          x + u,
          -58,
          z + v,
          u,
          v,
          0,
          127,
          0,
          id,
          15,
          0,
          255,
          255,
          255,
          255,
          0,
          0,
          0,
          0,
        );
      for (let i of [0, 1, 2, 0, 2, 3]) b.index(k + i);
    }
    output(5, [b], { x: 450, z: -620 });
  }
  const tri = chunks.reduce(
    (n, c) => n + c.counts.reduce((a, b) => a + b, 0) * 2,
    0,
  );
  assert.equal(
    tri,
    s.stats.input -
      s.stats.removed -
      s.stats.merged +
      (mini ? 0 : meta.bridge.length * 2),
  );
  const data = {
    chunks,
    stats: s.stats,
    tri,
    used: [...s.used].sort((a, b) => a - b),
  };
  fs.writeFileSync(p.join(d, 'source.json'), JSON.stringify(data));
  console.log(mode, tri, s.stats.removed, chunks.length, data.used.length);
}
if (require.main === module) extract(process.argv[2], process.argv[3]);
module.exports = { extract };
