import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape as prior} from '../tail/geology.mjs';
import {evaluate} from '../tail/measure.mjs';
import {ripple} from '../tail/trace.mjs';
import {version,shape} from './rock.mjs';
import {seededRandom} from '../../../../src/random.ts';
import assert from 'node:assert/strict';
const [dir,stage]=process.argv.slice(2),root=resolve(dir);
const read=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,v)=>writeFileSync(join(root,p+'.json'),JSON.stringify(v,null,2));
const six=p=>read('../basin-006/'+p),depths=['high','moderate'];
const plan6=six('plan'),control=six('run').configs;
const weak=Object.fromEntries(depths.map(d=>[d,six('screen/'+d).weak.map(v=>v.seed)]));
const banned=new Set([...plan6.train,...plan6.regression,...plan6.validation,...read('../../development'),...read('../basin-005/plan').dev]);
const reserved=new Set(read('../../reserved').commitments),rng=seededRandom(76917236),fresh=[];
while(fresh.length<64){
 const s=Math.floor(rng()*2**32);
 if(banned.has(s)||reserved.has(hash('Basin sealed '+s)))continue;
 banned.add(s);fresh.push(s);
}
const train=[3598589127,684395129,31217829,1256138550,1259];
const plan={id:'basin-007',parent:'basin-006',weak,train,fresh,control,review:['across','rim','reverse'],
 objective:'Choose by blind clay views. Retain every visually weak world. No scoring bonus for more shelves.',
 guard:'Original spring cuts and two-cell buffer fixed. Dry tributaries may change. Re-run worker.'};
if(!existsSync(join(root,'plan.json')))save('plan',plan);
else assert.deepEqual(plan,read('plan'));
const candidate=(cut,scale,breakup,wash,facet)=>({cut,scale,breakup,wash,facet});
const rounds={
 one:{base:null,major:candidate(.79,14,.56,.93,.6),minor:candidate(.57,8,.74,.78,.92)},
 two:{...(existsSync(join(root,'two.json'))?read('two'):{} )},
};
const testing=['tail','fresh','check','hold'].includes(stage);
const lock=testing?read('lock'):null;
const records=[];
for(const d of depths){
 const variants=testing?{control:null,winner:lock[d]}:rounds[stage];
 const dev=stage==='hold'?read('fresh/weak')[d]:stage==='tail'?weak[d]:stage==='fresh'?fresh:stage==='check'?[2805221339,1259]:train;
 const path=stage+'/'+d;
 mkdirSync(join(root,path),{recursive:true});
 const designs=Object.fromEntries(Object.entries(variants).map(([v,design])=>[v,design?{version,recipe:{parent:control[d].recipe,design}}:control[d]]));
 save(path+'/gallery',{dev,hold:[],variants:Object.keys(variants),views:stage==='fresh'?['across']:plan.review});
 if(testing)save(path+'/selection',{dev,hold:[],baseline:control[d],version,final:{recipe:designs.winner.recipe}});
 save(path+'/designs',designs);
 for(const seed of dev){
  const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
  const record={d,seed,water:hash(b.net.water),springs:b.net.springs};
  const low=Uint8Array.from(b.h,(v,i)=>+(v<9&&[-2,0,2].every(j=>!f.mask[i+j]&&b.h[i+j]<9)));
  for(const [key,spec] of Object.entries(designs)){
   const t=performance.now(),h=(spec.version===version?shape:prior)(f,spec.recipe);
   const ms=performance.now()-t;
   const result=evaluate(h,{...f,weight:Uint8Array.from(f.mask,x=>1-x)},control[d].recipe.brief);
   assert.deepEqual(result.hard,[],seed+' '+key);
   if(['base','control'].includes(key)&&plan6.validation.includes(seed))assert.equal(result.hash,six('seeds/'+seed)[d].b.hash);
   const {rms,peak}=ripple(h,low);
   record[key]={...result,rms,peak,ms};
   writeFileSync(join(root,path,seed+'-'+key+'.f32'),h);
  }
  records.push(record);
 }
}
save(stage+'/metrics',records);
console.log(stage,records.length);
