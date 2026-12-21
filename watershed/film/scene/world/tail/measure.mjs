import {describe} from '../metrics.mjs';
import {profile} from '../benchmark.mjs';
import {hash} from '../benchmark.mjs';
const quant=(xs,p)=>xs.toSorted((a,b)=>a-b)[Math.floor((xs.length-1)*p)];
const pct=(xs)=>({p10:quant(xs,.1),median:quant(xs,.5),p90:quant(xs,.9)});
export function evaluate(h,f,spec){
  const {depth}=spec.valley,b=spec.bands;
  const head=h.slice(0,256*180).sort();
  const relief=head[Math.floor(.90*head.length)]-head[Math.floor(.10*head.length)];
  const m={...describe(h),...profile(h),depth:relief};
  const goals={depth:b.depth[depth],width:b.openness[spec.valley.openness],cliffs:b.steep_cells[depth],
    coherent:[b.connected_shelves,Infinity],spikes:[0,b.max_spikes],stairs:[0,b.max_steps],quiet:[b.min_quiet,Infinity]};
  const fail=[],hard=[];
  let cost=0;
  for(const [k,[lo,hi]] of Object.entries(goals)){
    const miss=Math.max(lo-m[k],m[k]-hi,0);
    if(miss>0)fail.push(k);
    cost+=Math.min(1,miss/(lo||hi));
  }
  if(!h.every((y,i)=>Number.isFinite(y)&&y>=0&&y<=60&&(f.weight[i]||f.h[i]===y)))hard.push('grid or drainage');
  if(m.quiet<b.min_quiet)hard.push('lowland');
  return {...m,hash:hash(h),fail,hard,score:hard.length?0:100*(1-cost/Object.keys(goals).length)};
}
export function summarize(xs){
  const failures={},pass=xs.filter(x=>!x.fail.length&&!x.hard.length).length;
  for(const x of xs)for(const k of new Set([...x.fail,...x.hard]))failures[k]=(failures[k]||0)+1;
  const n=xs.length,p=pass/n,z=1.96,c=1+z*z/n,m=(p+z*z/(2*n))/c,w=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/c;
  return {n,pass,interval:[m-w,m+w],hardFailures:xs.filter(x=>x.hard.length).length,failures,
    quality:pct(xs.map(x=>x.score)),depth:pct(xs.map(x=>x.depth)),openness:pct(xs.map(x=>x.width)),
    cliffs:pct(xs.map(x=>x.cliffs)),unique:new Set(xs.map(x=>x.hash)).size,ms:pct(xs.map(x=>x.ms))};
}
