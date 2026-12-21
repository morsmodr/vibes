import {runInNewContext} from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]);
const read=file=>readFileSync(resolve(root,file),'utf8');
const html=read('index.html'),data=read('study.js');
const study=JSON.parse(data.slice(data.indexOf('=')+1,-1));
const script=data+'\n'+html.split('<script>')[1].split('</script>')[0];
const nodes={},location={hash:''};
const document={getElementById(id){return nodes[id]??={style:{}}}};
const window={};
runInNewContext(script,{document,window,location});
function check(){
 const markup=html.split('<script>')[0]+Object.values(nodes).map(el=>el.innerHTML||'').join('');
 for(const [,path] of markup.matchAll(/(?:src|href)="([^"#]+)"/g))
  assert.ok(existsSync(resolve(root,path)),path);
}
check();
let count=0;
for(const depth of ['high','moderate']){
 const tail=study.plan.weak[depth],lit=study.decision.lit.filter(x=>x.depth===depth).map(x=>x.seed);
 const groups={tail,lit,hold:study.weak[depth],isolate:tail,fresh:study.plan.fresh};
 for(const [mode,seeds] of Object.entries(groups))for(const s of seeds){
  const angles=mode==='lit'?['live','eevee','cycles','all']:mode==='fresh'?['across']:mode==='isolate'?['across','rim']:['across','rim','reverse'];
  for(const angle of angles){
   location.hash='#'+[mode,depth,s,angle].join('/');
   window.onhashchange();check();
   assert.ok(nodes.view.innerHTML.includes(mode==='lit'?s+'/b/rim/'+(angle==='all'?'cycles':angle)+'.png':s+'-'+angle+'-winner.png'));
   if(angle!=='all'&&mode!=='isolate'){
    nodes.toggle.onclick();check();nodes.range.oninput({target:{value:30}});
    assert.equal(nodes.divider.style.width,'30%');
    nodes.toggle.onclick();
   }
   count++;
  }
 }
 location.hash='#results/'+depth;window.onhashchange();check();
}
console.log(count,'paired routes, wipe toggles and both results pages verified');
