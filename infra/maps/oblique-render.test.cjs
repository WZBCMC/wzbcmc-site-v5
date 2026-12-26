'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { Batch } = require('./offline/glb.cjs');
const { scene, fieldsFor, render, pick, textures } = require('./offline/oblique.cjs');
const { levels, skies, u, v, depth, inverse } = require('./offline/projection.cjs');
const { prepare, awake, looks } = require('./offline/oblique-light.cjs');
const { slice, stitch, bounds, reduce } = require('./offline/oblique-tiles.cjs');
const { lights } = require('../../apps/web/src/lib/map/light.ts');
const { coordinates } = require('./offline/verify-oblique.cjs');
const { sources, bake } = require('./offline/oblique-spill.cjs');
const shadow = require('./offline/oblique-shadow.cjs');
const presets = skies.map((k) => prepare(lights[k]));

test('north-up projection, independent of height, with exact rectangular bounds', () => {
  for (const [x, y, z, a, b] of [
    [-233, -60, -976, 0, 0],
    [1047, 12, 48, 10240, 8192],
    [319, -60, -647, 4416, 2632],
    [186, -60, -572, 3352, 3232],
    [3, -60, -402, 1888, 4592],
    [319, -33.7, -647, 4416, 2632],
  ]) {
    assert.deepEqual([u(x, z), v(x, y, z)], [a, b]);
    assert.deepEqual(inverse(a, b), [x, z]);
  }
  for (const y of [-66, -60, -33.15, 21.376]) {
    const x = 303.1278,
      z = -548.399;
    const [X, Z] = inverse(u(x, z), v(x, y, z));
    assert(Math.hypot(x - X, z - Z) < 1e-9);
  }
  assert.equal(depth(1, 2, 3), 2);
  assert.deepEqual(
    levels.map((l) => l.size),
    [
      [1280, 1024],
      [2560, 2048],
      [5120, 4096],
      [10240, 8192],
    ],
  );
});

test('GLSL window groups, normalized light directions and frame-zero raw textures', () => {
  assert.deepEqual(
    presets.map((l) => l.windows),
    [0, 0.5, 0.94, 0.6],
  );
  assert(presets.every((l) => Math.abs(Math.hypot(...l.way) - 1) < 1e-12));
  for (let i = 0; i < 64; i++) {
    assert.equal(awake(i, 0), 0);
    assert.equal(awake(i, 1), 1);
    assert(awake(i, 0.5) <= awake(i, 0.6) && awake(i, 0.6) <= awake(i, 0.94));
  }
  assert.equal(awake(1, 0.5), 1);
  const materials = {
    arrays: {
      a: {
        width: 16,
        height: 16,
        levels: [{ raw: 'textures/16x16-0.bin' }, { raw: 'unused' }],
      },
    },
    materials: [
      { id: 42, array: 'a', name: 'water_still', frames: [{ layer: 3 }, { layer: 1 }] },
    ],
  };
  const table = textures(materials, (file) => {
    assert.equal(file, 'textures/16x16-0.bin');
    return Buffer.alloc(4096);
  });
  assert.equal(table[42].start, 3 * 16 * 16);
  materials.materials = [
    'azalea_leaves',
    'grass_block_top',
    'sea_lantern',
    'torch',
    'beacon',
    'glass',
  ].map((name, id) => ({
    id,
    array: 'a',
    name: 'minecraft:block/' + name,
    frames: [{ layer: 0 }],
  }));
  const tagged = textures(materials, () => Buffer.alloc(1024));
  assert(tagged[0].leaf && tagged[0].plant && tagged[1].grass);
  assert(tagged.slice(2, 5).every((m) => m.emitter));
  assert(tagged[5].glass && tagged[5].id === 5 && tagged[5].name === 'glass');
});

const area = { inside: () => false, buildings: [{ no: 1, box: [-1, 3, -1, 3] }] };
const ids = ['', 'b01'];
function top(height, kind, material) {
  const b = new Batch([0, 0, 0]);
  // Offsetting a unit face along the viewing ray leaves its footprint invariant.
  for (const [x, z] of [
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 0],
  ]) {
    b.push(x, height, z, x, z, 0, 127, 0, material, 15, 0, 255, 255, 255, 255, 0, 0, 0, 0);
    b.v[(b.n - 1) * 28 + 6] = 15;
  }
  return {
    kind,
    origin: b.origin,
    min: b.min,
    max: b.max,
    faces: b.v.subarray(0, 112),
    instances: 1,
  };
}
const material = (...bytes) => ({
  start: 0,
  width: bytes.length / 4,
  height: 1,
  pixels: Buffer.from(bytes),
});
const table = [
  material(255, 0, 0, 255, 0, 255, 0, 255),
  material(0, 0, 255, 127),
  material(255, 255, 255, 125),
  material(0, 0, 0, 160),
];
const box = [1864, 7808, 16, 16];
const draw = (groups, region = box) => render(groups, table, presets, area, ids, region);

