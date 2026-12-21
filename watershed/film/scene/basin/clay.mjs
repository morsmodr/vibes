import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const [folder,target,mode]=process.argv.slice(2);
const {dev,hold,version,variants:listed,views:fixed}=JSON.parse(await readFile(join(folder,mode==='gallery'?'gallery.json':'selection.json')));
const fields={name:'study-heightfields',configureServer(s){
  s.middlewares.use(async(req,res,next)=>{
    if(req.url==='/clay'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Clay</title>');return;}
    const m=req.url.match(/^\/field\/(\d+-[a-z]+)$/);
    if(!m)return next();
    try{res.end(await readFile(join(folder,m[1]+'.f32')));}
    catch{res.writeHead(404).end();}
  });
}};
const out=resolve(target);
await mkdir(out,{recursive:true});
const server=await createServer({root,plugins:[fields],cacheDir:join(folder,'.cache'),
  server:{host:'127.0.0.1',port:5329,hmr:false,watch:null}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu']});
  const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1});
  page.on('pageerror',console.error);
  await page.goto(server.resolvedUrls.local[0]+'clay');
  await page.evaluate(async()=>{window.renderClay=await (await import('/film/scene/basin/clay.js')).setup()});
  const cameras={};
  for(const seed of mode==='validate'?hold:dev){
    const views=fixed??(seed===777?['ledge','rim','bend','reverse','across']:['rim','across','reverse']);
    for(const view of views){
      const variants=mode==='gallery'?(listed??['control','prior','winner','moderate']):version==='basin-formation/3' && seed===777 && ['ledge','rim'].includes(view)?
        ['control','beds','split','apron','drain','winner']:['control','winner'];
      for(const variant of variants){
        const {url,...poses}=await page.evaluate(([s,v])=>window.renderClay(s,v),[seed+'-'+variant,view]);
        if(cameras[view]&&JSON.stringify(cameras[view])!==JSON.stringify(poses))throw Error('Camera drift');
        cameras[view]=poses;
        await writeFile(join(out,[seed,view,variant].join('-')+'.png'),Buffer.from(url.split(',')[1],'base64'));
      }
      console.log(seed,view);
    }
  }
  await writeFile(join(out,mode+'-cameras.json'),JSON.stringify(cameras,null,2));
}finally{await browser?.close();await server.close()}
