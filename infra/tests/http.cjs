'use strict';
// Local loopback only. Supply optional PHP CLI flags after the script name.
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

async function run() {
  const php = process.env.TEST_PHP || 'php';
  const flags = process.argv.slice(2);
  const probe = require('node:net').createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = '127.0.0.1:' + probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const root = mkdtempSync(join(tmpdir(), 'wzbc-test-'));
  const env = { ...process.env, WZBC_API_ROOT: root, WZBC_DB_ENV: join(root, 'missing'),
    WZBC_SKIN_ENV: join(root, 'missing') };
  const endpoint = 'http://' + address + '/api/v1/';
  const server = spawn(php, [...flags, '-S', address, resolve(__dirname, '../api/index.php')],
    { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostics = '';
  server.stderr.on('data', chunk => { diagnostics += chunk; });
  const closed = new Promise(resolve => server.once('close', resolve));
  server.once('error', () => { diagnostics = 'spawn failed'; });
  try {
    let response;
    for (let i = 0; i < 60 && server.exitCode === null; ++i) {
      await delay(50);
      if (!diagnostics.includes('started')) continue;
      try { response = await fetch(endpoint + 'servers', {signal: AbortSignal.timeout(1500)}); break; } catch {}
    }
    assert.ok(response && server.exitCode === null, 'PHP server unavailable');
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).items, []);
    const weather = await fetch(endpoint + 'weather?latitude=0&longitude=0&url=https://example.invalid');
    assert.equal(weather.status, 200);
    assert.match(weather.headers.get('cache-control'), /^public, max-age=([1-9]|[1-5]\d|60)$/);
    assert.equal(weather.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(weather.headers.get('set-cookie'), null);
    const fallback = await weather.json();
    assert.equal(fallback.location, '温州·瓯海');
    assert.equal(fallback.source, 'clock-fallback');
    assert.equal(fallback.observed_at, null);
    assert.equal(fallback.stale, true);
    assert.deepEqual(readdirSync(root), []);
    const cache = join(root, 'cache');
    mkdirSync(cache);
    const now = Math.floor(Date.now() / 1000);
    const midnight = Math.floor((now + 28800) / 86400) * 86400 - 28800;
    const weatherFile = join(cache, createHash('sha256').update('weather:ouhai:v1').digest('hex') + '.json');
    writeFileSync(weatherFile, JSON.stringify({expires: now + 600, data: {
      time: now, temp: 12.5, code: 61, sunrise: midnight + 21600, sunset: midnight + 64800
    }}));
    const current = await (await fetch(endpoint + 'weather')).json();
    assert.equal(current.state, 'rain');
    assert.equal(current.source, 'open-meteo');
    assert.equal(current.temperature_c, 12.5);
    assert.equal(current.stale, false);
    writeFileSync(weatherFile, '{');
    assert.equal((await (await fetch(endpoint + 'weather')).json()).source, 'clock-fallback');
    assert.equal((await fetch(endpoint + 'weather', {method: 'POST'})).status, 405);
    assert.equal((await fetch(endpoint + 'servers', {method: 'POST'})).status, 405);
    assert.equal((await fetch(endpoint + 'unknown')).status, 404);
    assert.equal((await fetch(endpoint + 'skin-stats')).status, 503);
    const statsFile = join(cache, createHash('sha256').update('skin-stats:v1').digest('hex') + '.json');
    const stats = {users: 2, players: 3, skins: 4, capes: 0, recent_players: [],
      skin_url: 'https://example.invalid', queried_at: new Date(now * 1000).toISOString().replace('.000Z', '+00:00')};
    writeFileSync(statsFile, JSON.stringify({expires: now + 30, data: stats}));
    const hot = await fetch(endpoint + 'skin-stats');
    assert.deepEqual(await hot.json(), {stats});
    assert.match(hot.headers.get('cache-control'), /^public, max-age=([1-9]|[12]\d|30)$/);
    const form = (name, type = 'application/x-www-form-urlencoded; charset=UTF-8') =>
      fetch(endpoint + 'invite-codes/claim', {method: 'POST', headers: {'Content-Type': type},
        body: new URLSearchParams({name, studentId: '00000000000'})});
    assert.equal((await form('bad\nname')).status, 400);
    assert.equal((await form('x'.repeat(31))).status, 400);
    assert.equal((await form('x', 'text/plain')).status, 400);
    const globalPath = join(cache, 'rl-global.json');
    writeFileSync(globalPath, JSON.stringify({global: Array(200).fill(now)}));
    const blocked = await form('x '.repeat(30));
    assert.equal(blocked.status, 503);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    writeFileSync(globalPath, JSON.stringify({global: []}));
    const claim = async (studentId, n, status) => {
      const res = await fetch(endpoint + 'invite-codes/claim', {
        method: 'POST', headers: {'Content-Type': 'application/json', 'User-Agent': 'fake-agent',
          'X-Forwarded-For': '192.0.2.' + n},
        body: JSON.stringify({name: 'SyntheticPerson', studentId})
      });
      assert.equal(res.status, status);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.ok((await res.json()).message);
      if (status === 503) assert.equal(res.headers.get('retry-after'), null);
      if (status === 429) assert.ok(Number(res.headers.get('retry-after')) > 0);
    };
    await claim([], 0, 400);
    for (let i = 0; i < 4; ++i) await claim('0000000000' + i, i, 503);
    await claim('00000000009', 9, 429);
    const log = readFileSync(join(root, 'logs', readdirSync(join(root, 'logs'))[0]), 'utf8');
    assert.match(log, /event=[a-f0-9]{24} outcome=THROTTLED/);
    assert.doesNotMatch(log, /SyntheticPerson|fake-agent|0000000000[0-9]|127\.0\.0\.1|192\.0\.2\./);
    for (let i = 0; i < 20 && !diagnostics.includes('tag=claim_config'); ++i) await delay(10);
    assert.match(diagnostics, /tag=claim_config event=[a-f0-9]{16}/);
    assert.doesNotMatch(diagnostics, /SyntheticPerson|fake-agent|0000000000[0-9]/);
    assert.equal(JSON.parse(readFileSync(globalPath)).global.length, 4);

    // Multiple independent workers racing for the same bucket.
    const code = 'define("CACHE_DIR", getenv("WZBC_API_ROOT") . "/cache");' +
      'require "Cache.php"; require "RateLimit.php";' +
      'echo WzbcApi\\RateLimit::hit("race", 5, 600)["ok"] ? "yes" : "no";';
    const outcomes = await Promise.allSettled(Array.from({length: 12}, async () => {
      const child = spawn(php, [...flags, '-r', code], {env, windowsHide: true, cwd: resolve(__dirname, '../api/lib')});
      let result = '';
      child.stdout.on('data', chunk => { result += chunk; });
      assert.equal((await once(child, 'close'))[0], 0);
      return result;
    }));
    const results = outcomes.map(outcome => {
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    });
    assert.equal(results.filter(x => x === 'yes').length, 5);
    assert.equal(results.filter(x => x === 'no').length, 7);
    console.log('HTTP, redaction and 12-process rate limit checks passed');
  } finally {
    server.kill();
    await closed;
    rmSync(root, {recursive: true, force: true});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
