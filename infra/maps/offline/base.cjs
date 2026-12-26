const fs = require('fs'),
  p = require('path'),
  zlib = require('zlib'),
  assert = require('node:assert/strict');
const repo = process.env.SITE || p.resolve(__dirname, '../../../'),
  web = p.join(repo, 'apps/web'),
  sharp = require(require.resolve('sharp', { paths: [web] }));
const root =
    process.env.SOURCE ||
    p.resolve(__dirname, '../backups/campus-maps-047-cold-backup'),
  MAP = p.join(root, '3d/maps/campus'),
  flat = p.join(root, '2d/tiles/minecraft_overworld/3');
const source = fs.readFileSync(p.join(web, 'scripts/campus-model.mjs'), 'utf8');
const ring = JSON.parse(source.match(/const RING = (.*);/)[1]);
const textures = JSON.parse(
  zlib.gunzipSync(fs.readFileSync(p.join(MAP, 'textures.json.gz'))),
);
const files = fs
  .readdirSync(p.join(MAP, 'tiles/0'), { recursive: true })
  .filter((x) => x.endsWith('.prbm.gz'))
  .sort()
  .map((n) => {
    let [, x, z] = n.replace(/[\\/]/g, '').match(/^x(-?\d+)z(-?\d+)/);
    return { x: 32 * x + 2, z: 32 * z + 2, file: p.join(MAP, 'tiles/0', n) };
  });
module.exports = {
  fs,
  p,
  sharp,
  repo,
  web,
  root,
  MAP,
  flat,
  source,
  ring,
  textures,
  files,
  assert,
  readTile,
};
const ARRAYS = {
  1: Float32Array,
  3: Int8Array,
  4: Int16Array,
  6: Int32Array,
  7: Uint8Array,
  8: Uint16Array,
  10: Uint32Array,
};
/** BlueMap 的 PRBM：未索引的三角面，后面跟着按材质分段的表 */
function readTile(file) {
  const buf = zlib.gunzipSync(fs.readFileSync(file));
  if ((buf[1] >> 7) & 1 || (buf[1] >> 5) & 1)
    throw new Error(`不认识的网格格式：${file}`);
  const count = buf[2] | (buf[3] << 8) | (buf[4] << 16);
  const attributes = {};
  let p = 8;
  for (let i = 0; i < (buf[1] & 31); i++) {
    const end = buf.indexOf(0, p),
      name = buf.toString('latin1', p, end),
      flags = buf[end + 1];
    p = Math.ceil((end + 2) / 4) * 4;
    const Type = ARRAYS[flags & 15],
      size = count * (((flags >> 4) & 3) + 1) * Type.BYTES_PER_ELEMENT;
    attributes[name] = new Type(
      buf.buffer.slice(buf.byteOffset + p, buf.byteOffset + p + size),
    );
    p += size;
  }
  p = Math.ceil(p / 4) * 4;
  const groups = [];
  for (
    let material = buf.readInt32LE(p);
    material !== -1;
    material = buf.readInt32LE(p)
  ) {
    groups.push({
      material,
      start: buf.readInt32LE(p + 4),
      count: buf.readInt32LE(p + 8),
    });
    p += 12;
  }
  return { ...attributes, groups };
}
