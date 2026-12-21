import {chromium} from 'playwright-core';
import {mkdir, writeFile, readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const [root,...seeds]=process.argv.slice(2);
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist','--enable-unsafe-webgpu']});
const shots=await readFile(new URL('./cut.js',import.meta.url),'utf8');
const sizes=[[1024,576],[450,800]];
async function scout(seed){
 const dir=resolve(root,seed);await mkdir(dir,{recursive:true});
 const p=await browser.newPage({viewport:{width:1024,height:576},reducedMotion:'no-preference'});
 const log=(...a)=>console.log(new Date().toISOString(),seed,...a);
 p.on('pageerror',e=>log(e.stack));p.on('console',m=>{if(!['debug','info'].includes(m.type()))log(m.text().slice(0,380))});
 await p.goto('http://127.0.0.1:5278/high-water-valley.html?still&seed='+seed);
 await p.addScriptTag({content:shots+';window.lens=pose;'});
 let last='';
 for(let i=0;i<180;i++){
   const [ready,status]=await p.evaluate(()=>[!!window.reel,document.body.dataset.status]);
   if(ready)break;
   if(status!==last)log(last=status);
   if(status?.startsWith("Error")||i===179)throw Error(status||'timeout');
   await p.waitForTimeout(1000)
 }
 const basin=Number(seed)>4294967295;
 const full=process.env.FULL_SCOUT==='yes'||basin||seed==='42';
 const delta=({42:[13,-1,-3],20280422:[-44,-1.15,24],20270102:[95,-2,44]})[seed];
 for(const tall of [0,1]){
   const [width,height]=sizes[tall];await p.setViewportSize({width,height});
   const times=[1.5,6.6,9,13.3,16,19.45,23,26.6,31.8,34.3];
   for(const j of process.env.LAYOUT_ONLY?(basin?[6,7]:[2]):(basin?[5,6,7,8,9]:full?[0,1,2,3,4]:[0,1,3])){
     for(const alt of (process.env.LAYOUT_ONLY?[0]:full?[0,1]:[0])){
       const file=(tall?'tall':'wide')+'-'+String(j+1).padStart(2,'0')+(alt?'-b':'')+'.jpg';
       const {image,state,pose}=await p.evaluate(({j,tall,alt,t,delta})=>{
         const v=window.reel;v.fit();
         const pose=window.lens(j,t,tall,alt);
         if(delta&&[1,2,3].includes(j)&&!window.fixed)for(let i=0;i<6;i++)pose[i]+=delta[i%3];
         const state=v.draw(t,pose);
         return {image:v.canvas.toDataURL('image/jpeg',.95),state,pose}
       },{j,tall,alt,delta,t:times[j]});
       log(file,state.step,pose);await writeFile(join(dir,file),Buffer.from(image.split(',')[1],'base64'))
     }
   }
 }
 await p.close();
}
try{for (const seed of seeds)await scout(seed)}finally{await browser.close()}
