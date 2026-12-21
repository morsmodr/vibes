// Aggregate deterministic gates separately from artistic votes and runtime.
import {readFileSync,writeFileSync,copyFileSync,existsSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {hash} from './benchmark.mjs';
const [folder,mode]=process.argv.slice(2),run=resolve(folder);
const read=p=>JSON.parse(readFileSync(join(run,p+'.json')));
const file=p=>join(run,p);
const write=(p,x)=>writeFileSync(file(p+'.json'),JSON.stringify(x,null,2)+'\n');
const sha=p=>hash(readFileSync(file(p)));
const pilot=JSON.parse(readFileSync(new URL('./pilot.json',import.meta.url)));
const lock=read('selection'),validation=read('validation'),source=read('source'),plan=read('plan');
const archive=read('archive'),votes=read('votes-clay-study'),metrics={},sections={};
const rows=[...lock.original,...validation.original],post=[...lock.final.stats,...validation.final.stats];
const cameras=read('clay/train-cameras');
assert.deepEqual(cameras,pilot.clay);
for(const [k,v] of Object.entries(read('clay/validate-cameras')))assert.deepEqual(v,cameras[k]);
const issues=[],stills={},timings={};
const stats=(xs)=>{
  xs=xs.toSorted((a,b)=>a-b);
  return {median:(xs[Math.floor((xs.length-1)/2)]+xs[Math.floor(xs.length/2)])/2,
    min:xs[0],max:xs.at(-1),p95:xs[Math.ceil(xs.length*.95)-1]};
};
function collect(){
  for(const [i,b] of rows.entries()){
    const v=post[i],s=b.seed;
    assert.equal(v.seed,s);
    assert.equal(b.water,v.water);
    assert.deepEqual(b.springs,v.springs);
    const stage=plan.dev.includes(s)?'dev':plan.validation.includes(s)?'validation':'regression';
    const pair='pairs/'+s;
    const sims=existsSync(file(pair+'.json'))?read(pair).rows:[];
    if(sims.length){
      assert.deepEqual(sims[0].actions,sims[1].actions);
      for(const [k,r] of sims.entries()){
        assert.ok(r.replay&&r.seed===s&&r.homes.length===5);
        assert.equal(r.bedHash,k?v.hash:b.hash);
      }
      if(sims[1].surviving!==sims[0].surviving)issues.push({gate:'home outcome',seed:s});
      if(sims[1].spring.connected<sims[0].spring.connected)issues.push({gate:'lost outlet',seed:s});
      if(sims[1].sites<sims[0].sites*.95)issues.push({gate:'planting',seed:s});
    }else if(mode==='seal')throw Error('Missing pair '+s);
    metrics[s]={stage,b,v,sims};
    sections[s]=['control','winner'].map((k,j)=>{
      const p=s+'-'+k+'.f32';assert.equal(sha(p),j?v.hash:b.hash);
      const bytes=readFileSync(file(p));
      return pilot.sections.map(z=>Array.from({length:256},(_,x)=>+bytes.readFloatLE((z*256+x)*4).toFixed(2)));
    });
  }
  for(const shot of ['ledge','rim','bend']){
    const dir='lit/'+shot+'/';
    if(!existsSync(file(dir+'comparison.json'))){
      if(mode==='seal')throw Error('Missing still '+shot);
      continue;
    }
    const r=read(dir+'comparison');
    assert.equal(r.build,source.revision);
    assert.deepEqual(r.worker,read('worker')[shot]);
    assert.equal(sha('../../../'+shot+'/target.png'),pilot.targets[shot].sha256);
    stills[shot]=r;
    timings[shot]=['control/tuned-'+shot+'/',dir].map(base=>{
      const m=read(base+'scene'),t=read(base+'timing');
      assert.equal(m.build,source.revision);
      if(base===dir)assert.deepEqual(m.recipe.formation,{version:lock.version,recipe:lock.final.recipe});
      for(const [k,value] of Object.entries(pilot.targets[shot].camera))assert.deepEqual(m[k],value);
      if(t.completion.median>16.67&&base===dir)issues.push({gate:'completion budget',shot});
      return {live:t.completion.median,cadence:t.cadence.median,eevee:read(base+'eevee').renderWithWrite,cycles:read(base+'cycles').renderWithWrite};
    });
    for(const k of Object.keys(r.after))if(r.after[k]>r.before[k])issues.push({gate:'image distance',shot,engine:k});
  }
  const groups={};
  for(const stage of ['dev','regression','validation']){
    const group=Object.values(metrics).filter(m=>m.stage===stage);
    const total={};
    for(const field of ['coherent','cliffs','spikes','stairs','quiet','fill'])
      total[field]=['b','v'].map(k=>group.reduce((a,m)=>a+m[k][field],0));
    groups[stage]={total,addedMs:stats(group.map(m=>m.v.setupMs+m.v.ms)),
      shelves:stats(group.map(m=>m.v.coherent/m.b.coherent-1))};
  }
  const artifacts=Object.values(metrics);
  const overhead=stats(artifacts.map(m=>m.v.setupMs+m.v.ms));
  const changed=artifacts.filter(m=>m.sims.length&&m.sims[0].surviving!==m.sims[1].surviving).length;
  const pairs=artifacts.filter(m=>m.sims.length).length;
  const data={plan,source,version:lock.version,recipe:lock.final.recipe,groups,overhead,changed,pairs,stills,timings,
    issues,blind:votes.summary,review:votes.rows.slice(0,votes.summary.votes),variants:archive.rows.length,
    failed:archive.rows.filter(r=>r.failures).length,archive:archive.bins,winner:lock.final.index};
  console.log(JSON.stringify({pairs,changed,overhead,stills,timings,issues}));
  if(mode==='seal'){
    const decision=read('decision');
    assert.equal(decision.id,plan.id);
    if(issues.length)assert.equal(decision.status,'rejected');
    for(const j of decision.reuse)assert.ok(Object.values(archive.bins).includes(j));
    assert.ok(decision.next&&decision.reason);
    data.decision=decision;
  }
  write('summary',data);
  writeFileSync(file('data.js'),'const result='+JSON.stringify({...data,metrics,sections})+';');
  copyFileSync(new URL('./report.html',import.meta.url),file('index.html'));
}
function index(){
  const entries={};
  function visit(path){
    for(const e of readdirSync(file(path),{withFileTypes:true})){
      if(e.name.startsWith('.')||e.name.endsWith('.log')||e.name==='hashes.json')continue;
      const p=join(path,e.name);
      if(e.isDirectory())visit(p);
      else if(e.isFile())entries[p]=sha(p);
    }
  }
  visit('');
  return entries;
}
if(mode==='verify'){
  const expected=read('hashes');
  for(const [p,digest] of Object.entries(expected))assert.equal(sha(p),digest,p+' drift');
  console.log('Matched',Object.keys(expected).length,'run files');
}else{
  if(existsSync(file('hashes.json')))throw Error('Sealed. Use verify or start a new run.');
  collect();
  if(mode==='seal')write('hashes',index());
}
