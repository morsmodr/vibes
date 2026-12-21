import {chromium} from 'playwright-core'
import {writeFileSync,existsSync,createReadStream,statSync} from 'node:fs'
import {resolve,extname} from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const out=resolve(process.argv[2]),qa=out+'/qa'
const check=process.argv[3]||'web'
const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname.replace(/^\//,'')||'index.html'
 const path=resolve(out,name)
 if(!path.startsWith(out+'/')||!existsSync(path)||!statSync(path).isFile()){res.writeHead(404).end();return}
 const size=statSync(path).size
 const mime={'.mp4':'video/mp4','.html':'text/html','.woff2':'font/woff2','.jpg':'image/jpeg','.avif':'image/avif'}[extname(path)]
 const match=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
 const start=match?+match[1]:0,end=match?.[2]?Math.min(+match[2],size-1):size-1
 if(start>end)return res.writeHead(416).end()
 const h={'Content-Type':mime||'application/octet-stream','Accept-Ranges':'bytes','Content-Length':end-start+1}
 if(match)h['Content-Range']='bytes '+start+'-'+end+'/'+size
 res.writeHead(match?206:200,h)
 const stream=createReadStream(path,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res)
})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const host='http://127.0.0.1:'+server.address().port
const reports=[];let b
try{
 b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required']})
 for(const tall of [false,true]){
  const size=tall?{width:540,height:960}:{width:1280,height:720}
  const p=await b.newPage({viewport:size,deviceScaleFactor:2,reducedMotion:'no-preference'})
  const entries=check==='masters'?['master']:['av1','hevc','h264']
  for(const codec of entries){
   const url=host+(codec==='master'?'/masters/High-Water-III-'+(tall?'tall':'wide')+'.mp4':'/'+(check==='compact'?'compact':'media')+'/watershed'+(tall?'-tall':'')+(codec==='h264'?'':'.'+codec)+'.mp4')
   await p.setContent('<video loop muted playsinline style="position:fixed;inset:0;width:100%;height:100%;object-fit:cover"></video>')
   const result=await p.evaluate(async ({url,seam})=>{
    const v=document.querySelector('video'),raf=()=>new Promise(requestAnimationFrame)
    v.src=url
    const cap=async ms=>{const then=performance.now();while(v.currentTime<ms){if(performance.now()-then>18000||v.error)throw Error('Stalled');await raf()}}
    await v.play();await cap(8)
    const {totalVideoFrames,droppedVideoFrames}=v.getVideoPlaybackQuality()
    const stats={width:v.videoWidth,height:v.videoHeight,duration:v.duration,seconds:v.currentTime,totalVideoFrames,droppedVideoFrames,wraps:[]}
    if(seam)for(let i=0;i<3;i++){
      v.currentTime=34.75
      await new Promise(ok=>v.addEventListener('seeked',ok,{once:true}))
      const then=performance.now()
      const q=v.getVideoPlaybackQuality().droppedVideoFrames
      let last=v.currentTime,wrapped=false
      while(performance.now()-then<4800){
        await raf()
        if(last>35.6&&v.currentTime<.3)wrapped=true
        last=v.currentTime
        if(wrapped&&last>.75)break
      }
      stats.wraps.push({wrapped,ms:Math.round(performance.now()-then),dropped:v.getVideoPlaybackQuality().droppedVideoFrames-q})
    }
    v.pause();return stats
   },{url,seam:codec==='av1'||codec==='master'}).catch(e=>({error:e.message.slice(0,200)}))
   reports.push({tall,codec,...result})
   console.log('Playback',tall,codec,JSON.stringify(result))
   writeFileSync(qa+'/'+check+'-playback.json',JSON.stringify(reports,null,2))
  }
  if(check==='web'){
   const errors=[];p.on('pageerror',e=>errors.push(e.message))
   await p.setViewportSize(tall?{width:390,height:844}:{width:1440,height:900})
   await p.goto(host+'/?web&overlay'+(tall?'&phone':''))
   await p.waitForFunction(()=>document.querySelector('video').currentTime>.2)
   await p.evaluate(()=>document.querySelector('video').pause())
   for(const [name,t] of [['arrival',1.5],['bank',23],['gate',27.9]]){
    await p.evaluate(async t=>{const v=document.querySelector('video');v.currentTime=t;await new Promise(ok=>v.onseeked=ok)},t)
    await p.waitForTimeout(220)
    await p.locator('#stage').screenshot({path:qa+'/'+(tall?'mobile':'laptop')+'-'+name+'.jpg',quality:90,type:'jpeg',scale:'css'})
   }
   const test=await p.evaluate(()=>{const el=document.querySelector('#stage'),v=document.querySelector('video');return {ratio:el.clientWidth/el.clientHeight,src:v.currentSrc,overflow:document.documentElement.scrollWidth-innerWidth}})
   console.log('Layout',test)
   assert(!errors.length&&!test.overflow&&Math.abs(test.ratio-(tall?390/844:16/9))<.01)
  }
  await p.close()
 }
}finally{await b?.close();server.closeAllConnections();server.close()}
assert(reports.every(r=>!r.error&&r.duration===36&&r.totalVideoFrames>=239&&r.droppedVideoFrames===0&&r.wraps.every(w=>w.wrapped)))
