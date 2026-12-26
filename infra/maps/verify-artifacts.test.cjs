'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const {
  verifyArchive: verify,
  verify: verifyRelease,
} = require('./verify-artifacts.cjs');
function checksum(root) {
  function walk(d) {
    return fs
      .readdirSync(d, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
  }
  fs.writeFileSync(
    path.join(root, 'SHA256SUMS'),
    walk(root)
      .filter((f) => path.basename(f) !== 'SHA256SUMS')
      .map(
        (f) =>
          crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') +
          '  ' +
          path.relative(root, f).split(path.sep).join('/'),
      )
      .join('\n') + '\n',
  );
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'map047-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const items = {
    'campus-maps/2d/index.html': 'archive-only',
  };
  for (const [rel, text] of Object.entries(items)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  checksum(root);
  return root;
}
test('accepts an exact static-only inventory', (t) => {
  const r = verify(fixture(t));
  assert.equal(r.files, 1);
});
test('rejects modified bytes', (t) => {
  const r = fixture(t);
  fs.appendFileSync(path.join(r, 'campus-maps/2d/index.html'), 'changed');
  assert.throws(() => verify(r), /Checksum mismatch/);
});
test('rejects leftover old files instead of overlay-copy semantics', (t) => {
  const r = fixture(t);
  fs.writeFileSync(path.join(r, 'campus-maps/old-tile.png'), 'old');
  assert.throws(() => verify(r), /Inventory mismatch/);
});
test('rejects missing files', (t) => {
  const r = fixture(t);
  fs.unlinkSync(path.join(r, 'campus-maps/2d/index.html'));
  assert.throws(() => verify(r), /Inventory mismatch/);
});
test('rejects traversal in the checksum manifest', (t) => {
  const r = fixture(t);
  fs.appendFileSync(
    path.join(r, 'SHA256SUMS'),
    '0'.repeat(64) + '  ../outside\n',
  );
  assert.throws(() => verify(r), /Unsafe checksum path/);
});
test('rejects duplicate manifest entries', (t) => {
  const r = fixture(t),
    f = path.join(r, 'SHA256SUMS');
  fs.appendFileSync(f, fs.readFileSync(f, 'utf8').split('\n')[0] + '\n');
  assert.throws(() => verify(r), /Duplicate/);
});
test('rejects archived pages as live data', (t) =>
  assert.throws(() => verifyRelease(fixture(t)), /Inventory/));
test('rejects private resources even with matching archive hashes', (t) => {
  const r = fixture(t);
  fs.writeFileSync(path.join(r, 'private.dat'), 'x');
  checksum(r);
  assert.throws(() => verify(r), /Private/);
});
