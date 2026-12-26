'use strict';
const { ground } = require('./projection.cjs');
const PI = Math.PI;
const day = { name: 'day', az: -132.5, el: 54.7, scale: 4 };
const dusk = { name: 'dusk', az: -125, el: 26, scale: 4 };
const plan = { name: 'height', az: 0, el: 90, scale: 2 };
function projection(groups, cfg) {
  const t = cfg.el === 90 ? 0 : 1 / Math.tan((cfg.el * PI) / 180);
  const kx = -Math.sin((cfg.az * PI) / 180) * t,
    kz = -Math.cos((cfg.az * PI) / 180) * t;
  const { scale } = cfg;
  // Bound the whole mesh in light space. Leave enough space for all
  // horizon rays, balcony exits and filter taps, even for a tiny test scene.
  let west = Infinity,
    north = Infinity,
    east = -Infinity,
    south = -Infinity;
  for (const { min: a, max: b } of groups) {
    west = Math.min(west, a[0] + (a[1] - ground) * kx);
    north = Math.min(north, a[2] + (a[1] - ground) * kz);
    east = Math.max(east, b[0] + (b[1] - ground) * kx);
    south = Math.max(south, b[2] + (b[1] - ground) * kz);
  }
  if (!groups.length) west = north = east = south = 0;
  const pad = cfg === plan ? 32 : 3;
  const left = Math.floor(west) - pad,
    top = Math.floor(north) - pad;
  const w = (Math.ceil(east) + pad - left) * scale,
    h = (Math.ceil(south) + pad - top) * scale;
  return {
    ...cfg,
    kx,
    kz,
    left,
    top,
    w,
    h,
    depth: new Float32Array(w * h).fill(-128),
    solid: cfg === plan ? new Float32Array(w * h).fill(-128) : null,
  };
}
// Transform into parallel light coordinates whose basis on the receiver plane
// is x,z. A shift along the light vector leaves both coordinates unchanged.
// Max world y is the closest point to the sun on each such line.
function build(groups, table, cfg) {
  const m = projection(groups, cfg),
    { kx, kz, left, top, w, h, scale, depth, solid } = m;
  const X = new Float64Array(4),
    Z = new Float64Array(4),
    Y = new Float64Array(4);
  for (const {
    faces: b,
    kind,
    origin: [ox, oy, oz],
  } of groups) {
    const fx = (ox - left + (oy - ground) * kx) * scale,
      fz = (oz - top + (oy - ground) * kz) * scale;
    for (let i = 0; i < b.length; i += 112) {
      const mat = table[b.readUInt16LE(i + 24)];
      const isSolid =
        solid &&
        !mat.leaf &&
        !mat.emitter &&
        !/fern|grass$|sapling|iron_bars|chain|rod/.test(mat.name);
      const alpha = kind === 1 || kind === 3;
      for (let v = 0, j = i; v < 4; v++, j += 28) {
        const yy = b.readInt16LE(j + 2) / 256;
        X[v] = fx + (b.readInt16LE(j) / 256 + yy * kx) * scale;
        Z[v] = fz + (b.readInt16LE(j + 4) / 256 + yy * kz) * scale;
        Y[v] = oy + yy;
      }
      for (let a = 1; a <= 2; a++) {
        const c = a + 1,
          ax = X[a] - X[0],
          az = Z[a] - Z[0],
          cx = X[c] - X[0],
          cz = Z[c] - Z[0];
        const det = ax * cz - cx * az;
        if (Math.abs(det) < 1e-9) continue;
        const x0 = Math.ceil(Math.min(X[0], X[a], X[c]) - 0.5),
          z0 = Math.ceil(Math.min(Z[0], Z[a], Z[c]) - 0.5);
        const x1 = Math.ceil(Math.max(X[0], X[a], X[c]) - 0.5),
          z1 = Math.ceil(Math.max(Z[0], Z[a], Z[c]) - 0.5);
        if (x0 >= x1 || z0 >= z1) continue;
        if (x0 < 0 || z0 < 0 || x1 > w || z1 > h) throw Error('light frustum');
        const a1 = cz / det,
          b1 = -cx / det,
          a2 = -az / det,
          b2 = ax / det;
        const dy1 = Y[a] - Y[0],
          dy2 = Y[c] - Y[0];
        const u0 = alpha ? b.readInt16LE(i + 8) : 0,
          v0 = alpha ? b.readInt16LE(i + 10) : 0;
        const u1 = alpha ? b.readInt16LE(i + a * 28 + 8) - u0 : 0,
          v1 = alpha ? b.readInt16LE(i + a * 28 + 10) - v0 : 0;
        const u2 = alpha ? b.readInt16LE(i + c * 28 + 8) - u0 : 0,
          v2 = alpha ? b.readInt16LE(i + c * 28 + 10) - v0 : 0;
        for (let z = z0; z < z1; z++) {
          const dz = z + 0.5 - Z[0],
            r1 = dz * b1,
            r2 = dz * b2;
          let p = z * w + x0;
          for (let x = x0; x < x1; x++, p++) {
            const dx = x + 0.5 - X[0],
              f1 = dx * a1 + r1,
              f2 = dx * a2 + r2;
            if (f1 < -1e-7 || f2 < -1e-7 || f1 + f2 > 1.0000001) continue;
            const y = Y[0] + dy1 * f1 + dy2 * f2;
            if (y <= depth[p] && (!isSolid || y <= solid[p])) continue;
            if (alpha) {
              const u = (u0 + u1 * f1 + u2 * f2) / 512,
                v = (v0 + v1 * f1 + v2 * f2) / 512;
              const tex =
                mat.start +
                Math.floor((u - Math.floor(u)) * mat.width) +
                Math.floor((v - Math.floor(v)) * mat.height) * mat.width;
              if (mat.pixels[tex * 4 + 3] < (kind === 1 ? 128 : 24)) continue;
            }
            if (y > depth[p]) depth[p] = y;
            if (isSolid && y > solid[p]) solid[p] = y;
          }
        }
      }
    }
  }
  return m;
}
// One bilinear, depth-tested tap. Filter the comparisons, never the depths.
function tap(D, w, u, v, y) {
  const i = u | 0,
    j = v | 0,
    x = u - i,
    z = v - j,
    p = j * w + i;
  const a = +(D[p] > y),
    b = +(D[p + 1] > y),
    c = +(D[p + w] > y),
    d = +(D[p + w + 1] > y);
  return (1 - z) * (a + (b - a) * x) + z * (c + (d - c) * x);
}
const disk = [];
for (let j = 0; j < 12; j++) {
  const a = j * PI * (3 - Math.sqrt(5)),
    r = Math.sqrt((j + 0.5) / 12);
  disk.push(r * Math.cos(a), r * Math.sin(a));
}
function visibility(m) {
  const { depth: D, w, left, top, kx, kz, scale } = m,
    isDusk = m.name === 'dusk';
  return (x, y, z, ny = 1) => {
    const u = (x - left + (y - ground) * kx) * scale - 0.5,
      v = (z - top + (y - ground) * kz) * scale - 0.5;
    const p = ((v + 0.5) | 0) * w + ((u + 0.5) | 0),
      bias = 0.085 + 0.46 * (1 - ny),
      b = y + bias;
    // Blocker distance estimates a penumbra. Preserve sharp contact and give
    // tall silhouettes a wider soft edge. A short search amortizes flat regions.
    const k = isDusk ? 4 : 3;
    const high = Math.max(
      D[p],
      D[p + k],
      D[p - k],
      D[p + k * w],
      D[p - k * w],
      D[p + 2 + 2 * w],
      D[p - 2 + 2 * w],
      D[p + 2 - 2 * w],
      D[p - 2 - 2 * w],
    );
    if (high <= b && D[p + 1] <= b && D[p - 1] <= b && D[p + w] <= b && D[p - w] <= b)
      return 1 - tap(D, w, u, v, b);
    const radius = Math.max(
      0.64,
      Math.min(k + 0.2, 0.65 + (high - y) * (isDusk ? 0.112 : 0.057)),
    );
    let occ = 2 * tap(D, w, u, v, b);
    for (let i = 0; i < 24; i += 2)
      occ += tap(D, w, u + disk[i] * radius, v + disk[i + 1] * radius, b);
    return Math.max(0, 1 - occ / 14);
  };
}
// Sky horizons over 8 azimuths, evaluated on the half-cell height field.
// A separate sub-cell contact term catches roof details and low steps.
function ambient(m) {
  const { depth: D, w, h, left, top, scale } = m;
  const sky = new Float32Array(w * h).fill(1);
  const directions = [1, -1, w, -w, w - 1, w + 1, 1 - w, -w - 1];
  for (let z = 52; z < h - 52; z++)
    for (let x = 52; x < w - 52; x++) {
      const p = z * w + x,
        y = D[p];
      if (y === -128) continue;
      let horizon = 0;
      for (let j = 0; j < 8; j++) {
        const o = directions[j],
          base = y + 0.09;
        const rise = Math.max(
          0,
          (D[p + o] - base) * 1.85,
          D[p + o * 2] - base,
          (D[p + o * 4] - base) * 0.5,
          (D[p + o * 8] - base) * 0.25,
          (D[p + o * 16] - base) * 0.125,
          (D[p + o * 32] - base) * 0.0625,
          (D[p + o * 48] - base) / 24,
        );
        const tan = rise * (j < 4 ? 1 : 0.7071);
        horizon += (tan * tan) / (1 + tan * tan);
      }
      sky[p] = 1 - horizon * 0.072;
    }
  return (x, y, z) => {
    const u = (x - left) * scale - 0.5,
      v = (z - top) * scale - 0.5,
      i = u | 0,
      j = v | 0,
      p = j * w + i;
    const a = u - i,
      b = v - j;
    const f =
      (sky[p] * (1 - a) + sky[p + 1] * a) * (1 - b) +
      (sky[p + w] * (1 - a) + sky[p + w + 1] * a) * b;
    const h0 = D[p],
      h1 = D[p + 1],
      h2 = D[p + w],
      h3 = D[p + w + 1];
    const raised =
      (+(h0 > y + 0.13) * (1 - a) + +(h1 > y + 0.13) * a) * (1 - b) +
      (+(h2 > y + 0.13) * (1 - a) + +(h3 > y + 0.13) * a) * b;
    const low =
      (+(h0 < y - 0.13) * (1 - a) + +(h1 < y - 0.13) * a) * (1 - b) +
      (+(h2 < y - 0.13) * (1 - a) + +(h3 < y - 0.13) * a) * b;
    return f * (1 - 0.36 * raised + 0.19 * low);
  };
}
module.exports = { build, day, dusk, plan, visibility, ambient };
