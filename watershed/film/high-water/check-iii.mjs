import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {prepare,start,advance} from '../../src/reach/season.ts';
import {resolve} from '../../src/reach/calendar.ts';
import {action} from '../../src/reach/plan.ts';
import {kernels} from '../../checks/one-dam/generate.mjs';
import {forecastTime,stride} from '../../src/view/high-water/time.ts';
import {STEPS_PER_RUN_SECOND} from '../../src/year.ts';
import {reachFrame} from '../../src/reach/frame.ts';
const {edit,pose}=Function(readFileSync(new URL('./cut.js',import.meta.url),'utf8')+';return {pose,edit}')();
const length=(v,w)=>Math.hypot(...v.map((x,i)=>x-w[i]));
for(const tall of [false,true]){
 const v=(i,f)=>pose(i,f/30,tall).map((x,k)=>(pose(i,(f+1)/30,tall)[k]-x)*30);
 const velocityErrors=[];
 for(let f=534;f<=545;f++)velocityErrors.push(length(v(4,f),v(5,f)));
 assert(Math.max(...velocityErrors)<1e-9);
 assert.equal(edit(534).mix,0);assert(Math.abs(edit(540).mix-.5)<1e-12);assert.equal(edit(546).mix,1);
 const locked=Array.from({length:26},(_,n)=>length(pose(7,(813+n)/30,tall),pose(7,27.1,tall)));
 assert.equal(Math.max(...locked),0);
 console.log({tall, maxVelocityError:Math.max(...velocityErrors), gateDrift:Math.max(...locked)});
}
const seed=7668520166;
const m=resolve(seed,true),site=m.level.sites[0],plan=action(m,{site:site.id,raised:[0]});
function solve(extra){
 const engine=kernels(),{run,sim}=prepare(m,engine),frame=reachFrame();
 assert(start(run,plan));
 let previous=0,additional=0;
 const hashes=new Map();
 for(let tick=510;tick<=1080;tick+=extra?stride(true,tick):3){
   const step=Math.round(forecastTime(true,tick/30,seed)*STEPS_PER_RUN_SECOND);
   assert(step>=previous);
   if(step>previous)advance(run,step-previous);
   previous=step;
   if(tick%3){additional++; continue}
   engine.live.pack(frame.packed);
   hashes.set(tick,createHash('sha256').update(sim.terrain).update(sim.depth).update(frame.packed).update(JSON.stringify(run.game)).digest('hex'));
 }
 console.log({additional,common:hashes.size,step:previous,last:hashes.get(1080)});
 return hashes;
}
assert.deepEqual(solve(false),solve(true));
console.log('Gate sampling parity OK');
