import {join} from 'node:path';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape} from './rock.mjs';
import {evaluate} from '../tail/measure.mjs';
import assert from 'node:assert/strict';
const root=process.argv[2];
const read=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,v)=>writeFileSync(join(root,p+'.json'),JSON.stringify(v,null,2));
const items=read('tail/metrics');
const results=[];
for(const d of ['high','moderate']){
 const dir='isolate/'+d;
 mkdirSync(join(root,dir),{recursive:true});
 const cfg=read('tail/'+d+'/designs').winner,full=cfg.recipe.design;
 const options={control:{...full,cut:0,breakup:0,facet:0,bench:0,wash:0},
   wash:{...full,cut:0,breakup:0,facet:0,bench:0},rock:{...full,wash:0},winner:full};
 const seeds=items.filter(r=>r.d===d).map(({seed})=>seed);
 save(dir+'/gallery',{dev:seeds,hold:[],variants:Object.keys(options),views:['across','rim']});
 for(const seed of seeds){
  const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
  const values={seed,d},data={};
  const row=items.find(r=>r.seed===seed&&r.d===d);
  for(const [name,design] of Object.entries(options)){
   const h=shape(f,{...cfg.recipe,design});
   if(row[name])assert.equal(hash(h),row[name].hash);
   const v=evaluate(h,{...f,weight:Uint8Array.from(f.mask,x=>1-x)},cfg.recipe.parent.brief);
   assert.deepEqual(v.hard,[]);
   data[name]=h;
   values[name]=v;
   writeFileSync(join(root,dir,seed+'-'+name+'.f32'),h);
  }
  let max=0;
  for(let i=0;i<65536;i++){
   max=Math.max(max,Math.abs(data.winner[i]-data.rock[i]-data.wash[i]+data.control[i]));
   if(f.mask[i])assert.equal(data.winner[i],b.h[i]);
  }
  assert.ok(max<1e-4);
  results.push({...values,max});
 }
}
save('isolate/metrics',results);
