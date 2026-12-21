// Fixed diagnostic at the actual shutter. Count small, isolated, elevated
// wet components using the worker field, before shading or grading.
import {openSync,closeSync,readSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
export function pools(folder){
 const scene=JSON.parse(readFileSync(join(folder,'scene.json')));
 const fd=openSync(join(folder,'data.bin'),'r');
 const field=k=>{
  const [offset,size,kind]=scene[k];
  assert.equal(size,4*65536);
  assert.equal(kind,'Float32Array');
  const a=new Float32Array(65536);
  assert.equal(readSync(fd,a,0,size,offset),size);
  assert.ok(a.every(Number.isFinite));
  return a;
 };
 let h,w;
 try{ h=field('heights');w=field('depth') }
 finally{closeSync(fd)}
 const wet=Uint8Array.from(w,x=>+(x>.06));
 let count=0,cells=0;
 for(let j=0;j<wet.length;j++)if(wet[j]){
  const q=[j];
  wet[j]=0;
  for(let r=0;r<q.length;r++){
   const i=q[r],x=i%256;
   for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
    const next=i+dx+256*dz;
    if(x+dx>=0&&x+dx<256&&wet[next]){wet[next]=0;q.push(next)}
   }
  }
  if(q.length<=32&&q.every(i=>h[i]>15)&&q.some(i=>w[i]>.15)){
   count++;cells+=q.length;
  }
 }
 return {count,cells};
}
