const { assert, fs, p, ring, files, readTile, sharp } = require('./base.cjs');
const {
  inside,
  mask,
  width,
  origin,
  polygon,
  holes,
  zone,
  buildings,
  xy,
} = require('./area.cjs');
const { grid } = require('./mesh.cjs');
const root = process.argv[2] || 'final1';
const full = JSON.parse(fs.readFileSync(p.join(root, 'scan.json')));
const y = new Int16Array(
  Uint8Array.from(fs.readFileSync(p.join(root, 'top.bin'))).buffer,
);
const lines = (poly) => poly.map((v, i) => [v, poly[(i + 1) % poly.length]]);
const f = ([x, y], [a, b], [c, d]) => (x - a) * (b - d) - (y - b) * (a - c);
for (let [a, b] of [polygon, ...holes].flatMap(lines))
  for (let [c, d] of [polygon, ...holes].flatMap(lines)) {
    assert(
      !(f(a, c, d) * f(b, c, d) < 0 && f(c, a, b) * f(d, a, b) < 0),
      'crossing',
    );
  }
let kept = 0,
  missing = 0,
  high = 0,
  drift = 0;
const tiles = new Set();
for (let i = 0; i < mask.length; i++) {
  const x = origin[0] + (i % width),
    z = origin[1] + Math.floor(i / width);
  if (inside(x + 0.5, z + 0.5, ring)) {
    kept++;
    if (!mask[i]) missing++;
    tiles.add([Math.floor((x - 2) / 32), Math.floor((z - 2) / 32)].join());
  }
  if (!mask[i]) continue;
  const [u, v] = xy(x + 0.5, z + 0.5);
  drift = Math.max(
    drift,
    Math.hypot(u / 2 + origin[0] - x - 0.5, v / 2 + origin[1] - z - 0.5),
  );
  if (y[i] > -43 && [1, -1, width, -width].some((n) => !mask[i + n])) high++;
}
assert.equal(missing, 0);
assert.equal(high, 0);
assert(drift <= 0.5);
for (let [x, z] of [
  [800, -1000],
  [-310, 149],
  [1250, -511],
  [657, -1144],
])
  assert(!zone(x, z));
const bridge = new Set(full.bridge.map((t) => t.join()));
let deck = 0;
for (let z = -638; z <= -601; z++) {
  const x = Math.round(445 - (z + 620) * 1.32);
  assert(zone(x, z));
  assert(
    bridge.has([x, z].join()) || y[grid(x, z)] >= -60,
    'bridge ' + x + ' ' + z,
  );
  deck++;
}
const baseline = files.filter(
  (t) => t.x >= -210 && t.z >= -990 && t.x <= 1003 && t.z <= 13,
);
let uncovered = 0;
for (let { x, z, file } of baseline) {
  let near = false;
  for (let a = -1; a <= 33 && !near; a++)
    for (let b = -1; b <= 33; b++)
      if (zone(x + a, z + b)) {
        near = true;
        break;
      }
  if (!near) continue;
  const { position: P } = readTile(file);
  for (let i = 0; i < P.length; i += 18) {
    if (P[i + 1] <= -43) continue;
    let X = x + Math.floor((P[i] + P[i + 6]) / 2),
      Z = z + Math.floor((P[i + 2] + P[i + 8]) / 2);
    if (
      !zone(X, Z) &&
      [-2, 0, 2].some((dx) => [-2, 0, 2].some((dz) => zone(X + dx, Z + dz)))
    )
      uncovered++;
  }
}
console.log({
  kept,
  ringTiles: tiles.size,
  missing,
  high,
  drift,
  deck,
  uncovered,
});
assert.equal(uncovered, 0);
