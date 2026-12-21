// Keep general orchestration outside the frozen search implementation. All
// outputs stay in a study library outside the game. One writer per run.
import {readFileSync,writeFileSync,readdirSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {hash} from './benchmark.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const [stage,library,planPath]=process.argv.slice(2);
const root=resolve(library),refs=dirname(root),runs=join(root,'runs');
const read=p=>JSON.parse(readFileSync(p));
const save=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const planFile=resolve(planPath||join(here,'basin-004.json'));
const plan=read(planFile),pilot=read(join(here,'pilot.json'));
assert.match(plan.id,/^[a-z][a-z0-9-]{1,60}$/);
const out=join(runs,plan.id);
const call=(...args)=>execFileSync(process.execPath,['--no-warnings','--experimental-strip-types',...args],{cwd:here,stdio:'inherit'});
const lab=mode=>call('lab.mjs',mode,root,planFile);
const reserved=join(root,'reserved.json');
const existing=()=>readdirSync(runs).filter(x=>existsSync(join(runs,x,'plan.json'))).map(x=>read(join(runs,x,'plan.json')));
function splits(){
  const prior=new Set([...pilot.dev,...pilot.regression,...read(join(root,'development.json'))]);
  for(const r of existing())if(r.id!==plan.id)
    for(const seed of [...r.dev,...r.regression,...r.validation])prior.add(seed);
  const blocked=new Set(read(reserved).commitments);
  for(const s of [...plan.dev,...plan.regression,...plan.validation])
    assert.ok(!blocked.has(hash('Basin sealed '+s)),'A reserved test seed cannot enter research');
  if(!existsSync(join(out,'plan.json')))
    for(const s of plan.validation)assert.ok(!prior.has(s),'Previously exposed validation seed '+s);
}
function init(){
  mkdirSync(runs,{recursive:true});
  lab('verify');
  if(!existsSync(reserved)){
    const used=new Set([...pilot.dev,...pilot.regression,...existing().flatMap(p=>[...p.dev,...p.regression,...p.validation])]);
    const values=new Set();
    while(values.size<64){
      const x=randomBytes(4).readUInt32LE();
      if(!used.has(x))values.add(x);
    }
    // Sealed by workflow. Only the final evaluation owner opens this file.
    const final=join(root,'final-test.do-not-open.json');
    if(!existsSync(final))writeFileSync(final,JSON.stringify([...values]),{mode:0o600,flag:'wx'});
    save(reserved,{commitments:read(final).map(s=>hash('Basin sealed '+s))});
  }
  const registry=join(root,'dataset.json');
  if(!existsSync(registry)){
    const {subjects,common,medium}=read(join(refs,'brief.json'));
    const targets=Object.entries(pilot.targets).map(([id,v])=>({
      ...v,id,description:subjects.find(x=>x[0]===id),path:'../'+id+'/target.png'}));
    save(registry,{version:1,medium,common,targets,clay:pilot.clay,sections:pilot.sections,
      failures:pilot.failures,preferences:pilot.preferences,source:pilot.source});
  }
  const corpus=join(root,'development.json');
  if(!existsSync(corpus)){
    const seeds=new Set(pilot.dev),reservedIds=new Set(read(reserved).commitments);
    const prior=new Set([...pilot.regression,...existing().flatMap(p=>[...p.regression,...p.validation])]);
    for(let i=1;seeds.size<256;i++){
      const s=Math.imul(i,2654435761)>>>0;
      if(!prior.has(s)&&!reservedIds.has(hash('Basin sealed '+s)))seeds.add(s);
    }
    save(corpus,[...seeds]);
  }
  const history=join(runs,pilot.id);
  mkdirSync(history,{recursive:true});
  if(!existsSync(join(history,'record.json')))copyFileSync(join(here,'pilot.json'),join(history,'record.json'));
  console.log('Dataset ready. Six targets, 256 development pool entries, 64 final seeds reserved.');
}
function gate(){
  splits();
  assert.deepEqual(read(join(out,'plan.json')),plan);
  const source=read(join(out,'source.json'));
  for(const [p,digest] of Object.entries(source.code))
    assert.equal(hash(readFileSync(join(here,p))),digest,p+' drift');
  const lock=read(join(out,'selection.json'));
  assert.deepEqual(lock.final.recipe,read(join(out,'archive.json')).rows[lock.final.index].recipe);
  const rev=execFileSync('git',['rev-parse','HEAD'],{cwd:here,encoding:'utf8'}).trim();
  if(stage==='stills'||stage==='solver'||stage==='clay'){
    // Documentation and new review tooling can be newer than the engine.
    execFileSync('git',['diff','--exit-code',source.revision,'--','../../../src','../basin','../*.js','../*.mjs','../*.py'],{cwd:here});
    if(stage==='stills')assert.equal(rev,source.revision,'Recreate a detached worktree for the pinned still build');
  }
}
if(existsSync(join(out,'hashes.json'))&&!['init','verify','check'].includes(stage))
  throw Error('Read-only run. Choose a new ID and parent.');
switch(stage){
  case 'init':init();break;
  case 'verify':lab('verify');break;
  case 'search':splits();lab('search');break;
  case 'validate':case 'check':gate();lab(stage);break;
  case 'solver':gate();call('../basin/solver.mjs',out,'--resume');break;
  case 'clay':
    gate();
    for(const split of ['train','validate'])call('../basin/clay.mjs',out,join(out,'clay'),split);
    break;
  case 'stills':
    gate();
    assert.ok(existsSync(join(out,'votes-clay-study.json')),'Complete clay review first');
    call('../basin/sample.mjs',out,join(refs,'search.json'));
    execFileSync(process.env.BLENDER_PYTHON||'/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13',
      ['stills.py',out],{cwd:here,stdio:'inherit'});
    break;
  default:throw Error('Use init, verify, search, validate, check, clay, solver or stills');
}
