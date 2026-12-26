const { fs, p, web, ring, files, assert } = require('./base.cjs');
const ts = require(require.resolve('typescript', { paths: [web] }));
const libs = { './stamp': { stamped: (v) => v }, './camera': {}, './demo': {} };
for (let name of ['buildings', 'massing', 'photos', 'map/link', 'campus']) {
  const src = fs.readFileSync(p.join(web, 'src/lib', name + '.ts'), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  require('node:vm').runInNewContext(js, {
    exports: (libs['./' + name] = {}),
    require: (k) => {
      assert(k in libs);
      return libs[k];
    },
  });
}
const { buildings } = libs['./massing'], { namedBuildings } = libs['./buildings'],
  { photos } = libs['./photos'],
  { walk, walkPath, places, singles } = libs['./campus'];
assert.equal(namedBuildings.length, 15);
assert.equal(places.length, 8);
assert.equal(walk.length, 5);
const polygon = [
  ring[0],
  [332.8709677419355, -746],
  [329, -752],
  [331, -859],
  [424, -861],
  [459, -909],
  [477, -906],
  [477, -871],
  [629, -956],
  [792, -841],
  [850, -827],
  [898, -758],
  [1003, -692],
  [954, -632],
  [901, -552],
  [775, -505],
  [699, -455],
  [590, -459],
  [539, -517],
  [483, -626],
  [437, -587],
  ...ring.slice(4).map(([x, z]) => [x === 419 ? 424 : x, z]),
];
const holes = [
  [
    [376, -705],
    [388, -692],
    [418, -625],
    [439, -641],
    [409, -686],
  ],
];
function inside(x, z, poly = polygon) {
  let b = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, c] = poly[i],
      [d, e] = poly[j];
    if (c > z != e > z && x < ((d - a) * (z - c)) / (e - c) + a) b = !b;
  }
  return b;
}
const origin = [-178, -956],
  width = 1182,
  height = 970,
  mask = new Uint8Array(width * height);
for (let z = 0; z < height; z++)
  for (let x = 0; x < width; x++) {
    const X = x + origin[0] + 0.5,
      Z = z + origin[1] + 0.5;
    mask[z * width + x] =
      !inside(X, Z) || holes.some((h) => inside(X, Z, h))
        ? 0
        : !inside(X, Z, ring) && (Z < -500 || X > 545)
          ? 5
          : Z >= -152
            ? 4
            : Z >= -293
              ? X < 163
                ? 3
                : 4
              : X < 86
                ? 2
                : 1;
  }
const zone = (x, z) =>
  x < origin[0] ||
  z < origin[1] ||
  x >= origin[0] + width ||
  z >= origin[1] + height
    ? 0
    : mask[(z - origin[1]) * width + x - origin[0]];
const sample = (x, z) =>
  (x >= 28 && x < 136 && z >= -129 && z < -86) ||
  (x >= 121 && x < 213 && z >= -432 && z < -390);
const xy = (x, z) => [(x - origin[0]) * 2, (z - origin[1]) * 2];
function metadata() {
  const landmarks = [];
  function add(id, name, x, y, z, photo, heading = 0, dist = 20, zoom = 3) {
    const target3d = [x, y, z];
    landmarks.push({
      id,
      name,
      world: [x, z],
      pixel: xy(x, z),
      zoom,
      target3d,
      dist,
      heading,
      alternate: { heading: (heading + 145) % 360, dist: dist + 10, el: 32 },
      photo: photo ? photos[photo].src : null,
    });
  }
  for (let b of namedBuildings) {
    let [l, r, n, s] = b.box,
      [x, z] = b.label || [(l + r) / 2, (n + s) / 2],
      d = b.height >= 70;
    const spot =
      singles.find((t) => t.name === b.name) ||
      places.find((t) => t.name.startsWith(b.name));
    add(
      'b' + String(b.no).padStart(2, '0'),
      b.name,
      x,
      -59 + b.height * 0.55,
      d ? s - 0.5 : z,
      spot?.photo || (b.no <= 11 ? 'nightdorm' : 'tower'),
      d ? 0 : spot?.heading,
      d ? 18 : 85,
    );
  }
  for (let v of places)
    add(v.id, v.name, ...v.at, v.photo, v.heading, 62, v.zoom);
  add('northeast', '东北在建区', 661, -36, -735, null, 45, 178, 1.7);
  const boxes = namedBuildings.map(({ box: [l, r, n, s], height: h }) => ({
    min: [l - 2, -61, n - 2],
    max: [r + 2, -57 + h, s + 2],
  }));
  const routes = {
    canal: {
      path: walkPath,
      stops: walk.map((v) => ({ ...v, photo: photos[v.photo].src })),
    },
    bridge: {
      path: [
        [396, -584],
        [423, -605],
        [445, -620],
        [464, -634],
        [507, -655],
        [601, -655],
        [601, -834],
      ],
    },
  };
  return {
    landmarks,
    boxes,
    routes,
    overview: [
      { target: [188, -42, -380], dist: 730, heading: 70, el: 42 },
      { target: [412, -45, -475], dist: 1180, heading: 0, el: 68 },
    ],
  };
}
module.exports = {
  origin,
  width,
  height,
  mask,
  zone,
  sample,
  polygon,
  holes,
  xy,
  metadata,
  inside,
  buildings,
  track: places.find((place) => place.id === 'track').area[0],
};
