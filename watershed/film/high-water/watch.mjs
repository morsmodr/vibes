// Low-resolution editorial review only. Neither master rendering nor encoding.
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
const [folder,mode='preview']=process.argv.slice(2);
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu']})
try{
const p=await browser.newPage({viewport:{width:1392,height:925}})
p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))})
p.on('pageerror',e=>console.log(e.stack))
await p.goto('http://127.0.0.1:5278/film/high-water/'+(mode==='board'?'':'?live'))
await p.waitForFunction(()=>window.review?.ready,null,{timeout:180000})
await p.waitForTimeout(800)
console.log('ready')
for(const tall of [false,true]){
 if(tall){await p.click('#shape');await p.waitForTimeout(500)}
 const tag=tall?'tall':'wide';
 await p.evaluate(()=>review.seek(0));await p.waitForTimeout(300)
 await p.screenshot({path:join(folder,tag+'-ui.png')})
 if(mode==='board')continue;
 const data=await p.evaluate(async (all)=>{
   const r=window.review;
   const history=[];
   const play=()=>new Promise(resolve=>{
     r.play();const start=performance.now();
     function sample(t){
       history.push([r.at,Math.round(t-start)]);
       if(t-start<36500)requestAnimationFrame(sample);
       else {r.stop();resolve()}
     }
     requestAnimationFrame(sample)
   })
   if(all)await play();
   return history
 },mode==='watch'||mode==='both')
 await writeFile(join(folder,tag+'-timing.json'),JSON.stringify(data))
 console.log(tag,'playback',data.length,'ticks')
 const list=(mode==='every'||mode==='both')?Array.from({length:1080},(_,i)=>i):[0,1,30,90,113,114,154,160,169,205,224,225,275,308,309,355,411,434,435,495,523,530,537,545,557,600,644,645,700,749,750,795,809,810,814,828,842,855,887,914,915,950,983,984,1020,1040,1056,1072,1079];
 for(const f of list){
   const image=await p.evaluate(async ({f,tall})=>{
     const r=window.review;r.seek(f);
     const c=document.createElement('canvas');c.width=tall?216:512;c.height=tall?384:288;
     const ctx=c.getContext('2d');
     const mix=r.edit(f).mix;
     for(const [i,m] of r.media.entries()){
       if((!i&&mix===1)||(i&&!mix))continue;
       ctx.globalAlpha=i?mix:1;ctx.drawImage(m.contentWindow.reel.canvas,0,0,c.width,c.height)
     }
     return c.toDataURL('image/jpeg',.9)
   },{f,tall})
   await writeFile(join(folder,tag+'-'+String(f).padStart(4,'0')+'.jpg'),Buffer.from(image.split(',')[1],'base64'))
 }
}
}finally{await browser.close()}
