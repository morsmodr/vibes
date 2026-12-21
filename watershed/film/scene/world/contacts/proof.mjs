import {chromium} from 'playwright-core';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
const [root,stage]=process.argv.slice(2),pilot=stage==='pilot';
const scales=stage==='scale'?JSON.parse(readFileSync(join(root,'scale/results.json'))):null;
const weak=JSON.parse(readFileSync(join(root,'plan.json')))[pilot?'train':'weak'];
function shuffle(a){
 for(let i=a.length-1;i>0;i--){
  const j=randomInt(i+1);
  [a[i],a[j]]=[a[j],a[i]];
 }
 return a;
}
const file=join(root,stage,'key.json');
if(!existsSync(file)){
 const order=scales?scales.map(r=>({seed:r.seed,arms:shuffle(['a','b','c'])})):Array.from({length:weak.high.length*2},(_,i)=>{
  const depth=i%2?'moderate':'high';
  return {depth,seed:weak[depth][i>>1],arms:shuffle(pilot?['control','facet','bench']:['control','seven','winner'])};
 });
 writeFileSync(file,JSON.stringify(order,null,2));
}
const rows=JSON.parse(readFileSync(file));
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
try {
 const page=await browser.newPage({viewport:{width:1536,height:956}});
 for(const [i,{depth,seed,arms}] of rows.entries()){
  const folder=join(root,stage,depth??'',String(seed)),dest=join(root,stage,'proof-'+(i+1)+'.png');
  if(existsSync(dest)||!scales&&!existsSync(join(folder,'timings.json')))continue;
  const panels=arms.map((v,j)=>['live','eevee','cycles'].map((e,k)=>{
   const base=v==='control'||v==='seven'?
    (pilot?join(root,'../basin-006',depth,'lit/b'):join(root,'../basin-007/lit',depth,String(seed),v==='control'?'a':'b')):
    join(folder,v);
   const bytes=readFileSync(scales?join(root,scales[i].paths[v],scales[i].shot,e+'.png'):join(base,'rim',e+'.png'));
   return '<div><span>'+(i+1)+' '+('ABC'[j])+' · '+['WebGPU','EEVEE','Cycles'][k]+'</span><img src="data:image/png;base64,'+bytes.toString('base64')+'"></div>';
  }).join('')).join('');
  await page.setContent('<style>body{margin:0;display:grid;grid-template-columns:repeat(3,1fr);background:#101413;color:white;font:14px/30px monospace}span{padding-left:10px}img{display:block;width:512px}</style>'+panels);
  await page.evaluate(()=>Promise.all([...document.images].map(s=>s.decode())));
  await page.locator('body').screenshot({path:dest});
  console.log(i+1);
 }
}finally{await browser.close()}
