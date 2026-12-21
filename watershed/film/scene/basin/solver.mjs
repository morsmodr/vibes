import {register} from 'node:module';
import {join} from 'node:path';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {landscapeSeed} from '../../../src/view/landscape.ts';
import {formation} from './model.mjs';

register('./loader.mjs',import.meta.url);
const {createYear,advanceYear,replayYear,quote,act}=await import('../../../src/year.ts');
const {packCurrent}=await import('../../../src/view/current.ts');
const {forecastTime}=await import('../../../src/view/film-live/timing.ts');
const {STEPS_PER_RUN_SECOND}=await import('../../../src/year.ts');
const [dir]=process.argv.slice(2);
const resume=process.argv.includes('--resume');
const {dev,hold,version,final,baseline=null}=JSON.parse(readFileSync(join(dir,'selection.json')));
const cohort=process.argv.includes('--sample')?JSON.parse(readFileSync(join(dir,'plan.json'))).review:[...dev,...hold];
const config={version,recipe:final.recipe};
const digest=x=>createHash('sha256').update(x).digest('hex');

function water(sim){
  const {depth,n,springs}=sim;
  const reached=new Set(),q=[];
  for(let i=0;i<depth.length;i++){
    if(!Number.isFinite(depth[i])||depth[i]<-.0001)throw Error('Invalid water');
    if(depth[i]>.06 && i>=n*(n-1)){reached.add(i);q.push(i);}
  }
  for(let j=0;j<q.length;j++){
    const i=q[j];
    for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
      const k=i+x+y*n;
      if(i%n+x<0 || i%n+x>=n || reached.has(k) || !(depth[k]>.06))continue;
      reached.add(k);q.push(k);
    }
  }
  const wet=depth.reduce((s,v)=>s+(v>.06),0);
  return {wet,outletCells:reached.size,connected:springs.filter(s=>reached.has(s.index)).length,
    maxDepth:depth.reduce((a,b)=>Math.max(a,b),0)};
}

const rerun=process.argv.includes('--repair');
const report=join(dir,'solver.json');
const expected=JSON.stringify(baseline?{config,baseline}:config);
const summary=rerun?JSON.parse(readFileSync(report)):[];
const pairDir=join(dir,'pairs');
if(resume)mkdirSync(pairDir,{recursive:true});
for(const seed of cohort){
  const checkpoint=join(pairDir,seed+'.json');
  if(resume&&existsSync(checkpoint)){
    const record=JSON.parse(readFileSync(checkpoint));
    assert.equal(record.expected,expected);
    assert.equal(record.rows.length,2);
    for(const r of record.rows){
      assert.ok(r.replay&&r.seed===seed);
      assert.equal(r.bedHash,digest(readFileSync(join(dir,seed+'-'+r.name+'.f32'))));
    }
    assert.deepEqual(record.rows[0].actions,record.rows[1].actions);
    summary.push(...record.rows);
    continue;
  }
  const key=landscapeSeed(seed,'basin');
  if(rerun){
    const rows=summary.filter(r=>r.seed===seed);
    assert.equal(rows.length,2);
    if(JSON.stringify(rows[0].actions)===JSON.stringify(rows[1].actions))continue;
  }
  const pair=['control','winner'].map(name=>{
    globalThis.basinStudy=name==='winner'?config:baseline;
    const start=performance.now(),year=createYear(key), {sim,game}=year;
    const initialMs=performance.now()-start;
    const before=readFileSync(join(dir,seed+'-'+name+'.f32'));
    assert.ok(Buffer.from(sim.terrain.buffer).equals(before),'Clay bed differs from actual game');
    const warm=water(sim);
    assert.equal(game.homes.length,5);
    let sites=0;
    for(let y=12;y<245;y+=8)for(let x=12;x<245;x+=8)
      if(!('problem' in quote(year,{type:'plant',x,y})))sites++;
    const field={type:'plant',x:158,y:230};
    const plantable=!('problem' in quote(year,field));
    if(seed===777){
      if(!plantable)throw Error('Film planting no longer possible');
      act(year,field);
    }
    const edit={type:'fill',x:127,y:205,radius:4,amount:.7};
    const editProblem=quote(year,edit).problem??null;
    return {name,year,edit,warm,sites,plantable,editProblem,initialMs};
  });
  const actions=pair.map(r=>r.edit);
  if(seed!==777 && pair.some(r=>r.editProblem)){
    const alternative=[-12,12,-24,24,-36,36].map(dx=>({...actions[0],x:actions[0].x+dx}))
      .find(a=>pair.every(r=>!('problem' in quote(r.year,a))));
    assert.ok(alternative,'No common edit');
    actions.fill(alternative);
  }
  for(const [i,{name,year,warm,sites,plantable,editProblem,initialMs}] of pair.entries()){
    globalThis.basinStudy=name==='winner'?config:baseline;
    const editAllowed=!editProblem;
    const {sim,game}=year;
    if(seed!==777)assert.ok(!('problem' in act(year,actions[i])));
    assert.ok(!('problem' in act(year,{type:'start'})));
    const samples={};
    let step=0;
    for(const time of [19,32]){
      const target=Math.round(forecastTime(true,time)*STEPS_PER_RUN_SECOND);
      advanceYear(year,target-step);step=target;
      const current=new Uint8Array(256*256*2);packCurrent(sim,current);
      samples[time]={terrain:digest(sim.terrain),depth:digest(sim.depth),current:digest(current),...water(sim)};
    }
    advanceYear(year,Infinity);
    const repeated=replayYear(year.record);
    assert.deepEqual(game,repeated.game);
    assert.equal(digest(sim.terrain),digest(repeated.sim.terrain));
    assert.equal(digest(sim.depth),digest(repeated.sim.depth));
    const row={seed,key,name,bedHash:digest(readFileSync(join(dir,seed+'-'+name+'.f32'))),initialMs,sites,plantable,editAllowed,editProblem,warm,samples,
      homes:game.homes.map(({x,y,loss})=>[x,y,!!loss]),surviving:game.homes.filter(h=>!h.loss).length,
      spring:water(sim),actions:year.record.actions,replay:true,formation:formation(key)};
    if (rerun)summary[summary.findIndex(r=>r.seed===seed&&r.name===name)]=row;
    else summary.push(row);
    console.log(seed,name,sites,editAllowed,warm.connected,row.spring.connected,row.surviving);
  }
  const [a,b]=summary.filter(r=>r.seed===seed);
  assert.deepEqual(a.actions,b.actions);
  if(resume){
    writeFileSync(checkpoint+'.tmp',JSON.stringify({expected,rows:[a,b]}));
    renameSync(checkpoint+'.tmp',checkpoint);
  }
  if(!rerun)writeFileSync(report,JSON.stringify(summary,null,2));
}
writeFileSync(report,JSON.stringify(summary,null,2));
