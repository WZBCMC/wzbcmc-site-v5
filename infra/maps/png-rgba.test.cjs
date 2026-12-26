const {test}=require('node:test'),assert=require('node:assert/strict'),{decode,encode}=require('./png-rgba.cjs');
const pixels=Buffer.alloc(512*512*4);for(let i=0;i<pixels.length;i++)pixels[i]=(i*7+(i>>>8))&255;
for(let f=0;f<5;f++)test(`PNG filter ${f} round-trip preserves every channel`,()=>assert.deepEqual(decode(encode(pixels,f)),pixels));
test('PNG corruption fails closed',()=>{const png=encode(pixels);png[png.length-5]^=1;assert.throws(()=>decode(png),/CRC/);});
