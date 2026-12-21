import {readFileSync,writeFileSync,copyFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]);
const read=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,x)=>writeFileSync(join(root,p+'.json'),JSON.stringify(x,null,2));
const plan=read('plan'),run=read('run');
const decision={id:plan.id,parent:plan.parent,build:run.build,reuse:[],accepted:false,status:'rejected',
 reason:'Reject both for scored play. High adds stairs. Moderate changes settlement survival and misses visual defects.',
 next:'Test broken contacts on high walls and decouple settlement choice from remote dry terrain. Isolate the floor before altering erosion.',
 locked:run.locked,swaps:0,consistent:0};
const results={},digests={};
const check=p=>{
 const file=join(root,p);
 assert.ok(existsSync(file),file);
 digests[p]=createHash('sha256').update(readFileSync(file)).digest('hex');
};
const counts=xs=>[1,0,-1].map(v=>xs.filter(x=>Math.sign(x.b-x.a)===v).length);
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
for(const depth of ['high','moderate']){
 const {groups,cohort}=read(depth+'/summary'),lit=read(depth+'/lit'),games=read(depth+'/games/solver');
 const {all,weak}=read('screen/'+depth),rows={};
 groups.visual=weak.map(r=>r.seed);
 assert.equal(lit.build,run.build);
 assert.equal(lit.sample.seed,groups.known[0]);
 for(const side of ['a','b'])for(const name of ['live','cycles','eevee'])check(depth+'/lit/'+side+'/rim/'+name+'.png');
 for(const prefix of ['','extra/']){
  const key=read(prefix+'key'),votes=read(prefix+'votes');
  assert.equal(votes.length,key.length);
  key.forEach(({depth:d,seed,arms,repeat},i)=>{
   if(d!==depth)return;
   const [left,right,note]=votes[i],a=votes[i][arms.indexOf('a')],b=votes[i][arms.indexOf('b')];
   assert.ok(note&&[a,b].every(x=>Number.isInteger(x)&&x>=1&&x<=5));
   if(repeat!==undefined){
    assert.deepEqual(arms,key[repeat].arms.toReversed());
    assert.equal(seed,key[repeat].seed);
    decision.swaps++;
    if(Math.sign(a-b)===Math.sign(rows[seed].a-rows[seed].b))decision.consistent++;
    return;
   }
   assert.ok(!rows[seed]);
   const path=prefix+depth+'/clay/'+seed+'-';
   for(const angle of ['across','rim','reverse'])for(const v of ['a','b'])check(path+angle+'-'+v+'.png');
   rows[seed]={path,a,b,note,first:arms[0],sheet:prefix+'jury/'+(1+5*Math.floor(i/5))+'.png',
    number:i+1,mark:all.find(r=>r.seed===seed)?.mark,stats:read('seeds/'+seed)[depth]};
  });
 }
 const pairs={};
 for(const g of games){
  const v=g.name==='control'?'a':'b';
  assert.equal(g.bedHash,rows[g.seed].stats[v].hash);
  assert.ok(g.replay&&g.editAllowed);
  (pairs[g.seed]??={})[v]={plantable:g.plantable,sites:g.sites,homes:g.surviving,actions:g.actions};
 }
 for(const pair of Object.values(pairs))assert.deepEqual(pair.a.actions,pair.b.actions);
 const ratings=all.map(({seed,mark})=>({mark,...read('seeds/'+seed)[depth].b}));
 assert.deepEqual(all.map(x=>x.seed).sort(),[...plan.validation].sort());
 const calibration=[1,2,3,4,5].map(mark=>{
  const set=ratings.filter(v=>v.mark===mark);
  return {mark,n:set.length,passed:set.filter(r=>!r.fail.length).length,
   means:Object.fromEntries(['score','stairs','grooved','smooth','coherent','rms'].map(k=>[k,set.length?mean(set.map(r=>r[k])):null]))};
 });
 const votes=Object.fromEntries(Object.entries(groups).map(([k,ids])=>[k,counts(ids.map(s=>rows[s]))]));
 const metrics={votes,calibration,overlap:groups.visual.filter(x=>groups.candidate.includes(x)).length,
   visualPass:groups.visual.filter(x=>!rows[x].stats.b.fail.length).length,
   total:counts(Object.values(rows)),fresh:cohort.fresh,regression:[cohort.regression.a.pass,cohort.regression.b.pass],pairs,lit};
 decision[depth]=metrics;
 results[depth]={...metrics,groups,rows,all};
 console.log(depth,metrics.total,votes,metrics.visualPass,metrics.overlap,calibration.map(x=>[x.n,x.passed,x.means.score]));
}
for(const p of ['plan','run','votes','key','extra/votes','extra/key','training/review','screen/order','screen/marks','ripples'])check(p+'.json');
for(const seed of [...plan.regression,...plan.validation])check('seeds/'+seed+'.json');
for(const depth of ['high','moderate']){
 for(const path of ['summary','lit','games/solver','gallery'])check(depth+'/'+path+'.json');
 check('screen/'+depth+'.json');
 for(const seed of plan.validation)check('screen/clay/'+seed+'-across-'+depth+'.png');
}
if(existsSync(join(root,'digests.json')))assert.deepEqual(digests,read('digests'));
else save('digests',digests);
decision.digest=createHash('sha256').update(JSON.stringify(digests)).digest('hex');
save('decision',decision);
console.log('Reversed comparisons',decision.consistent,decision.swaps);
writeFileSync(join(root,'review.js'),'const study='+JSON.stringify(results)+';');
copyFileSync(join(root,'../basin-005/field.css'),join(root,'field.css'));
copyFileSync(new URL('./report.html',import.meta.url),join(root,'index.html'));
