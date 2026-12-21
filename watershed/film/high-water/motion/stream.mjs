import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,statfs} from 'node:fs/promises';
import {createWriteStream,existsSync} from 'node:fs';
import {createGzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
const [rootOut,aspect,region]=process.argv.slice(2),wide=aspect==='wide',basin=region==='basin';
const token=randomUUID(),root=fileURLToPath(new URL('../../../',import.meta.url)),out=resolve(rootOut,'fields-'+aspect);
await mkdir(out,{recursive:true});
const rails=await readFile(new URL('../cut.js',import.meta.url),'utf8');
const {pose,edit,shots}=new Function(rails+';return {pose,edit,shots}')();
const selected=process.argv[5], production=!!selected;
if(!production && !/^[034579]$/.test(process.env.PROBE_RAIL??''))throw Error('Set PROBE_RAIL to a single test rail (0,3,4,5,7,9).');
const jobs=[];
const intervals=production?[[0,1080]]:[[312,414],[798,867],[516,558],[1035,1095]];
for (const [lo,hi] of intervals)for(let f=lo;f<hi;f++){
 const {a,b,ai,bi,mix}=edit(f%1080);
 if(basin?mix<=0:mix>=1)continue;
 const j=basin?bi:ai,t=basin?b:a;
 if((production?selected:process.env.PROBE_RAIL)!==String(j))continue;
 const anchor=pose(j,(shots[j][0]+shots[j][1])/2,false);
 if(!existsSync(join(out,j+'-'+f+'.gz')))jobs.push({j,f,t,anchor,pose:pose(j,t,!wide),mix});
}
if(!jobs.length)process.exit(0);
if(production&&!existsSync(resolve(rootOut,'WATER-VII')))throw Error('Needs an isolated Water VII root');
const receiver={name:'motion',configureServer(server){
 server.middlewares.use(async(req,res,next)=>{
 const prefix='/fields/'+token+'/';
 if(!req.url.startsWith(prefix))return next();
 const key=req.url.slice(prefix.length);
 if(req.method!=='POST'||req.headers.origin!==server.resolvedUrls.local[0].slice(0,-1)||!/^\d-\d{1,4}$/.test(key))return res.writeHead(403).end();
 try{
  const {bavail,bsize}=await statfs(out);if(bavail*bsize<5*1024**3)throw Error('Disk reserve');
  const dest=join(out,key+'.gz');
  await pipeline(req,createGzip({level:1}),createWriteStream(dest+'.part',{flags:'w'}));
  await rename(dest+'.part',dest);res.end('ok');
 }catch(e){res.writeHead(500).end(String(e))}
 })
}};
const server=await createServer({root,plugins:[receiver],define:{__TOKEN__:JSON.stringify(token)},cacheDir:join(out,'.vite'),server:{host:'127.0.0.1',hmr:false,watch:null}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:'chrome',args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist','--enable-unsafe-webgpu']});
 const p=await browser.newPage({viewport:production?(wide?{width:2560,height:1440}:{width:1080,height:1920}):wide?{width:768,height:432}:{width:432,height:768},reducedMotion:'no-preference'});
 p.on('pageerror',console.error);p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,400))});
 await p.goto(server.resolvedUrls.local[0]+'high-water-valley.html?still&raking&seed='+(basin?7668520166:20280403));
 await p.waitForFunction(()=>window.reel,null,{timeout:120000});
 if(jobs.some(job=>job.j!==jobs[0].j))throw Error('One UV chart per process. Select a single rail.');
 await p.evaluate(async anchor=>{window.sample=(await import('/film/high-water/motion/fields.js')).passes(window.reel,anchor)},jobs[0].anchor);
 const time=performance.now();
 for(const [n,job] of jobs.entries()){
  await p.evaluate(d=>window.sample(d),job);
  if(n%10===0||n===jobs.length-1)console.log(aspect,region,n+1,jobs.length,job.j,job.f,(performance.now()-time)/1000);
 }
} finally {await browser?.close();await server.close()}
