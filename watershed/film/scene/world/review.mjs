// One packet per critic. Never send the key, the run record or raw filenames.
import {readFileSync,writeFileSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomInt,randomBytes} from 'node:crypto';
import {hash} from './benchmark.mjs';
import assert from 'node:assert/strict';
const [dir,id,mode,arg]=process.argv.slice(2);
assert.ok(/^[a-z0-9-]+$/.test(id));
const run=resolve(dir),packet=join(run,'review',id);
const read=p=>JSON.parse(readFileSync(p));
const write=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const keyPath=join(run,'key-'+id+'.json');
const make=()=>{
  const plan=read(join(run,'plan.json'));
  const tasks=[];
  if(mode==='clay'){
    for(const view of ['across','rim','reverse'])for(const seed of plan.review??plan.validation){
      tasks.push({seed,view,ref:'rim',engine:'clay'});
    }
  }else{
    assert.equal(mode,'lit');
    for(const view of ['ledge','rim','bend'])for(const engine of ['live','eevee','cycles'])
      tasks.push({seed:777,view,engine,ref:view});
  }
  // Balanced initial positions, then hidden oppositely ordered repeats.
  const shuffle=a=>{
    for(let j=a.length-1;j>0;j--){const k=randomInt(j+1);[a[k],a[j]]=[a[j],a[k]];}
    return a;
  };
  const offset=randomInt(2);
  const base=shuffle(tasks).map((task,j)=>({...task,left:(j+offset)%2}));
  const repeats=base.slice(0,Math.floor(tasks.length/3)).map((t,j)=>({...t,left:1-t.left,repeat:j}));
  const key=[...base,...shuffle(repeats)],cases=[];
  mkdirSync(packet,{recursive:true});
  for(const [i,t] of key.entries()){
    const {view,seed,engine,ref}=t;
    const files=engine==='clay'?[plan.review?'prior':'control','winner'].map(side=>join(run,'clay',seed+'-'+view+'-'+side+'.png')):
      [join(run,'control','tuned-'+view,engine+'.png'),join(run,'lit',view,engine+'.png')];
    const paths=[files[t.left],files[1-t.left],join(run,'../../../',ref,'target.png')];
    const images=paths.map(p=>{
      const name=randomBytes(8).toString('hex')+'.png';
      copyFileSync(p,join(packet,name));
      return name;
    });
    t.hashes=paths.map(p=>hash(readFileSync(p)));
    cases.push({images,mode});
  }
  const serial=hash(JSON.stringify(cases));
  write(keyPath,{serial,key,cases});
  writeFileSync(join(packet,'frames.js'),'const study='+JSON.stringify({serial,cases})+';');
  copyFileSync(new URL('./blind.html',import.meta.url),join(packet,'index.html'));
  console.log('Review packet',packet,serial);
};
function ingest(){
  const {key,cases,serial}=read(keyPath),votes=read(arg);
  assert.equal(votes.serial,serial);
  assert.equal(votes.items.length,key.length);
  const rows=key.map((task,i)=>{
    assert.deepEqual(task.hashes,cases[i].images.map(p=>hash(readFileSync(join(packet,p)))));
    const {choice,evidence}=votes.items[i];
    assert.ok(['A','B','tie'].includes(choice)&&typeof evidence==='string'&&evidence.trim().length>=12);
    const winner=choice==='tie'?'tie':(choice==='A'?task.left:1-task.left)?'candidate':'control';
    return {...task,choice,evidence,winner};
  });
  const primary=rows.filter(r=>r.repeat===undefined);
  const summary={votes:primary.length,positionA:primary.filter(r=>r.choice==='A').length,
    repeats:rows.length-primary.length,disagreements:rows.filter(r=>r.repeat!==undefined&&r.winner!==rows[r.repeat].winner).length};
  for(const k of ['candidate','control','tie'])summary[k]=primary.filter(r=>r.winner===k).length;
  write(join(run,'votes-'+id+'.json'),{serial,id,summary,rows});
  console.log(summary);
}
if(mode==='ingest')ingest();
else if(!existsSync(keyPath))make();
else throw Error('Review already sealed. Use another critic ID.');
