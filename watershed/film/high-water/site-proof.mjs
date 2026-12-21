// Read the actual landing page with a local still in place of the poster.
// No site files are written. Never request a video, including the old film.
import {chromium} from 'playwright-core';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../../../landing/',import.meta.url));
const [base,study,device='desktop']=process.argv.slice(2);
const [width,height]=({desktop:[1440,900],phone:[390,844],small:[375,667],tablet:[820,1180]})[device];
const out=join(base,'layout');
await mkdir(out,{recursive:true});
const chrome=await chromium.launch({channel:'chrome',args:['--disable-gpu']});
try{
 const page=await chrome.newPage({viewport:{width,height},reducedMotion:'reduce'});
 const videos=[];
 await page.route('**/*',async route=>{
   const u=new URL(route.request().url()), path=u.pathname.slice(1)||'index.html';
   if(path.endsWith('.mp4'))videos.push(path);
   if(u.hostname!=='review.invalid'||path.includes('..'))return route.abort();
   if(/^media\/watershed(-tall)?\.(avif|jpg)$/.test(path))
     return route.fulfill({contentType:study.endsWith('.jpg')?'image/jpeg':'image/png',body:await readFile(study.endsWith('.jpg')?new URL('./frames/'+study,import.meta.url):join(base,study,'eevee.png'))});
   if(!/^(index.html|style.css|vibes.js|fonts\/bricolage-grotesque.woff2|front.svg)$/.test(path))return route.abort();
   return route.fulfill({path:join(root,path)});
 });
 await page.goto('http://review.invalid/');
 const info=await page.evaluate(async()=>{
    await document.fonts.ready;
    const img=document.querySelector('#watershed img');await img.decode();
    return {source:img.currentSrc,top:document.querySelector('#watershed h2').getBoundingClientRect().top,
      paused:document.querySelector('video').paused,links:document.querySelectorAll('nav li').length};
 });
 assert(info.paused && info.links>0 && !videos.length);
 console.log(device,study,info,'title starts at',Math.round(info.top/height*100)+'%');
 await page.screenshot({path:join(out,study+'-'+device+'.jpg'),quality:94});
} finally {await chrome.close()}
