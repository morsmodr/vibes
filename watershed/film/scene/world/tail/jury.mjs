// Generate static, anonymous inspection sheets. Reviewer receives numbered
// pages only, no key. Both arms of a trial use the same angle and zoom.
import {chromium} from 'playwright-core';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomInt} from 'node:crypto';
import {hash} from '../benchmark.mjs';
const [folder,phase]=process.argv.slice(2),out=resolve(folder),training=phase==='training';
const base=training?join(out,phase):out;
const jury=join(base,'jury');mkdirSync(jury,{recursive:true});
const file=join(base,'key.json'),cases=[];
const get=p=>JSON.parse(readFileSync(p));
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;};
for(const depth of ['high','moderate']){
 const ids=get(join(base,depth,'gallery.json')).dev;
 const offset=randomInt(2);
 for(const [i,seed] of shuffle(ids).entries()){
   const arms=training?shuffle(['one','two','base']):[(i+offset)%2?'a':'b',(i+offset)%2?'b':'a'];
   cases.push({depth,seed,arms});
 }
}
shuffle(cases);
if(!training)cases.push(...shuffle(cases.slice(0,4).map((t,i)=>({...t,repeat:i,arms:t.arms.toReversed()}))));
if(!existsSync(file))writeFileSync(file,JSON.stringify(cases,null,2));
const order=get(file);
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:training?1440:1344,height:1080}});
 const step=training?2:5;
 for(let i=0;i<order.length;i+=step){
  const batch=order.slice(i,i+step);
  const blocks=batch.map(({depth,seed,arms},j)=>{
    const src=(k,v)=>'data:image/png;base64,'+readFileSync(join(base,depth,'clay',[seed,v,k].join('-')+'.png')).toString('base64');
    return '<section>'+arms.map((k,n)=>'<div><span>'+(i+j+1)+' '+('ABC'[n])+'</span>'+
      ['across','rim','reverse'].map(v=>'<img src="'+src(k,v)+'">').join('')+'</div>').join('')+'</section>';
  });
  await page.setContent('<style>*{box-sizing:border-box}body{margin:0;background:#111;color:white;font:16px monospace}section{display:flex}div{position:relative;border:1px solid #111}span{position:absolute;left:4px;top:4px;background:#111d;padding:3px}img{display:inline-block;width:33.333%;vertical-align:top}'+(training?'div{width:480px}img{width:50%}img:first-of-type{width:100%}':'div{width:672px}img{width:26%}img:first-of-type{width:48%}')+'</style>'+blocks.join(''));
  await page.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())));
  const path=join(jury,String(i+1)+'.png');
  await page.locator('body').screenshot({path});
  console.log(i+1,hash(readFileSync(path)).slice(0,10));
 }
}finally{await browser.close()}
