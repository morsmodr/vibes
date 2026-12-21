// Pairs share exactly the same preselected substrate. No selective rerolls.
import {mkdirSync,readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {seededRandom} from '../../../src/random.ts';
import {fields,sculpt} from './rules.mjs';
import {compile,shape,version} from './scenario.mjs';
import {bed,hash,profile} from './benchmark.mjs';
import {describe} from './metrics.mjs';

const root=resolve(process.argv[2]),out=join(root,'runs/basin-005');
const read=p=>JSON.parse(readFileSync(p));
const load=id=>read(join(out,id+'.json'));
const store=(id,o)=>{
  const p=join(out,id+'.json');
  writeFileSync(p+'.tmp',JSON.stringify(o,null,2)+'\n');
  renameSync(p+'.tmp',p);
};
const brief=read(new URL('./brief.json',import.meta.url));
const moderate=structuredClone(brief);moderate.valley.depth='moderate';
const prev=join(root,'runs/basin-004');
const history=read(join(prev,'plan.json')),decision=read(join(prev,'decision.json'));
const incumbent=read(join(prev,'selection.json')).final.recipe;
const excluded=new Set([...history.dev,...history.validation,...history.regression,...read(join(root,'development.json'))]);
const reserved=new Set(read(join(root,'reserved.json')).commitments);
const rand=seededRandom(brief.cohort.seed);
function draw(n){
  const seeds=[];
  while(seeds.length<n){
    const seed=Math.floor(rand()*4294967296);
    if(excluded.has(seed)||reserved.has(hash('Basin sealed '+seed)))continue;
    excluded.add(seed);seeds.push(seed);
  }
  return seeds;
}
const dev=draw(brief.cohort.development),validation=draw(brief.cohort.validation);
const plan={id:'basin-005',parent:history.id,version,brief,moderate,incumbent,dev,validation,
  review:validation.slice(0,brief.cohort.random_review),regression:[1259,319,9367],motivation:decision.next,
  code:Object.fromEntries(['brief.json','rules.mjs','scenario.mjs','population.mjs','benchmark.mjs','metrics.mjs','../basin/model.mjs','../../../src/terrain.ts','../../../src/view/landscape.ts','../../../src/random.ts','../../../src/weather.ts'].map(k=>[k,hash(readFileSync(new URL(k,import.meta.url)))]))};
mkdirSync(out,{recursive:true});
if(existsSync(join(out,'plan.json')))assert.deepEqual(load('plan'),plan);
else{
  store('plan',plan);
  store('source',{revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),node:process.version,code:plan.code});
}
const quant=(xs,p)=>xs.toSorted((a,b)=>a-b)[Math.floor((xs.length-1)*p)];
const pct=(xs)=>({p10:quant(xs,.1),median:quant(xs,.5),p90:quant(xs,.9)});
function evaluate(h,f,spec){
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
function world(seed){
  const t=performance.now(),b=bed(seed),start=performance.now();
  const f=fields(b.natural,b.h,256,b.key,b.net),setup=performance.now()-start;
  assert.ok(b.net.springs.length===brief.river.spring_count&&b.net.water.every(x=>Number.isFinite(x)&&x>=0));
  function tryRule(spec,settings,save){
    const before=performance.now(),h=settings?shape(f,{brief:spec,profile:settings}):settings===null?b.h:sculpt(f,incumbent);
    const ms=performance.now()-before+(settings===null?0:setup);
    if(save)writeFileSync(join(out,seed+'-'+save+'.f32'),h);
    return {...evaluate(h,f,spec),ms};
  }
  return {seed,key:b.key,baseMs:start-t,springs:b.net.springs,fill:b.net.water.reduce((a,x)=>a+x,0),
    water:hash(b.net.water),tryRule};
}
function summarize(xs){
  const failures={},pass=xs.filter(x=>!x.fail.length&&!x.hard.length).length;
  for(const x of xs)for(const k of new Set([...x.fail,...x.hard]))failures[k]=(failures[k]||0)+1;
  const n=xs.length,p=pass/n,z=1.96,c=1+z*z/n,m=(p+z*z/(2*n))/c,w=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/c;
  return {n,pass,interval:[m-w,m+w],hardFailures:xs.filter(x=>x.hard.length).length,failures,
    quality:pct(xs.map(x=>x.score)),depth:pct(xs.map(x=>x.depth)),openness:pct(xs.map(x=>x.width)),
    cliffs:pct(xs.map(x=>x.cliffs)),unique:new Set(xs.map(x=>x.hash)).size,ms:pct(xs.map(x=>x.ms))};
}
const people=dev.map(world);
const trials=[];
for(const cap of [.65,.85,1])for(const stretch of [.025,.065,.10])for(const limit of [.7,1.12]){
  const settings={cap,stretch,limit};
  const results=people.map(x=>x.tryRule(brief,settings)),stats=summarize(results);
  const score=stats.hardFailures?-1:stats.pass/stats.n+.01*stats.quality.p10+.003*stats.quality.median;
  trials.push({settings,score,stats,results});
}
const best=trials.toSorted((a,b)=>b.score-a.score)[0];
assert.ok(best.score>=0);
const lock={config:compile(brief,best.settings),alternate:compile(moderate,best.settings),dev,hold:validation,version,
  final:{recipe:compile(brief,best.settings).recipe}};
if(existsSync(join(out,'selection.json')))assert.deepEqual(load('selection'),lock);
else{store('trials',trials);store('selection',lock);}
console.log('Locked',best.settings,best.stats.pass,'of',dev.length);
const names=['game','prior','high','moderate'];
const rows=[];
for(const seed of [...validation,...plan.regression]){
  const p='seeds/'+seed;
  mkdirSync(join(out,'seeds'),{recursive:true});
  if(!existsSync(join(out,p+'.json'))){
    const {tryRule,...w}=world(seed);
    store(p,{...w,game:tryRule(brief,null),prior:tryRule(brief,undefined),high:tryRule(brief,best.settings),moderate:tryRule(moderate,best.settings)});
  }
  rows.push(load(p));
}
const val=rows.slice(0,validation.length);
const weakest=val.filter(r=>!plan.review.includes(r.seed)).toSorted((a,b)=>a.high.score-b.high.score).slice(0,3).map(r=>r.seed);
const gallery=[...plan.review,...weakest,...plan.regression];
const summary=Object.fromEntries(names.map(k=>[k,summarize(val.map(r=>r[k]))]));
summary.direction=val.filter(r=>r.high.depth>r.moderate.depth).length;
summary.delta=pct(val.map(r=>r.high.depth-r.moderate.depth));
summary.gains=val.filter(r=>r.prior.fail.length&&!r.high.fail.length).length;
summary.losses=val.filter(r=>!r.prior.fail.length&&r.high.fail.length).length;
for(const seed of gallery){
  const r=rows.find(r=>r.seed===seed),w=world(seed);
  for(const [k,spec,settings,side] of [['game',brief,null,'control'],['prior',brief,undefined,'prior'],
    ['high',brief,best.settings,'winner'],['moderate',moderate,best.settings,'moderate']])
    assert.equal(w.tryRule(spec,settings,side).hash,r[k].hash);
}
store('summary',summary);
store('gallery',{version,dev:gallery,hold:[],variants:['control','prior','winner','moderate']});
writeFileSync(join(out,'data.js'),'const population='+JSON.stringify({plan,rows,weakest,summary,settings:best.settings})+';');
console.log(JSON.stringify(summary));
