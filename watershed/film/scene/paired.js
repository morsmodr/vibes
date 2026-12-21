import {expose} from './lens.js';
import {measure} from './timing.js';
import {prepare} from './trial.js';
import {surfaces} from '../../src/view/scene.ts';

// Hold camera, worker, device, canvas and CPU pressure as close as possible.
// ABBA order reduces bias from warm-up and linear changes in host load.
export async function paired(valley,shot,recipe) {
  const {scene,renderer,camera,canvas}=valley;
  expose(valley,{...shot,study:true});
  const materials=[];
  scene.traverse(o=>{
    if (['terrain','ranges'].includes(surfaces.get(o.material)?.kind)) {
      materials.push({mat:o.material,original:o.material.colorNode});
    }
  });
  const configure=prepare(valley);
  for (const m of materials) m.candidate=m.mat.colorNode;
  const trials=[], frames={};
  for (const variant of ['original','candidate','candidate','original']) {
    configure(variant==='original'?{carve:0,rock:0,fill:0,chroma:0}:recipe);
    for (const m of materials) {
      if (m.mat.colorNode===m[variant]) continue;
      m.mat.colorNode=m[variant];
      m.mat.needsUpdate=true;
    }
    const timing=await measure(valley);
    renderer.info.reset();
    renderer.render(scene,camera);
    const {drawCalls,triangles}=renderer.info.render;
    const image=canvas.toDataURL();
    if (frames[variant] && frames[variant]!==image) throw Error('Non-repeatable '+variant);
    frames[variant]=image;
    trials.push({variant,drawCalls,triangles,width:canvas.width,height:canvas.height,...timing});
  }
  if (frames.original===frames.candidate) throw Error('No visible shader change');
  return trials;
}
