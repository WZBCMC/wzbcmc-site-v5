'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const z = require('node:zlib');
const { once } = require('node:events');
const { createPreview } = require('../demo/preview.cjs');
const { copy } = require('../demo/common.cjs');
const { build } = require('./release.json');
const { asset } = require('./paths.cjs');

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-test-'));
  t.after(() =>
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }),
  );
  const root = path.join(tmp, 'wwwroot'),
    maps = path.join(tmp, 'maps');
  const put = (base, rel, data) => {
    const file = path.join(base, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  put(root, 'index.html', 'home');
  for (const view of ['2d', '3d'])
    put(root, 'campus-maps/' + view + '/index.html', view);
  const file = 'chunks/z1-0123456789abcdef0123.ci';
  for (const rel of [
    file,
    'manifest.json',
    'routes.json',
    'materials.json',
    'map-meta.json',
    'landmarks.json',
    'sample/manifest.json',
    'textures/16x16-0.bin',
  ]) {
    const data = Buffer.from(JSON.stringify({ build, rel }));
    put(maps, rel, data);
    put(maps, rel + '.br', z.brotliCompressSync(data));
    put(maps, rel + '.gz', z.gzipSync(data));
  }
  put(maps, 'shell/campus.bin', z.deflateRawSync('shell'));
  put(maps, 'day/1_0.webp', 'day');
  put(maps, 'night/1_0.webp', 'night');
  for (const sky of ['day', 'dusk', 'night', 'rain']) {
    put(maps, 'oblique/' + sky + '/thumb.webp', sky);
    put(maps, 'oblique/' + sky + '/3/11_12.webp', sky);
  }
  put(maps, 'oblique/hit.png', 'hit');
  for (const name of invalid) put(maps, name, 'not public');
  return { root, maps, file, put };
}

const invalid = [
  'oblique/fog/thumb.webp',
  'oblique/rain/4/1_0.webp',
  'oblique/day/0/-1_2.webp',
  'oblique/night/2/1_1.png',
  'oblique/hit.webp',
  'oblique/hit.png.gz',
  'sample/oblique/hit.png',
];
test('Nginx locations match the preview and inventory path policy', () => {
  // The standalone demo source export only ships the demo template.
  const configs = ['../demo/nginx-locations.conf'];
  if (!fs.existsSync(path.join(__dirname, '../../EXPORT_MANIFEST.json')))
    configs.push('../nginx/demo-locations.conf');
  for (const conf of configs) {
    const text = fs.readFileSync(path.join(__dirname, conf), 'utf8');
    const rule = text.match(
      /location ~ "\^\/campus-maps\/(.*oblique.*)\$" \{/,
    )[1];
    assert.equal(rule, asset.source.slice(1, -1).replaceAll('[/]', '/'));
    assert(
      text.includes(
        'if ($uri ~ "^/campus-maps/oblique/") { set $asset_cache "no-cache"; }',
      ),
    );
    assert.match(text, /image\/webp webp; image\/png png;/);
  }
  for (const name of invalid) assert(!asset.test(name));
});

test('Astro pages cannot be overwritten by merged artifacts', (t) => {
  const { root, maps, put } = fixture(t);
  put(maps, '2d/index.html', 'collision');
  assert.throws(() => copy(maps, path.join(root, 'campus-maps')), {
    code: 'EEXIST',
  });
  assert.equal(
    fs.readFileSync(path.join(root, 'campus-maps/2d/index.html'), 'utf8'),
    '2d',
  );
});

async function exercise(root, mount, source, file, real) {
  const server = createPreview(root, mount);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/campus-maps/';
  const get = (rel, headers = {}) =>
    fetch(base + rel, { headers, signal: AbortSignal.timeout(8000) });
  try {
    for (const view of ['2d', '3d']) {
      const res = await get(view + '/');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
      const html = await res.text();
      if (real) {
        assert.match(html, /data-map /);
        assert.match(html, /<noscript>/);
        const tags = html
          .match(/<script\b[^>]*>/g)
          .filter((t) => !t.includes('application/ld+json'));
        assert(
          tags.length &&
            tags.every((t) => t.startsWith('<script data-cfasync="false"')),
        );
      } else assert.equal(html, view);
    }
    const json = JSON.parse(
      fs.readFileSync(path.join(source, 'manifest.json')),
    );
    const vary = [
      'manifest.json',
      'routes.json',
      'materials.json',
      'map-meta.json',
      'landmarks.json',
      'sample/manifest.json',
    ];
    for (const name of [
      ...vary,
      file,
      'textures/16x16-0.bin',
      'shell/campus.bin',
      ...(real
        ? [json.layers.day[0].file, json.layers.night[0].file]
        : ['day/1_0.webp', 'night/1_0.webp']),
    ]) {
      const data = fs.readFileSync(path.join(source, name));
      const url = name === file ? name : name + '?v=' + build;
      for (const [accept, coding] of [
        ['gzip, br', 'br'],
        ['br; q=0, gzip', 'gzip'],
        ['identity', null],
      ]) {
        const r = await get(url, { 'accept-encoding': accept });
        assert.equal(r.status, 200, name);
        assert.equal(r.headers.get('vary'), 'Accept-Encoding');
        assert.equal(
          r.headers.get('content-encoding'),
          /\.(json|ci)$|textures\//.test(name) ? coding : null,
        );
        assert.equal(
          r.headers.get('cache-control'),
          vary.includes(name)
            ? 'no-cache'
            : 'public, max-age=31536000, immutable',
        );
        assert(Buffer.from(await r.arrayBuffer()).equals(data), name);
        const etag = r.headers.get('etag');
        assert(etag);
        assert.equal(
          (await get(url, { 'accept-encoding': accept, 'if-none-match': etag }))
            .status,
          304,
        );
      }
      if (name === 'shell/campus.bin') assert(z.inflateRawSync(data).length);
    }
    assert.equal(
      (await get('day/1_0.webp')).headers.get('cache-control'),
      'no-cache',
    );
    for (const suffix of ['.br', '.gz'])
      assert.equal((await get(file + suffix)).status, 404);
    for (const name of invalid)
      assert.equal((await get(name)).status, 404, name);
    const resources = ['oblique/hit.png'];
    for (const sky of ['day', 'dusk', 'night', 'rain']) {
      const layer = json.layers?.oblique[sky];
      resources.push('oblique/' + sky + '/thumb.webp');
      if (real) {
        for (let level = 0; level <= 3; level++)
          resources.push(layer.tiles.find((t) => t.level === level).file);
      } else resources.push('oblique/' + sky + '/3/11_12.webp');
    }
    for (const name of resources) {
      const url = name + '?v=' + build;
      const response = await get(url);
      assert.equal(response.status, 200, name);
      assert.equal(
        response.headers.get('content-type'),
        name.endsWith('.png') ? 'image/png' : 'image/webp',
      );
      assert.equal(response.headers.get('cache-control'), 'no-cache');
      assert.equal(response.headers.get('vary'), 'Accept-Encoding');
      assert.equal(response.headers.get('content-encoding'), null);
      assert(
        Buffer.from(await response.arrayBuffer()).equals(
          fs.readFileSync(path.join(source, name)),
        ),
      );
      const etag = response.headers.get('etag');
      assert(etag);
      assert.equal((await get(url, { 'if-none-match': etag })).status, 304);
      assert.equal((await get(name)).headers.get('cache-control'), 'no-cache');
    }
    assert.equal((await get('3d/settings.json')).status, 404);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
for (const mount of [false, true])
  test(
    'delivery and caching with ' + (mount ? 'external mount' : 'merged data'),
    async (t) => {
      const { root, maps, file } = fixture(t);
      if (!mount) copy(maps, path.join(root, 'campus-maps'));
      await exercise(root, mount ? maps : undefined, maps, file, false);
    },
  );
if (process.env.CAMPUS_TEST_ROOT && process.env.CAMPUS_TEST_MAPS)
  test('real ' + build + ' package and external mount', async () => {
    const root = process.env.CAMPUS_TEST_ROOT,
      maps = process.env.CAMPUS_TEST_MAPS;
    const file = JSON.parse(fs.readFileSync(path.join(maps, 'manifest.json')))
      .first[0];
    for (const mount of [undefined, maps])
      await exercise(root, mount, maps, file, true);
  });
