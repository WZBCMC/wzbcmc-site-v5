'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
const {
  width: fullWidth,
  height: fullHeight,
  tileSize,
  ground,
  u,
  v,
  inverse,
  projection,
  skies,
  levels,
} = require('./projection.cjs');
const { asset } = require('../paths.cjs');

function coordinates(meta, spots) {
  assert.deepEqual(meta, projection(spots, meta.content));
  const { anchors, matrix } = meta;
  assert.deepEqual(anchors.b01, { world: [319, -33.7, -647], pixel: [4416, 2632] });
  for (const [id, point] of [
    ['b01', [4416, 2632]],
    ['b02', [3352, 3232]],
    ['b03', [1888, 4592]],
  ]) {
    const [x, , z] = anchors[id].world;
    assert.deepEqual([u(x, z), v(x, ground, z)], point);
  }
  let error = 0;
  for (const {
    world: [x, y, z],
    pixel,
  } of Object.values(anchors)) {
    const apply = ([a, b, c, t]) => a * x + b * y + c * z + t;
    const position = [apply(matrix.u), apply(matrix.v)];
    assert.deepEqual(position.map(Math.round), pixel);
    const [X, Z] = inverse(...position);
    error = Math.max(error, Math.hypot(X - x, Z - z));
  }
  assert(error < 1e-9);
  return error;
}

