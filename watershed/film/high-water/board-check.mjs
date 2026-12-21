import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=process.argv[2];
const browser=await chromium.launch({channel:'chrome',args:['--disable-gpu']});
try{
 const p=await browser.newPage({viewport:{width:1440,height:945}});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('requestfailed',r=>{if(!r.failure().errorText.includes('ABORTED'))errors.push(r.url())});
 await p.goto(pathToFileURL(join(root,'board','index.html')).href);
 await p.waitForFunction(()=>window.review?.ready);
 await p.evaluate(()=>document.fonts.ready);
 assert.equal(await p.locator('#strip button').count(),10);
 await p.screenshot({path:join(root,'layout','room.jpg'),quality:94});
 await p.click('#prev');assert.equal(await p.evaluate(()=>review.at),1079);
 await p.click('#next');assert.equal(await p.evaluate(()=>review.at),0);
 await p.click('#strip button:nth-child(4)');
 await p.click('#study');
 await p.locator('#proof').evaluate(im=>im.decode());
 await p.screenshot({path:join(root,'layout','study.jpg'),quality:94});
 const data=await p.evaluate(async()=>{
   for(const d of studies)for(const view of d.views){
     const im=new Image();im.src='frames/'+d.name+'-'+view+'.jpg';await im.decode();
     if((im.naturalWidth<im.naturalHeight)!==d.vertical)throw Error(d.name);
   }
   for(const shape of ['wide','tall'])for(let i=0;i<10;i++)for(const suffix of ['','-b']){
     const im=new Image();im.src='frames/'+shape+'-'+String(i+1).padStart(2,'0')+suffix+'.jpg';await im.decode();
     if(Math.abs(im.naturalWidth/im.naturalHeight-(shape==='wide'?16/9:9/16))>.001)throw Error(im.src)
   }
   return studies.reduce((n,d)=>n+d.views.length,0);
 });
 await p.click('#flip');await p.click('#done');
 await p.click('#strip button:nth-child(8)');await p.click('#type');
 await p.setViewportSize({width:390,height:844});await p.click('#shape');
 await p.waitForFunction(()=>document.querySelector('#picture img:nth-child(2)').naturalHeight===800);
 assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth));
 await p.screenshot({path:join(root,'layout','room-phone.jpg'),quality:94});
 await p.click('#alternate');
 await p.evaluate(()=>review.seek(537));assert.equal(await p.evaluate(()=>document.querySelector('#picture img:nth-child(2)').style.opacity),'0.5');
 assert.deepEqual(errors,[]);console.log('Passed 40 boards, '+data+' matched stills, seam steps, switch, dissolve midpoint and mobile layout');
} finally {await browser.close()}
