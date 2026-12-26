'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { asset } = require('./paths.cjs');
const { coordinates } = require('./offline/verify-oblique.cjs');
const { skies, tileSize, levels } = require('./offline/projection.cjs');
function files(root, dir = root) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw Error('Symlinks are not allowed');
    if (e.isDirectory()) return files(root, p);
    if (!e.isFile()) throw Error('Only regular files are allowed');
    return [path.relative(root, p).split(path.sep).join('/')];
  });
}
function verifyArchive(input) {
  const root = path.resolve(input);
  if (fs.lstatSync(root).isSymbolicLink())
    throw Error('Symlink root is not allowed');
  const actual = files(root)
    .filter((p) => p !== 'SHA256SUMS')
    .sort();
  const expected = new Map();
  for (const line of fs
    .readFileSync(path.join(root, 'SHA256SUMS'), 'utf8')
    .trimEnd()
    .split('\n')) {
    const m = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!m) throw Error('Invalid checksum line');
    const rel = m[2];
    if (
      rel.includes('\\') ||
      rel.includes('\0') ||
      rel.includes(':') ||
      path.posix.isAbsolute(rel) ||
      rel.split('/').some((s) => !s || s === '.' || s === '..') ||
      rel === 'SHA256SUMS'
    )
      throw Error('Unsafe checksum path');
    if (expected.has(rel)) throw Error('Duplicate checksum path');
    expected.set(rel, m[1]);
  }
  if (JSON.stringify(actual) !== JSON.stringify([...expected.keys()].sort()))
    throw Error(
      'Inventory mismatch: missing or extra files (possible stale tiles)',
    );
  let bytes = 0;
  for (const rel of actual) {
    if (
      /(^|\/)(?:\.git|\.env(?:\..*)?|node_modules|world|DIM-1|DIM1|playerheads)(\/|$)|players\.json(?:\.gz)?$|\.(?:mca|mcr|nbt|dat|pem|key|sql)$/i.test(
        rel,
      )
    )
      throw Error('Private/world resource is not allowed: ' + rel);
    const b = fs.readFileSync(path.join(root, rel));
    if (b.length >= 100 * 1024 * 1024)
      throw Error('File exceeds GitHub normal-file limit');
    if (
      crypto.createHash('sha256').update(b).digest('hex') !== expected.get(rel)
    )
      throw Error('Checksum mismatch: ' + rel);
    bytes += b.length;
  }

  return { files: actual.length, bytes, checksumsVerified: true };
}
// The offline builder emits sorted SHA256SUMS outside the public tree. Pin
// its digest here so CI and packagers never trust a self-signed file list.
const release = require('./release.json');
// Enumerate the two manifests, not just extensions. Reused paths in first[]
// are references into chunks[], not additional files.
function verifyInventory(root, inventory = files(root).sort()) {
  const expected = new Set();
  for (const prefix of ['', 'sample/']) {
    const add = (file) => {
      const name = prefix + file;
      if (!asset.test(name) || expected.has(name))
        throw Error('Invalid or duplicate map asset: ' + name);
      expected.add(name);
      if (/\.(ci|bin|json)$/.test(file) && file !== 'shell/campus.bin') {
        expected.add(name + '.br');
        expected.add(name + '.gz');
      }
      return path.join(root, name);
    };
    const json = (file) => JSON.parse(fs.readFileSync(add(file)));
    const m = json('manifest.json');
    if (m.build !== release.build || m.mode !== (prefix ? 'sample' : 'full'))
      throw Error('Wrong map build or mode');
    const meta = json(m.meta);
    const materials = json(m.materials);
    const spots = json(m.landmarks).items;
    for (const f of [m.routes, m.optional.lamps]) add(f);
    for (const { file } of m.chunks) add(file);
    for (const array of Object.values(materials.arrays))
      for (const { raw, file } of array.levels) {
        add(raw);
        add(file);
      }
    if (prefix) continue;
    coordinates(meta.oblique, spots);
    for (const f of [
      m.shell.file,
      m.shell.atlasFile,
      m.optional.ground.file,
      m.optional.horizon.file,
      meta.oblique.hit.file,
    ])
      add(f);
    const image = ({ file, bytes }) => {
      if (fs.statSync(add(file)).size !== bytes)
        throw Error('Invalid image size: ' + file);
    };
    image(m.layers.thumb);
    for (const t of [...m.layers.day, ...m.layers.night]) image(t);
    for (const sky of skies) {
      const { thumb, tiles } = m.layers.oblique[sky];
      const base = 'oblique/' + sky + '/';
      if (thumb.bytes > 60000 || thumb.file !== base + 'thumb.webp')
        throw Error('Invalid map thumbnail: ' + sky);
      image(thumb);
      for (const t of tiles) {
        const { level, x, y, file } = t;
        if (
          ![level, x, y].every(Number.isInteger) ||
          !levels[level] ||
          x < 0 ||
          y < 0 ||
          x * tileSize >= levels[level].size[0] ||
          y * tileSize >= levels[level].size[1] ||
          file !== base + level + '/' + x + '_' + y + '.webp'
        )
          throw Error('Invalid map tile: ' + file);
        image(t);
      }
    }
  }
  if (
    inventory.length !== expected.size ||
    inventory.some((f) => !expected.has(f))
  )
    throw Error('Map files do not match manifest');
}
function verify(input) {
  const root = path.resolve(input);
  if (fs.lstatSync(root).isSymbolicLink())
    throw Error('Symlink root is not allowed');
  const inventory = files(root).sort();
  if (inventory.length !== release.files) throw Error('Inventory mismatch');
  const digest = crypto.createHash('sha256');
  let bytes = 0;
  for (const name of inventory) {
    const base = name.replace(/\.(?:br|gz)$/, '');
    if (!asset.test(base) || (base !== name && !/\.(ci|bin|json)$/.test(base)))
      throw Error('Unexpected map file: ' + name);
    const data = fs.readFileSync(path.join(root, name));
    digest.update(
      crypto.createHash('sha256').update(data).digest('hex') +
        '  ' +
        name +
        '\n',
    );
    bytes += data.length;
  }
  if (digest.digest('hex') !== release.sha256)
    throw Error('Map checksum mismatch');
  verifyInventory(root, inventory);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'),
  );
  if (
    manifest.build !== release.build ||
    manifest.chunks.length !== release.chunks
  )
    throw Error('Map contract mismatch');
  return {
    build: manifest.build,
    files: inventory.length,
    bytes,
    checksumsVerified: true,
  };
}
module.exports = { verify, verifyArchive, verifyInventory };
if (require.main === module) {
  const [, , arg, dir] = process.argv;
  if (!arg) throw Error('Usage: verify-artifacts.cjs [--archive] ROOT');
  if (arg === '--archive') {
    const pinned = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(dir, 'SHA256SUMS')))
      .digest('hex');
    if (pinned !== release.archiveInventorySha256)
      throw Error('Archive inventory changed');
  }
  console.log(arg === '--archive' ? verifyArchive(dir) : verify(arg));
}
