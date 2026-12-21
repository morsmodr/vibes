import {chromium} from 'playwright-core';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomInt} from 'node:crypto';
const [dir,stage]=process.argv.slice(2),root=join(resolve(dir),stage);
const load=p=>JSON.parse(readFileSync(join(root,p+'.json')));
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const items=[],lit=stage==='lit',screen=stage==='fresh',fit=['one','two'].includes(stage);
for(const depth of ['high','moderate']){
 const {dev,variants}=lit?{dev:load('../plan').weak[depth],variants:['a','b']}:load(depth+'/gallery');
 for(const seed of dev)items.push({depth,seed,arms:shuffle(variants.slice())});
}
const key=join(root,'key.json');
if(!existsSync(key))writeFileSync(key,JSON.stringify(shuffle(items),null,2));
const order=load('key'),browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
const step=fit?3:screen?12:lit?2:4;
try{
 const page=await browser.newPage({viewport:{width:1440,height:1250}});
 for(let j=0;j<order.length;j+=step){
  const panels=order.slice(j,j+step).map(({seed,depth,arms},i)=>'<section>'+arms.map((v,k)=>{
    const img=a=>{
     const file=lit?join(root,depth,String(seed),v,'rim',a+'.png'):join(root,depth,'clay',seed+'-'+a+'-'+v+'.png');
     return '<img src="data:image/png;base64,'+readFileSync(file).toString('base64')+'">';
    };
    const angles=lit?['live','eevee','cycles']:screen?['across']:['across','rim','reverse'];
    return '<div><b>'+(i+j+1)+' '+String.fromCharCode(65+k)+'</b>'+angles.map(img).join('')+'</div>';
  }).join('')+'</section>').join('');
  const css='*{box-sizing:border-box}body{background:#161616;margin:0;font:16px monospace;color:white}section{display:flex}div{position:relative;border:1px solid black;flex:1}b{position:absolute;left:0;top:0;background:#000c;padding:4px}img{vertical-align:top;width:50%}img:first-of-type{width:100%}'+(screen?'body{display:grid;grid-template-columns:repeat(2,1fr);align-content:start}':fit?'':'img{width:25%}img:first-of-type{width:50%}')+(lit?'img{width:50%}img:first-of-type{width:100%}':'');
  await page.setContent('<style>'+css+'</style>'+panels);
  await page.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())));
  await page.locator('body').screenshot({path:join(root,'panel-'+(1+j)+'.png')});
 }
}finally{await browser.close()}
