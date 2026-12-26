const { fs, p, assert, sharp } = require('./base.cjs');
const root = p.resolve(process.argv[2] || 'dist-campus-map');
const { arrays, materials } = JSON.parse(
  fs.readFileSync(p.join(root, 'materials.json')),
);
(async () => {
  let tested = 0;
  for (let m of materials.filter((m) => m.name.includes('leaves'))) {
    let base;
    for (let l of arrays[m.array].levels) {
      let n = l.width * l.height,
        start = m.frames[0].layer * n * 4;
      const buf = (
        await sharp(p.join(root, l.file)).ensureAlpha().raw().toBuffer()
      ).subarray(start, start + n * 4);
      let visible = 0;
      for (let i = 0; i < n; i++) {
        if (buf[i * 4 + 3] >= 128) visible++;
        if (buf[i * 4 + 3] === 0)
          assert(buf[i * 4] + buf[i * 4 + 1] + buf[i * 4 + 2] > 0, m.name);
      }
      base ??= visible / n;
      if (base > 0 && base < 1 && n > 1) {
        assert(visible > 0 && visible < n, m.name);
        assert(Math.abs(visible / n - base) <= 1 / n);
      }
      tested++;
    }
  }
  assert(tested >= 35);
  console.log('leaf mip checks', tested);
})();
