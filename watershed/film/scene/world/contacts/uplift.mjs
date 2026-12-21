import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const root=process.argv[2],metrics=JSON.parse(readFileSync(join(root,'tail/metrics.json')));
const result=metrics.map(({d,seed})=>{
 const load=k=>new Float32Array(Uint8Array.from(readFileSync(join(root,'tail',d,seed+'-'+k+'.f32'))).buffer);
 const a=load('control'),b=load('winner');
 const rise=b.map((v,i)=>v-a[i]);
 const wet=rise.filter(x=>x>3);
 return {d,seed,above3:wet.length,max:Math.max(...rise),volumeAbove3:wet.reduce((s,v)=>s+v,0),
   unchangedBelow15:b.every((v,i)=>a[i]>15||v===a[i])};
});
writeFileSync(join(root,'tail/uplift.json'),JSON.stringify(result,null,2));
console.log(result.length,result.every(v=>v.unchangedBelow15));
