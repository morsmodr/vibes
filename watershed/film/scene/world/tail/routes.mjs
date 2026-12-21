import {runInNewContext} from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]);
const read=file=>readFileSync(resolve(root,file),'utf8');
const html=read('index.html');
const script=read('review.js')+'\n'+html.split('<script>')[1].split('</script>')[0];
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
 const {groups}=JSON.parse(read(depth+'/summary.json'));
 groups.visual=JSON.parse(read('screen/'+depth+'.json')).weak.map(x=>x.seed);
 groups.lit=[groups.known[0]];
 for(const [mode,seeds] of Object.entries(groups))for(const s of seeds)
 for(const angle of mode==='lit'?['live','eevee','cycles']:['rim','across','reverse']){
  location.hash='#'+[mode,depth,s,angle].join('/');
  window.onhashchange();check();
  assert.ok(nodes.view.innerHTML.includes(mode==='lit'?'/lit/b/rim/'+angle+'.png':s+'-'+angle+'-b.png'));
  nodes.toggle.onclick();check();nodes.range.oninput({target:{value:30}});
  assert.equal(nodes.divider.style.width,'30%');
  nodes.toggle.onclick();count++;
 }
 location.hash='#results/'+depth;window.onhashchange();check();
}
console.log(count,'paired routes, wipe toggles and both results pages verified');
