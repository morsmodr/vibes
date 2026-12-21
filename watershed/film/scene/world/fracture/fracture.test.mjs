import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape as prior} from '../tail/geology.mjs';
import {shape} from './rock.mjs';
const history=JSON.parse(readFileSync(new URL('../tail/basin-006.json',import.meta.url)));
const b=bed(1259),f=fields(b.natural,b.h,256,b.key,b.net);
const design={scale:11,cut:.88,wash:1.05,breakup:.44,facet:.2,bench:1.12};
for(const d of ['high','moderate']){
 const parent=history.run.configs[d].recipe;
 const run=patch=>shape(f,{parent,design:{...design,...patch}});
 test('Basin 007 • '+d+' reproducibility and mask',()=>{
  const h=hash(b.h),net=hash(b.net.water),a=run({}),again=run({});
  assert.equal(hash(a),hash(again));
  assert.equal(hash(b.h),h);
  assert.equal(hash(b.net.water),net);
  const old=prior(f,parent);
  assert.equal(hash(old),hash(run({cut:0,breakup:0,facet:0,bench:0,wash:0})));
  assert.ok(a.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=60&&(!f.mask[i]||v===b.h[i])));
  assert.notEqual(hash(a),hash(old));
 });
 test('Basin 007 • '+d+' isolated dry-floor rule',()=>{
  const off=run({wash:0}),full=run({});
  assert.ok(full.some((v,i)=>Math.abs(v-off[i])>.05));
  assert.ok(full.every((v,i)=>v===off[i]||(!f.mask[i]&&b.h[i]<13&&Math.abs(v-off[i])<.631)));
 });
 test('Basin 007 • '+d+' invalid inputs',()=>{
  for(const patch of [{cut:-1},{scale:0},{breakup:NaN},{wash:2},{facet:Infinity},{bench:1.6}])
   assert.throws(()=>run(patch),/Invalid/);
 });
}
