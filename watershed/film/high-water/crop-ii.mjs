// Geometry and solver only. No WebGPU, rasterization or animation export.
import {Scene,PerspectiveCamera,Vector3} from 'three/webgpu';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {prepare,start,advance} from '../../src/reach/season.ts';
import {resolve} from '../../src/reach/calendar.ts';
import {action,index,point} from '../../src/reach/plan.ts';
import {at} from '../../src/reach/domain.ts';
import {kernels} from '../../checks/one-dam/generate.mjs';
import {reachFrame} from '../../src/reach/frame.ts';
import {forecastTime} from '../../src/view/high-water/time.ts';
globalThis.location=new URL('http://localhost/?seed=7668520166');
globalThis.matchMedia=()=>({matches:false});
const {buildDam}=await import('../../src/view/dam.ts');
const {pose,edit}=new Function(readFileSync(new URL('./cut.js',import.meta.url),'utf8')+';return {pose,edit}')();
const m=resolve(7668520166,true), site=m.level.sites[0];
assert.equal(site.id,126078);
const engine=kernels(),{run,sim}=prepare(m,engine);
const scene=new Scene(), frame=reachFrame();
const dam=buildDam(scene,site,sim.terrain,sim.depth,frame.current);
scene.updateMatrixWorld(true);
const group=scene.children[0], board=group.children[1];
const i=index(point(site,Math.floor(site.length/2))),k=i+site.direction*(site.dy?1:256);
const j=at(k%256,k>>8);
const bounds=(mesh,cam)=>{
 const result=[Infinity,Infinity,-Infinity,-Infinity], v=new Vector3();
 const pos=mesh.geometry.attributes.position;
 for(let n=0;n<pos.count;n++){
   v.fromBufferAttribute(pos,n).applyMatrix4(mesh.matrixWorld).project(cam);
   for(const [d,p] of [(v.x+1)/2,(1-v.y)/2].entries()){
     result[d]=Math.min(result[d],p);result[d+2]=Math.max(result[d+2],p);
   }
 }
 return result;
};
for(const [w,h] of [[1440,900],[1920,1080],[390,844],[375,667],[820,1180]]){
 const tall=w/h<=.75, a=tall?9/16:16/9, cam=new PerspectiveCamera(40,a,.25,2000);
 const edge=[1,1,0,0];
 for(let f=750;f<915;f++){
  const p=pose(7,f/30,tall);
  cam.position.fromArray(p);cam.lookAt(...p.slice(3,6));cam.fov=p[6];cam.updateProjectionMatrix();cam.updateMatrixWorld();
  for(const obj of group.children.slice(0,3))bounds(obj,cam).forEach((v,d)=>{
    const coord=(v-.5)*Math.max(1,d%2?w/h/a:a*h/w)+.5;
    edge[d]=d<2?Math.min(edge[d],coord):Math.max(edge[d],coord);
  })
 }
 console.log(group.position, site.length);
 console.log(w,h,'gate bounds after cover, %',edge.map(x=>(x*100).toFixed(1)));
}
