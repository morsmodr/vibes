import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';




const root = fileURLToPath(new URL('../../',import.meta.url));
const [seed,folder,j,t,shape]=process.argv.slice(2);
const name='study-'+seed+'-'+j;
const out=resolve(folder);
const program=await readFile(new URL('./cut.js',import.meta.url),'utf8');
const recipe={section:0,bounce:.42,snow:.76,carve:0,rock:1.18,fill:.22,chroma:.04};
const build = execFileSync('sh',['-c','find src film -type f ! -path "*/__pycache__/*" | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256'],{cwd:root,encoding:'utf8'}).split(' ')[0];
await mkdir(out);
const token = randomUUID();
const receiver = {
  name: 'watershed-still',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const prefix = '/snapshot/'+token+'/';
      if (!req.url.startsWith(prefix)) return next();
      const file = req.url.slice(prefix.length);
      if (req.method !== 'POST' || req.headers.origin !== server.resolvedUrls.local[0].slice(0,-1)
          || !/^[a-z-]+\.(png|f16|f32|bin|json)$/.test(file)) {
        res.writeHead(403).end();
        return;
      }
      try {
        // Stream the large transient shader planes, keeping disk use bounded.
        if (/^((terrain|ranges)-(base|normal)|wave|optics|incident)\.f16$/.test(file))
          await pipeline(req,createGzip({level:1}),createWriteStream(join(out,file+'.gz'),{flags:'wx'}));
        else await pipeline(req,createWriteStream(join(out,file),{flags:'wx'}));
        res.end('ok');
      } catch (error) {
        console.error(error);
        res.writeHead(500).end();
      }
    });
  },
};
const server=await createServer({configFile:false,root,plugins:[receiver],define:{__TOKEN__:JSON.stringify(token)},
  cacheDir:join(out,'.cache'),server:{host:'127.0.0.1',hmr:false,watch:null}});
let browser;
try{
  await server.listen()
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu','--use-angle=metal','--ignore-gpu-blocklist','--enable-unsafe-webgpu']})
  const page=await browser.newPage({viewport:shape==='tall'?{width:720,height:1280}:{width:1280,height:720}})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  page.on('console',m=>{ if (/GPUValidationError|pipeline creation failed|invalid shader/i.test(m.text())) errors.push(m.text().slice(0,400)) })
  page.on('console',m=>console.log(m.text().slice(0,400)))
  await page.goto(server.resolvedUrls.local[0]+'high-water-valley.html?still&raking&seed='+seed)
  await page.addScriptTag({content:program+';window.lens=pose;window.midRail=i=>pose(i,(shots[i][0]+shots[i][1])/2,false);'})
  await page.waitForFunction(()=>window.reel||document.body.dataset.status?.startsWith("Error"),null,{timeout:180000})
  await page.evaluate(async ({j,t,recipe,build,name})=>{
    if(!window.reel)throw Error(document.body.dataset.status)
    const {save}=await import('/film/high-water/snapshot.js')
    await save(window.reel,{build,name,shot:{t,anchor:window.midRail(j),pose:window.lens(j,t,innerHeight>innerWidth),recipe,study:true}})
  },{j:+j,t:+t,recipe,build,name})
  if(errors.length)throw Error(errors[0])
}finally{await Promise.race([Promise.all([browser?.close(),server.close()]),new Promise(ok=>setTimeout(ok,2500))])}
process.exit(0)
