'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const read = file => fs.readFileSync(join(__dirname, '../..', file), 'utf8');
const spec = JSON.parse(read('apps/web/public/openapi.json'));
const docs = read('apps/web/public/api-docs.md');
function resolve(node) {
  if (!node.$ref) return node;
  assert.ok(node.$ref.startsWith('#/components/'));
  const value = node.$ref.slice(2).split('/').reduce((v, key) => v[key], spec);
  assert.ok(value);
  return value;
}
function traverse(node) {
  if (!node || typeof node !== 'object') return;
  resolve(node);
  for (const child of Object.values(node)) traverse(child);
}
function validate(schema, value) {
  const rule = resolve(schema);
  if (value === null) return assert.equal(rule.nullable, true);
  if (rule.type === 'integer') assert.ok(Number.isInteger(value));
  else if (rule.type === 'array') {
    assert.ok(Array.isArray(value));
    if (rule.maxItems) assert.ok(value.length <= rule.maxItems);
    value.forEach(item => validate(rule.items, item));
  } else assert.equal(typeof value, rule.type);
  if (rule.enum) assert.ok(rule.enum.includes(value));
  if (rule.pattern) assert.match(value, new RegExp(rule.pattern));
  if (rule.format === 'date-time') assert.ok(Number.isFinite(Date.parse(value)));
  if (rule.maxLength) assert.ok([...value].length <= rule.maxLength);
  if (rule.minimum != null) assert.ok(value >= rule.minimum);
  if (rule.maximum != null) assert.ok(value <= rule.maximum);
  for (const key of rule.required || []) {
    assert.ok(Object.hasOwn(value, key), key);
    validate(rule.properties[key], value[key]);
  }
}
traverse(spec);
const routes = ['servers','weather','skin-stats','invite-codes/claim','invite-applications','invite-applications/receipt'].map(name => '/api/v1/' + name);
assert.deepEqual(Object.keys(spec.paths).sort(), [...routes].sort());
const examples = [...docs.matchAll(/(?:\x60{3}|~~~)json\s+([\s\S]*?)\s*(?:\x60{3}|~~~)/g)].map(m => JSON.parse(m[1]));
assert.equal(examples.length, routes.length);
const php = read('infra/api/index.php');
for (const [i, path] of routes.entries()) {
  const method = i >= 3 ? 'post' : 'get';
  assert.ok(php.includes("'" + path + "'"));
  assert.ok(docs.includes(method.toUpperCase() + ' ' + path));
  const op = spec.paths[path][method];
  assert.ok(op.responses[405]);
  const response = op.responses[200].content['application/json'].schema;
  if (method === 'get') validate(response, examples[i]);
  else if (i > 3) {
    validate(op.requestBody.content['application/json'].schema, examples[i]);
    assert.equal(op.responses[429].headers['Retry-After'].required, true);
    if (i === 4) {
      validate(response, {ref:'a'.repeat(16)});
      const reason = op.requestBody.content['application/json'].schema.properties.reason;
      assert.equal(examples[i].reason, reason.example);
      assert.ok(reason.example.includes('\n'));
      for (const eol of ['\n','\r','\r\n']) validate(reason, 'one'+eol+'two');
      for (const control of ['\0','\t','\x07','\x7f','\x85','\x9f']) {
        assert.doesNotMatch('one'+control+'two', new RegExp(reason.pattern));
      }
      assert.equal(op.responses[401], undefined);
      assert.ok(op.responses[503]);
    } else {
      const [base,approved,rejected] = response.oneOf;
      validate(base, {status:'used',expiresAt:42});
      validate(approved, {status:'approved',expiresAt:42,invite_code:'b'.repeat(32),registerUrl:'https://example.test/register'});
      validate(rejected, {status:'rejected',expiresAt:42,publicReason:'no'});
    }
  }
  else {
    validate(response, {message:'ok',invite_code:'synthetic'});
    for (const type of ['application/json','application/x-www-form-urlencoded']) {
      validate(op.requestBody.content[type].schema, examples[i]);
    }
    assert.equal(op.responses[429].headers['Retry-After'].required, true);
    assert.equal(op.responses[503].headers['Retry-After'].required, false);
    assert.equal(spec.components.schemas.ClaimRequest.properties.name['x-normalized-maxLength'], 30);
  }
}
assert.equal(examples[0].items[0].source_route, 'line-1');
// The API catalog lists every public route, nothing more, and points at the same two documents.
const linkset = JSON.parse(read('apps/web/public/.well-known/api-catalog'));
assert.deepEqual(Object.keys(linkset), ['linkset']); // RFC 9264 allows no other top-level member
// The catalog also names its own profile (RFC 9727), in the document and in the Content-Type.
const self = 'https://www.wzbcmc.cn/.well-known/api-catalog', profile = 'https://www.rfc-editor.org/info/rfc9727';
assert.deepEqual(linkset.linkset.filter(link => link.anchor === self), [{anchor: self, profile: [{href: profile}]}]);
assert.ok(read('infra/nginx/demo-locations.conf').includes(`default_type 'application/linkset+json; profile="${profile}"';`));
const catalog = linkset.linkset.filter(link => link.anchor !== self);
assert.deepEqual(catalog.map(link => link.anchor).sort(), routes.map(path => 'https://www.wzbcmc.cn' + path).sort());
for (const link of catalog) {
  assert.equal(link['service-desc'][0].href, 'https://www.wzbcmc.cn/openapi.json');
  assert.equal(link['service-doc'][0].href, 'https://www.wzbcmc.cn/api-docs.md');
}
// Short addresses: exact matches only, each with and without the slash, each landing on a real page in one hop.
const moved = new Map([...read('infra/nginx/legacy-redirects.conf').replace(/^\s*#.*$/gm, '').matchAll(/^location (\S+) (\S+)\s+\{ return 301 (\S+); \}$/gm)].map(([, kind, from, to]) => { assert.equal(kind, '=', from); return [from, to]; }));
const short = {'/maps':'/maps.html','/maps/2d':'/campus-maps/2d/','/maps/3d':'/campus-maps/3d/','/campus-maps':'/maps.html'};
for (const name of ['invite','launcher','servers','campus','skin','join','school','faq']) short['/' + name] = '/' + name + '.html';
for (const [from, to] of Object.entries(short)) for (const path of [from, from + '/']) assert.equal(moved.get(path), to, path);
for (const [from, to] of moved) assert.ok(!moved.has(to), from + ' would redirect twice');
for (const path of ['/', '/index.html', '/campus-maps/2d/', '/campus-maps/3d/', '/invite-result']) assert.ok(!moved.has(path), path);
const api = read('infra/nginx/api-locations.conf');
assert.match(api, /fastcgi_hide_header X-Content-Type-Options;/);
assert.match(api, /client_max_body_size 4k;/);
assert.match(api, /rewrite \^ \/api\/index\.php break;/);
assert.equal((read('infra/nginx/demo-locations.conf').match(/add_header X-Content-Type-Options nosniff always;/g) || []).length, 1);
// Private link: one exact mapping per address, headers through server-level variables only.
for (const file of ['infra/nginx/demo-locations.conf','infra/demo/nginx-locations.conf']) {
  const conf = read(file).replace(/^\s*#.*$/gm, '');
  assert.deepEqual([...conf.matchAll(/location ([^{]*invite-result[^{]*)\{/g)].map(m => m[1].trim()), ['= /invite-result','= /invite-result.html'], file);
  for (const [path, target] of [['/invite-result','/invite-result.html'],['/invite-result.html','$uri']]) {
    const start = conf.indexOf('location = ' + path + ' {');
    const block = conf.slice(start, conf.indexOf('\n}', start));
    assert.ok(block.includes('try_files ' + target + ' =404;'), file + path);
    assert.ok(block.includes('set $campus_cache "no-store";'));
    assert.ok(block.includes('set $page_referrer "no-referrer";'));
    assert.ok(!/add_header|expires|return|rewrite/.test(block), 'add_header here would drop every inherited security header');
    if (file.startsWith('infra/nginx/')) assert.ok(block.includes('set $campus_robots "noindex, nofollow";'));
  }
  assert.equal((conf.match(/add_header Referrer-Policy /g) || []).length, 1);
  assert.match(conf, /set \$page_referrer "strict-origin-when-cross-origin";\s*add_header Referrer-Policy \$page_referrer always;/);
  assert.match(conf, /add_header Cache-Control \$campus_cache;/);
}
assert.match(read('infra/demo/nginx-locations.conf'), /add_header X-Robots-Tag "noindex, nofollow" always;/);
// Build switches: explicit opt-in, applications need lookups, the old command keeps its meaning.
const {settings} = require('../demo/build.cjs');
const flags = more => { const s = settings({PUBLIC_DEPLOYMENT_MODE:'integrated', ...more}, true); return [s.PUBLIC_INVITE_API_ENABLED, s.PUBLIC_INVITE_RECEIPT_ENABLED, s.PUBLIC_INVITE_APPLICATION_ENABLED].join(); };
assert.equal(flags({PUBLIC_INVITE_API_ENABLED:'true'}), 'true,false,false');
assert.equal(flags({PUBLIC_INVITE_RECEIPT_ENABLED:'true'}), 'false,true,false');
assert.equal(flags({PUBLIC_INVITE_RECEIPT_ENABLED:'true',PUBLIC_INVITE_APPLICATION_ENABLED:'true'}), 'false,true,true');
assert.throws(() => flags({PUBLIC_INVITE_APPLICATION_ENABLED:'true'}), /PUBLIC_INVITE_RECEIPT_ENABLED/);
assert.equal(settings({}).PUBLIC_DEPLOYMENT_MODE, 'demo');
assert.equal(settings({PUBLIC_STATUS_API_ENABLED:'true'}, true).PUBLIC_DEMO_MAPS, 'true');
assert.equal(settings({PUBLIC_STATUS_API_ENABLED:'true'}).PUBLIC_STATUS_API_ENABLED, 'true');
const seo = read('infra/seo/optimize.cjs');
assert.ok(seo.includes("'Disallow: /invite-result'"));
assert.match(seo, /'invite-result\.html': \{[^}]*indexable: false,\s*robots: 'noindex, nofollow',/);
console.log('OpenAPI references, six examples, API catalog, short addresses, headers, Nginx templates, private link and switch checks passed');
