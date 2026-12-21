import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const base=process.argv[2],first=process.argv.includes('--first');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
try {
 const page=await browser.newPage({viewport:{width:1440,height:970}});
 page.on('pageerror',err=>{throw err});
 const settled=()=>page.waitForFunction(()=>[...document.querySelectorAll('video')].every(el=>el.readyState>=2&&!el.seeking));
 await page.goto(pathToFileURL(join(base,'index.html')).href);
 await settled();
 for(let k=0;k<(first?1:4);k++){
  if(k)await page.locator('nav button').nth(k).click();
  await settled();
  await page.click('#key');await settled();
  console.log('key',await page.textContent('#count'));
  const state=await page.evaluate(()=>[...document.querySelectorAll('video')].map(el=>[el.currentTime,el.duration]));
  assert.deepEqual(state[0],state[1]);
  assert.equal(Math.round(state[0][1]*30),[102,69,42,60][k]);
  if(!k)await page.screenshot({path:join(base,'review.jpg'),quality:92});
  await page.click('#next');await settled();await page.click('#prev');await settled();
  await page.click('#play');
  await page.waitForFunction(()=>document.getElementById('wide').currentTime>.3&&!document.getElementById('wide').paused);
  await page.waitForTimeout(Math.ceil(state[0][1]*1050));
  console.log('playback',await page.evaluate(()=>[...document.querySelectorAll('video')].map(el=>({t:el.currentTime,drops:el.getVideoPlaybackQuality().droppedVideoFrames}))));
  await page.click('#play');
  if(k>=2){
    await page.click('#alt');await settled();
    assert(await page.evaluate(()=>document.getElementById('wide').src.endsWith('-short-wide.mp4')));
    await page.click('#alt');await settled();
  }
 }
 await page.setViewportSize({width:390,height:844});
 await page.selectOption('#format','tall');await page.click('#overlay');
 await page.click('#key');await settled();
 await page.screenshot({path:join(base,'phone.jpg'),quality:93});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('OK');
} finally {await browser.close()}
