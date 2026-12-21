import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {readFileSync,existsSync} from 'node:fs';
import {fields} from '../rules.mjs';
import {shape} from './rock.mjs';
import {shape as previous} from '../tail/geology.mjs';
import {hash,bed} from '../benchmark.mjs';
import {evaluate} from '../tail/measure.mjs';
const dir=resolve(process.argv[2]),read=file=>JSON.parse(readFileSync(join(dir,file+'.json')));
const plan=read('plan'),lock=read('lock');
const old=read('../basin-006/plan');
assert.equal(new Set(plan.fresh).size,64);
const reserve=read('../../reserved').commitments;
for(const seed of plan.fresh){
 assert.ok(![...old.train,...old.regression,...old.validation,...plan.train].includes(seed));
 assert.ok(!reserve.includes(hash('Basin sealed '+seed)));
}
let n=0;
for(const group of ['tail','fresh','hold','check']){
 const rows=read(group+'/metrics'),index=new Set();
 for(const row of rows){
  const {seed,d}=row;
  assert.ok(!index.has(seed+'/'+d));index.add(seed+'/'+d);
  const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
  assert.equal(hash(b.net.water),row.water);assert.deepEqual(b.net.springs,row.springs);
  const recipe=plan.control[d].recipe;
  for(const v of ['control','winner']){
   const h=v==='control'?previous(f,recipe):shape(f,{parent:recipe,design:lock[d]});
   assert.equal(hash(h),row[v].hash);
   assert.equal(hash(h),hash(readFileSync(join(dir,group,d,seed+'-'+v+'.f32'))));
   const metrics=evaluate(h,{...f,weight:Uint8Array.from(f.mask,k=>1-k)},recipe.brief);
   assert.deepEqual(metrics.hard,[]);
   for(const [key,value] of Object.entries(metrics))assert.deepEqual(value,row[v][key]);
   n++;
  }
 }
 for(const d of ['high','moderate']){
  const expected=({tail:plan.weak[d],fresh:plan.fresh,hold:read('fresh/weak')[d],check:[2805221339,1259]})[group];
  assert.deepEqual(rows.filter(x=>x.d===d).map(x=>x.seed),expected);
 }
}
if(existsSync(join(dir,'hashes.json'))){
 const digests=read('hashes');
 assert.equal(hash(JSON.stringify(digests)),read('decision').digest);
 for(const [p,sum] of Object.entries(digests))assert.equal(hash(readFileSync(join(dir,p))),sum,p);
}
console.log(n,'grids reproduced with structural metrics and initial hydrology checks');
