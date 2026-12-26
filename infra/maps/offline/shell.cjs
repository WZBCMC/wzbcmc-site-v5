const { assert } = require('./base.cjs');
const { mask, width, height, origin, zone, sample } = require('./area.cjs');
const STEP = 128,
  ROW = width * STEP,
  dirs = [STEP, -STEP, 1, -1, ROW, -ROW];
const grid = (x, z) => (z - origin[1]) * width + x - origin[0];
const index = (x, y, z) => grid(x, z) * STEP + y + 66;
const AIR = 0,
  SOLID = 1,
  GLASS = 2,
  OPEN = 3,
  SKIN = 4,
  SHALLOW = 5,
  PAD = 6,
  BORDER = 7,
  PARTIAL = 8;
function create() {
  const cells = new Uint8Array(mask.length * STEP).fill(BORDER);
  for (let h = 0; h < mask.length; h++)
    if (mask[h]) cells.fill(AIR, h * STEP + 2, h * STEP + 92);
  return cells;
}
// All sky and polygon boundary air is external. No light, tile edge or decoration seeds.
function flood(cells, walls) {
  const queue = new Int32Array(mask.length * 48);
  let count = 0;
  function add(i) {
    if (cells[i] === AIR) {
      cells[i] = OPEN;
      queue[count++] = i;
    }
  }
  for (let h = 0; h < mask.length; h++)
    if (mask[h]) {
      const bottom = h * STEP + 2,
        top = h * STEP + 91;
      add(top);
      if (
        !mask[h - width] ||
        !mask[h + width] ||
        !mask[h - 1] ||
        !mask[h + 1] ||
        h % width === 0 ||
        h % width === width - 1
      )
        for (let k = bottom; k < top; k++) add(k);
    }
  for (let j = 0; j < count; j++) {
    const k = queue[j];
    const w = walls[k];
    if (!(w & 8)) add(k - 1);
    if (!(w & 4)) add(k + 1);
    if (!(w & 2)) add(k - STEP);
    if (!(w & 1)) add(k + STEP);
    if (!(w & 32)) add(k - ROW);
    if (!(w & 16)) add(k + ROW);
  }
  assert(count <= queue.length);
  return count;
}
function shallow(cells, windows) {
  let n = 0;
  for (let k of windows.keys()) {
    if (cells[k] !== GLASS) continue;
    for (let d of dirs) {
      if (cells[k - d] !== OPEN) continue;
      for (let r = 1; r <= 2; r++) {
        const t = k + r * d;
        if (cells[t] === SOLID || cells[t] === BORDER || cells[t] === GLASS)
          break;
        if (cells[t] === AIR) {
          cells[t] = SHALLOW;
          n++;
        }
      }
    }
  }
  return n;
}
function near(c, k) {
  for (let d of dirs)
    if (c[k + d] === OPEN || c[k + d] === SHALLOW) return true;
  return false;
}
function keep(c, k, dir) {
  if (c[k] === OPEN || c[k] === SHALLOW) return 1;
  const t = k + dirs[dir];
  if (dir >= 0 && (c[t] === OPEN || c[t] === SHALLOW)) return 1;
  if (near(c, k) || (dir >= 0 && near(c, t))) return 2;
  return 0;
}
function solve(s) {
  const c = s.cells;
  for (let k = 0; k < c.length; k++) if (c[k] === PARTIAL) c[k] = AIR;
  for (const [x, z] of s.bridge) c[index(x, -59, z)] = SOLID;
  s.stats.open = flood(c, s.walls);
  s.stats.shallow = shallow(c, s.windows);
}
module.exports = {
  grid,
  index,
  create,
  flood,
  shallow,
  keep,
  near,
  solve,
  dirs,
  OPEN,
  SHALLOW,
  SOLID,
  GLASS,
  PARTIAL,
  BORDER,
  AIR,
};
