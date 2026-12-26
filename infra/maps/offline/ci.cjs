const zlib = require('zlib'),
  { fs, p, assert } = require('./base.cjs');
const { split, order, decode } = require('./instances.cjs'),
  { field } = require('./sun.cjs');
const { promisify } = require('util'),
  br = promisify(zlib.brotliCompress),
  gz = promisify(zlib.gzip);
const hash = (b) =>
  require('crypto').createHash('sha256').update(b).digest('hex');
async function choose(raw) {
  const jobs = [raw];
  for (let mode = 0; mode < 2; mode++) {
    const dest = Buffer.from(raw);
    let off = 32;
    for (let g = 0; g < 4; g++) {
      const count = raw.readUInt32LE(g * 8),
        end = off + count * 16;
      if (count > 4) {
        const b = columns(raw.subarray(off, end), 16, true),
          view = new Uint32Array(b.buffer, b.byteOffset, count * 4),
          ids = Array.from({ length: count }, (_, i) => i * 4);
        ids.sort(
          (a, b) =>
            ((view[a + 1] >>> 20) & 7) - ((view[b + 1] >>> 20) & 7) ||
            (view[a + 2] & 511) - (view[b + 2] & 511) ||
            (mode ? (view[a] & 2097151) - (view[b] & 2097151) : 0) ||
            view[a] - view[b],
        );
        for (let j = 0; j < count; j++)
          for (let i = 0; i < 16; i++)
            dest[off + i * count + j] = b[ids[j] * 4 + i];
      }
      off = end + raw.readUInt32LE(g * 8 + 4) * 112;
    }
    jobs.push(dest);
  }
  const sizes = await Promise.all(
    jobs.map((a) =>
      br(a, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10 } }).then(
        (v) => v.length,
      ),
    ),
  );
  return jobs[sizes.indexOf(Math.min(...sizes))];
}
async function emit(path, data) {
  fs.mkdirSync(p.dirname(path), { recursive: true });
  const [a, b] = await Promise.all([
    br(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10 } }),
    gz(data, { level: 9 }),
  ]);
  assert(
    zlib.brotliDecompressSync(a).equals(data) &&
      zlib.gunzipSync(b).equals(data),
  );
  fs.writeFileSync(path, data);
  fs.writeFileSync(path + '.br', a);
  fs.writeFileSync(path + '.gz', b);
  return a.length;
}
function columns(data, stride, reverse = false) {
  const out = Buffer.alloc(data.length),
    n = data.length / stride;
  for (let i = 0; i < stride; i++)
    for (let j = 0; j < n; j++)
      if (reverse) out[j * stride + i] = data[i * n + j];
      else out[i * n + j] = data[j * stride + i];
  return out;
}
function solar(buf, origin, sun) {
  for (let i = 0; i < buf.length; i += 28)
    buf[i + 6] = sun(
      origin[0] + buf.readInt16LE(i) / 256,
      origin[1] + buf.readInt16LE(i + 2) / 256,
      origin[2] + buf.readInt16LE(i + 4) / 256,
    );
}
function pack(data, c, sun) {
  solar(data, c.origin, sun);
  const head = Buffer.alloc(32),
    parts = [head],
    check = Buffer.alloc(112);
  let offset = 0,
    inst = 0,
    slant = 0;
  for (let g = 0; g < 4; g++) {
    const verts = data.subarray(offset, offset + c.counts[g] * 112);
    offset += verts.length;
    const { recs, rest } = split({ verts });
    order(recs);
    const b = Buffer.alloc(recs.length * 16),
      v = Buffer.alloc(rest.length * 112);
    for (let i = 0; i < recs.length; i++) {
      const w = recs[i],
        q = w[5] * 28;
      for (let t = 0; t < 4; t++) b.writeUInt32LE(w[t], i * 16 + t * 4);
      decode(w, check);
      if (verts.compare(check, 0, 112, q, q + 112))
        throw Error(
          JSON.stringify([
            c.file,
            g,
            i,
            w,
            [...verts.subarray(q, q + 28)],
            [...check.subarray(0, 28)],
          ]),
        );
    }
    for (let i = 0; i < rest.length; i++)
      verts.copy(v, i * 112, rest[i] * 28, rest[i] * 28 + 112);
    head.writeUInt32LE(recs.length, g * 8);
    head.writeUInt32LE(rest.length, g * 8 + 4);
    parts.push(columns(b, 16), columns(v, 28));
    inst += recs.length;
    slant += rest.length;
  }
  assert.equal(data.length, (inst + slant) * 112);
  return { raw: Buffer.concat(parts), inst, slant };
}
async function run(dir, mode, out) {
  const path = p.join(dir, mode),
    meta = JSON.parse(fs.readFileSync(p.join(path, 'source.json')));
  const sun = field(
    new Int16Array(
      Uint8Array.from(fs.readFileSync(p.join(dir, 'top.bin'))).buffer,
    ),
  );
  const chunks = [];
  for (let i = 0; i < meta.chunks.length; i += 18) {
    const res = await Promise.all(
      meta.chunks.slice(i, i + 18).map(async (c) => {
        const {
          raw: source,
          inst,
          slant,
        } = pack(fs.readFileSync(p.join(path, c.file)), c, sun);
        const raw = await choose(source);
        const file = 'chunks/z' + c.zone + '-' + hash(raw).slice(0, 20) + '.ci';
        const bytes = await emit(p.join(out, file), raw);
        return {
          file,
          origin: c.origin,
          zone: c.zone,
          min: c.min,
          max: c.max,
          bytes,
          inst,
          slant,
          decoded: raw.length - 32,
        };
      }),
    );
    chunks.push(...res);
  }
  const sum = (k) => chunks.reduce((s, c) => s + c[k], 0);
  fs.writeFileSync(p.join(path, 'chunks.json'), JSON.stringify(chunks));
  console.log(
    mode,
    chunks.length,
    sum('inst'),
    sum('slant'),
    sum('bytes'),
    sum('decoded'),
  );
}
module.exports = { pack, run, emit, columns, solar, hash };
if (require.main === module) run(...process.argv.slice(2));
