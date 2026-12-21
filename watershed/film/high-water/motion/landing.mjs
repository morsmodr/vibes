import {chromium} from 'playwright-core';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const [url,folder]=process.argv.slice(2);
assert.equal(new URL(url).hostname,'127.0.0.1');
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'chrome',args:['--enable-gpu','--use-angle=metal']});
const notes=[];
try{
 for(const [width,height,whole] of [[1440,900,true],[390,844,true],[820,1180,false],[1366,768,false],[375,667,false]]){
  const tall=width/height<=.75;
  const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
  const errors=[],media=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('.mp4'))media.push(r.url())});
  await page.goto(url);
  await page.evaluate(async()=>{await document.fonts.ready;await document.querySelector('#watershed img').decode()});
  const v=page.locator('#watershed video');
  const motion=page.locator('#motion');
  const next=page.locator('nav a[href="#milky-way"]');
  const first=page.locator('nav a[href="#watershed"]');
  assert(await v.evaluate(el=>el.paused&&el.loop&&el.muted&&el.playsInline));
  assert.equal(media.length,0);
  const poster=await page.locator('#watershed img').evaluate(el=>el.currentSrc);
  assert.equal(poster.includes('-tall'),tall);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await next.click();await first.click();assert.equal(media.length,0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.08);
  const status=await v.evaluate(el=>({duration:el.duration,url:el.currentSrc,width:el.videoWidth,height:el.videoHeight}));
  assert.equal(status.duration,36);assert.equal(status.url.includes('-tall'),tall);
  if(whole){
    status.play=await v.evaluate(el=>new Promise((resolve,reject)=>{
      let prior=0,maxGap=0,frames=0;
      const limit=setTimeout(()=>reject(Error('No wrap')),51000);
      const check=(_,f)=>{
        frames++;
        if(prior>35&&f.mediaTime<1){
          clearTimeout(limit);
          const q=el.getVideoPlaybackQuality();
          resolve({frames,maxGap,last:prior,first:f.mediaTime,drops:q.droppedVideoFrames,total:q.totalVideoFrames});return;
        }
        if(prior>0)maxGap=Math.max(maxGap,f.mediaTime-prior);
        prior=f.mediaTime;
        el.requestVideoFrameCallback(check);
      };
      el.requestVideoFrameCallback(check);
    }));
  }
  await motion.click();assert(await v.evaluate(el=>el.paused));
  for(const f of (whole?[0,160,368,425,531,537,600,690,749,810,830,856,885,945,1056,1079]:[368,830])){
    await v.evaluate((el,f)=>new Promise(resolve=>{
      el.addEventListener('seeked',()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)),{once:true});
      el.currentTime=(f+.1)/30;
    }),f);
    await page.screenshot({path:join(folder,width+'-'+f+'.jpg'),quality:93});
  }
  await page.reload();
  assert(await v.evaluate(el=>el.paused));
  assert.equal(await motion.getAttribute('aria-label'),'Play motion');
  assert.deepEqual(errors,[]);
  notes.push({viewport:{width,height},poster,...status});
  console.log(notes.at(-1));
  await writeFile(join(folder,'playback.json'),JSON.stringify(notes,null,2));
  await page.close();
 }
} finally {await browser.close()}
