const { fs, p, files, textures, assert } = require('./base.cjs');
const { tile, state } = require('./mesh.cjs');
const { Batch } = require('./glb.cjs');
const { zone, width, height, sample } = require('./area.cjs');

const { createHash } = require('crypto');
const hash = (b) => createHash('sha256').update(b).digest('hex');
function span(s, output) {
  const part = new Batch([414, -32, -640]),
    id = textures.findIndex(
      (t) => t.resourcePath === 'minecraft:block/gray_concrete',
    );
  for (let z = -643; z <= -599; z++) {
    let x0 = Math.round(445 - (z + 620) * 1.32);
    const hits = [];
    for (let x = x0 - 23; x <= x0 + 23; x++)
      if (s.deck.get(x + ',' + z) === 'oxidized_copper_bulb') hits.push(x);
    if (!hits.length) continue;
    const lo = hits[0] < x0 - 4 ? hits[0] : x0 - 11,
      hi = hits.at(-1) > x0 + 4 ? hits.at(-1) : x0 + 12;
    for (let x = lo + 1; x < hi; x++) {
      if (s.deck.has(x + ',' + z) || !zone(x, z)) continue;
      s.bridge.push([x, z]);
      const k = part.n;
      for (let [u, v] of [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ])
        part.push(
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
      for (let i of [0, 1, 2, 0, 2, 3]) part.index(k + i);
    }
  }
  if (part.n) {
    s.used.add(id);
    output(5, [part], { x: 414, z: -640, infill: true });
  }
}
function prepare(out) {
  const s = state();
  s.ground = new Uint8Array(width * height);
  const output = null,
    mini = false;
  fs.mkdirSync(out, { recursive: true });
  s.field = new Uint8Array(width * height * 128);
  const near = files.filter(
    (f) => f.x >= -210 && f.z >= -988 && f.x < 1004 && f.z < 14,
  );
  for (let f of near) tile(f, s, mini, output, true);
  for (let [k, w] of s.windows) {
    w.level = s.field[k];
    for (let d of [1, -1, 128, -128, 128 * width, -128 * width])
      for (let n = 1; n <= 2; n++) {
        const q = k + d * n;
        if (
          Math.abs(d) === 128 &&
          Math.abs(
            (Math.floor(q / 128) % width) - (Math.floor(k / 128) % width),
          ) > 2
        )
          continue;
        w.level = Math.max(w.level, s.field[q] || 0);
      }
  }
  s.field = null;
  let infill;
  span(s, (...args) => (infill = args));
  const { outdoors } = require('./lights.cjs');
  const { solve } = require('./shell.cjs');
  solve(s);
  const local = ({ at: [x, y, z] }) =>
    !mini || sample(Math.floor(x), Math.floor(z));
  const allLamps = [...s.lamps.values()].filter(local);
  const allWindows = [...s.windows.values()].filter(local);
  const lamps = [...s.lamps]
    .filter(([k, l]) => local(l) && outdoors(s, k))
    .map(([k, l]) => l);

  for (const [x, z] of s.bridge)
    s.ground[require('./shell.cjs').grid(x, z)] = 8;
  const stats = require('./visibility.cjs').rays(s.cells, s.walls, s.top);
  console.log('visibility', stats);
  for (const k of ['cells', 'top', 'ground'])
    fs.writeFileSync(p.join(out, k + '.bin'), Buffer.from(s[k].buffer));
  fs.writeFileSync(
    p.join(out, 'scan.json'),
    JSON.stringify({
      stats,
      bridge: s.bridge,
      lamps,
      bake: { lamps: allLamps, windows: allWindows },
      windows: [...s.windows],
    }),
  );
}
module.exports = { prepare, hash, span };
if (require.main === module) prepare(process.argv[2]);
