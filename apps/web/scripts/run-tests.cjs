'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
// Windows drive-letter case differences can load two ESM copies of Vitest's runner.
// Canonicalize the entry and cwd; preserve every test, assertion and isolation default.
const cwd = fs.realpathSync.native(path.resolve(__dirname, '..'));
const entry = fs.realpathSync.native(path.join(cwd, 'node_modules/vitest/vitest.mjs'));
const result = spawnSync(process.execPath, [entry, 'run', ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
  env: process.env
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
