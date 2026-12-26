const fs = require('fs'),
  p = require('path'),
  assert = require('node:assert/strict');
const { createPreview } = require('../../demo/preview.cjs');
const root = p.resolve(process.argv[2] || 'dist-campus-map');
const manifest = require(p.join(root, 'manifest.json'));
const fixture = fs.mkdtempSync(p.join(require('node:os').tmpdir(),'mount-test-'));
fs.writeFileSync(p.join(fixture, 'index.html'), 'ok');
fs.writeFileSync(p.join(fixture, 'probe.wasm'), 'mime');
const server = createPreview(fixture, root);
async function check() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = (url, args) =>
    fetch('http://127.0.0.1:' + server.address().port + url, args);
  try {
    const m = await get('/campus-maps/manifest.json');
    assert.equal(m.headers.get('cache-control'), 'no-cache');
    assert.equal(m.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.deepEqual(await m.json(), manifest);
    const g = await get('/campus-maps/' + manifest.first[0], {
      headers: { range: 'bytes=0-3' },
    });
    assert.equal(g.status, 206);
    const url = '/campus-maps/' + manifest.first[0],
      raw = fs.readFileSync(p.join(root, manifest.first[0]));
    assert.deepEqual(Buffer.from(await g.arrayBuffer()), raw.subarray(0, 4));
    for (const [accept, want] of [
      ['br,gzip', 'br'],
      ['br;q=0,gzip', 'gzip'],
      ['gzip;q=1,br;q=0.5', 'gzip'],
      ['identity', null],
    ]) {
      const r = await get(url, { headers: { 'accept-encoding': accept } });
      assert.equal(r.headers.get('content-encoding'), want);
      assert.equal(r.headers.get('vary'), 'Accept-Encoding');
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), raw);
    }
    assert.equal((await get(url + '.br')).status, 404);
    assert.equal(g.headers.get('content-type'), 'application/octet-stream');
    assert.match(g.headers.get('cache-control'), /immutable/);
    assert.equal((await get('/campus-maps/missing.glb')).status, 404);
    assert.equal((await get('/campus-maps/%2E%2E%2Fbase.cjs')).status, 404);
    assert.equal(
      (await get('/campus-maps/manifest.json', { method: 'POST' })).status,
      405,
    );
    assert.equal(
      (await get('/campus-maps/manifest.json', { method: 'HEAD' })).status,
      200,
    );
    assert.equal((await get('/campus-maps/sample/manifest.json')).status, 200);
    assert.equal(
      (await get('/campus-maps/' + manifest.layers.day[0].file)).headers.get(
        'content-type',
      ),
      'image/webp',
    );
    assert.equal(
      (await get('/probe.wasm')).headers.get('content-type'),
      'application/wasm',
    );
    assert.equal((await get('/')).headers.get('x-robots-tag'), null);
    const conf = fs.readFileSync(
      p.join(__dirname, '../../nginx/demo-locations.conf'),
      'utf8',
    );
    for (const s of [
      'charset utf-8;',
      'application/wasm wasm',
      'application/octet-stream ci bin',
      'brotli_static on',
      'gzip_static on',
      'immutable',
      'no-cache',
      'frame-ancestors',
      'limit_except GET',
      'X-Robots-Tag',
      'location ~* \\.(php',
    ])
      assert(conf.includes(s));
    assert(!conf.includes('return 503'));
    assert(!conf.includes('limit_rate '));
    assert(!conf.includes('limit_conn '));
    console.log('mount, headers, ranges, deny, Nginx static OK');
  } finally {
    server.close();
    fs.unlinkSync(p.join(fixture, 'index.html'));
    fs.unlinkSync(p.join(fixture, 'probe.wasm'));
    fs.rmdirSync(fixture);
  }
}
check();
