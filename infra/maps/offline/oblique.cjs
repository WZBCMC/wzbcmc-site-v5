'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {
  size,
  ground,
  bottom,
  skies,
  u,
  v,
  depth,
  inverse,
  projection,
} = require('./projection.cjs');
const { looks, linear, create } = require('./oblique-light.cjs');
const shadow = require('./oblique-shadow.cjs');
const { bake } = require('./oblique-spill.cjs');

// Frame zero, raw unpremultiplied RGBA, same texture classes and REPEAT as solid.ts.
function textures(materials, read) {
  const arrays = {},
    table = [];
  for (const [key, array] of Object.entries(materials.arrays))
    arrays[key] = read(array.levels[0].raw);
  for (const { id, name, array, frames } of materials.materials) {
    const { width, height } = materials.arrays[array];
    const label = name.split('/').pop();
    table[id] = {
      id,
      name: label,
      leaf: /leaves|azalea|dripleaf/.test(label),
      grass: /grass_block_top/.test(label),
      pixels: arrays[array],
      width,
      height,
      start: frames[0].layer * width * height,
      glass: /glass/.test(name),
      emitter: /lantern|end_rod|froglight|glowstone|shroomlight|bulb|torch|beacon/.test(name),
      plant: /leaves|azalea|grass|fern|sapling|dripleaf|log/.test(name),
    };
  }
  return table;
}

