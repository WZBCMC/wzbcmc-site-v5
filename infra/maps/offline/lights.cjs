const { dirs, OPEN, SHALLOW, SOLID, GLASS, near } = require('./shell.cjs');
const { width } = require('./area.cjs');
// A point sprite needs an outdoor sightline. Keep lights themselves in baked illumination.
function outdoors(s, k) {
  const c = s.cells,
    w = s.walls;
  if (c[k] !== OPEN && c[k] !== SHALLOW && !(c[k] === SOLID && near(c, k)))
    return false;
  const y = (k & 127) - 66;
  for (let j of [0, 1, 4, 5, 2]) {
    const d = dirs[j];
    for (let r = 1; r <= 16; r++) {
      const q = k + r * d,
        t = q - d;
      if (w[t] & (1 << j) && !(r === 1 && c[k] === SOLID)) break;
      if (c[q] === GLASS && r <= 3) continue;
      if (c[q] !== OPEN && c[q] !== SHALLOW) break;
      if (s.top[q >> 7] < y + (j === 2 ? r : 0) && c[q] === OPEN) return true;
    }
  }
  return false;
}
module.exports = { outdoors };
