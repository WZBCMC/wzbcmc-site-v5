const { fs, p, assert } = require('./base.cjs');
const { hash, emit: compress } = require('./ci.cjs'),
  { ids, TINTS } = require('./instances.cjs'),
  { textures } = require('./base.cjs');
const {
  width,
  height,
  mask,
  polygon,
  holes,
  origin,
  metadata,
  sample,
} = require('./area.cjs');
const { pack } = require('./texture.cjs');
const { draw } = require('./flat.cjs');
function bounds(list) {
  return {
    min: [0, 1, 2].map((j) => Math.min(...list.map((c) => c.min[j]))),
    max: [0, 1, 2].map((j) => Math.max(...list.map((c) => c.max[j]))),
  };
}
function extraBoxes(s) {
  const z = new Int16Array(
      Uint8Array.from(Buffer.from(s.top, 'base64')).buffer,
    ),
    seen = new Uint8Array(mask.length),
    boxes = [];
  for (let i = 0; i < mask.length; i++)
    if (mask[i] === 5 && z[i] > -42 && !seen[i]) {
      const q = [i];
      seen[i] = 1;
      let l = width,
        r = 0,
        n = height,
        b = 0,
        h = -60;
      for (let k = 0; k < q.length; k++) {
        const t = q[k],
          x = t % width,
          y = Math.floor(t / width);
        l = Math.min(l, x);
        r = Math.max(r, x);
        n = Math.min(n, y);
        b = Math.max(b, y);
        h = Math.max(h, z[t]);
        for (let d of [1, -1, width, -width])
          if (!seen[t + d] && mask[t + d] === 5 && z[t + d] > -42) {
            q.push(t + d);
            seen[t + d] = 1;
          }
      }
      if (q.length >= 160 && r - l > 8 && b - n > 8)
        boxes.push({
          min: [origin[0] + l - 2, -61, origin[1] + n - 2],
          max: [origin[0] + r + 3, h + 3, origin[1] + b + 3],
        });
    }
  return boxes;
}
const names = [
  '核心中轴区',
  '西侧活动区',
  '宿舍西片',
  '宿舍东片',
  '跨河桥与东北新区',
];
async function publish(src, out, mini) {
  const mode = mini ? 'sample' : 'full',
    s = JSON.parse(fs.readFileSync(p.join(src, 'scan.json'))),
    build = require('../release.json').build,
    chunks = JSON.parse(fs.readFileSync(p.join(src, mode, 'chunks.json')));
  s.top = fs.readFileSync(p.join(src, 'top.bin')).toString('base64');
  const assets = {},
    root = p.join(out, mini ? 'sample' : '');
  fs.mkdirSync(root, { recursive: true });
  function emit(file, data) {
    const dst = p.join(root, file);
    fs.mkdirSync(p.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, data);
    assets[file] = { bytes: data.length, sha256: hash(data) };
    return file;
  }
  const json = (file, obj) =>
    emit(file + '.json', Buffer.from(JSON.stringify({ build, ...obj }) + '\n'));

  for (let c of chunks) c.triangles = 2 * (c.inst + c.slant);
  const zones = [];
  for (let id = 1; id <= 5; id++) {
    const list = chunks.filter((c) => c.zone === id);
    if (!list.length) continue;
    const sum = (key) => list.reduce((a, c) => a + c[key], 0);
    zones.push({
      id,
      name: names[id - 1],
      ...bounds(list),
      count: list.length,
      triangles: sum('triangles'),
      bytes: sum('bytes'),
      decoded: sum('decoded'),
    });
  }
  const first = chunks.filter(
    (c) =>
      c.zone === 1 &&
      c.min[0] >= 290 &&
      c.min[0] < 385 &&
      c.min[2] >= -450 &&
      c.min[2] < -390,
  );
  const firstBytes = first.reduce((a, c) => a + c.bytes, 0);
  if (!mini) assert(firstBytes > 0 && firstBytes <= 1500000);
  const materials = await pack(ids, emit);
  materials.tints = TINTS;
  for (let m of materials.materials)
    m.rgb = textures[m.id].color.slice(0, 3).map((x) => Math.round(255 * x));
  json('materials', materials);
  const { landmarks, boxes, routes, overview } = metadata();
  const inSample = (o) => sample(...o.world);
  json('landmarks', {
    overview,
    items: mini ? landmarks.filter(inSample) : landmarks,
  });
  json(
    'routes',
    mini
      ? {
          canal: {
            path: [
              [126, -407.5],
              [207, -407.5],
            ],
            stops: routes.canal.stops.filter((t) => sample(...t.at)),
          },
        }
      : routes,
  );
  json('lamps', {
    items: mini ? s.lamps.filter(({ at: [x, y, z] }) => sample(x, z)) : s.lamps,
  });
  json('map-meta', {
    origin,
    polygon,
    holes,
    unit: 'block',
    north: '-Z',
    pixelsPerBlock: 2,
    worldToPixel: '[(x-minX)*2,(z-minZ)*2]',
    pixelToWorld: '[u/2+minX,v/2+minZ]',
    tileSize: 512,
    zones,
    boxes: mini
      ? boxes.filter((b) =>
          sample((b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2),
        )
      : [...boxes, ...extraBoxes(s)],
    bridgeInfill: s.bridge,
    sampleBounds: mini
      ? [
          [28, 136, -129, -86],
          [121, 213, -432, -390],
        ]
      : undefined,
  });
  const layers = mini ? undefined : await draw(s, emit);

  const manifest = {
    build,
    mode,
    zones,
    chunks,
    first: (mini ? chunks : first).map((c) => c.file),
    firstBytes: mini ? chunks.reduce((a, b) => a + b.bytes, 0) : firstBytes,
    layers,
    materials: 'materials.json',
    landmarks: 'landmarks.json',
    routes: 'routes.json',
    meta: 'map-meta.json',
    optional: { lamps: 'lamps.json' },
  };
  if (!mini) {
    manifest.shell = {
      ...JSON.parse(fs.readFileSync(p.join(src, 'shell.json'))),
      file: 'shell/campus.bin',
      atlasFile: 'shell/atlas.bin',
    };
    manifest.optional.horizon = {
      file: emit(
        'shell/horizon.bin',
        Buffer.from(
          require('./sun.cjs').field(
            new Int16Array(
              Uint8Array.from(fs.readFileSync(p.join(src, 'top.bin'))).buffer,
            ),
          ).horizon.buffer,
        ),
      ),
      width: width + 1,
      height: height + 1,
      origin,
    };
    manifest.optional.ground = {
      file: emit(
        'ground-height.bin',
        fs.readFileSync(p.join(src, 'ground.bin')),
      ),
      width,
      height,
      origin,
      bias: 66,
      missing: 0,
    };
    manifest.sample = { file: 'sample/manifest.json' };
  }
  json('manifest', manifest);
  for (let file of Object.keys(assets))
    if (/\.(json|bin)$/.test(file)) {
      const f = p.join(root, file);
      await compress(f, fs.readFileSync(f));
    }
  console.log(mode, firstBytes);
}
if (require.main === module)
  (async () => {
    for (let mini of [true, false])
      await publish(process.argv[2], process.argv[3], mini);
  })();
module.exports = { publish };
