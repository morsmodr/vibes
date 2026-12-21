import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shots } from './shots.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const [name, folder, option, search] = process.argv.slice(2);
const recipe = search ? JSON.parse(await readFile(search, 'utf8')) : null;
if (recipe) {
  const names=['scene','view','glacier','cirque','carve','section','rock','snow','fill','bounce','chroma']
  if (Object.keys(recipe).some(k=>!names.includes(k))) throw Error('Unsupported setting');
  if(recipe.scene !== 'natural-warmup/1' || recipe.glacier && ![.64,1,1.35].includes(recipe.glacier))
    throw Error('Use an action-free landscape study recipe');
  for (const [key,max] of Object.entries({carve:1.4,rock:1.18,fill:.32,chroma:.27,section:.71,snow:.76,bounce:.42})) {
    const value = recipe[key] ?? (['section','snow','bounce'].includes(key)?0:NaN);
    if (!Number.isFinite(value) || value<0 || value>max) throw Error("Invalid setting "+key);
  }
}
const view = recipe?.view;
if(view && (!Number.isSafeInteger(view.seed) || view.seed<0 || view.seed>4294967295 ||
   !Number.isInteger(view.offset) || Math.abs(view.offset)>12 || typeof view.tall!=='boolean'))
  throw Error('Expected a seed, a still offset in 30 fps ticks and tall flag');
const scout = option === '--scout';
if (!folder || !(scout ? ['alpine','basin'].includes(name) : Object.hasOwn(shots,name))) {
  throw Error('Specify a named shot and a new output directory. See film/scene/README.md');
}
const out = resolve(folder);
const landscape = scout ? name : shots[name].landscape;
const build = execFileSync('git', ['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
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
        if (/^((terrain|ranges)-(base|normal)|wave|optics)\.f16$/.test(file))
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
// This runner is deliberately scenery-only. The archived worker and
// replay recipes are never loaded, even for a zero-counter opening view.
if (recipe?.formation || recipe?.resolution || recipe?.geology || recipe?.carve || option==='--timing')
  throw Error('Archived action or scoring pipeline. Use untouched scenery.');
const plugins = [receiver];
const server = await createServer({root,plugins,
  define:{__TOKEN__:JSON.stringify(token)},cacheDir:join(out,'.cache'),server:{host:'127.0.0.1',hmr:false,watch:null,
  fs:{allow:[root,join(root,'node_modules')]}}});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu']});
  const page = await browser.newPage({viewport:{width:scout?768:view?.tall?720:1280,height:scout?432:view?.tall?1280:720},deviceScaleFactor:1});
  page.on('pageerror',console.error);
  page.on('console',m=>{if(m.type()!=='debug') console.log(m.text().slice(0,600))});
  const params = new URLSearchParams({still:'',landscape,seed:String(view?.seed??(landscape==='alpine'?42:777))});
  if (option === '--study') {
    params.set('detail', 'reference');
    params.set('photographic', '1');
  }
  await page.goto(server.resolvedUrls.local[0]+'film-valley.html?'+params);
  await page.waitForFunction(()=>window.scenery || document.body.dataset.status?.startsWith('Error'),null,{timeout:300000});
  const failure = await page.evaluate(()=>window.scenery ? '' : document.body.dataset.status);
  if (failure) throw Error(failure);
  if (scout) {
    for (const [id,shot] of Object.entries(shots)) {
      if (shot.landscape!==name) continue;
      const png = await page.evaluate(async shot=>{
        const {expose} = await import('/film/scene/lens.js');
        return expose(window.scenery,shot).canvas.toDataURL();
      },shot);
      await writeFile(join(out,id+'.png'),Buffer.from(png.split(',')[1],'base64'));
      console.log('Reviewed',id);
    }
  } else {
    await page.evaluate(async options=>{
      const {save} = await import('/film/scene/export.js');
      await save(window.scenery,options);
    },{build,shot:{...shots[name],t:shots[name].t+(view?.offset??0)/30,recipe,study:option === "--study"},name});
  }
} finally {
  await browser?.close();
  await server.close();
}
