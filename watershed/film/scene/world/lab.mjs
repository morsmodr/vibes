// node --experimental-strip-types film/scene/world/lab.mjs verify|search|validate|check LIBRARY [PLAN]
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {rules,version} from './rules.mjs';
import {context,bed,hash,assess,fixedMetrics} from './benchmark.mjs';
import {seededRandom} from '../../../src/random.ts';
const here=dirname(fileURLToPath(import.meta.url));
const [stage,library,planPath]=process.argv.slice(2);
const read=p=>JSON.parse(readFileSync(p));
const digest=p=>hash(readFileSync(p));
const save=(p,x)=>{
  writeFileSync(p+'.tmp',JSON.stringify(x,null,2)+'\n');
  renameSync(p+'.tmp',p);
};
const pilot=read(join(here,'pilot.json')),root=resolve(library);
const plan=read(planPath||join(here,'basin-004.json'));
const idOk=x=>/^[a-z][a-z0-9-]{1,60}$/.test(x);
assert.ok(idOk(plan.id)&&idOk(plan.parent)&&plan.id!==plan.parent&&plan.id!==pilot.id);
const out=join(root,'runs',plan.id),file=n=>join(out,n+'.json');
const all=[...plan.dev,...plan.regression,...plan.validation];
assert.ok(all.every(s=>Number.isInteger(s)&&s>=0&&s<2**32));
assert.equal(new Set(all).size,all.length);
assert.ok(plan.dev.length&&plan.validation.length);
assert.ok(plan.regression.includes(1259));
const sources=['rules.mjs','benchmark.mjs','metrics.mjs','lab.mjs','pilot.json','../basin/model.mjs',
  '../basin/substrate.mjs','../../../src/terrain.ts','../../../src/random.ts','../../../src/view/landscape.ts','../../../src/weather.ts'];
const code=Object.fromEntries(sources.map(p=>[p,digest(join(here,p))]));