// Close the cut sides of the terrain. The backing is below the source, only
// inside the exact campus mask (including its exclusions), never a backdrop.
function skirt(area, heights, materials) {
  const { Batch } = require('./glb.cjs');
  const {
    width,
    height,
    origin: [left, north],
    mask,
  } = area;
  const stone = materials.materials.find((m) => m.name.endsWith('/stone')).id;
  const out = [];
  for (let j = 0; j < height; j++) {
    const z = north + j;
    let batch;
    const flush = () => {
      if (batch)
        out.push({
          origin: batch.origin,
          min: batch.min,
          max: batch.max,
          faces: Buffer.from(batch.v.subarray(0, batch.n * 28)),
          kind: 0,
          instances: 0,
        });
    };
    for (let i = 0; i < width; i++) {
      const h = j * width + i;
      if (!mask[h]) continue;
      const x = left + i;
      if (!batch || x - batch.origin[0] >= 32) {
        flush();
        batch = new Batch([x, ground, z]);
      }
      const top = Math.max(ground, Math.min(-58, bottom + heights[h]));
      const quad = (nx, ny, nz, corners) => {
        for (const [a, b, c] of corners)
          batch.push(
            x + a,
            b,
            z + c,
            ny ? a : nx ? c : a,
            ny ? c : top - b,
            nx,
            ny,
            nz,
            stone,
            12,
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
      };
      if (!i || !mask[h - 1])
        quad(-128, 0, 0, [
          [0, bottom, 0],
          [0, bottom, 1],
          [0, top, 1],
          [0, top, 0],
        ]);
      if (!mask[h + width])
        quad(0, 0, 127, [
          [0, bottom, 1],
          [1, bottom, 1],
          [1, top, 1],
          [0, top, 1],
        ]);
      // The bridge cut also exposes the *inside* of the far rim where
      // ground-height is missing. Close it without covering any deck.
      if (!heights[h] && !mask[h - width])
        quad(0, 0, 127, [
          [0, bottom, 0],
          [1, bottom, 0],
          [1, ground, 0],
          [0, ground, 0],
        ]);
      if (!heights[h] && (i === width - 1 || !mask[h + 1]))
        quad(-128, 0, 0, [
          [1, bottom, 0],
          [1, bottom, 1],
          [1, ground, 1],
          [1, ground, 0],
        ]);
      if (!i || !mask[h - 1] || x === batch.origin[0]) {
        let span = 1;
        while (i + span < width && x + span - batch.origin[0] < 32 && mask[h + span]) span++;
        quad(0, 127, 0, [
          [0, -64, 0],
          [0, -64, 1],
          [span, -64, 1],
          [span, -64, 0],
        ]);
      }
    }
    flush();
  }
  return out;
}

// One record per covered pixel. Opaque and alpha-tested geometry share the
// depth buffer. Insert translucent fragments in increasing per-pixel depth,
// including cases where different panes intersect in the same tile.
function insert(pixels, index, d, transparent) {
  let current = pixels[index],
    previous;
  if (current && !current.transparent && d <= current.d) return;
  if (transparent) {
    while (current && current.d < d) {
      previous = current;
      current = current.next;
    }
    if (current && current.d === d) return;
  }
  const record = transparent ? { next: current } : current || {};
  if (previous) previous.next = record;
  else pixels[index] = record;
  record.transparent = transparent;
  record.d = d;
  return record;
}

// Sample pixel centres in global L3 coordinates. Quantized vertex positions
// are binary fractions, so shared edges can use an exact half-open test.
function raster(group, table, pixels, left, top, width, height) {
  const {
    faces: b,
    kind,
    origin: [ox, oy, oz],
  } = group;
  const X = [],
    Y = [],
    D = [],
    U = [],
    V = [];
  for (let k = 0; k < b.length; k += 112) {
    for (let j = 0; j < 4; j++) {
      const p = k + j * 28;
      const x = ox + b.readInt16LE(p) / 256,
        y = oy + b.readInt16LE(p + 2) / 256,
        z = oz + b.readInt16LE(p + 4) / 256;
      X[j] = u(x, z);
      Y[j] = v(x, y, z);
      D[j] = depth(x, y, z);
      U[j] = b.readInt16LE(p + 8);
      V[j] = b.readInt16LE(p + 10);
    }
    const mat = table[b.readUInt16LE(k + 24)];
    for (let j = 1; j <= 2; j++) {
      const l = j + 1;
      const ax = X[j] - X[0],
        ay = Y[j] - Y[0],
        bx = X[l] - X[0],
        by = Y[l] - Y[0];
      const det = ax * by - ay * bx;
      if (!det || (!kind && det > 0)) continue;
      const x0 = Math.max(left, Math.ceil(Math.min(X[0], X[j], X[l]) - 0.5));
      const y0 = Math.max(top, Math.ceil(Math.min(Y[0], Y[j], Y[l]) - 0.5));
      const x1 = Math.min(left + width, Math.ceil(Math.max(X[0], X[j], X[l]) - 0.5));
      const y1 = Math.min(top + height, Math.ceil(Math.max(Y[0], Y[j], Y[l]) - 0.5));
      if (x1 <= x0 || y1 <= y0) continue;
      const sign = Math.sign(det),
        area = Math.abs(det);
      const edge = (dx, dy) => sign * dy < 0 || (!dy && sign * dx > 0);
      const e0 = edge(bx - ax, by - ay),
        e1 = edge(-bx, -by),
        e2 = edge(ax, ay);
      for (let y = y0; y < y1; y++) {
        const dy = y + 0.5 - Y[0];
        for (let x = x0; x < x1; x++) {
          const dx = x + 0.5 - X[0];
          const w1 = sign * (dx * by - dy * bx),
            w2 = sign * (ax * dy - ay * dx),
            w0 = area - w1 - w2;
          if (w0 < 0 || w1 < 0 || w2 < 0 || (!w0 && !e0) || (!w1 && !e1) || (!w2 && !e2))
            continue;
          const at = (y - top) * width + x - left;
          const d = (w0 * D[0] + w1 * D[j] + w2 * D[l]) / area;
          if (pixels[at] && !pixels[at].transparent && d <= pixels[at].d) continue;
          const s = (w0 * U[0] + w1 * U[j] + w2 * U[l]) / (512 * area);
          const t = (w0 * V[0] + w1 * V[j] + w2 * V[l]) / (512 * area);
          const tx = Math.floor((s - Math.floor(s)) * mat.width);
          const ty = Math.floor((t - Math.floor(t)) * mat.height);
          const texel = 4 * (mat.start + tx + ty * mat.width);
          const alpha = mat.pixels[texel + 3];
          if ((kind === 1 && alpha < 128) || (kind === 3 && !alpha)) continue;
          const f = insert(pixels, at, d, kind > 1);
          if (!f) continue;
          f.group = group;
          f.k = k;
          f.j = j;
          f.a = w1 / area;
          f.b = w2 / area;
          f.sign = -sign;
          f.mat = mat;
          f.texel = texel;
        }
      }
    }
  }
}

function surface(f, s) {
  const {
    group: { faces: b, origin, kind, instances },
    k,
    j,
    a,
    b: c,
    mat,
    texel,
  } = f;
  const p = k + j * 28,
    q = p + 28;
  const interpolate = (t, h, r) => t + (h - t) * a + (r - t) * c;
  const position = (n) =>
    origin[n] +
    interpolate(b.readInt16LE(k + 2 * n), b.readInt16LE(p + 2 * n), b.readInt16LE(q + 2 * n)) /
      256;
  const normal = (n) => interpolate(b.readInt8(k + n), b.readInt8(p + n), b.readInt8(q + n));
  const attr = (n) => interpolate(b[k + n], b[p + n], b[q + n]);
  const corner = (n) => {
    if (k >= instances * 112) return attr(n);
    // Instances use bilinear AO/sun across both triangles, independent of diagonal.
    const r = j === 1 ? a + c : a,
      t = j === 1 ? c : a + c;
    return (
      (1 - t) * ((1 - r) * b[k + n] + r * b[k + 28 + n]) +
      t * ((1 - r) * b[k + 84 + n] + r * b[k + 56 + n])
    );
  };
  s.x = position(0);
  s.y = position(1);
  s.z = position(2);
  const nx = normal(12),
    ny = normal(13),
    nz = normal(14);
  const scale = f.sign / Math.sqrt(nx * nx + ny * ny + nz * nz);
  s.nx = nx * scale;
  s.ny = ny * scale;
  s.nz = nz * scale;
  s.ao = corner(19) / 255;
  s.open = attr(16) / 15;
  s.block = attr(17) / 15;
  s.window = attr(18) / 15;
  s.group = b.readUInt16LE(k + 26);
  s.glass = mat.glass;
  s.water = kind === 2;
  s.mat = mat;
  s.emitter = mat.emitter && s.block > 0;
  s.alpha = kind === 3 ? mat.pixels[texel + 3] / 255 : 1;
  for (let n = 0; n < 3; n++)
    s.rgb[n] = linear((mat.pixels[texel + n] * b[k + 20 + n]) / 65025);
}

function pick(s, mat, area, ids) {
  if (s.water || s.y < ground) return 0;
  const x = s.x - s.nx * 0.01,
    z = s.z - s.nz * 0.01;
  // b02's registered box covers only the stand. The playing field also
  // belongs to b02, including the grass at its label position.
  if (s.y <= ground + 3 && area.inside(x, z, area.track)) return 2;
  // Exclude the flat paths and planted courtyards inside large footprints.
  if (mat.plant || (s.ny > 0.95 && s.y <= ground + 2)) return 0;
  for (const {
    box: [w, e, n, t],
    no,
    hidden,
  } of area.buildings) {
    if (x >= w && x < e && z >= n && z < t) return hidden || !ids[no] ? 0 : no;
  }
  return 0;
}

// A texture table belongs to a single decoded scene. Keep the complete
// geometry available even if the caller culls groups for a small crop.
const scenes = new WeakMap();
const fieldsByGroups = new WeakMap();
function fieldsFor(groups, table) {
  const scene = scenes.get(table);
  const all = scene?.groups ?? groups;
  const cached = fieldsByGroups.get(all);
  if (cached?.table === table) return cached.fields;
  const height = shadow.build(all, table, shadow.plan);
  const fields = {
    height,
    day: shadow.build(all, table, shadow.day),
    dusk: shadow.build(all, table, shadow.dusk),
    spill: bake(all, table, scene?.lamps ?? [], height, looks),
  };
  fields.shade = create(fields);
  fieldsByGroups.set(all, { table, fields });
  return fields;
}

// Bound memory by resolving the full-width image in strips. Tile boundaries
// never enter the projection, sample position, depth test or blending.
function render(
  groups,
  table,
  lights,
  area,
  ids,
  box = [0, 0, ...size],
  fields = fieldsFor(groups, table),
) {
  const [left, top, width, height] = box;
  const images = lights.map(() => Buffer.alloc(width * height * 4));
  const outputs = Object.fromEntries(
    lights.map((l, i) => [typeof l === 'string' ? l : l.skyName, images[i]]),
  );
  const shade = fields.shade ?? create(fields);
  const [worldX, worldZ] = inverse(left, top);
  const labels = scenes.get(table)?.labels;
  const hitWidth = Math.ceil(width / 8);
  const hit = Buffer.alloc(hitWidth * Math.ceil(height / 8));
  const s = { rgb: [0, 0, 0] };
  const bands = 128;
  for (let row = 0; row < height; row += bands) {
    const h = Math.min(height - row, bands),
      y0 = top + row;
    const pixels = new Array(h * width);
    for (const group of groups) {
      const { min: a, max: b } = group;
      if (
        v(b[0], b[1], a[2]) >= y0 + h ||
        v(a[0], a[1], b[2]) < y0 ||
        u(a[0], a[2]) >= left + width ||
        u(b[0], b[2]) < left
      )
        continue;
      raster(group, table, pixels, left, y0, width, h);
    }
    for (let i = 0; i < pixels.length; i++) {
      if (!pixels[i]) continue;
      const index = i + row * width;
      const x = i % width,
        y = Math.floor(index / width);
      // Clip overhanging foliage to the same block mask as the backing.
      if (area.zone && !area.zone(Math.floor(worldX + x / 8), Math.floor(worldZ + y / 8)))
        continue;
      for (let f = pixels[i]; f; f = f.next) {
        surface(f, s);
        shade(s, outputs, index * 4);
        if (!f.next && ((left + x) & 7) === 4 && ((top + y) & 7) === 4) {
          // Tall-building camera targets lie at the entrance, sometimes
          // under foliage. Only the exact registered label cell takes priority.
          const label = labels?.get(((top + y) >> 3) * (size[0] / 8) + ((left + x) >> 3));
          const no = label ? ids.indexOf(label) : -1;
          hit[(y >> 3) * hitWidth + (x >> 3)] = no > 0 ? no : pick(s, f.mat, area, ids);
        }
      }
    }
  }
  return { images, hit };
}

function scene(root, chunks, materials, area) {
  const { unpack } = require('./unpack.cjs');
  const read = (file) => fs.readFileSync(path.join(root, file));
  const table = textures(materials, read);
  const groups = [];
  for (const chunk of chunks) {
    const packed = read(chunk.file);
    for (const [kind, faces] of unpack(packed).entries())
      if (faces.length)
        groups.push({ ...chunk, faces, kind, instances: packed.readUInt32LE(kind * 8) });
  }
  for (const side of skirt(area, read('ground-height.bin'), materials)) groups.push(side);
  groups.sort((a, b) => a.kind - b.kind);
  const lamps = JSON.parse(read('lamps.json')).items;
  const labels = new Map();
  for (const {
    id,
    target3d: [x, y, z],
  } of JSON.parse(read('landmarks.json')).items) {
    if (/^b\d\d$/.test(id))
      labels.set(
        (Math.round(v(x, y, z)) >> 3) * (size[0] / 8) + (Math.round(u(x, z)) >> 3),
        id,
      );
  }
  scenes.set(table, { groups, lamps, labels });
  return { groups, table, lamps };
}

async function oblique(root, chunks, materials, spots, emit) {
  const area = require('./area.cjs');
  const meta = projection(spots);
  const { groups, table } = scene(root, chunks, materials, area);
  const fields = fieldsFor(groups, table);
  console.log('oblique spill', fields.spill.counts);
  const { images, hit } = render(groups, table, skies, area, meta.hit.ids, undefined, fields);
  const { encode } = require('./oblique-tiles.cjs');
  const layers = await encode(images, hit, meta, emit);
  return { meta, layers };
}
module.exports = { scene, fieldsFor, render, pick, textures };

// Called only on a fresh build, after publish.cjs has written the full .ci
// and texture arrays. Do not change the independent 3D-only sample.
async function build(root) {
  const { emit: compress } = require('./ci.cjs');
  const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name)));
  const manifest = read('manifest.json'),
    meta = read(manifest.meta);
  if (
    manifest.mode !== 'full' ||
    manifest.build !== require('../release.json').build ||
    fs.existsSync(path.join(root, 'oblique'))
  )
    throw Error('Expected fresh full package');
  const emit = (file, data) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { flag: 'wx' });
    return file;
  };
  const layer = await oblique(
    root,
    manifest.chunks,
    read(manifest.materials),
    read(manifest.landmarks).items,
    emit,
  );
  manifest.layers.oblique = layer.layers;
  meta.oblique = layer.meta;
  for (const [file, data] of [
    [manifest.meta, meta],
    ['manifest.json', manifest],
  ])
    await compress(path.join(root, file), Buffer.from(JSON.stringify(data) + '\n'));
}
if (require.main === module) build(process.argv[2]);
