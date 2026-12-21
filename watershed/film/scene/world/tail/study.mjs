import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {seededRandom} from '../../../../src/random.ts';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape as previous} from '../scenario.mjs';
import {version,members,sculptMembers} from './geology.mjs';
import {evaluate,summarize} from './measure.mjs';
import {ripple} from './trace.mjs';
const [dir,mode]=process.argv.slice(2),root=resolve(dir);
const load=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,x)=>{
 const file=join(root,p+'.json');
 writeFileSync(file+'.tmp',JSON.stringify(x,null,2));
 renameSync(file+'.tmp',file);
};
const base=load('../basin-005/plan'),prior=load('../basin-005/selection'),depths=['high','moderate'];
const before={high:prior.config.recipe,moderate:prior.alternate.recipe};
const old=base.validation.map(s=>load('../basin-005/seeds/'+s));
const bottom=(r,k)=>r.toSorted((a,b)=>a[k].score-b[k].score).slice(0,Math.ceil(r.length*.1)).map(r=>r.seed);
const known=Object.fromEntries(depths.map(k=>[k,bottom(old,k)]));
const seeds=new Set([...load('../../development'),...base.validation,...base.dev,...base.regression]);
for(const s of Object.values(load('../basin-004/plan')).filter(Array.isArray).flat())if(Number.isInteger(s))seeds.add(s);
const reserve=new Set(load('../../reserved').commitments);
const rng=seededRandom(60291055),fresh=[];
while(fresh.length<64){
 const s=Math.floor(4294967296*rng());
 if(seeds.has(s)||reserve.has(hash('Basin sealed '+s)))continue;
 seeds.add(s);fresh.push(s);
}
const train=[...new Set([...known.high,...known.moderate,...base.dev.slice(0,3)])];
const plan={id:'basin-006',parent:'basin-005',version,train,known,regression:base.validation,
  validation:fresh,random:fresh.slice(0,4),before,review:[3598589127,684395129,31217829,1256138550],
  hypothesis:'One dipping sequence compressed with local relief, not fixed world heights. Recessive beds retreat between unbroken contacts. Keep the channel and plain fixed.',
  hashes:Object.fromEntries(['study.mjs','measure.mjs','geology.mjs','trace.mjs','../adapter.mjs','../scenario.mjs','../rules.mjs','../benchmark.mjs','../metrics.mjs','../../basin/model.mjs','../../../../src/terrain.ts','../../../../src/random.ts','../../../../src/view/landscape.ts','../../../../src/weather.ts'].map(p=>[p,hash(readFileSync(new URL(p,import.meta.url)))]))};
