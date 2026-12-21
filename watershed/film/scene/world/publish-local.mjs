// Assemble a local report only. No network access.
import {readFileSync,writeFileSync,copyFileSync,readdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {hash,bed} from './benchmark.mjs';
import {fields,sculpt} from './rules.mjs';
import {shape} from './scenario.mjs';
import assert from 'node:assert/strict';
const [path,mode]=process.argv.slice(2),dir=resolve(path);
const file=p=>join(dir,p),read=n=>JSON.parse(readFileSync(file(n+'.json')));
const plan=read('plan'),summary=read('summary'),depth=read('depth'),config=read('selection');
const save=(p,x)=>writeFileSync(file(p),JSON.stringify(x,null,2)+'\n');
const history=read('solver'),alt=read('alternate-check/solver');
const pairs=plan.review.map(seed=>{
  const base=history.filter(r=>r.seed===seed);
  const moderate=alt.filter(r=>r.seed===seed);
  assert.deepEqual(base[0].samples,moderate[0].samples);
  const sims=[...base,moderate[1]];
  for(const s of sims){
    assert.ok(s.replay&&s.homes.length===5);
    assert.deepEqual(s.actions,base[0].actions);
  }
  return {seed,sites:sims.map(s=>s.sites),homes:sims.map(s=>s.surviving),outlets:sims.map(s=>s.spring.connected)};
});
const digest=p=>hash(readFileSync(file(p)));
if(mode==='check'){
  const hashes=read('hashes');
  for(const [p,h] of Object.entries(hashes))assert.equal(digest(p),h,p);
  console.log('Matched',Object.keys(hashes).length,'files');
  for(const seed of plan.validation){
    const row=read('seeds/'+seed);
    const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
    assert.equal(hash(b.net.water),row.water);
    for(const [k,h] of Object.entries({game:b.h,prior:sculpt(f,plan.incumbent),
      high:shape(f,config.config.recipe),moderate:shape(f,config.alternate.recipe)}))assert.equal(hash(h),row[k].hash,k+' drift on '+seed);
  }
  console.log('Matched 256 evaluation grids on 64 seeds and their initial water.');
}else{
  if(existsSync(file('hashes.json')))throw Error('Run sealed');
  const decision={id:plan.id,parent:plan.parent,status:'rejected',reuse:[],
    reason:'The high setting failed terrain bands on '+(summary.high.n-summary.high.pass)+' seeds. Moderate walls lose shelf continuity. Sample home outcomes changed. WebGPU high completion exceeded 16.67 ms.',
    next:'Vary contact height with regional relief. Reduce repeated fluting with lateral fracture retreat. Recheck plantable land and preserve home options. Move these validation worlds to regression.',
    observations:'The facing upper wall holds an interrupted rim above the waterfall. The low wash remains soft. The main channel lacks the small broken reflections in both Blender engines visible in WebGPU.',
    limitations:'A structural pass is not a beauty or gameplay pass. The four random worlds received spring tests. Only the first was rendered in all three engines.'};
  save('decision.json',decision);
  save('archive.json',{rows:read('trials').map(t=>({recipe:{brief:plan.brief,profile:t.settings},score:t.score}))});
  writeFileSync(file('checks.js'),'const checks='+JSON.stringify({depth,pairs})+';');
  writeFileSync(file('field.css'),readFileSync(new URL('./report.html',import.meta.url),'utf8').split('<style>')[1].split('</style>')[0]);
  copyFileSync(new URL('./population.html',import.meta.url),file('index.html'));
  if(mode==='seal'){
    const results={};
    function visit(d){
      for(const e of readdirSync(file(d),{withFileTypes:true})){
        if(e.name.startsWith('.')||e.name.endsWith('.log'))continue;
        const p=join(d,e.name);
        if(e.isDirectory())visit(p);
        else if(e.isFile())results[p]=digest(p);
      }
    }
    visit('');
    save('hashes.json',results);
  }
}
