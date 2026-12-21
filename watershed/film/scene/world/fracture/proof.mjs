import {chromium} from 'playwright-core';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
const root=process.argv[2],weak=JSON.parse(readFileSync(join(root,'plan.json'))).weak;
const file=join(root,'lit/key.json');
if(!existsSync(file)){
 const order=Array.from({length:14},(_,i)=>{
  const depth=i%2?'moderate':'high';
  return {depth,seed:weak[depth][i>>1],arms:randomInt(2)?['a','b']:['b','a']};
 });
 writeFileSync(file,JSON.stringify(order,null,2));
}
const rows=JSON.parse(readFileSync(file));
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
try {
 const page=await browser.newPage({viewport:{width:1536,height:640}});
 for(const [i,{depth,seed,arms}] of rows.entries()){
  const folder=join(root,'lit',depth,String(seed)),dest=join(root,'lit','proof-'+(i+1)+'.png');
  if(existsSync(dest)||!existsSync(join(folder,'timings.json')))continue;
  const panels=arms.map((v,j)=>['live','eevee','cycles'].map((e,k)=>{
   const bytes=readFileSync(join(folder,v,'rim',e+'.png'));
   return '<div><span>'+(i+1)+' '+('AB'[j])+' · '+['WebGPU','EEVEE','Cycles'][k]+'</span><img src="data:image/png;base64,'+bytes.toString('base64')+'"></div>';
  }).join('')).join('');
  await page.setContent('<style>body{margin:0;display:grid;grid-template-columns:repeat(3,1fr);background:#101413;color:white;font:14px/30px monospace}span{padding-left:10px}img{display:block;width:512px}</style>'+panels);
  await page.evaluate(()=>Promise.all([...document.images].map(s=>s.decode())));
  await page.locator('body').screenshot({path:dest});
  console.log(i+1);
 }
}finally{await browser.close()}
