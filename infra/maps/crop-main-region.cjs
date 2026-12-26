/** BlueMap 5.16: keep the largest connected hires component and its unmixed LOD 1/2.
 * Copy-on-write derivative only. Original tiles/worlds are never deleted. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const key=(x,z)=>`${x},${z}`;
function parseTile(name){const m=name.match(/^maps\/campus\/tiles\/(\d+)\/x(-?\d(?:\/\d)*)\/z(-?\d(?:\/\d)*)\.(prbm(?:\.gz)?|png)$/);return m?{level:+m[1],x:Number(m[2].replaceAll('/','')),z:Number(m[3].replaceAll('/','')),path:name}:null;}
function components(tiles){const pending=new Map();for(const t of tiles){const k=key(t.x,t.z);if(pending.has(k))throw Error('Duplicate hires coordinates');pending.set(k,t);}const groups=[];while(pending.size){const first=pending.values().next().value,stack=[first],group=[];pending.delete(key(first.x,first.z));while(stack.length){const t=stack.pop();group.push(t);for(const [x,z]of [[t.x-1,t.z],[t.x+1,t.z],[t.x,t.z-1],[t.x,t.z+1]]){const k=key(x,z),n=pending.get(k);if(n){pending.delete(k);stack.push(n);}}}groups.push(group);}return groups.sort((a,b)=>b.length-a.length);}
function lodCoverage(group,level){const size=500*5**(level-1),set=new Set();for(const t of group){const x0=t.x*32-2,z0=t.z*32-2;for(let x=Math.floor(x0/size);x<=Math.floor((x0+32-1e-6)/size);x++)for(let z=Math.floor(z0/size);z<=Math.floor((z0+32-1e-6)/size);z++)set.add(key(x,z));}return set;}
function independent(input,output){const src=fs.realpathSync(input),dst=path.resolve(output);if(fs.existsSync(dst))throw Error('Output exists');let parent=path.dirname(dst);while(!fs.existsSync(parent))parent=path.dirname(parent);const actual=path.join(fs.realpathSync(parent),path.relative(parent,dst));const norm=p=>process.platform==='win32'?p.toLowerCase():p;const a=norm(actual),b=norm(src);if(a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep))throw Error('Output must be independent');return {src,dst};}
function crop(input,output){
 const {src,dst}=independent(input,output),read=p=>fs.readFileSync(path.join(src,p));
 const web=JSON.parse(read('settings.json')),map=JSON.parse(read('maps/campus/settings.json'));
 const app=read('assets/index-Pvo3QD2A.js').toString();if(!app.includes('loadPlayerData(e){return Promise.resolve({players:[]});')||!app.includes('initPlayerMarkerManager(){return;')||!app.includes('this.markerFileManager.setAutoUpdateInterval(0)'))throw Error('Input is not the reviewed static-only derivative');
 if(web.version!=='5.16'||web.mapDataRoot!=='maps'||!web.maps.includes('campus'))throw Error('Unreviewed map version/layout');
 if(JSON.stringify(map.hires)!=='{"tileSize":[32,32],"scale":[1,1],"translate":[2,2]}'||map.lowres.tileSize[0]!==500||map.lowres.tileSize[1]!==500||map.lowres.lodFactor!==5||![2,3].includes(map.lowres.lodCount))throw Error('Unreviewed tile geometry');
 const files=[];function walk(dir,rel=''){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.isSymbolicLink())throw Error('Symlink/junction rejected');const name=path.posix.join(rel,e.name),file=path.join(dir,e.name);if(e.isDirectory())walk(file,name);else if(e.isFile())files.push({path:name,bytes:fs.statSync(file).size,sha256:hash(fs.readFileSync(file))});else throw Error('Unexpected file type');}}walk(src);
 const tiles=files.filter(f=>f.path.startsWith('maps/campus/tiles/')).map(f=>{const t=parseTile(f.path);if(!t)throw Error('Unrecognized tile filename: '+f.path);return {...f,...t};});
 const groups=components(tiles.filter(t=>t.level===0));if(!groups.length||groups[1]?.length===groups[0].length)throw Error('No unique largest component');
 const main=new Set(groups[0].map(t=>key(t.x,t.z))),contains=(x,z)=>main.has(key(Math.floor((x+2)/32),Math.floor((z+2)/32)));
 if(!contains(map.startPos[0],map.startPos[1]))throw Error('Map starting point is outside largest component');
 const keepLod={1:lodCoverage(groups[0],1),2:lodCoverage(groups[0],2)};
 for(const group of groups.slice(1))for(const level of [1,2])for(const k of lodCoverage(group,level))if(keepLod[level].has(k))throw Error('Shared LOD 1/2 requires re-rendering, cannot safely crop');
 for(const level of [1,2])if(!tiles.some(t=>t.level===level&&keepLod[level].has(key(t.x,t.z))))throw Error('Required main LOD is missing');
 const excluded=[],kept=[];
 for(const f of files){const tile=parseTile(f.path);let retain=true;
  if(/(^|\/)(DIM-1|DIM1|playerheads|players\.json(?:\.gz)?)(\/|$)|(^|\/)\.|\.(map|php|phtml|phar|env|sql|log|bak|pem|key)$/i.test(f.path))retain=false;
  if(f.path.startsWith('maps/')&&!f.path.startsWith('maps/campus/'))retain=false;
  if(tile)retain=tile.level===0?main.has(key(tile.x,tile.z)):[1,2].includes(tile.level)&&keepLod[tile.level].has(key(tile.x,tile.z));
  (retain?kept:excluded).push(f);
 }
 fs.mkdirSync(dst,{recursive:true});for(const f of kept){const to=path.join(dst,f.path);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(src,f.path),to,fs.constants.COPYFILE_EXCL);}
 function json(name,value){const raw=Buffer.from(JSON.stringify(value)+'\n');fs.writeFileSync(path.join(dst,name),raw);fs.writeFileSync(path.join(dst,name+'.gz'),zlib.gzipSync(raw,{level:9}));}
 web.maps=['campus'];map.lowres.lodCount=2;json('settings.json',web);json('maps/campus/settings.json',map);
 const removedMarkers=[];const markersPath='maps/campus/live/markers.json';
 if(fs.existsSync(path.join(dst,markersPath))){const sets=JSON.parse(read(markersPath));for(const set of Object.values(sets))for(const [id,m]of Object.entries(set.markers||{})){if(!m.position||!Number.isFinite(m.position.x)||!Number.isFinite(m.position.z))throw Error('Marker requires manual geographic review: '+id);if(!contains(m.position.x,m.position.z)){delete set.markers[id];removedMarkers.push(id);}}json(markersPath,sets);}
 const unchanged=files.every(f=>hash(fs.readFileSync(path.join(src,f.path)))===f.sha256);if(!unchanged)throw Error('Source changed during crop');
 const counts=g=>({tiles:g.length,bytes:g.reduce((n,t)=>n+t.bytes,0),minX:Math.min(...g.map(t=>t.x)),maxX:Math.max(...g.map(t=>t.x)),minZ:Math.min(...g.map(t=>t.z)),maxZ:Math.max(...g.map(t=>t.z))});
 return {profile:'046-main-only-balanced',mode:'static-only',livePlayers:false,productionPublished:false,reRendered:false,sourceUnchanged:unchanged,main:counts(groups[0]),removedComponents:groups.slice(1).map(counts),removedMarkers,lodCount:2,keptFiles:kept.length,excludedFiles:excluded.length,excludedBytes:excluded.reduce((n,f)=>n+f.bytes,0),sourceFiles:files,excluded};
}
module.exports={crop,parseTile,components,lodCoverage,independent};
if(require.main===module){const [input,output,report]=process.argv.slice(2);if(!input||!output||!report||fs.existsSync(report))throw Error('Usage: node crop-main-region.cjs SOURCE_3D NEW_3D NEW_REPORT');independent(input,report);const result=crop(input,output);fs.mkdirSync(path.dirname(path.resolve(report)),{recursive:true});fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({...result,sourceFiles:undefined,excluded:undefined},null,2));}
