const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib');const crop=require('./crop-squaremap.cjs'),{encode,decode}=require('./png-rgba.cjs');
test('shared 2D coarse tile erases side pixels and markers, preserves primary pixels, replaces stale gzip',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wzbc-2d046-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const src=path.join(root,'src'),dst=path.join(root,'dst'),main=path.join(root,'main');
 function put(p,b){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b);}
 put(path.join(src,'tiles/minecraft_overworld/settings.json'),JSON.stringify({zoom:{max:3}}));put(path.join(src,'tiles/settings.json'),JSON.stringify({worlds:[{name:'minecraft_overworld'},{name:'minecraft_the_nether'}]}));
 const markers=JSON.stringify([{markers:[{point:{x:-160,z:240}},{point:{x:-1000,z:3360}}]}]);put(path.join(src,'tiles/minecraft_overworld/markers.json'),markers);put(path.join(src,'tiles/minecraft_overworld/markers.json.gz'),zlib.gzipSync(markers));
 const raw=Buffer.alloc(512*512*4,255),png=encode(raw);put(path.join(src,'tiles/minecraft_overworld/0/-1_0.png'),png);put(path.join(main,'maps/campus/tiles/0/x-5/z7.prbm.gz'),'tile');
 const r=crop(src,dst,main),pixels=decode(fs.readFileSync(path.join(dst,'tiles/minecraft_overworld/0/-1_0.png'))),at=(x,z)=>pixels.subarray((Math.floor(z/8)*512+Math.floor((x+4096)/8))*4,(Math.floor(z/8)*512+Math.floor((x+4096)/8))*4+4);
 assert.deepEqual(at(-160,240),Buffer.from([255,255,255,255]));assert.deepEqual(at(-1000,3360),Buffer.alloc(4));assert.equal(r.removedMarkers,1);assert.deepEqual(zlib.gunzipSync(fs.readFileSync(path.join(dst,'tiles/minecraft_overworld/markers.json.gz'))),fs.readFileSync(path.join(dst,'tiles/minecraft_overworld/markers.json')));assert.deepEqual(fs.readFileSync(path.join(src,'tiles/minecraft_overworld/0/-1_0.png')),png);
});
