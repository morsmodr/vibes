import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape as prior} from '../tail/geology.mjs';
import {shape,spill} from './model.mjs';
const history=JSON.parse(readFileSync(new URL('../tail/basin-006.json',import.meta.url)));
const b=bed(1259),f=fields(b.natural,b.h,256,b.key,b.net);
const design={plane:.57,cap:1,split:.35};
test('An elevated bowl discharges through the lowest edge, ignoring diagonal exits',()=>{
 const h=new Float32Array(25).fill(28);
 h[6]=12;h[7]=22;h[12]=18;h[13]=17;
 const mask=Uint8Array.from(h,(_,i)=>+(i===12||i===13));
 const out=spill(h,5,mask);
 assert.ok(out[12]>22&&out[12]<22.05&&out[13]>out[12]);
 assert.ok(out.every((v,i)=>mask[i]||v===h[i]));
 assert.deepEqual(out,spill(out,5,mask));
});
for(const d of ['high','moderate']){
 const parent=history.run.configs[d].recipe;
 const run=patch=>shape(f,{parent,design:{...design,...patch}});
 test('Basin 008 '+d+' preserves waterways and the playable valley',()=>{
  const h=hash(b.h),net=hash(b.net.water),a=run({}),old=prior(f,parent);
  assert.equal(hash(a),hash(run({})));
  assert.equal(hash(b.h),h);
  assert.equal(hash(b.net.water),net);
  assert.ok(a.every((y,i)=>Number.isFinite(y)&&y>=0&&y<=60&&
    (!f.mask[i]||y===b.h[i])&&(old[i]>15&&f.weight[i]||y===old[i])));
  for(const k of Object.keys(design)){
   assert.notEqual(hash(a),hash(run({[k]:0})));
   for(const v of [-.1,1.1,NaN])assert.throws(()=>run({[k]:v}),/Invalid/);
  }
 });
}
