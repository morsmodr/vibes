import {BufferGeometry,BufferAttribute} from 'three/webgpu';
import {surface} from './detail.mjs';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=process.argv[2];
for(const [depth,seed] of [['high',1291094679],['moderate',3016536388]]){
 const folder=join(root,'tail',depth,''+seed,'winner/rim');
 const m=JSON.parse(readFileSync(join(folder,'scene.json')));
 const terrain=m.meshes.find(t=>t.kind==='terrain'),g=new BufferGeometry();
 const data=readFileSync(join(folder,'data.bin'));
 const typed=([off,len,type])=>new globalThis[type](data.buffer,data.byteOffset+off,len/globalThis[type].BYTES_PER_ELEMENT);
 for(const [attr,[width,...a]] of Object.entries(terrain.attrs))g.setAttribute(attr,new BufferAttribute(typed(a),width));
 g.setIndex(new BufferAttribute(typed(terrain.faces),1));
 const bytes=Uint8Array.from(readFileSync(join(root,'scale',''+seed,'source.bin')));
 const run=render=>surface(g,bytes,{generation:1024,simulation:256,render});
 const b=run('current'),c=run('dense');
 assert.equal(c.geometry.index.count,g.index.count*4);
 assert.ok(c.stats.changed>0&&b.stats.changed>0);
 assert.deepEqual(c.geometry.attributes.position.array.slice(0,g.attributes.position.array.length),b.geometry.attributes.position.array);
 assert.throws(()=>surface(g,bytes,{generation:1024,simulation:512,render:'dense'}),/Unsupported/);
 console.log(depth,b.stats,c.stats);
}
