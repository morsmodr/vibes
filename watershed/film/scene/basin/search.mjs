import {describe} from '../world/metrics.mjs';
// node --experimental-strip-types film/scene/basin/search.mjs OUT [validate]
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {generateTerrain,carveRivers} from '../../../src/terrain.ts';
import {landscapeSeed} from '../../../src/view/landscape.ts';
import {basis,formation,version,knobs} from './model.mjs';

const n=256, dev=[777,183,642], hold=[319,1259,2063,4817];
const [out,mode]=process.argv.slice(2);
const test=mode==='validate', seeds=test?hold:dev;
mkdirSync(out,{recursive:true});
const contexts=seeds.map(seed=>{
  const key=landscapeSeed(seed,'basin');
  const t=performance.now(), h=generateTerrain(n,key),mid=performance.now();
  const sample=basis(h,n,key);
  return {seed,key,h,sample,baseMs:mid-t,setupMs:performance.now()-mid};
});
function evaluate(recipe,save){
  return contexts.map(({seed,key,h,sample,baseMs,setupMs})=>{
    const {ground,ms}=recipe?sample(recipe):{ground:h.slice(),ms:0};
    let protectedDelta=0;
    for(let i=0;i<h.length;i++)if(h[i]<=9 || i>=226*n)
      protectedDelta=Math.max(protectedDelta,Math.abs(h[i]-ground[i]));
    const {springs,water}=carveRivers(ground,n,key);
    if(!ground.every(Number.isFinite)||protectedDelta!==0)throw Error('Unsafe terrain');
    const fill=water.reduce((s,x)=>s+x,0);
    if(save)writeFileSync(join(out,seed+'-'+save+'.f32'),new Uint8Array(ground.buffer));
    return {seed,key,baseMs,setupMs,ms,protectedDelta,fill,springs,...describe(ground)};
  });
}
const original=evaluate(null,'control');
function rank(recipe,save){
  const stats=evaluate(recipe,save);
  const scores=stats.map((v,i)=>{
    const b=original[i];
    if(v.quiet<b.quiet*.97 || v.spikes>b.spikes+45 || v.fill>b.fill*1.75+1200 ||
       v.plateau>b.plateau*2.6+1600 || v.cliffs>b.cliffs*1.4+1000)return -100;
    const gain=k=>Math.log((v[k]+50)/(b[k]+50));
    return gain('coherent')+.4*gain('shelf')+.18*gain('longest')-.012*(v.spikes-b.spikes)
      -.23*Math.abs(gain('cliffs'))-.08*Math.abs(gain('plateau'));
  });
  return {recipe,stats,scores,score:scores.reduce((s,x)=>s+x,0)/scores.length+.45*Math.min(...scores)};
}
const path=join(out,'selection.json');
if(!test){
  let recipe={beds:0,split:0,apron:0,drain:0},best=rank(recipe);
  const rows=[best], ablations={}, accepted=[];
  for(const k of knobs)ablations[k]=rank({...recipe,[k]:.8},k);
  for(const step of [.4,.2])for(const k of knobs){
    const base=best;
    for(const v of (step===.4?[.4,.8,1]:[base.recipe[k]-.2,base.recipe[k]+.2])){
      if(v<0||v>1)continue;
      const r={...base.recipe,[k]:+v.toFixed(2)};
      if(rows.some(x=>JSON.stringify(x.recipe)===JSON.stringify(r)))continue;
      const row=rank(r);
      rows.push(row);
      if(row.score>best.score+.012)best=row;
    }
    if(base!==best)accepted.push(rows.indexOf(best));
  }
  const final=rank(best.recipe,'winner');
  console.table(rows.map(({recipe,stats,score})=>({...recipe,score:score.toFixed(2),...Object.fromEntries(
    stats.map(v=>[v.seed,[v.coherent,v.spikes,Math.round(v.fill)].join('/')]))})));
  writeFileSync(path,JSON.stringify({version,dev,hold,original,ablations,rows,accepted,final},null,2),{flag:'wx'});
  console.log('Selected',final.recipe);
}else{
  const selection=JSON.parse(readFileSync(path));
  const final=rank(selection.final.recipe,'winner');
  writeFileSync(join(out,'validation.json'),JSON.stringify({version,original,final},null,2),{flag:'wx'});
  console.table(final.stats.map((v,i)=>({seed:v.seed,old:original[i].coherent,coherent:v.coherent,
    cliffs:v.cliffs,spikes:v.spikes,quiet:v.quiet,score:final.scores[i]})));
}
