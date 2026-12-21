import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=process.argv[2];
const read=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const key=read('pilot/key'),votes=read('pilot/votes'),lock={};
assert.equal(key.length,2);
for(const [i,{depth,seed,arms}] of key.entries()){
 const tally={facet:0,bench:0,control:0};
 assert.equal(read('pilot/'+depth+'/'+seed+'/timings').sample.seed,seed);
 for(const v of votes[i].slice(0,3)){
  const order=v.split('>');
  assert.equal(order.toSorted().join(''),'ABC');
  order.forEach((k,j)=>tally[arms['ABC'.indexOf(k)]]+=2-j);
 }
 const name=tally.facet>tally.bench?'facet':'bench';
 lock[depth]=read('pilot/'+depth+'/designs')[name].recipe.design;
 console.log(depth,tally,name);
}
const path=join(root,'lock.json');
if(existsSync(path))assert.deepEqual(lock,read('lock'));
else writeFileSync(path,JSON.stringify(lock,null,2));
