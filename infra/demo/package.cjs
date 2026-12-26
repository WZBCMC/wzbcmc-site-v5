const {
  fs,
  path,
  repo,
  copy,
  options,
  emptyOutput,
  hashes,
  scan,
} = require('./common.cjs');
const build = require('./build.cjs');
const opt = options();
if (!opt.output) throw Error('--output is required');
// Resolve existing ancestors before creating output, including Windows junctions.
let parent = opt.output;
while (!fs.existsSync(parent)) {
  const next = path.dirname(parent);
  if (parent === next) throw Error('Output drive unavailable');
  parent = next;
}
const actual = path.resolve(fs.realpathSync(parent), path.relative(parent, opt.output));
for (const input of [repo, opt.maps].filter(Boolean)) {
  const relative = path.relative(fs.realpathSync(input), actual);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
    throw Error('Output must be outside the project and map source');
}
if (opt.maps) {
  require('../maps/verify-artifacts.cjs').verify(opt.maps);
  scan(opt.maps, { artifact: true });
}
emptyOutput(opt.output);
const webroot = path.join(opt.output, 'wwwroot');
build(Boolean(opt.maps), webroot);
if (opt.maps) {
  const dest = path.join(webroot, 'campus-maps');
  for (const mode of ['2d', '3d'])
    if (!fs.statSync(path.join(dest, mode, 'index.html')).isFile())
      throw Error('Missing Astro map page');
  // Merge with Astro directories, COPYFILE_EXCL rejects all collisions.
  copy(opt.maps, dest);
}
fs.mkdirSync(path.join(opt.output, 'nginx'));
fs.copyFileSync(
  path.join(repo, 'infra/demo/nginx-locations.conf'),
  path.join(opt.output, 'nginx/demo-locations.conf'),
);
fs.copyFileSync(
  path.join(repo, 'docs/DEPLOY_DEMO.md'),
  path.join(opt.output, 'DEPLOY_DEMO.md'),
);
fs.copyFileSync(
  path.join(repo, 'ASSET_RIGHTS.md'),
  path.join(opt.output, 'ASSET_RIGHTS.md'),
);
const safety = scan(webroot, { artifact: true });
// 清单如实反映构建模式：integrated 构建会启用同站 /api/v1 后端（见 infra/api/）。
// productionDeployed 只描述「打包这一步没有做部署」，与线上状态无关。
const flags = build.settings(process.env, Boolean(opt.maps));
const integrated = flags.PUBLIC_DEPLOYMENT_MODE === 'integrated';
const on = (name) => integrated && flags[name] === 'true';
// 各个会收个人资料的入口分别开没开，部署前照这里核对
const invite = {
  claim: on('PUBLIC_INVITE_API_ENABLED'),
  receipt: on('PUBLIC_INVITE_RECEIPT_ENABLED'),
  application: on('PUBLIC_INVITE_APPLICATION_ENABLED'),
};
const manifest = {
  name: 'WZBC Demo 01',
  version: '0.1.0',
  mode: integrated ? 'static-integrated' : 'static-demo',
  maps: Boolean(opt.maps),
  mapBuild: opt.maps ? require('../maps/release.json').build : null,
  api: integrated,
  invite,
  personalDataCollection: invite.claim || invite.application,
  generatedAt: new Date().toISOString(),
  productionDeployed: false,
  safety,
};
fs.writeFileSync(
  path.join(opt.output, 'release.json'),
  JSON.stringify(manifest, null, 2) + '\n',
);
fs.writeFileSync(
  path.join(opt.output, 'SHA256SUMS'),
  hashes(opt.output)
    .map((x) => `${x.sha256}  ${x.path}`)
    .join('\n') + '\n',
);
console.log(JSON.stringify({ output: opt.output, ...manifest }, null, 2));
