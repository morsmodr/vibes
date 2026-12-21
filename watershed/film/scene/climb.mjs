import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';

export async function climb({seed,train,pages,build,out,here,python,references,idle}) {
  if(seed.carve) throw Error('Use the flat control');
  const geology={alpine:[0,0,0],basin:[0,0,0]}, records=[], path=[];
  for(const [i,key] of train.entries()) {
    const landscape=['alpine','basin'][i];
    const page=pages[i];
    async function trial(v) {
      idle();
      const id=records.length, recipe={...seed,geology:{...geology,[landscape]:v}};
      const url=await page.evaluate(async candidate=>{
        const {scene,camera,renderer,canvas}=window.valley;
        window.setStudy(candidate);
        renderer.render(scene,camera);
        const image=canvas.toDataURL();
        await renderer.backend.device.queue.onSubmittedWorkDone();
        return image;
      },recipe);
      const file=join(out,id+'-'+key+'.png');
      await writeFile(file,Buffer.from(url.split(',')[1],'base64'));
      const ref=join(references,key,'target.png');
      const score=JSON.parse(execFileSync(python,[join(here,'rock_score.py'),key,file,ref],{encoding:'utf8'}));
      const result={id,key,v,...score,objective:score.rock+.25*score.loss};
      console.log(id,key,v,score.rock,score.loss,result.objective);
      records.push(result);
      return result;
    }
    const control=await trial([0,0,0]);
    let best=control;
    for(const step of [.5,.25]) for(const axis of [0,1,2]) {
      const base=best;
      for(const delta of step===.5?[.5,1]:[-step,step]) {
        const v=base.v.slice();
        v[axis]+=delta;
        if(v[axis]<0 || v[axis]>1 || records.some(r=>r.key===key&&String(r.v)===String(v))) continue;
        const next=await trial(v);
        if(next.loss<=control.loss*1.02 && next.clip<=control.clip+.25 && next.objective<best.objective-.02)
          best=next;
      }
      if(best!==base) path.push(best.id);
    }
    geology[landscape]=best.v;
    console.log('Selected',key,best.id,best.v);
    // Last two draws per page isolate geometric form. No evaluation uses clay.
    const pair=await page.evaluate(async ({seed,landscape,v})=>{
      const {MeshStandardNodeMaterial,Color}=await import('/film/scene/geology.js');
      const {surfaces}=await import('/src/view/scene.ts');
      const {scene,renderer,camera,canvas}=window.valley;
      const clay=new MeshStandardNodeMaterial({color:0xb9b9b9,roughness:1});
      scene.fogNode=null;
      scene.background=new Color(0x414651);
      scene.traverse(o=>{
        if(!o.isMesh) return;
        if(['terrain','ranges'].includes(surfaces.get(o.material)?.kind)) o.material=clay;
        else o.visible=false;
      });
      return [[0,0,0],v].map(weights=>{
        window.setStudy({...seed,geology:{[landscape]:weights}});
        renderer.render(scene,camera);
        return canvas.toDataURL();
      });
    },{seed,landscape,v:best.v});
    for(const [j,url] of pair.entries())
      await writeFile(join(out,key+'-clay-'+j+'.png'),Buffer.from(url.split(',')[1],'base64'));
  }
  await writeFile(join(out,'search.json'),JSON.stringify({build,train,path,best:{recipe:{...seed,geology}},records},null,2));
}
