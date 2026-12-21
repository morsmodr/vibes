import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {hash,bed} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape as prior} from '../scenario.mjs';
import {shape} from './geology.mjs';
const load=p=>JSON.parse(readFileSync(join(process.argv[2],p+'.json')));
const plan=load('plan'),run=load('run');
for(const [p,digest] of Object.entries(plan.hashes))assert.equal(hash(readFileSync(new URL(p,import.meta.url))),digest,p);
const seeds=[...plan.validation,...plan.regression];
assert.equal(new Set(seeds).size,128);
for(const seed of seeds){
 const row=load('seeds/'+seed);
 const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
 for(const depth of ['high','moderate']){
  assert.equal(hash(prior(f,plan.before[depth])),row[depth].a.hash,depth+' baseline '+seed);
  assert.equal(hash(shape(f,run.configs[depth].recipe)),row[depth].b.hash,depth+' candidate '+seed);
 }
 assert.equal(hash(b.net.water),row.water);
 assert.deepEqual(b.net.springs,row.springs);
}
console.log('Verified source hashes, 512 terrain grids and 128 initial water and spring fields');
