// Verify an exact one-dam sample independently of the film sampler.
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [game,out,...dirs]=process.argv.slice(2);
const load=f=>import(pathToFileURL(resolve(game,f)));
const {prepare,start,advance}=await load('src/reach/season.ts');
const {resolve:challenge}=await load('src/reach/calendar.ts');
const {kernels}=await load('checks/one-dam/generate.mjs');
const {reachFrame}=await load('src/reach/frame.ts');
const {action}=await load('src/reach/plan.ts');
const hash=b=>createHash('sha256').update(b).digest('hex');
for(const dir of dirs){
 const raw=readFileSync(join(dir,'scene.json'));
 const m=JSON.parse(raw), {plan,state}=m;
 const match=challenge(plan.seed,true);
 assert.equal(m.key,match.level.seed);
 assert.deepEqual(plan,action(match,{site:plan.site,raised:plan.raised}));
 assert.equal(state.site,plan.site);
 assert.ok(Number.isInteger(state.step)&&state.step>=0&&state.step<=14400);
 const k=kernels(), {run,sim}=prepare(match,k);
 const frame=reachFrame();
 if(!state.step)k.live.pack(frame.packed);
 assert.ok(start(run,plan));
 if(state.step){
  advance(run,state.step);
  k.live.pack(frame.packed);
 }
 assert.equal(run.played,state.step);
 assert.equal(state.time,run.game.time);
 assert.equal(state.homes,run.game.homes.filter(h=>!h.loss).length);
 assert.equal(state.gate,Math.min(1,Math.max(0,(state.step-9599)/108)));
 const blob=readFileSync(join(dir,'data.bin'));
 for(const [key,arr] of Object.entries({heights:state.step?sim.terrain:run.bed,depth:sim.depth,flow:frame.current,bed:frame.bed,...(m.displayDepth?{displayDepth:frame.river}:{})})){
  const [offset,len]=m[key];
  const a=blob.subarray(offset,offset+len);
  const b=Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength);
  assert.ok(a.equals(b),key+' differs from replay at byte '+a.findIndex((v,i)=>b[i]!==v));
 }
 const receipt={plan,state,build:m.build,manifest:hash(raw),data:hash(blob),kind:'verified-reach/1'};
 writeFileSync(join(out,receipt.manifest+'.json'),JSON.stringify(receipt,null,2));
 console.log(dir,state.step,'verified',receipt.manifest);
}
