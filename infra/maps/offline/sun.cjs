const { width, height, origin } = require('./area.cjs');
// Northern-western sunlight. A shared integer horizon per grid vertex, softened across one block.
function field(top) {
  const W = width + 1,
    H = height + 1,
    b = new Int16Array(W * H).fill(-1024);
  for (let z = 1; z < H; z++)
    for (let x = 1; x < W; x++) {
      const i = z * W + x;
      b[i] = Math.max(
        (top[(z - 1) * width + x - 1] + 1) * 8,
        b[i - W - 1] - 10,
      );
    }
  function sun(x, y, z) {
    const i = (Math.round(z) - origin[1]) * W + Math.round(x) - origin[0];
    const v = b[i];
    if (v === undefined) return 15;
    return Math.min(15, Math.max(0, Math.round(8 + (y * 8 - v) * 1.5)));
  }
  sun.horizon = b;
  return sun;
}
module.exports = { field };