// Each L0 cell owns an exact 8 by 8 square. Inspect the entire L3 frame,
// including the exterior, the bridge exclusion and the transparent margins.
function coverage(alpha, area) {
  assert.equal(alpha.length, fullWidth * fullHeight);
  const [left, north] = inverse(0, 0);
  let checked = 0,
    missing = 0,
    extra = 0;
  for (let y = 0; y < fullHeight; y += 8) {
    for (let x = 0; x < fullWidth; x += 8) {
      const inside = area.zone(left + x / 8, north + y / 8);
      if (inside) checked += 64;
      for (let j = 0; j < 8; j++) {
        const start = (y + j) * fullWidth + x;
        for (let i = start; i < start + 8; i++) {
          if (inside) missing += +(alpha[i] !== 255);
          else extra += +(alpha[i] !== 0);
        }
      }
    }
  }
  assert.equal(missing, 0, 'Transparent pixels over campus');
  assert.equal(extra, 0, 'Non-transparent pixels outside campus');
  return checked;
}
function checkScale(full, reduced, factor) {
  let at = 0;
  for (let y = 0; y < fullHeight; y += factor)
    for (let x = 0; x < fullWidth; x += factor) {
      let sum = 0;
      for (let j = 0; j < factor; j++)
        for (let i = (y + j) * fullWidth + x, end = i + factor; i < end; i++) sum += full[i];
      if (Math.round(sum / (factor * factor)) !== reduced[at++])
        throw Error('Alpha does not match L3 at 1/' + factor + ', pixel ' + (at - 1));
    }
}
async function verifyOblique(root, manifest, info, spots) {
  const { sharp } = require('./base.cjs');
  const meta = info.oblique;
  const error = coordinates(meta, spots);
  const files = new Set();
  const load = (file) => {
    assert(asset.test(file) && !files.has(file), file);
    files.add(file);
    return fs.readFileSync(p.join(root, file));
  };
  const alphaOf = async ({ file, bytes }, width = tileSize, height = tileSize) => {
    const data = load(file);
    assert.equal(bytes, data.length, file);
    const pic = sharp(data),
      desc = await pic.metadata();
    assert(desc.format === 'webp' && desc.width === width && desc.height === height, file);
    const alpha = await pic.ensureAlpha().extractChannel(3).raw().toBuffer();
    assert(alpha.some(Boolean), 'Empty tile ' + file);
    return alpha;
  };
  const { oblique } = manifest.layers;
  assert.deepEqual(Object.keys(oblique).sort(), [...skies].sort());
  const planes = [],
    counts = [];
  let thumb;
  for (const sky of skies) {
    const layer = oblique[sky];
    assert.equal(layer.thumb.file, 'oblique/' + sky + '/thumb.webp');
    assert(layer.thumb.bytes <= 60000);
    const preview = await alphaOf(layer.thumb, fullWidth / 16, fullHeight / 16);
    thumb ??= preview;
    assert(thumb.equals(preview), sky + ' thumbnail alpha');
    const frames = levels.map(({ size: [w, h] }) => Buffer.alloc(w * h));
    for (const tile of layer.tiles) {
      const { level, x, y, file } = tile;
      assert.equal(file, 'oblique/' + sky + '/' + level + '/' + x + '_' + y + '.webp');
      assert([level, x, y].every(Number.isInteger) && levels[level]);
      const [width, height] = levels[level].size;
      assert(x >= 0 && y >= 0 && x < width / tileSize && y < height / tileSize);
      const data = await alphaOf(tile);
      const columns = Math.min(tileSize, width - x * tileSize);
      const rows = Math.min(tileSize, height - y * tileSize);
      for (let j = 0; j < tileSize; j++) {
        const start = j * tileSize;
        const end = start + (j < rows ? columns : 0);
        assert(!data.subarray(end, start + tileSize).some(Boolean), file + ' padding');
        if (j < rows)
          data.copy(frames[level], (y * tileSize + j) * width + x * tileSize, start, end);
      }
    }
    for (const { level } of levels) {
      planes[level] ??= frames[level];
      assert(planes[level].equals(frames[level]), sky + ' L' + level + ' alpha mismatch');
      counts[level] ??= layer.tiles.filter((t) => t.level === level).length;
      assert(counts[level] > 0);
    }
  }
  for (let l = 0; l < 3; l++) checkScale(planes[3], planes[l], 8 >> l);
  checkScale(planes[3], thumb, 16);
  let left = fullWidth,
    top = fullHeight,
    right = 0,
    bottom = 0,
    filled = 0;
  for (let i = 0; i < planes[3].length; i++) {
    if (!planes[3][i]) continue;
    filled++;
    const x = i % fullWidth,
      y = Math.floor(i / fullWidth);
    left = Math.min(x, left);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  assert.deepEqual(meta.content, [left, top, right, bottom]);
  assert(Math.min(left, top, fullWidth - right, fullHeight - bottom) >= 100);
  for (const [
    id,
    {
      pixel: [x, y],
    },
  ] of Object.entries(meta.anchors))
    assert(planes[3][y * fullWidth + x], id + ' off campus');
  const checked = coverage(planes[3], require('./area.cjs'));
  const png = load(meta.hit.file);
  assert.equal(png[24], 8);
  assert.equal(png[25], 0);
  const pic = sharp(png),
    desc = await pic.metadata();
  assert.equal(desc.format, 'png');
  assert.deepEqual([desc.width, desc.height], meta.hit.size);
  const hit = await pic.toColourspace('b-w').raw().toBuffer();
  const histogram = Array(meta.hit.ids.length).fill(0);
  for (let i = 0; i < hit.length; i++) {
    const id = hit[i];
    if (id && (!meta.hit.ids[id] || id === 12 || !planes[0][i]))
      throw Error('Bad hit index at ' + i);
    histogram[id]++;
  }
  for (const [index, id] of meta.hit.ids.entries()) {
    if (!id) continue;
    assert(histogram[index] > 0, id);
    const [x, y] = meta.anchors[id].pixel;
    assert.equal(hit[(y >> 3) * meta.hit.size[0] + (x >> 3)], index, id + ' label');
  }
  assert.equal(histogram[12], 0);
  const actual = fs
    .readdirSync(p.join(root, 'oblique'), { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => p.relative(root, p.join(e.parentPath, e.name)).replaceAll('\\', '/'));
  assert.deepEqual(actual.sort(), [...files].sort());
  console.log('oblique verified', {
    error,
    counts,
    filled,
    checked,
    files: files.size,
    histogram,
  });
}
module.exports = { coordinates, coverage, verifyOblique };
