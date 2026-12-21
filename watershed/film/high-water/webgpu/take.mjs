import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {statfsSync, readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, statSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {execFileSync, spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {loadavg} from 'node:os'
import {setTimeout as snooze} from 'node:timers/promises'
import assert from 'node:assert/strict'

const [output,shape,mode='take']=process.argv.slice(2),root=process.cwd(),out=resolve(output)
assert(['wide','tall'].includes(shape)&&['take','proof'].includes(mode))
const tall=shape==='tall', W=tall?1080:2560,H=tall?1920:1440,S=2
const work=join(out,'work',shape),qa=join(out,'qa'),master=join(out,'masters','High-Water-III-'+shape+'.mp4')
mkdirSync(work,{recursive:true})
const sha=a=>createHash('sha256').update(a).digest('hex')
const build=execFileSync('/bin/sh',['-c','find src film -type f ! -path "*/__pycache__/*" | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256'],{encoding:'utf8'}).split(' ')[0]
if(process.env.EXPECT_BUILD)assert.equal(build,process.env.EXPECT_BUILD,'Wrong Water VII source')
const identity=sha(build+sha(readFileSync(new URL(import.meta.url)))+shape)
const json=f=>JSON.parse(readFileSync(f,'utf8'))
const save=(f,x)=>{writeFileSync(f+'.part',JSON.stringify(x,null,2));renameSync(f+'.part',f)}
const log=(...x)=>console.log(new Date().toISOString(),shape,...x)
const pressure=()=>Number(execFileSync('/usr/sbin/sysctl',['-n','vm.loadavg'],{encoding:'utf8'}).match(/[0-9.]+/)[0])
const free=()=>{const s=statfsSync(out);assert(s.bavail*s.bsize>5*1024**3,'5 GiB disk reserve')}
const ctl=async()=>{
  free()
  let v=pressure(),began=Date.now()
  while(!(v<8)){
    log('Waiting for load below 8',v)
    if(Date.now()-began>150000)throw Error('LOAD_RETRY')
    await snooze(12000);v=pressure()
  }
  return v
}
const prefix=i=>join(work,String(i).padStart(4,'0'))
const encode=(file,proof)=>spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',W+'x'+H,'-r','30','-i','pipe:0','-an','-filter_threads','2','-vf','scale=out_color_matrix=bt709:flags=lanczos+accurate_rnd,format='+(proof?'rgb24':'yuv420p'),...(proof?['-frames:v','1','-c:v','png','-threads','2','-update','1']:['-c:v','libx264','-crf','8','-preset','veryfast','-threads','3','-g','90','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-video_track_timescale','30000']),file],{stdio:['pipe','ignore','inherit']})
const check=(file,count)=>{
  const meta=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate:packet=pts_time','-of','json',file]))
  const [s]=meta.streams
  assert(meta.streams.length===1&&s.width===W&&s.height===H&&s.codec_name==='h264'&&s.avg_frame_rate==='30/1')
  const pts=meta.packets.map(p=>Number(p.pts_time)).sort((a,b)=>a-b)
  assert(pts.length===count&&pts.every((v,i)=>Math.abs(v-i/30)<.000001),'Incorrect cadence')
}
const token=randomUUID(),shots=readFileSync('film/high-water/cut.js','utf8')
const errors=[],started=Date.now()
let next=-1,hash='',stream=null,packets=[],browser,server,ff
const plugin={
 name:'webgpu-master',
 transform(code,id){
   if(id.endsWith('/src/view/stage.ts')){
    assert(code.includes('sun.shadow.mapSize.set(2048, 2048)'))
    return code.replace('sun.shadow.mapSize.set(2048, 2048)','sun.shadow.mapSize.set(4096, 4096)')
   }
 },
 enforce:'pre',
 configureServer(s){s.middlewares.use((req,res,pass)=>{
  if(req.url==='/studio-'+token){
    res.setHeader('Content-Type','text/html')
    res.end('<!doctype html><link rel="icon" href="data:,"><style>body{margin:0}iframe{position:fixed;inset:0;width:100%;height:100%;border:none}</style>'+[20280403,7668520166].map(key=>'<iframe src="/high-water-valley.html?still&raking&seed='+key+'"></iframe>').join(''))
    return
  }
  if(!req.url.startsWith('/frame-'+token+'/'))return pass()
  if(!stream||req.headers.origin!==s.resolvedUrls.local[0].slice(0,-1)||req.method!=='POST'||req.url!=='/frame-'+token+'/'+next||Number(req.headers['content-length'])!==4*W*H){res.writeHead(403).end('unexpected frame');return}
  const bufs=[]
  req.on('data',c=>bufs.push(c));req.on('end',()=>{
   try{
    const rgba=Buffer.concat(bufs);assert.equal(rgba.length,4*W*H)
    const digest=sha(rgba);assert.notEqual(digest,hash,'duplicate frame');hash=digest
    let light=0,squared=0,n=0
    for(let i=0;i<rgba.length;i+=4*1501){const v=(rgba[i]+2*rgba[i+1]+rgba[i+2])/4;light+=v;squared+=v*v;n++}
    light/=n;assert(light>4&&light<249&&squared/n-light*light>9,'Blank frame')
    const f=next++
    packets.push({f,hash,luma:+light.toFixed(2)})
    stream.write(rgba,err=>{if(err){res.writeHead(500).end('encoder error');return}res.end('ok')})
   }catch(e){errors.push(String(e));res.writeHead(500).end(String(e))}
  })
 })}
}
async function run(){
 const proof=mode==='proof'
 const load=await ctl()
 log('Starting',mode,build,load)
 server=await createServer({root,configFile:false,cacheDir:join(work,'cache'),plugins:[plugin],server:{host:'127.0.0.1',hmr:false,watch:null,port:5306,strictPort:false}})
 await server.listen()
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--disable-background-timer-throttling','--disable-renderer-backgrounding']})
 const page=await browser.newPage({viewport:{width:W/2,height:H/2},deviceScaleFactor:2,reducedMotion:'no-preference'})
 page.on('pageerror',e=>{errors.push(String(e));log('Page error',String(e).slice(0,220))})
 page.on('console',m=>{if(m.type()==='error'||/GPUValidationError|pipeline creation failed|invalid shader/i.test(m.text())){errors.push(m.text().slice(0,320));log('Browser',errors.at(-1))}})
 page.on('crash',()=>errors.push('Renderer crashed'))
 await page.goto(server.resolvedUrls.local[0]+'studio-'+token)
 await page.waitForFunction(()=>[...document.querySelectorAll('iframe')].every(f=>f.contentWindow.reel||f.contentDocument?.body?.dataset.status?.includes('Error')),null,{timeout:180000})
 await page.addScriptTag({content:shots+';window.cut={pose,edit}'})
 const info=await page.evaluate(async({W,H,S,tall,token})=>{
   const V=[...document.querySelectorAll('iframe')].map(f=>f.contentWindow.reel)
   const info=[]
   const shot=document.createElement('canvas');shot.width=W;shot.height=H
   const ctx=shot.getContext('2d',{willReadFrequently:true,alpha:false,colorSpace:'srgb'})
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high'
   for(const [index,v] of V.entries()){
     if(!v||!v.renderer.backend.isWebGPUBackend||v.wakeModel!=='reach-wakes/1')throw Error('WebGPU Water VII required')
     v.renderer.setPixelRatio(1);v.renderer.setSize(W*S,H*S,false);v.camera.aspect=W/H
     v.renderer.backend.device.addEventListener('uncapturederror',e=>console.error(e.error.message))
     if(v.canvas.width!==W*S||v.canvas.height!==H*S||v.sun.shadow.mapSize.x!==4096)throw Error('Wrong sample grid')
     const t=index?28.5:13.4
     const init=v.draw(t,cut.pose(index?7:3,t,tall))
     if(init.site!==(index?126078:115940)||init.step!==(index?9708:8797))throw Error('Wrong plan')
     await v.renderer.backend.device.queue.onSubmittedWorkDone()
     info.push({plan:v.plan,wakes:v.wakeModel,grid:[v.canvas.width,v.canvas.height],shadow:v.sun.shadow.mapSize.x,backend:v.renderer.backend.constructor.name,adapter:v.renderer.backend.device.adapterInfo?.vendor})
   }
   window.frame=async f=>{
     const {ai,bi,a,b,mix}=cut.edit(f),states=[]
     function draw(index,j,t,alpha){
       const v=V[index],pose=cut.pose(j,t,tall)
       v.scene.userData.invalidateShadows()
       const state=v.draw(t,pose)
       if(v.canvas.width!==S*W||v.canvas.height!==S*H)throw Error('Resolution drift')
       ctx.globalAlpha=alpha;ctx.drawImage(v.canvas,0,0,W,H)
       if([402,810,834,855,945].includes(f)){
         let h=0;for(const array of [v.pixels,v.bubbles])for(const x of array)h=Math.imul(h^x,16777619)
         const match={402:1821400393,810:1439179794,834:1905155435,855:-1198576589,945:1115015418}
         if(match[f]!==h)throw Error('Water differs from approved preview '+f+' '+h)
         state.hash=h
       }
       states.push({j,pose,state})
     }
     if(mix<1)draw(0,ai,a,1)
     if(mix>0)draw(1,bi,b,mix)
     const pixels=ctx.getImageData(0,0,W,H).data
     const reply=await fetch('/frame-'+token+'/'+f,{method:'POST',body:pixels})
     if(!reply.ok)throw Error(await reply.text())
     return {mix,states}
   }
   return info
 },{W,H,S,tall,token})
 log('Ready',JSON.stringify(info),Date.now()-started)
 const chunks=proof?[0,402,540,690,834,945,1056,1079]:Array.from({length:12},(_,i)=>i*90)
 for(const first of chunks){
   const start=performance.now(),count=proof?1:90,base=prefix(first)
   const target=proof?join(qa,shape+'-'+first+'.png'):base+'.mp4'
   if(!proof&&existsSync(base+'.json')&&existsSync(target)){
    const c=json(base+'.json')
    assert(c.identity===identity&&sha(readFileSync(target))===c.sha)
    check(target,count);hash=c.packets.at(-1).hash;continue
   }
   const tmp=proof?target+'.part.png':base+'.part.mp4'
   const opening=await ctl()
   next=first;packets=[]
   ff=encode(tmp,proof);const done=once(ff,'close')
   stream=ff.stdin;stream.on('error',e=>errors.push(String(e)))
   for(let f=first;f<first+count;f++){
     const v=loadavg()[0]
     const l=(v>7.85||f%10===0)?await ctl():v
     const state=await page.evaluate(f=>window.frame(f),f)
     assert.equal(next,f+1)
     Object.assign(packets.at(-1),state,{load:l})
     if(errors.length)throw Error(errors[0])
     if(!proof&&f%30===29)log('Frame',f+1,'of 1080, load',l.toFixed(2))
   }
   stream.end();stream=null
   const [rc]=await done;ff=null;assert.equal(rc,0)
   if(!proof)check(tmp,count)
   renameSync(tmp,target)
   const summary={identity,build,info,shape,W,H,S,opening,first,packets,sha:sha(readFileSync(target)),ms:Math.round(performance.now()-start)}
   save(proof?target+'.json':base+'.json',summary)
   log('Checked',first,count,summary.ms+'ms',statSync(target).size)
 }
 if(!proof){
   const frames=chunks.flatMap(i=>json(prefix(i)+'.json').packets)
   assert(frames.length===1080&&frames.every((s,i)=>s.f===i&&s.load<8))
   assert.equal(new Set(frames.map(s=>s.hash)).size,1080)
   const list=join(work,'parts.txt')
   writeFileSync(list,chunks.map(i=>'file '+String(i).padStart(4,'0')+'.mp4').join('\n')+'\n')
   execFileSync('ffmpeg',['-y','-loglevel','error','-f','concat','-safe','1','-i',list,'-an','-c','copy','-movflags','+faststart',master+'.part.mp4'])
   check(master+'.part.mp4',1080);renameSync(master+'.part.mp4',master)
   save(join(qa,shape+'-take.json'),{build,identity,info,shape,W,H,S,frames,sha:sha(readFileSync(master)),size:statSync(master).size})
 }
 log('Finished',mode,(Date.now()-started)/1000)
}
let code=0
try{await run()}catch(e){console.error(e);code=e.message==='LOAD_RETRY'?75:1}
finally{if(ff)ff.kill();await Promise.race([Promise.all([browser?.close(),server?.close()]),snooze(5000)])}
process.exit(code)
