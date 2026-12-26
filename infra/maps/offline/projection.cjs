'use strict';
const assert = require('node:assert/strict');
const width = 10240,
  height = 8192,
  size = [width, height],
  maxLevel = 3,
  tileSize = 512,
  ground = -60,
  bottom = -66;
const skies = ['day', 'dusk', 'night', 'rain'];
const levels = [0, 1, 2, 3].map((level) => {
  const scale = 2 ** (level - maxLevel);
  return { level, scale, size: [width * scale, height * scale] };
});
const u = (x, z) => 8 * x + 1864;
const v = (x, y, z) => 8 * z + 7808;
const depth = (x, y, z) => y;
const inverse = (u, v) => [(u - 1864) / 8, (v - 7808) / 8];

function projection(spots, content) {
  // The 3 duplicate camera names and the separate construction area stay in landmarks.json.
  const anchors = {},
    ids = Array(17).fill('');
  for (const { id, target3d: world } of spots) {
    if (['sign', 'track', 'redwhite', 'northeast'].includes(id)) continue;
    const [x, y, z] = world;
    const pixel = [u(x, z), v(x, y, z)].map(Math.round);
    anchors[id] = { world, pixel };
    if (/^b\d\d$/.test(id)) ids[Number(id.slice(1))] = id;
  }
  assert.equal(Object.keys(anchors).length, 20);
  assert(ids.filter(Boolean).length === 15 && !ids[12]);
  return {
    version: 1,
    heading: 0,
    elevation: 90,
    unit: 'block',
    matrix: { u: [8, 0, 0, 1864], v: [0, 0, 8, 7808] },
    depth: [0, 1, 0],
    ground,
    bottom,
    size,
    content,
    tileSize,
    maxLevel,
    levels,
    skies,
    hit: { file: 'oblique/hit.png', size: levels[0].size, scale: levels[0].scale, ids },
    anchors,
  };
}
module.exports = {
  width,
  height,
  maxLevel,
  size,
  tileSize,
  ground,
  bottom,
  skies,
  levels,
  u,
  v,
  depth,
  inverse,
  projection,
};
