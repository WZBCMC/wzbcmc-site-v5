const { mask, width, height } = require('./area.cjs');
const {
  dirs,
  OPEN,
  SHALLOW,
  AIR,
  GLASS,
  SOLID,
  BORDER,
} = require('./shell.cjs');
const { assert } = require('./base.cjs');
function rays(c, w, top) {
  const seen = new Uint8Array(c.length),
    angles = [];
  for (let i = 0; i < 160; i++) {
    const y = 1 - (2 * i + 1) / 160,
      r = Math.sqrt(1 - y * y),
      a = i * 2.399963229728653;
    angles.push([r * Math.cos(a), y, r * Math.sin(a)]);
  }
  const row = width * 128;
  function escapes(k, dx, dy, dz) {
    const ix = Math.abs(1 / dx),
      iy = Math.abs(1 / dy),
      iz = Math.abs(1 / dz);
    let tx = ix / 2,
      ty = iy / 2,
      tz = iz / 2;
    for (let j = 0; j < 260; j++) {
      let d;
      if (tx < ty && tx < tz) {
        d = dx > 0 ? 0 : 1;
        tx += ix;
      } else if (ty < tz) {
        d = dy > 0 ? 2 : 3;
        ty += iy;
      } else {
        d = dz > 0 ? 4 : 5;
        tz += iz;
      }
      if (w[k] & (1 << d)) return false;
      k += dirs[d];
      if (k < 0 || k >= c.length || c[k] === BORDER) return (k & 127) >= 6;
      if (c[k] === SOLID) return false;
      if ((k & 127) - 66 > top[k >> 7] && c[k] === OPEN) return true;
    }
    return false;
  }
  const air = (v) => v === AIR || v === OPEN || v === SHALLOW;
  let n = 0;
  for (let h = 0; h < mask.length; h++)
    if (mask[h]) {
      const y0 = top[h] + 66;
      for (let y = 2; y <= 91; y++) {
        const k = h * 128 + y;
        if (!air(c[k])) continue;
        if (y > y0 && c[k] === OPEN) {
          seen[k] = 1;
          continue;
        }
        if (y < 5 && c[k] === AIR) continue;
        let hit = false;
        for (let d = 0; d < 5 && !hit; d++)
          hit = escapes(
            k,
            d === 0 ? 1 : d === 1 ? -1 : 0,
            d === 2 ? 1 : 0,
            d === 3 ? 1 : d === 4 ? -1 : 0,
          );
        if (!hit) {
          const spin = (Math.imul(k, 2654435761) >>> 0) * 1.4629180792671596e-9,
            cs = Math.cos(spin),
            sn = Math.sin(spin);
          for (let a = 0; a < angles.length && !hit; a++) {
            const v = angles[a];
            hit = escapes(
              k,
              v[0] * cs - v[2] * sn,
              v[1],
              v[2] * cs + v[0] * sn,
            );
          }
        }
        if (hit) {
          seen[k] = 1;
          n++;
        }
      }
    }
  // Grow only in air. Two separate generations prevent accidental repeated spread.
  for (let pass = 1; pass <= 2; pass++)
    for (let h = 0; h < mask.length; h++)
      if (mask[h]) {
        for (let k = h * 128 + 2; k <= h * 128 + top[h] + 66; k++) {
          if (!air(c[k]) || seen[k]) continue;
          for (let d = 0; d < 6; d++) {
            const v = seen[k + dirs[d]];
            if (v && v <= pass && !(w[k] & (1 << d))) {
              seen[k] = pass + 1;
              break;
            }
          }
        }
      }
  let deep = 0;
  for (let k = 0; k < c.length; k++)
    if (air(c[k])) {
      if (seen[k]) {
        if (c[k] === AIR) deep++;
        c[k] = OPEN;
      } else c[k] = AIR;
    }
  return { deep, hits: n };
}
module.exports = { rays };
