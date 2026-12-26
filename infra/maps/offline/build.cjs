// Run from a fresh work directory outside inputs. Never replace an active package.
const { fs, p, assert, root, repo } = require('./base.cjs');
const { hash } = require('./ci.cjs');
const { execFileSync } = require('node:child_process');
if (!process.env.SOURCE) throw Error('Set SOURCE to the read-only 047 backup');
const work = fs.realpathSync(process.cwd());
for (const t of [root, repo]) {
  const rel = p.relative(fs.realpathSync(t), work);
  assert(
    p.isAbsolute(rel) || rel.startsWith('..' + p.sep),
    'Use a separate build directory',
  );
}
const sums = fs.readFileSync(p.join(root, 'SHA256SUMS'));
assert.equal(
  hash(sums),
  'f243a175097df392ec39cb4a693e155510bcf97f6e45723267336235084c24c9',
);
for (const line of sums.toString().trimEnd().split(/\r?\n/))
  assert.equal(
    hash(fs.readFileSync(p.join(root, line.slice(66)))),
    line.slice(0, 64),
  );
function run(file, ...args) {
  execFileSync(process.execPath, [p.join(__dirname, file + '.cjs'), ...args], {
    stdio: 'inherit',
  });
}
const dirs = [];
for (let i = 1; i <= (process.argv.includes('--double') ? 2 : 1); i++) {
  const src = p.join(work, 'raw-' + i),
    dst = p.join(work, i === 1 ? 'dist-campus-map' : 'comparison');
  assert(
    !fs.existsSync(src) &&
      !fs.existsSync(dst) &&
      !fs.existsSync(dst + '.SHA256SUMS'),
    'Use an empty directory',
  );
  run('prepare', src);
  for (let mode of ['sample', 'full']) {
    run('extract', src, mode);
    run('ci', src, mode, mode === 'sample' ? p.join(dst, 'sample') : dst);
  }
  run('lod', src, dst);
  run('publish', src, dst);
  run('oblique', dst);
  if (i === 1) {
    run('extract', src, 'raw');
    for (let t of ['coverage', 'oblique', 'sight']) run(t + '.test', src);
    for (let t of ['exterior', 'mips', 'preview']) run(t + '.test', dst);
  }
  dirs.push(dst);
}
run('verify-artifacts', p.join(work, 'raw-1'), ...dirs);
