'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {once} = require('node:events');
const {gzipSync} = require('node:zlib');
const {createPreview, rangeOf} = require('../demo/preview.cjs');

async function run() {
  const temp = fs.mkdtempSync(join(tmpdir(), 'wzbc-preview-'));
  let server;
  try {
    const root = join(temp, 'www');
    fs.mkdirSync(root);
    fs.writeFileSync(join(root, 'index.html'), 'home');
    fs.writeFileSync(join(root, '404.html'), 'missing');
    fs.writeFileSync(join(root, 'invite-result.html'), 'receipt');
    fs.writeFileSync(join(root, 'invite.html'), 'invite');
    fs.writeFileSync(join(root, 'clip.mp4'), '0123456789');
    fs.writeFileSync(join(root, 'empty.mp4'), '');
    fs.writeFileSync(join(root, 'sitemap.xml'), '<urlset/>');
    fs.writeFileSync(join(root, 'api-docs.md'), '# API');
    fs.writeFileSync(join(root, 'llms.txt'), '# WZBC MC');
    for (const dir of ['.well-known', '.git', 'nested', 'nested/.well-known']) fs.mkdirSync(join(root, dir));
    fs.writeFileSync(join(root, '.well-known/api-catalog'), '{"linkset":[]}');
    for (const file of ['.well-known/.env', '.well-known/key.pem', '.well-knownx', '.git/config', 'nested/.well-known/a.txt']) fs.writeFileSync(join(root, file), 'secret');
    fs.writeFileSync(join(root, 'tile.json.gz'), gzipSync('[]'));
    fs.writeFileSync(join(temp, 'outside.txt'), 'external');
    fs.writeFileSync(join(temp, 'zip.gz'), gzipSync('external'));
    fs.symlinkSync(temp, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    server = createPreview(root);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = (file, opts) => fetch('http://127.0.0.1:' + server.address().port + '/' + file,
      {signal: AbortSignal.timeout(3000), ...opts});
    for (const [range, text, spec] of [['0-1','01','0-1'], ['7-','789','7-9'], ['-3','789','7-9'],
      ['9-20','9','9-9'], ['-100','0123456789','0-9']]) {
      const res = await request('clip.mp4', {headers: {range: 'bytes=' + range}});
      assert.equal(res.status, 206);
      assert.equal(res.headers.get('content-type'), 'video/mp4');
      assert.equal(res.headers.get('content-range'), 'bytes ' + spec + '/10');
      assert.equal(Number(res.headers.get('content-length')), text.length);
      assert.equal(await res.text(), text);
    }
    for (const range of ['-0','-','-1-2','9-8','10-','9007199254740992-','0-9007199254740992']) {
      const res = await request('clip.mp4', {headers: {range: 'bytes=' + range}});
      assert.equal(res.status, 416);
      assert.equal(res.headers.get('content-range'), 'bytes */10');
    }
    assert.equal(rangeOf('bytes=0-1', 0), false);
    const head = await request('clip.mp4', {method:'HEAD'});
    assert.equal(head.headers.get('content-length'), '10');
    assert.equal(await head.text(), '');
    for (const headers of [{range:'bytes=1-2,5-6'}, {range:'bytes=1-2','if-range':'invalid'}]) {
      assert.equal(await (await request('clip.mp4',{headers})).text(), '0123456789');
    }
    for (const file of ['escape/outside.txt','escape/zip','%2e%2e%2foutside.txt','%5coutside.txt','%00',
      'playerheads/x.png','index.php','nested/players.json.gz','.hidden','%ZZ',
      '.well-known','.well-known/','.well-known/.env','.well-known/key.pem','.well-known/../.git/config','.well-knownx','.git/config','nested/.well-known/a.txt','.well-known/missing']) {
      assert.equal((await request(file)).status, 404);
    }
    // Machine-readable files carry the types clients look for; only the root .well-known/ is public.
    for (const [file, type] of [['sitemap.xml','application/xml; charset=utf-8'],['api-docs.md','text/markdown; charset=utf-8'],
      ['llms.txt','text/plain; charset=utf-8'],['.well-known/api-catalog','application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"']]) {
      const res = await request(file);
      assert.equal(res.status, 200, file);
      assert.equal(res.headers.get('content-type'), type, file);
    }
    // The private link maps to one file, exactly. No cache, no referrer, no index, no wildcard fallback.
    for (const file of ['invite-result','invite-result.html','invite-result?from=qq']) for (const method of ['GET','HEAD']) {
      const res = await request(file, {method});
      assert.equal(res.status, 200, file);
      assert.equal(res.redirected, false);
      assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(await res.text(), method === 'GET' ? 'receipt' : '');
    }
    for (const file of ['invite-result/','invite-result/x','invite-results','Invite-Result','invite','a/invite-result']) {
      assert.equal((await request(file)).status, 404, file);
    }
    assert.equal((await request('invite-result',{method:'POST'})).status, 405);
    const invite = await request('invite.html');
    assert.equal(invite.headers.get('cache-control'), 'no-cache');
    assert.equal(invite.headers.get('referrer-policy'), null);
    assert.equal((await request('api/v1/weather')).status, 503);
    assert.equal((await request('api/v1/invite-codes/claim',{method:'POST'})).status, 405);
    assert.equal((await request('campus-maps/2d/tiles/base/1/2_3.png')).status, 404);
    assert.equal(await (await request('tile.json')).text(), '[]');
    fs.writeFileSync(join(root, 'large.mp4'), '');
    fs.truncateSync(join(root, 'large.mp4'), 16 * 1024 * 1024);
    const large = await request('large.mp4');
    await large.body.cancel();
    assert.equal(await (await request('')).text(), 'home');
    console.log('preview range, HEAD, content types, .well-known, private link mapping, containment, gzip, tiles and abort passed');
  } finally {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    fs.rmSync(temp, {recursive:true, force:true, maxRetries:5});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
