const { fs, path, repo } = require('./common.cjs');
const { spawnSync } = require('node:child_process');
// Deployment mode is opt-in: a bare `npm run build` keeps the original Demo 01 behaviour.
// Set PUBLIC_DEPLOYMENT_MODE=integrated for the production copy variants (map entries then
// stay on this site, and the API switches below become effective).
// PUBLIC_STATUS_API_ENABLED / PUBLIC_INVITE_API_ENABLED are only honoured in integrated mode
// (see apps/web/src/lib/demo.ts), so a demo build can never point at a live backend.
// Off-campus applications have two switches of their own, independent of the roster claim:
//   PUBLIC_INVITE_RECEIPT_ENABLED      private-link lookups (/invite-result), opened first and closed last
//   PUBLIC_INVITE_APPLICATION_ENABLED  the application form, needs the lookup switch
const SWITCHES = [
  'PUBLIC_STATUS_API_ENABLED',
  'PUBLIC_INVITE_API_ENABLED',
  'PUBLIC_INVITE_RECEIPT_ENABLED',
  'PUBLIC_INVITE_APPLICATION_ENABLED',
];
/** The PUBLIC_* values a build really uses. Anything but an explicit 'true' is off. */
function settings(source = process.env, withMaps = false) {
  const mode =
    source.PUBLIC_DEPLOYMENT_MODE === 'integrated' ? 'integrated' : 'demo';
  const env = {
    PUBLIC_DEPLOYMENT_MODE: mode,
    PUBLIC_DEMO_MAPS: withMaps ? 'true' : 'false',
  };
  for (const name of SWITCHES)
    env[name] = source[name] === 'true' ? 'true' : 'false';
  if (
    mode === 'integrated' &&
    env.PUBLIC_INVITE_APPLICATION_ENABLED === 'true' &&
    env.PUBLIC_INVITE_RECEIPT_ENABLED !== 'true'
  )
    throw Error(
      'PUBLIC_INVITE_APPLICATION_ENABLED needs PUBLIC_INVITE_RECEIPT_ENABLED: applicants could not open their private links',
    );
  return env;
}
function build(withMaps = false, output) {
  if (Number(process.versions.node.split('.')[0]) !== 24)
    throw Error('Use Node 24 LTS');
  const env = { ...process.env, ...settings(process.env, withMaps) };
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/astro/bin/astro.mjs',
      'build',
      ...(output ? ['--outDir', output] : []),
    ],
    { cwd: path.join(repo, 'apps/web'), stdio: 'inherit', env },
  );
  if (result.status !== 0) throw Error('Astro build failed');
  const root = output || path.join(repo, 'apps/web/dist');
  // Only known generated output is removed; original materials remain untouched.
  fs.rmSync(path.join(root, 'assets/fonts/official'), {
    recursive: true,
    force: true,
  });
  fs.rmSync(path.join(root, 'assets/campus-manifest.json'), { force: true });
  const license =
    'Demo 01 third-party notices\n\nPixelify Sans\n' +
    fs.readFileSync(
      path.join(
        repo,
        'apps/web/public/assets/fonts/pixelify/OFL-PixelifySans.txt',
      ),
      'utf8',
    ) +
    '\n\nNoto Sans SC / Noto Serif SC (subset)\n' +
    fs.readFileSync(
      path.join(repo, 'apps/web/public/assets/fonts/noto/OFL-Noto.txt'),
      'utf8',
    ) +
    '\n\nHyalite 0.5.0\n' +
    fs.readFileSync(
      path.join(repo, 'apps/web/src/vendor/hyalite/LICENSE'),
      'utf8',
    );
  const three = fs.readFileSync(
    path.join(repo, 'apps/web/node_modules/three/LICENSE'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'THIRD_PARTY_NOTICES.txt'),
    license + '\n\nThree.js\n' + three,
  );
  for (const page of [
    'index',
    'campus',
    'servers',
    'launcher',
    'join',
    'skin',
    'maps',
    'invite',
    'invite-result',
    'school',
    'faq',
    '404',
  ])
    if (!fs.existsSync(path.join(root, page + '.html')))
      throw Error('Missing page: ' + page);
  console.log(
    `deployment mode: ${env.PUBLIC_DEPLOYMENT_MODE} | maps: ${withMaps} | statusApi: ${env.PUBLIC_STATUS_API_ENABLED} | inviteApi: ${env.PUBLIC_INVITE_API_ENABLED} | inviteReceipt: ${env.PUBLIC_INVITE_RECEIPT_ENABLED} | inviteApplication: ${env.PUBLIC_INVITE_APPLICATION_ENABLED}`,
  );
  return root;
}
module.exports = build;
module.exports.settings = settings;
if (require.main === module) build(false);
