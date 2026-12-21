import {readFileSync,writeFileSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomInt} from 'node:crypto';
import {bed,hash} from '../benchmark.mjs';
import {fields} from '../rules.mjs';
import {shape} from './geology.mjs';
import {shape as prior} from '../scenario.mjs';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]),action=process.argv[3];
const read=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const save=(p,o)=>writeFileSync(join(root,p+'.json'),JSON.stringify(o,null,2));
const plan=read('plan'),run=read('run'),depths=['high','moderate'];
const folder=join(root,'screen');
mkdirSync(folder,{recursive:true});
if(action==='prepare'){
 const order=[];
 for(const seed of plan.validation){
   const row=read('seeds/'+seed),b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net);
   for(const depth of depths){
     const h=shape(f,run.configs[depth].recipe);
     assert.equal(hash(h),row[depth].b.hash);
     writeFileSync(join(folder,seed+'-'+depth+'.f32'),h);
     order.push({seed,depth});
   }
 }
 for(let i=order.length-1;i>0;i--){const j=randomInt(i+1);[order[i],order[j]]=[order[j],order[i]];}
 if(!existsSync(join(folder,'order.json')))save('screen/order',order);
 save('screen/gallery',{dev:plan.validation,hold:[],variants:depths,views:['across']});
}else if(action==='sheets'){
 const order=read('screen/order');
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  for(let i=0;i<order.length;i+=16){
    const html=order.slice(i,i+16).map(({seed,depth},j)=>{
      const bytes=readFileSync(join(folder,'clay',seed+'-across-'+depth+'.png'));
      return '<div><b>'+(i+j+1)+'</b><img src="data:image/png;base64,'+bytes.toString('base64')+'"></div>';
    });
    await page.setContent('<style>body{margin:0;display:grid;grid-template-columns:repeat(4,1fr);color:white;background:#000}div{position:relative}b{position:absolute;left:4px;top:4px;background:#0009;padding:3px}img{display:block;width:320px;height:180px;box-sizing:border-box;border:1px solid #111}</style>'+html.join(''));
    await page.screenshot({path:join(folder,(i+1)+'.png')});
  }
 }finally{await browser.close()}
}else if(action==='select'){
 const order=read('screen/order'),marks=read('screen/marks');
 assert.equal(marks.length,128);
 const records=order.map((x,i)=>({...x,mark:marks[i],number:i+1}));
 for(const depth of depths){
  const all=records.filter(x=>x.depth===depth);
  const weak=all.toSorted((a,b)=>a.mark-b.mark).slice(0,7);
  save('screen/'+depth,{all,weak});
  const dir=join(root,'extra',depth);
  mkdirSync(dir,{recursive:true});
  const dev=[];
  for(const {seed} of weak){
   if(existsSync(join(root,depth,'clay',seed+'-across-b.png')))continue;
   const b=bed(seed),f=fields(b.natural,b.h,256,b.key,b.net),h=prior(f,plan.before[depth]);
   assert.equal(hash(h),read('seeds/'+seed)[depth].a.hash);
   writeFileSync(join(dir,seed+'-a.f32'),h);
   copyFileSync(join(folder,seed+'-'+depth+'.f32'),join(dir,seed+'-b.f32'));
   dev.push(seed);
  }
  save('extra/'+depth+'/gallery',{dev,hold:[],variants:['a','b']});console.log(depth,weak);
 }
}
