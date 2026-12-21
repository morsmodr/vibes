// Project known landmarks from the verified two plans into the live cameras.
// Coordinates are surveyed world points. The central pair on the rivers
// describes two separate waterways with different meanders.
import {PerspectiveCamera,Vector3} from 'three/webgpu';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {pose,edit}=Function(readFileSync(new URL('./cut.js',import.meta.url),'utf8')+';return {pose,edit}')();
function project(i,t,tall,xyz){
  const p=pose(i,t,tall);
  const cam=new PerspectiveCamera(p[6],tall?9/16:16/9,.25,2000);
  cam.position.fromArray(p);cam.lookAt(...p.slice(3,6));cam.updateMatrixWorld();
  const q=new Vector3(...xyz).project(cam);return [(q.x+1)/2,(1-q.y)/2];
}
const counts=Array(10).fill(0);
for(let f=0;f<1080;f++)counts[edit(f).i]++;
assert.deepEqual(counts,[114,126,60,135,105,120,105,135,81,99]);
console.log('Frames per shot',counts);
for(const tall of [false,true]){
 const a=project(4,18,tall,[57,4,60]),b=project(5,18,tall,[30,4,60]);
 const separation=a.map((v,i)=>Math.abs(v-b[i]));
 console.log(tall?'portrait':'landscape','river anchor distance by axis',separation);
 assert(separation[0]<.04 && separation[1]<.025);
 const rows=[];
 for(let f=660;f<981;f++){
   const [x,y]=project(edit(f).i,f/30,tall,[-57.5,2.99,107.5]);
   assert(x>.1&&x<.9&&y>.1&&y<.55);
   rows.push(y);
 }
 console.log('Yellow field vertical range',Math.min(...rows),Math.max(...rows));
}
