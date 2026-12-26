// Depth oracle: no depth writes for glass, water or alpha-tested foliage. Both sides rasterized.
const { p, fs, assert } = require('./base.cjs'),
  { buildings } = require('./area.cjs');
const W = 144,
  H = 96,
  F = 100,
  FAR = 42;
function render(buf, c, cam, depth) {
  const [x, y, z, sign] = cam,
    o = c.origin,
    px = [],
    py = [],
    pz = [];
  for (let i = 0; i < c.counts[0] * 112; i += 112) {
    let lo = Infinity,
      hi = -Infinity;
    for (let j = 0; j < 4; j++) {
      const k = i + j * 28,
        b = sign * (buf.readInt16LE(k + 4) / 256 + o[2] - z);
      pz[j] = b;
      lo = Math.min(lo, b);
      hi = Math.max(hi, b);
      px[j] = buf.readInt16LE(k) / 256 + o[0] - x;
      py[j] = buf.readInt16LE(k + 2) / 256 + o[1] - y;
    }
    if (hi < 0.125 || lo >= FAR) continue;
    function triangle(a, b, c) {
      const ax = (px[a] * F) / pz[a] + W / 2,
        ay = (py[a] * F) / pz[a] + H / 2,
        bx = (px[b] * F) / pz[b] + W / 2,
        by = (py[b] * F) / pz[b] + H / 2,
        cx = (px[c] * F) / pz[c] + W / 2,
        cy = (py[c] * F) / pz[c] + H / 2;
      const D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(D) < 1e-9) return;
      const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
        right = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)),
        bottom = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
        top = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      for (let j = bottom; j <= top; j++)
        for (let i = left; i <= right; i++) {
          const u =
            ((i + 0.5 - ax) * (cy - ay) - (j + 0.5 - ay) * (cx - ax)) / D;
          const v =
            ((j + 0.5 - ay) * (bx - ax) - (i + 0.5 - ax) * (by - ay)) / D;
          if (u < -1e-8 || v < -1e-8 || u + v > 1.00000001) continue;
          const k = j * W + i,
            d = (1 - u - v) / pz[a] + u / pz[b] + v / pz[c];
          if (d >= 1 / FAR && d > depth[k]) depth[k] = d;
        }
    }
    function clip(a, b, c) {
      const q = [];
      for (let [t, r] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        if (pz[t] >= 0.125) q.push(t);
        if (pz[t] < 0.125 !== pz[r] < 0.125) {
          const f = (0.125 - pz[t]) / (pz[r] - pz[t]),
            k = 4 + q.length;
          px[k] = px[t] + (px[r] - px[t]) * f;
          py[k] = py[t] + (py[r] - py[t]) * f;
          pz[k] = 0.125;
          q.push(k);
        }
      }
      for (let j = 2; j < q.length; j++) triangle(q[0], q[j - 1], q[j]);
    }
    if (lo < 0.125) {
      clip(0, 1, 2);
      clip(0, 2, 3);
    } else {
      triangle(0, 1, 2);
      triangle(0, 2, 3);
    }
  }
}
function run(dir) {
  const cameras = [];
  for (let b of buildings.filter((b) => b.height >= 70 && !b.hidden)) {
    const [w, e, n, s] = b.box;
    for (let i = 0; i < 6; i++) {
      let x = Math.floor(w + (e - w) * [0.21, 0.43, 0.72][i % 3]) + 0.5;
      if (b.no === 11 && i === 0) x = 42.5;
      cameras.push([
        x,
        [-46.5, -26.5, -11.5][i % 3],
        i < 3 ? n - 1.75 : s + 1.75,
        i < 3 ? 1 : -1,
        b.no,
      ]);
    }
  }
  function views(mode) {
    const frames = cameras.map(() => new Float32Array(W * H));
    const root = p.join(dir, mode);
    for (let c of JSON.parse(fs.readFileSync(p.join(root, 'source.json')))
      .chunks) {
      let buf;
      for (let j = 0; j < cameras.length; j++) {
        const [x, y, z, d] = cameras[j];
        if (
          x < c.min[0] - 31 ||
          x > c.max[0] + 31 ||
          y < c.min[1] - 21 ||
          y > c.max[1] + 21 ||
          Math.max(d * (c.min[2] - z), d * (c.max[2] - z)) < 0.125 ||
          Math.min(d * (c.min[2] - z), d * (c.max[2] - z)) > FAR
        )
          continue;
        buf ??= fs.readFileSync(p.join(root, c.file));
        render(buf, c, cameras[j], frames[j]);
      }
    }
    return frames;
  }
  const a = views('raw'),
    b = views('full'),
    rows = cameras.map((cam, j) => {
      let delta = 0,
        hole = 0,
        occupied = 0;
      for (let i = 0; i < W * H; i++) {
        if (a[j][i]) occupied++;
        if (a[j][i] && !b[j][i]) hole++;
        if (Math.abs(a[j][i] - b[j][i]) > 1e-6) delta++;
      }
      return { cam, occupied, delta, hole, ratio: delta / (W * H) };
    });
  fs.writeFileSync(p.join(dir, 'sight.json'), JSON.stringify(rows));
  const pass = rows.filter((v) => v.ratio < 0.0005).length;
  console.log({
    pass,
    holes: rows.reduce((a, b) => a + b.hole, 0),
    worst: rows.sort((a, b) => b.ratio - a.ratio).slice(0, 4),
  });
  assert(
    rows.length === 60 &&
      rows.every((v) => v.occupied > 0) &&
      pass >= 54 &&
      rows.every((v) => !v.hole),
  );
}
if (require.main === module) run(process.argv[2]);
