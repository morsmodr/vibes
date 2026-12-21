import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=join(process.argv[2],'fresh');
const load=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,v)=>writeFileSync(join(root,p+'.json'),JSON.stringify(v,null,2));
const marks=load('marks'),key=load('key');
assert.equal(marks.length,128);
assert.equal(key.length,128);
const rows=key.map(({depth,seed,arms},i)=>({depth,seed,number:i+1,...Object.fromEntries(arms.map((k,j)=>[k,marks[i][j]]))}));
const weak={},summary={};
for(const depth of ['high','moderate']){
 const list=rows.filter(v=>v.depth===depth);
 assert.equal(new Set(list.map(v=>v.seed)).size,64);
 const by=k=>list.toSorted((x,y)=>x[k]-y[k]).slice(0,7).map(r=>r.seed);
 weak[depth]=by('winner');
 const distribution=k=>[1,2,3,4,5].map(n=>list.filter(r=>r[k]===n).length);
 summary[depth]={control:distribution('control'),winner:distribution('winner'),
  winsTiesLosses:[1,0,-1].map(s=>list.filter(r=>Math.sign(r.winner-r.control)===s).length),
  controlLow:by('control'),candidateLow:by('winner')};
}
console.log(summary);
save('weak',weak);save('review',{rows,summary});
