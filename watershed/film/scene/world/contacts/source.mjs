// Offline only. Generate one nested source per world and freeze an exclusion
// mask from the entire sampled spring. Never modify the solver's bed.
import {register} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {landscapeSeed} from '../../../../src/view/landscape.ts';
import {generateTerrain} from '../../../../src/terrain.ts';
import {forecastTime,start,end} from '../../../../src/view/film-live/timing.ts';
const [group,id,out]=process.argv.slice(2),seed=Number(id);
const pair=JSON.parse(readFileSync(join(group,'pairs',seed+'.json')));
const {config}=JSON.parse(pair.expected);
const sample={seed,action:pair.rows[1].actions[0].action};
register('../../basin/loader.mjs',import.meta.url,{data:sample});
globalThis.basinStudy={...config,sample};
const key=landscapeSeed(seed,'basin');
const {STEPS_PER_RUN_SECOND}=await import('../../../../src/year.ts');
const hash=a=>createHash('sha256').update(a).digest('hex');
mkdirSync(out,{recursive:true});
const times=[],protectedCells=new Uint8Array(65536);
let first,initial;
function stamp(a){
 for(let i=0;i<a.length;i++)if(a[i]>.06)protectedCells[i]=1;
}
globalThis.self={postMessage(m){
 if(m.type==='land'){
  initial=hash(m.terrain);
  stamp(m.initial.depth);
  first=performance.now();
 }else{
  times.push(performance.now());
  stamp(m.sample.depth);
 }
},close(){}};
await import('../../../../src/view/film-live/spring.worker.ts');
const t=performance.now();
self.onmessage({data:key});
assert.equal(initial,pair.rows[1].samples[19].terrain);
const last=times.at(-1);
const steps=Math.round(forecastTime(true,end(true))*STEPS_PER_RUN_SECOND);
const ms=last-first;
const begin=performance.now(),fine=generateTerrain(1024,key),gen=performance.now()-begin;
assert.ok(fine.every(Number.isFinite));
const bytes=Buffer.concat([Buffer.from(protectedCells),Buffer.from(fine.buffer)]);
const stats={format:'watershed.resolution/1',seed,key,initial,sourceHash:hash(bytes),size:bytes.length,
 sim:256,source:1024,macro:256,gen,initMs:first-t,ms,steps,stepRate:steps*1000/ms,
 stepsPerForecastSecond:STEPS_PER_RUN_SECOND,target:240,samples:times.length,span:[start(true),end(true)],peakRSSKiB:process.resourceUsage().maxRSS};
writeFileSync(join(out,'source.bin'),bytes);
writeFileSync(join(out,'source.json'),JSON.stringify(stats,null,2));
console.log(stats);