test('L3 covers exactly 8 by 8 centres per block, samples nearest and respects cutout depth', () => {
  const base = top(0, 0, 0),
    { images } = draw([base]);
  const alpha = images[0].filter((_, i) => i % 4 === 3);
  assert.equal(alpha.filter(Boolean).length, 64);
  assert.deepEqual(skies, ['day', 'dusk', 'night', 'rain']);
  assert.equal(new Set(images.map((img) => img.toString('hex'))).size, 4);
  for (const img of images) assert(img.filter((_, i) => i % 4 === 3).equals(alpha));
  for (let i = 0; i < images[0].length; i += 4) {
    const [r, g, b, a] = images[0].subarray(i, i + 4);
    if (a) assert((!r || !g) && !b && (r || g));
  }
  assert.deepEqual(draw([base, top(1.25, 1, 1)]).images, images);
  assert.deepEqual(draw([base, top(-1.25, 3, 2)]).images, images);
});
test('water and stained glass sort per pixel, independent of submission order', () => {
  const base = top(0, 0, 0),
    a = top(1.25, 2, 1),
    b = top(2.5, 3, 2),
    c = top(3.75, 3, 3);
  const expected = draw([base, a, b, c]).images;
  assert.deepEqual(expected, draw([base, c, a, b]).images);
  assert.notDeepEqual(expected, draw([base, a, b]).images);
  assert.notDeepEqual(expected, draw([base, b, c]).images);
  for (const image of draw([a]).images) assert.equal(image[3], Math.round(0.76 * 255));
});
test('independently rendered adjacent crops stitch exactly, including transparent corners', () => {
  const groups = [top(0, 0, 0), top(1.25, 3, 2)],
    original = draw(groups).images;
  const mosaic = original.map((img) => Buffer.alloc(img.length));
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      const tiles = draw(groups, [box[0] + x * 8, box[1] + y * 8, 8, 8]).images;
      tiles.forEach((tile, i) => {
        assert(tile.equals(slice(original[i], 16, x, y, 8)));
        stitch(tile, mosaic[i], 16, x, y, 8);
      });
    }
  assert.deepEqual(mosaic, original);
  const odd = draw(groups, [box[0] + 1, box[1] + 3, 11, 7]);
  for (const [k, frame] of odd.images.entries())
    for (let j = 0; j < 7; j++) {
      const start = 4 * ((3 + j) * 16 + 1);
      assert(
        frame.subarray(j * 44, j * 44 + 44).equals(original[k].subarray(start, start + 44)),
      );
    }
  assert.equal(bounds(draw([], box).images[0], 16), null);
});
test('L0 keeps the right half of the last column transparent and crops it on reassembly', () => {
  const width = 1280,
    height = 1024;
  const src = Buffer.alloc(width * height * 4, 255),
    dst = Buffer.alloc(src.length);
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 3; x++) {
      const tile = slice(src, width, x, y);
      assert.deepEqual(bounds(tile, 512), [0, 0, x === 2 ? 256 : 512, 512]);
      if (x === 2)
        for (let j = 0; j < 512; j++) {
          const end = (j + 1) * 2048;
          assert(!tile.subarray(end - 1024, end).some(Boolean));
          tile.fill(64, end - 1024, end); // even dirty padding must not wrap to the next row
        }
      stitch(tile, dst, width, x, y);
    }
  assert(dst.equals(src));
  assert.equal(reduce(src, width, 2).length, 640 * 512 * 4);
});

function facade({ material = 0, block = 0, win = 0, group = 5 } = {}) {
  const b = new Batch([46, -60, -295]);
  for (const [z, y] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ])
    b.push(
      46,
      -55 + y,
      -295 + z,
      z,
      y,
      127,
      0,
      0,
      material,
      15,
      block,
      255,
      255,
      255,
      255,
      win,
      group,
      0,
      0,
    );
  return { kind: 0, origin: b.origin, min: b.min, max: b.max, faces: b.v.subarray(0, 112) };
}
test('only tagged glass, lit porch faces, recorded lamps and exposed emitters contribute', () => {
  const materials = [
    { glass: true, name: 'black_stained_glass' },
    { name: 'stone' },
    { name: 'sea_lantern', emitter: true },
    { name: 'oak_leaves', plant: true, leaf: true },
  ];
  const height = shadow.build([facade()], materials, shadow.plan);
  height.solid.fill(-58);
  const collect = (groups, lamps = []) =>
    sources(groups, materials, lamps, height, looks).list;
  assert.deepEqual(
    collect([
      facade({ block: 15 }),
      facade({ material: 1, block: 8 }),
      facade({ material: 2 }),
      facade({ material: 3, block: 15 }),
    ]),
    [],
  );
  const window = collect([facade({ win: 10, group: 1 })]);
  assert.equal(window.length, 1);
  assert(window[0].kind === 'window' && window[0].n > 0 && window[0].d > 0 && window[0].r > 0);
  assert.equal(collect([facade({ material: 1, block: 9 })])[0].kind, 'porch');
  const emitter = facade({ material: 2, block: 15 });
  assert.deepEqual(
    collect([emitter, emitter]).map((v) => v.kind),
    ['emitter'],
  );
  const lamp = { at: [45.5, -54.5, -294.5], level: 15 };
  assert.deepEqual(
    collect([emitter], [lamp]).map((v) => v.kind),
    ['lamp'],
  );
  height.solid.fill(-32);
  assert.deepEqual(
    collect([emitter, facade({ win: 15 }), facade({ material: 1, block: 15 })], [lamp]),
    [],
  );
});