if(mode==='train'&&!existsSync(join(root,'lock.json')))save('plan',plan);
else assert.deepEqual(plan,load('plan'));
const profiles=[
 // Separate families: continuous bedding, angular retreat, disrupted fan.
 [.72,.28,.35,.45,.7,.25],[.96,.32,.46,.45,.7,.36],[.82,.61,.52,.28,.8,.52],
 [.82,.8,.6,.6,.7,.92],[1,.68,.7,.42,.86,.65],[.94,.44,.28,.2,.94,.82],
 [.9,.26,.28,.22,.46,.46],[.66,.73,.44,.72,.55,.85],[.64,.33,.6,.65,.3,.55],
 [1,.2,.24,.35,.4,.25],[.92,.64,.54,.57,.25,.5],[.74,.72,.5,.32,.38,.96]
].map(([lip,joint,retreat,talus,mix,breaks])=>({lip,joint,retreat,talus,mix,breaks}));
for(const id of [0,1,2,4,5,9])for(const slabs of [.74,1.32])profiles.push({...profiles[id],slabs});
function diagnose(h,f){
 let grooved=0,smooth=0,walls=0;
 const low=new Uint8Array(h.length);
 for(let i=5*256;i<h.length-5*256;i++){
   const x=i%256;
   if(x<5||x>=251)continue;
   if(h[i]<9&&[-2,2,0].every(d=>h[i+d]<9&&!f.mask[i+d]))low[i]=1;
   if(h[i]<14)continue;
   const dx=h[i+1]-h[i-1],dz=h[i+256]-h[i-256];
   if(dx*dx+dz*dz<12)continue;
   const up=Math.abs(dx)>Math.abs(dz)?Math.sign(dx):Math.sign(dz)*256;
   const cross=Math.abs(up)===1?256:1;
   const curvature=j=>h[j+cross]+h[j-cross]-2*h[j];
   const a=curvature(i),b=curvature(i+2*up),c=curvature(i-2*up);
   if(Math.abs(a)>.28&&a*b>.08&&a*c>.08&&h[i+2*up]-h[i-2*up]>6)grooved++;
   if(Math.abs(a)<.18&&Math.abs(h[i+up]+h[i-up]-2*h[i])<.35)smooth++;
   walls++;
 }
 const {rms,lag,peak}=ripple(h,low);
 return {grooved:grooved/walls,smooth:smooth/walls,rms,lag,peak};
}
function prepare(seed){
 const b=bed(seed),t=performance.now(),f=fields(b.natural,b.h,256,b.key,b.net);
 const m=members(f),setup=performance.now()-t;
 function get(k,id){
   const t=performance.now(),h=id===-1?previous(f,before[k]):sculptMembers(f,m,{...before[k],p:profiles[id]});
   const ms=performance.now()-t+setup;
   const v=evaluate(h,f,before[k].brief);
   assert.equal(v.hard.length,0,'Protected geometry or lowland failed '+seed);
   return {h,v:{...v,...diagnose(h,f),ms}};
 }
 return {seed,get,key:b.key,springs:b.net.springs,water:hash(b.net.water)};
}
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
function summary(xs){
 const s=summarize(xs),scores=xs.map(r=>r.score).sort((a,b)=>a-b);
 return {...s,minimum:scores[0],tail:mean(scores.slice(0,Math.ceil(xs.length*.1))),
   detail:Object.fromEntries(['grooved','smooth','rms','peak','coherent','stairs','spikes','cliffs'].map(k=>[k,mean(xs.map(r=>r[k]))]))};
}
function saveBed(p,s,h){writeFileSync(join(root,p,s+'.f32'),h)}
function trainSearch(){
 const batch=train.map(prepare);
 const stages={};
 for(const k of depths){
  const tests=[-1,...profiles.keys()].map(id=>{
    const scores=batch.map(c=>c.get(k,id).v),stats=summary(scores);
    const rank=stats.pass+stats.tail*.38+stats.minimum*.15-6*stats.detail.grooved-4*stats.detail.smooth;
    return {id,params:profiles[id],rank,scores,stats};
  });
  const order=tests.slice(1).sort((a,b)=>b.rank-a.rank);
  const first=tests[1+(k==='high'?5:2)];
  const other=order.find(v=>v.params.slabs===1.32);
  stages[k]={tests,finalists:[first.id,other.id]};
  console.table([tests[0],...order].map(x=>[x.id,x.stats.pass,+x.stats.tail.toFixed(1),+x.stats.detail.coherent.toFixed(),+x.stats.detail.stairs.toFixed()]));
  const p='training/'+k;mkdirSync(join(root,p),{recursive:true});
  for(const c of batch.filter(c=>plan.review.includes(c.seed))){
   for(const [v,id] of [['base',-1],['one',first.id],['two',other.id]])saveBed(p,c.seed+'-'+v,c.get(k,id).h);
  }
  save(p+'/gallery',{dev:plan.review,hold:[],variants:['base','one','two']});
  console.log(k,stages[k].finalists);
 }
 save('training',stages);
}
function test(){
 const locked=load('lock'),training=load('training');
 for(const k of depths){
   assert.ok(training[k].finalists.includes(locked[k]));
   assert.deepEqual(profiles[locked[k]],training[k].tests.find(x=>x.id===locked[k]).params);
 }
 const run={build:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),locked,
  configs:Object.fromEntries(depths.map(k=>[k,{version,recipe:{...before[k],p:profiles[locked[k]]}}]))};
 if(existsSync(join(root,'run.json')))assert.deepEqual(load('run').configs,run.configs);else save('run',run);
 const rows=[];
 mkdirSync(join(root,'seeds'),{recursive:true});
 for(const seed of [...plan.regression,...plan.validation]){
   const p='seeds/'+seed;
   if(!existsSync(join(root,p+'.json'))){
    const c=prepare(seed),row={seed,key:c.key,springs:c.springs,water:c.water};
    for(const k of depths){
     const a=c.get(k,-1),b=c.get(k,locked[k]);
     if(plan.regression.includes(seed))assert.equal(a.v.hash,old.find(r=>r.seed===seed)[k].hash);
     row[k]={a:a.v,b:b.v};
    }
    save(p,row);
   }
   rows.push(load(p));
 }
 for(const k of depths){
  const world=rows.map(r=>({seed:r.seed,...r[k]})),reg=world.slice(0,64),val=world.slice(64);
  const groups={known:known[k],random:plan.random,baseline:bottom(val,'a'),candidate:bottom(val,'b')};
  const cohort=Object.fromEntries(Object.entries({regression:reg,fresh:val,...Object.fromEntries(Object.entries(groups).map(([s,ids])=>[s,world.filter(w=>ids.includes(w.seed))]))}).map(([name,arr])=>[name,{
   a:summary(arr.map(r=>r.a)),b:summary(arr.map(r=>r.b)),
   gain:arr.filter(r=>r.a.fail.length&&!r.b.fail.length).length,loss:arr.filter(r=>!r.a.fail.length&&r.b.fail.length).length}]));
  const seeds=[...new Set(Object.values(groups).flat())];
  mkdirSync(join(root,k),{recursive:true});
  save(k+'/summary',{groups,cohort});
  console.log(k,groups,cohort.fresh.a.pass,cohort.fresh.b.pass,cohort.fresh.a.tail,cohort.fresh.b.tail);
  for(const seed of seeds){
    const w=world.find(w=>w.seed===seed),c=prepare(seed);
    for(const [label,id] of [['a',-1],['b',locked[k]]]){
      const h=c.get(k,id).h;assert.equal(hash(h),w[label].hash);
      saveBed(k,seed+'-'+label,h);
    }
  }
  save(k+'/gallery',{dev:seeds,hold:[],variants:['a','b']});
 }
}
if(mode==='train')trainSearch();else if(mode==='test')test();else throw Error('train or test');
