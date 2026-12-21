import {generateTerrain,carveRivers} from '../../../src/terrain.ts';
import {landscapeSeed} from '../../../src/view/landscape.ts';
import {generate} from '../basin/model.mjs';
import {fields,sculpt} from './rules.mjs';
import {describe} from './metrics.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export const hash=value=>createHash('sha256').update(value).digest('hex');
const n=256;
export function bed(seed,legacy){
  const key=landscapeSeed(seed,'basin'),t=performance.now();
  const natural=generateTerrain(n,key);
  const h=legacy?generate(natural,n,key,legacy):natural.slice();
  const net=carveRivers(h,n,key);
  return {natural,h,key,seed,net,baseMs:performance.now()-t};
}
export function context(seed){
  const b=bed(seed),t=performance.now();
  const f=fields(b.natural,b.h,n,b.key,b.net);
  const setupMs=performance.now()-t,fill=b.net.water.reduce((a,x)=>a+x,0);
  const channelHash=hash(b.net.water);
  const measure=(ops)=>{
    const start=performance.now(),h=ops?sculpt(f,ops):b.h;
    const ms=performance.now()-start;
    for(let i=0;i<h.length;i++){
      if(!Number.isFinite(h[i])||(!f.weight[i]&&h[i]!==b.h[i]))throw Error('Unsafe terrain');
    }
    return {h,metrics:{seed,key:b.key,baseMs:b.baseMs,setupMs,ms,fill,springs:b.net.springs,
      water:channelHash,hash:hash(h),...describe(h),...profile(h)}};
  };
  const control=measure(null);
  return {seed,measure,control};
}

// Repeated short, flat treads on a rising transect. A diagnostic proxy,
// deliberately separate from the continuous shelf count.
export function profile(h){
  let stairs=0,relief=0,width=0;
  for(let z=3;z<200;z++){
    let open=0;
    for(let x=3;x<253;x++){
      const i=z*n+x;
      relief=Math.max(relief,h[i]);
      if(h[i]<10)open++;
      if(h[i]<14)continue;
      for(const d of [1,n]){
        if(d===1&&x>233)continue;
        if(Math.abs(h[i]-h[i+d])>.45)continue;
        for(let j=4;j<=10;j++){
          const a=i+j*d,b=a+j*d;
          if((h[i]-h[a])*(h[a]-h[b])>16&&Math.abs(h[a]-h[a+d])<.45&&Math.abs(h[b]-h[b+d])<.45){
            stairs++;break;
          }
        }
      }
    }
    width+=open;
  }
  return {stairs,relief,width:width/197};
}
export function judge(v,b){
  assert.deepEqual([v.water,v.springs],[b.water,b.springs]);
  const failures=[];
  if(v.cliffs<.94*b.cliffs||v.cliffs>1.27*b.cliffs)failures.push('cliffs');
  if(v.quiet<b.quiet*.995)failures.push('lowland');
  if(v.spikes>b.spikes+8)failures.push('spikes');
  if(v.stairs>1.4*b.stairs+15)failures.push('stairs');
  const gain=k=>Math.log((v[k]+30)/(b[k]+30));
  const score=gain('coherent')+.15*gain('longest')-.7*Math.abs(gain('cliffs'))
    -.5*Math.max(0,gain('stairs'))-.025*Math.max(0,v.spikes-b.spikes);
  return {score,failures};
}
export function assess(contexts,recipe){
  const stats=contexts.map(c=>c.measure(recipe).metrics);
  const outcomes=stats.map((v,i)=>judge(v,contexts[i].control.metrics));
  const scores=outcomes.map(o=>o.score).sort((a,b)=>a-b);
  const failures=outcomes.filter(v=>v.failures.length).length;
  const mean=scores.reduce((s,x)=>s+x,0)/scores.length;
  const worst=Math.min(...scores);
  return {recipe,stats,outcomes,failures,worst,mean,spread:scores.at(-1)-worst,
    score:mean+.5*worst-3*failures/scores.length};
}
export const fixedMetrics=({ms,setupMs,baseMs,...m})=>m;
