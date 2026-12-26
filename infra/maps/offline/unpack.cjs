const { columns } = require('./ci.cjs'),
  { decode } = require('./instances.cjs'),
  assert = require('node:assert/strict');
function unpack(raw) {
  let at = 32,
    groups = [];
  for (let g = 0; g < 4; g++) {
    const n = raw.readUInt32LE(g * 8),
      m = raw.readUInt32LE(g * 8 + 4);
    const inst = columns(raw.subarray(at, (at += n * 16)), 16, true),
      out = Buffer.alloc((n + m) * 112);
    for (let i = 0; i < n; i++)
      decode(
        new Uint32Array(inst.buffer, inst.byteOffset + 16 * i, 4),
        out,
        i * 112,
      );
    columns(raw.subarray(at, (at += m * 112)), 28, true).copy(out, n * 112);
    groups.push(out);
  }
  assert.equal(at, raw.length);
  return groups;
}
module.exports = { unpack };