test('an unlit kerb beside road material never generates a light pool', () => {
  const materials = [];
  materials[415] = { id: 415, name: 'stone' };
  materials[249] = { id: 249, name: 'gray_concrete' };
  const groups = [415, 249].map((mat, i) => {
    const g = top(-58, 0, mat);
    g.origin = [46 + i, 0, -295];
    g.min = [46 + i, -58, -295];
    g.max = [47 + i, -58, -294];
    return g;
  });
  const height = shadow.build(groups, materials, shadow.plan);
  const field = bake(groups, materials, [], height, looks);
  assert.equal(field.counts.accepted, 0);
  assert(Object.values(field.fetch({ x: 46.5, y: -58, z: -294.5 })).every((v) => v === 0));
});

test('a higher roof stops real lamp spill at the receiver and across the path', () => {
  const height = shadow.build([top(-58, 0, 0)], table, shadow.plan);
  height.depth.fill(-58);
  height.solid.fill(-58);
  for (let j = 0; j < height.h; j++)
    for (let i = 0; i < 4; i++) {
      const p = j * height.w + (3 - height.left) * 2 + i;
      height.depth[p] = height.solid[p] = -40;
    }
  const field = bake([], table, [{ at: [0.5, -54.5, 0.5], level: 15 }], height, looks);
  const sample = (x, y = -58) => field.fetch({ x, y, z: 0.5 });
  assert(sample(2).rain > 0 && sample(2).night > 0 && sample(2).dusk > 0);
  assert.equal(sample(4, -40).night, 0);
  assert.equal(sample(6).night, 0);
  assert(field.counts.blockedRoof > 0 && field.counts.blockedPath > 0);
});

test('rain uses diffuse sky and wet reflections, independent of the two solar fields', () => {
  const groups = [top(0, 0, 2)],
    fields = fieldsFor(groups, table);
  const normal = draw(groups).images;
  fields.day.depth.fill(30);
  fields.dusk.depth.fill(30);
  const shaded = draw(groups).images;
  assert(!normal[0].equals(shaded[0]) && !normal[1].equals(shaded[1]));
  assert(normal[3].equals(shaded[3]));
  assert.equal(looks.rain.windows, 0.6);
  assert.equal(looks.rain.wet, 1);
  const covered = top(0, 0, 2);
  for (let i = 16; i < 112; i += 28) covered.faces[i] = 14;
  assert(!normal[3].equals(draw([covered]).images[3]));
});

test('linear-light area averaging ignores RGB in fully transparent pixels', () => {
  const pixels = Buffer.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0]);
  assert.deepEqual([...reduce(pixels, 2, 2)], [188, 188, 188, 128]);
  assert.equal(reduce(pixels, 2, 1), pixels);
});
test('hidden building, courtyards, water and foreground leaves cannot select a building', () => {
  const s = { x: 1, y: -30, z: 1, nx: 0, ny: 1, nz: 0 },
    mat = { plant: false };
  assert.equal(pick(s, mat, area, ids), 1);
  assert.equal(pick(s, { plant: true }, area, ids), 0);
  assert.equal(pick({ ...s, water: true }, mat, area, ids), 0);
  assert.equal(pick({ ...s, y: -58 }, mat, area, ids), 0);
  assert.equal(
    pick(s, mat, { ...area, buildings: [{ no: 12, hidden: true, box: [0, 2, 0, 2] }] }, ids),
    0,
  );
});

