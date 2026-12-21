import {pools} from './pools.mjs';
import {readFileSync,writeFileSync,copyFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]),seal=process.argv.includes('--seal');
const path=p=>join(root,p),source=p=>readFileSync(path(p));
const read=p=>JSON.parse(source(p+'.json'));
const revision=source('revision.txt').toString().trim();
const plan=read('plan'),lock=read('lock'),fresh=read('fresh/review');
const keys=['control','winner'],depths=['high','moderate'];
const hashes={},results={};
const hash=v=>createHash('sha256').update(v).digest('hex');
function check(p){hashes[p]=hash(source(p))}
function count(rows){return ['winner','tie','control'].map(k=>rows.filter(v=>v===k).length)}
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const median=xs=>xs.toSorted((a,b)=>a-b)[Math.floor(xs.length/2)];
const tally=xs=>xs.reduce((o,k)=>({...o,[k]:(o[k]||0)+1}),{});
const summarize=rows=>keys.map(k=>{
 const x=rows.map(v=>v[k]);
 return {n:x.length,pass:x.filter(v=>v.fail.length===0).length,failures:tally(x.flatMap(v=>v.fail)),
  ms:median(x.map(v=>v.ms)),rms:mean(x.map(v=>v.rms)),stairs:mean(x.map(v=>v.stairs)),
  shelves:mean(x.map(v=>v.coherent)),hard:x.filter(v=>v.hard.length).length};
});
for(const stage of ['one','two','tail','hold']){
 const order=read(stage+'/key'),votes=read(stage+'/votes');
 assert.equal(order.length,votes.length);
 results[stage]=order.map(({seed,depth,arms},i)=>{
  const [choice,note]=votes[i];
  assert.ok(['A','B','C','T'].includes(choice)&&note);
  return {depth,seed,choice:arms['ABC'.indexOf(choice)]??'tie',note,number:i+1,arms};
 });
 for(const p of ['key','votes','metrics'])check(stage+'/'+p+'.json');
}
const stats={},games=[],lit=[],scores=read('lit/votes'),order=read('lit/key');
for(const d of depths){
 const train=['one','two'].map(k=>tally(results[k].filter(r=>r.depth===d).map(r=>r.choice)));
 const winner=Object.entries(train[1]).sort((a,b)=>b[1]-a[1])[0];
 assert.ok(winner[1]>=3);
 assert.deepEqual(read('two/'+d+'/designs')[winner[0]].recipe.design,lock[d]);
 assert.deepEqual(read('tail/'+d+'/designs').winner.recipe.design,lock[d]);
 const f=fresh.summary[d];
 stats[d]={train,screen:f,distribution:summarize(read('fresh/metrics').filter(r=>r.d===d)),
  tail:count(results.tail.filter(r=>r.depth===d).map(r=>r.choice)),
  hold:count(results.hold.filter(r=>r.depth===d).map(r=>r.choice))};
 for(const group of ['tail','check']){
  const rows=read(group+'/'+d+'/solver');
  check(group+'/'+d+'/solver.json');
  for(let j=0;j<rows.length;j+=2){
   const pair=rows.slice(j,j+2),seed=pair[0].seed;
   assert.deepEqual(pair[0].actions,pair[1].actions);
   for(const row of pair){
    assert.ok(row.replay&&row.seed===seed&&row.sites>0);
    assert.equal(row.bedHash,hash(source(group+'/'+d+'/'+seed+'-'+row.name+'.f32')));
   }
   games.push({d,seed,group,homes:pair.map(v=>v.surviving),sites:pair.map(v=>v.sites),
    connected:pair.map(v=>v.spring.connected),placement:pair.map(v=>v.homes.map(a=>a.slice(0,2))),actions:pair[0].actions});
  }
 }
 for(const group of ['tail','hold','fresh','isolate']){
  const dir=group+'/'+d+'/',spec=read(dir+'gallery');
  check(dir+'clay/gallery-cameras.json');
  for(const seed of spec.dev)for(const arm of spec.variants)for(const a of spec.views)
   check(dir+'clay/'+seed+'-'+a+'-'+arm+'.png');
 }
}
for(const [index,{seed,depth,arms}] of order.entries()){
 const folder='lit/'+depth+'/'+seed+'/';
 if(!existsSync(path(folder+'timings.json')))continue;
 const t=read(folder+'timings');
 assert.equal(t.build,revision);assert.equal(t.sample.seed,seed);
 const pair=games.find(g=>g.seed===seed&&g.d===depth);
 assert.deepEqual(pair.actions[0].action,t.sample.action);
 const result={...t,depth,seed,number:index+1,pools:['a','b'].map(v=>pools(path(folder+v+'/rim')))};
 for(const v of ['a','b']){
  for(const p of ['live.png','eevee.png','cycles.png','scene.json','timing.json','cycles.json','eevee.json'])check(folder+v+'/rim/'+p);
  check(folder+v+'/worker.json');
 }
 if(scores[index]){
  const [preferences,note]=scores[index];
  assert.match(preferences,/^[ABT]{3}$/);
  result.preference=Array.from(preferences,k=>({a:'control',b:'winner'})[arms['AB'.indexOf(k)]]??'tie');
  result.note=note;result.aFirst=arms[0]==='a';
 }
 lit.push(result);
}
for(const p of ['plan','lock','fresh/review','fresh/marks','fresh/key','fresh/metrics','isolate/metrics','lit/key','lit/votes'])check(p+'.json');
const engines=['WebGPU','EEVEE','Cycles'];
const engineVotes=Object.fromEntries(engines.map((e,i)=>[e,count(lit.map(x=>x.preference?.[i]))]));
const medianTime=(side,k)=>{
 const sorted=lit.map(x=>x[side][k]).sort((a,b)=>a-b),mid=sorted.length>>1;
 return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
};
const rollup={
 elevated:lit.filter(x=>x.pools[1].count>x.pools[0].count).length,
 pools:[0,1].map(i=>lit.reduce((n,x)=>n+x.pools[i].count,0)),
 timings:['a','b'].map(side=>['completion','cadence','eevee','cycles'].map(k=>medianTime(side,k))),
 homeChanges:games.filter(x=>x.group==='tail'&&x.homes[0]!==x.homes[1]).length,
 relocation:games.filter(x=>x.group==='tail'&&x.placement[0].some(([a,b])=>!x.placement[1].some(([u,v])=>a===u&&b===v))).length,
};
const decision={rollup,id:plan.id,parent:plan.parent,revision,lock,status:seal?'rejected':'in progress',reuse:[],
 reason:'Fractures interrupt broad stairs but fragment too many ledges. The first spring changes home survival. Keep the existing defaults.',
 next:'Protect the long upper contact and concentrate breaks around the ends of tributaries. Keep the wash treatment separate. Check perched water on high slopes.',
 stats,engineVotes,lit,games};
