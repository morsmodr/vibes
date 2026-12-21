// Still-only practice views. Attach pose controls to the disposable Vite test page.
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [out,...list]=process.argv.slice(2);
await mkdir(out,{recursive:true});
const server=await createServer({plugins:[{name:'orbit-test',enforce:'pre',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+'\nwindow.pose=(x,y,z,tx,tz)=>{controls.target.set(tx,6,tz);camera.position.set(x,y,z);controls.update();};';
}}],server:{host:'127.0.0.1',hmr:false,watch:null},cacheDir:join(out,'cache')});
await server.listen();
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu','--enable-unsafe-webgpu']});
try{
 for(const id of list){
  const page=await browser.newPage({viewport:{width:1056,height:768},deviceScaleFactor:1});
  page.on('pageerror',err=>console.error(err.message));
  page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180))});
  await page.goto(server.resolvedUrls.local[0]+'?landscape='+(id.startsWith('a')?'alpine':'basin')+'&seed='+id.slice(1));
  await page.waitForFunction(()=>window.watershed?.game&&window.pose&&document.documentElement.dataset.landed==='true',null,{timeout:100000});
  const state=await page.evaluate(()=>[watershed.renderer,watershed.game.homes.length]);
  assert.deepEqual(state,['webgpu',5]);
  for(const [k,args] of Object.entries({reverse:[-108,91,-95,0,100],out:[68,104,-113,0,96],flank:[-67,102,-80,97,32],corner:[-37,165,-38,90,90]})){
   await page.evaluate(async args=>{window.pose(...args);for(let i=0;i<9;i++)await new Promise(requestAnimationFrame)},args);
   await page.locator('#view').screenshot({path:join(out,id+'-'+k+'.png'),timeout:20000});
   console.log(id,k);
  }
  await page.close();
 }
}finally{await browser.close();await server.close()}