if (process.env.CAMPUS_TEST_MAPS)
  test('real 20 anchors and exact projection', () => {
    const root = process.env.CAMPUS_TEST_MAPS;
    const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name + '.json')));
    const meta = read('map-meta'),
      spots = read('landmarks').items;
    assert(coordinates(meta.oblique, spots) < 1e-9);
    const o = meta.oblique;
    assert.deepEqual(
      [o.heading, o.elevation, o.unit, o.ground, o.bottom],
      [0, 90, 'block', -60, -66],
    );
    assert.deepEqual(o.matrix, { u: [8, 0, 0, 1864], v: [0, 0, 8, 7808] });
    assert.deepEqual(o.depth, [0, 1, 0]);
    assert.deepEqual(o.size, [10240, 8192]);
    assert.deepEqual(o.hit.size, [1280, 1024]);
    assert.equal(o.hit.scale, 1 / 8);
    assert.equal(o.hit.ids[12], '');
    assert.equal(o.hit.ids.filter(Boolean).length, 15);
    const expected = spots.filter(
      ({ id }) => !['sign', 'track', 'redwhite', 'northeast'].includes(id),
    );
    assert.equal(expected.length, 20);
    assert.deepEqual(Object.keys(o.anchors).sort(), expected.map((t) => t.id).sort());
    for (const { id, target3d } of expected) assert.deepEqual(o.anchors[id].world, target3d);
  });
if (process.env.CAMPUS_TEST_MAPS && process.env.SOURCE) {
  const root = process.env.CAMPUS_TEST_MAPS;
  const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name + '.json')));
  test('decoded four-sky alpha, complete ground coverage and grayscale indices', async () => {
    const { buildings } = require('./offline/area.cjs');
    const { isDeepStrictEqual } = require('node:util');
    for (const {
      box: [l, r, n, s],
      height,
      hidden,
    } of buildings) {
      const box = { min: [l - 2, -61, n - 2], max: [r + 2, -57 + height, s + 2] };
      if (hidden) {
        for (const prefix of ['', 'sample/'])
          assert(!read(prefix + 'map-meta').boxes.some((b) => isDeepStrictEqual(b, box)));
      }
    }
    await require('./offline/verify-oblique.cjs').verifyOblique(
      root,
      read('manifest'),
      read('map-meta'),
      read('landmarks').items,
    );
  });
  test('L3 canteen: independent crops agree byte-for-byte across a real four-tile junction', () => {
    const area = require('./offline/area.cjs');
    const { groups, table } = scene(root, read('manifest').chunks, read('materials'), area);
    const ids = read('map-meta').oblique.hit.ids;
    const crop = (x, y, w) => render(groups, table, presets, area, ids, [x, y, w, w]);
    const [left, top] = [2560, 4608];
    const whole = crop(left, top, 1024);
    const fields = fieldsFor(groups, table);
    assert.equal(fieldsFor(groups.slice(), table), fields);
    const hit = Buffer.alloc(128 * 128);
    const mosaic = whole.images.map((frame) => Buffer.alloc(frame.length));
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 2; x++) {
        const box = [left + x * 512, top + y * 512, 512, 512];
        const visible = groups.filter(
          ({ min: a, max: b }) =>
            u(a[0], a[2]) < box[0] + 512 &&
            u(b[0], b[2]) > box[0] &&
            v(...a) < box[1] + 512 &&
            v(...b) > box[1],
        );
        const tile = render(visible, table, skies, area, ids, box, x ? fields : undefined);
        for (let j = 0; j < 64; j++)
          tile.hit.copy(hit, (y * 64 + j) * 128 + x * 64, j * 64, (j + 1) * 64);
        tile.images.forEach((image, i) => stitch(image, mosaic[i], 1024, x, y));
      }
    for (let i = 0; i < skies.length; i++) assert(whole.images[i].equals(mosaic[i]), skies[i]);
    assert(whole.hit.includes(5));
    assert(hit.equals(whole.hit));
    assert.equal(whole.hit[((5120 - top) >> 3) * 128 + ((3324 - left) >> 3)], 5);
    const lamps = read('lamps').items;
    const { list, counts } = sources(groups, table, lamps, fields.height, looks);
    assert(list.every((s) => ['window', 'porch', 'lamp', 'exit', 'emitter'].includes(s.kind)));
    assert.equal(
      list.length,
      counts.windows +
        counts.porches +
        counts.spots +
        counts.lampExits +
        counts.exposedEmitters,
    );
    const recorded = new Set(lamps.map((l) => l.at.join()));
    for (const s of list.filter((v) => v.kind === 'lamp'))
      assert(recorded.has([s.x, Math.floor(s.y) + 0.5, s.z].join()));
    assert(list.some((s) => s.x > 500 && s.z < -555 && s.r > 0));
    assert(list.some((s) => s.x < 300 && s.z > -450 && s.r > 0));
    assert(fields.spill.counts.blockedRoof > 0 && fields.spill.counts.blockedPath > 0);
  });
}
if (process.env.CAMPUS_TEST_RAW)
  test('original 60-camera depth oracle on the real raw and full geometry', () => {
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'offline/oblique.test.cjs'), process.env.CAMPUS_TEST_RAW],
      { stdio: 'inherit' },
    );
  });
