// Native-pixel comparison. Reuse the hidden ordering from the wide review.
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const [root,num,x,y]=process.argv.slice(2),i=Number(num)-1;
const read=name=>JSON.parse(readFileSync(join(root,'scale',name+'.json')));
const r=read('results')[i],arms=read('key')[i].arms;
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const html=arms.map((v,j)=>['live','eevee','cycles'].map(e=>{
  const p=join(root,r.paths[v],r.shot,e+'.png');
  return '<div><b>'+('ABC'[j])+' · '+e+'</b><img src="data:image/png;base64,'+readFileSync(p).toString('base64')+'"></div>';
 }).join('')).join('');
 await page.setContent('<style>body{display:grid;grid-template-columns:repeat(3,480px);margin:0}div{width:480px;height:300px;overflow:hidden;position:relative}b{position:absolute;z-index:1;color:white;background:#000b;padding:6px;font:14px monospace}img{position:absolute;left:-'+Number(x)+'px;top:-'+Number(y)+'px}</style>'+html);
 await page.evaluate(()=>Promise.all([...document.images].map(s=>s.decode())));
 await page.locator('body').screenshot({path:join(root,'scale','crop-'+num+'.png')});
}finally{await browser.close()}