function verify(){
  for(const [seed,expected] of Object.entries(pilot.terrain)){
    for(const k of ['control','winner']){
      const b=bed(+seed,k==='winner'?pilot.recipe.formation:null);
      assert.equal(hash(b.h),expected[k],seed+'/'+k+' terrain drift');
    }
  }
  const refs=dirname(root);
  for(const [shot,t] of Object.entries(pilot.targets))
    assert.equal(digest(join(refs,shot,'target.png')),t.sha256,shot);
  assert.equal(digest(join(refs,'brief.json')),pilot.brief);
  for(const [id,h] of Object.entries(pilot.history)){
    const dir=join(refs,'basin-form',id);
    assert.equal(digest(join(dir,'selection.json')),h.sha256);
    assert.equal(digest(join(dir,'model.mjs')),h.model);
  }
  console.log('Matched 14 terrain grids, 6 references, reference brief and 3 search histories.');
}
function lineage(){
  const known=new Set([...pilot.dev,...pilot.regression]),inherited=[];
  let parent=plan.parent;
  const seen=new Set([plan.id]);
  while(parent!==pilot.id){
    assert.ok(idOk(parent)&&!seen.has(parent));seen.add(parent);
    const p=join(root,'runs',parent),prev=read(join(p,'plan.json')),decision=read(join(p,'decision.json'));
    assert.equal(prev.id,parent);
    for(const seed of [...prev.dev,...prev.regression,...prev.validation])known.add(seed);
    if(parent===plan.parent){
      const archive=read(join(p,'archive.json'));
      for(const index of decision.reuse)inherited.push(archive.rows[index].recipe);
    }
    parent=prev.parent;
  }
  for(const s of plan.validation)assert.ok(!known.has(s),'Validation exposed in lineage '+s);
  return inherited;
}
function evolve(contexts,extra){
  const random=seededRandom(plan.salt),pick=a=>a[Math.floor(random()*a.length)];
  const rows=[],bins={},keys=Object.keys(rules);
  const checkpoint=file('archive'),previous=existsSync(checkpoint)?read(checkpoint).rows:[];
  function add(ops,parents,round){
    if(!ops.length||ops.length>12||rows.some(r=>JSON.stringify(r.recipe)===JSON.stringify(ops)))return;
    const index=rows.length;
    const row=previous[index]??{...assess(contexts,ops),round,parents};
    assert.deepEqual(row.recipe,ops);
    rows.push(row);
    const shape=ops.some(([k])=>k==='mesa'||k==='butte')?'mesa':ops.some(([k])=>k==='joint'||k==='fault')?'jointed':'massive';
    const steep=row.stats.reduce((a,r,i)=>a+r.cliffs/contexts[i].control.metrics.cliffs,0)/contexts.length;
    const bin=shape+(steep>1.06?'-high':'-low');
    if(!row.failures&&(!(bin in bins)||rows[bins[bin]].score<row.score))bins[bin]=index;
    if(!previous[index])save(checkpoint,{bins,rows});
  }
  for(const ops of [...plan.founders,...extra])add(ops,[],0);
  for(let r=1;r<=plan.rounds;r++){
    const pool=Object.values(bins);
    assert.ok(pool.length,'No eligible parent');
    const goal=rows.length+plan.offspring;
    for(let attempt=0;rows.length<goal&&attempt<100;attempt++){
      const a=pick(pool),b=pick(pool);
      let ops=structuredClone(rows[a].recipe);
      const i=Math.floor(random()*ops.length),j=Math.floor(random()*rows[b].recipe.length);
      const mutation=pick(['weight','insert','cross','drop','swap']);
      if(mutation==='cross')ops=ops.slice(0,i+1).concat(rows[b].recipe.slice(j));
      if(mutation==='insert')ops.splice(i,0,[pick(keys),Math.round(random()*10)/10]);
      if(mutation==='swap')ops[i][0]=pick(keys);
      if(mutation==='drop')ops.splice(i,1);
      if(mutation==='weight')ops[i][1]=Math.min(1,Math.max(.05,+(ops[i][1]+random()*.6-.3).toFixed(2)));
      add(ops,mutation==='cross'?[a,b]:[a],r);
    }
  }
  const index=Object.values(bins).sort((a,b)=>rows[b].score-rows[a].score)[0];
  assert.ok(rows[index]);console.log('archive',rows.length,bins,'selected',index,rows[index].recipe);
  return {...rows[index],index};
}
function emit(contexts,row){
  for(const [i,c] of contexts.entries()){
    const result=c.measure(row.recipe);
    assert.deepEqual(fixedMetrics(result.metrics),fixedMetrics(row.stats[i]));
    for(const [name,x] of [['control',c.control],['winner',result]]){
      const p=join(out,c.seed+'-'+name+'.f32');
      if(existsSync(p))assert.equal(digest(p),x.metrics.hash);
      else writeFileSync(p,x.h);
    }
  }
  return {original:contexts.map(c=>c.control.metrics),final:row};
}
function run(){
  if(stage==='verify')return verify();
  assert.ok(['search','validate','check'].includes(stage));
  const extra=lineage();
  if(stage==='search'){
    mkdirSync(out,{recursive:true});
    if(!existsSync(file('plan'))){
      save(file('source'),{revision:execFileSync('git',['rev-parse','HEAD'],{cwd:here,encoding:'utf8'}).trim(),node:process.version,code});
      save(file('plan'),plan);
    }
  }
  assert.deepEqual(read(file('plan')),plan);
  assert.deepEqual(read(file('source')).code,code,'Source drift. Use a new run ID.');
  if(stage==='search'){
    const contexts=plan.dev.map(context);
    const row=evolve(contexts,extra);
    const data=emit(contexts,row);
    if(!existsSync(file('selection')))save(file('selection'),{version,dev:plan.dev,hold:[...plan.regression,...plan.validation],...data});
    assert.deepEqual(read(file('selection')).final.recipe,row.recipe);
  }else{
    const lock=read(file('selection'));
    if(stage==='validate'&&!existsSync(file('validation'))){
      const contexts=lock.hold.map(context);
      const data=emit(contexts,assess(contexts,lock.final.recipe));
      save(file('validation'),{version,...data});
    }
    for(const p of [lock,read(file('validation'))]){
      const contexts=p.original.map(b=>context(b.seed));
      const replay=emit(contexts,assess(contexts,lock.final.recipe));
      assert.deepEqual(replay.original.map(fixedMetrics),p.original.map(fixedMetrics));
      assert.deepEqual(replay.final.stats.map(fixedMetrics),p.final.stats.map(fixedMetrics));
      console.table(p.original.map((m,i)=>{
        const v=p.final.stats[i];
        return {seed:m.seed,shelf:[m.coherent,v.coherent].join('/'),cliff:[m.cliffs,v.cliffs].join('/'),
          stair:[m.stairs,v.stairs].join('/'),spike:[m.spikes,v.spikes].join('/'),failed:p.final.outcomes[i].failures.join(' ')};
      }));
    }
  }
}
run();
