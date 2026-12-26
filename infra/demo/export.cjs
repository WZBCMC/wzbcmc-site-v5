const {fs,path,repo,copy,options,emptyOutput,hashes,scan}=require('./common.cjs');const opt=options();emptyOutput(opt.output);
const entries=['apps/web','infra/demo','infra/maps','README.md','ASSET_RIGHTS.md','package.json','docs/DEPLOY_DEMO.md','docs/GITHUB_DEMO.md','docs/BLUEMAP_046.md','docs/MAP_ARTIFACTS.md'];
const excluded=/(^|\/)(node_modules|dist|\.astro|\.git|coverage|official)(\/|$)|(^|\/)\.env(?:\.|$)|campus-manifest\.json$|\.log$/;
for(const name of entries){const from=path.join(repo,name),to=path.join(opt.output,name);if(fs.statSync(from).isDirectory()){fs.mkdirSync(to,{recursive:true});copy(from,to,p=>!excluded.test(path.relative(from,p).split(path.sep).join('/')));}else{fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}}
fs.mkdirSync(path.join(opt.output,'.github/workflows'),{recursive:true});fs.copyFileSync(path.join(repo,'infra/demo/github-ci.yml'),path.join(opt.output,'.github/workflows/demo.yml'));
fs.writeFileSync(path.join(opt.output,'.gitignore'),'**/node_modules/\n**/dist/\n**/.astro/\n**/coverage/\n**/.env\n**/.env.*\n!**/.env.example\n*.zip\n*.tar.gz\n*.pem\n*.key\n');
const safety=scan(opt.output);fs.writeFileSync(path.join(opt.output,'EXPORT_MANIFEST.json'),JSON.stringify({name:'WZBC Demo 01 source export',gitHistoryIncluded:false,legacyCodeIncluded:false,apiIncluded:false,mapAssetsIncluded:false,publicAssetRightsConfirmed:false,safety,files:hashes(opt.output)},null,2)+'\n');
console.log(JSON.stringify({output:opt.output,safety},null,2));
