/** BlueMap 5.16 static derivative. No world edits, rendering, live features, or deployment. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const profile = Object.freeze({hiresSliderDefault:192, hiresSliderMax:300, hiresSliderMin:0,
  lowresSliderDefault:900, lowresSliderMax:4000, lowresSliderMin:500,
  resolutionDefault:1, minZoomDistance:5, maxZoomDistance:6000});
function optimize(input, output) {
  const src = fs.realpathSync(input), dst = path.resolve(output);
  if (fs.existsSync(dst)) throw Error('Output already exists; use a new independent directory');
  // Resolve the existing parent too, to reject paths through symlink/junction aliases.
  let ancestor = path.dirname(dst);
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const resolvedDst = path.join(fs.realpathSync(ancestor), path.relative(ancestor, dst));
  const inside = (a,b) => a === b || a.startsWith(b + path.sep);
  if (inside(resolvedDst,src) || inside(src,resolvedDst)) throw Error('Output must be independent of input');
  const settings = JSON.parse(fs.readFileSync(path.join(src,'settings.json'),'utf8'));
  if (settings.version !== '5.16') throw Error('Unreviewed BlueMap version');
  if (JSON.stringify(settings.maps) !== '["campus"]' || settings.mapDataRoot !== 'maps') throw Error('Unexpected map layout');
  const html = fs.readFileSync(path.join(src,'index.html'),'utf8');
  const app = fs.readFileSync(path.join(src,'assets/index-Pvo3QD2A.js'),'utf8');
  if (!app.includes('loadPlayerData(e){return Promise.resolve({players:[]});') ||
      !app.includes('initPlayerMarkerManager(){return;') ||
      !app.includes('this.markerFileManager.setAutoUpdateInterval(0)')) throw Error('Input is not the reviewed static-only derivative');
  if (!html.includes('id="static-map-notice"') || html.includes('campus-performance-045.js') || html.split('</head>').length !== 2) throw Error('Unexpected HTML or already optimized');
  const originals = [], excluded = [];
  function scan(dir, rel='') {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const name = path.posix.join(rel,entry.name), file = path.join(dir,entry.name);
      if (entry.isSymbolicLink()) throw Error('Symlinks/junctions are not accepted');
      if (entry.name.startsWith('.') || /^(players\.json(?:\.gz)?|playerheads)$/i.test(entry.name) || /\.(?:map|php|phtml|phar|env|sql|log|bak|pem|key)$/i.test(entry.name)) { excluded.push(name); continue; }
      if (entry.isDirectory()) scan(file,name);
      else if (entry.isFile()) originals.push({path:name,bytes:fs.statSync(file).size,sha256:sha(fs.readFileSync(file))});
      else throw Error('Unsupported file type');
    }
  }
  scan(src); // Validate all input before creating output.
  fs.mkdirSync(dst,{recursive:true});
  for (const f of originals) {
    const to = path.join(dst,f.path); fs.mkdirSync(path.dirname(to),{recursive:true});
    fs.copyFileSync(path.join(src,f.path),to,fs.constants.COPYFILE_EXCL);
  }
  const edited = {...settings,...profile};
  fs.writeFileSync(path.join(dst,'settings.json'),JSON.stringify(edited)+'\n');
  fs.writeFileSync(path.join(dst,'index.html'),html.replace('</head>','<script src="./campus-performance-045.js"></script></head>'));
  fs.copyFileSync(path.join(__dirname,'campus-performance-045.js'),path.join(dst,'campus-performance-045.js'),fs.constants.COPYFILE_EXCL);
  // Regenerate changed gzip twins; a stale settings.json.gz would silently undo this optimization.
  const changed = new Set(['settings.json','index.html']);
  const precompressed = [];
  for (const name of [...originals.map(x=>x.path),'campus-performance-045.js']) {
    if (!/\.(?:html|js|css|json|svg)$/.test(name)) continue;
    const file = path.join(dst,name), raw = fs.readFileSync(file), gzfile = file+'.gz';
    if (fs.existsSync(gzfile) && !changed.has(name)) {
      if (!zlib.gunzipSync(fs.readFileSync(gzfile)).equals(raw)) throw Error('Stale existing gzip twin: '+name);
      continue;
    }
    if (fs.existsSync(gzfile)) fs.unlinkSync(gzfile); // Only this newly created derivative.
    const gz = zlib.gzipSync(raw,{level:9});
    if (gz.length < raw.length) { fs.writeFileSync(gzfile,gz,{flag:'wx'}); precompressed.push({path:name,rawBytes:raw.length,gzipBytes:gz.length}); }
  }
  const sourceUnchanged = originals.every(f=>sha(fs.readFileSync(path.join(src,f.path)))===f.sha256);
  if (!sourceUnchanged) throw Error('Source changed concurrently; discard candidate and investigate');
  const manifest = {profile:'045-balanced',version:settings.version,livePlayers:false,productionPublished:false,
    reRendered:false,worldCroppedInThisBuild:false,sourceUnchanged,filesCopied:originals.length,
    bytesCopied:originals.reduce((n,f)=>n+f.bytes,0),excluded,settingsBefore:settings,settingsAfter:edited,
    precompressed,sourceFiles:originals};
  // Outside webroot; no absolute machine paths or private metadata in the manifest.
  return manifest;
}
module.exports = {optimize,profile};
if (require.main === module) {
  const [input,output,manifestPath] = process.argv.slice(2);
  if (!input || !output || !manifestPath || fs.existsSync(manifestPath)) throw Error('Usage: node optimize-static.cjs SOURCE_3D NEW_3D NEW_MANIFEST');
  const manifest = optimize(input,output);
  fs.mkdirSync(path.dirname(path.resolve(manifestPath)),{recursive:true});
  fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({...manifest,sourceFiles:undefined},null,2));
}