const db={plan,results,decision,fresh,weak:read('fresh/weak')};
if(seal){
 for(const p of ['one','two','tail','hold','fresh','lit']){
  for(const f of ['key',p==='fresh'?'marks':'votes'])check(p+'/'+f+'.json');
 }
 for(const item of lit)check('lit/proof-'+item.number+'.png');
 assert.equal(new Set(lit.map(r=>r.depth+'/'+r.seed)).size,14);
 assert.equal(scores.length,14);
 for(const d of depths)assert.deepEqual(lit.filter(r=>r.depth===d).map(r=>r.seed),plan.weak[d]);
 const digest=hash(JSON.stringify(hashes));
 if(existsSync(path('hashes.json')))assert.deepEqual(read('hashes'),hashes);
 writeFileSync(path('hashes.json'),JSON.stringify(hashes,null,2));
 decision.digest=digest;
 writeFileSync(path('history.json'),JSON.stringify(db,null,2));
}
writeFileSync(path('decision.json'),JSON.stringify(decision,null,2));
writeFileSync(path('study.js'),'const study='+JSON.stringify(db)+';');
copyFileSync(path('../basin-006/field.css'),path('field.css'));
copyFileSync(new URL('./index.html',import.meta.url),path('index.html'));
console.log(lit.length,engineVotes,stats.high.train,stats.moderate.train,games.length);
