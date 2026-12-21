// Renderer-independent coefficients from the signed-off 32-sample still.
// WebGPU evaluates the visible sun and sky analytically, without EEVEE ray tracing.
import {uniform,vec4,positionWorld} from "three/tsl";
import {Matrix4,Vector3,Mesh} from "three/webgpu";
export { raking as active } from "../quality.ts";
export const look={
  "gamma": 0.92,
  "scatter": 0.125,
  "mirror": 0.62,
  "width": 405,
  "spark": 6.1,
  "transmission": 0.68,
  "rough": 0.124,
  "spec": 0.4,
  "chop": 1.25,
  "white": 1.06,
  "horizon": 0.95,
  "depth": 0.64,
  "fine": 0.073,
  "key": 1.015,
  "angular": 0.72,
  "fill": 1.07,
  "sky": [
    1.0,
    1.0,
    1.0
  ],
  "daylight": 0.32,
  "bounce": 0.115,
  "returnLight": 0.23,
  "aureole": 1.37,
  "joinery": true,
  "bank": true,
  "shadowRays": 2,
  "fieldState": true,
  "contact": 0.84,
  "joineryFill": 0.26,
  "bounceFloor": 0.112,
  "continuous": true
} as const;
const inverse=uniform(new Matrix4());
const weight=uniform(0);
const boxes=Array.from({length:7},()=>({centre:uniform(new Vector3()),half:uniform(new Vector3())}));
export function captureShape(mesh:Mesh){
 const vertices=mesh.geometry.getAttribute("position");
 if(vertices.count!==288)throw Error("Unexpected foundation");
 const point=new Vector3();
 boxes.forEach(({centre,half},i)=>{
   const lo=new Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate();
   for(let k=(i?(5+i)*24:0);k<(6+i)*24;k++){
     point.fromBufferAttribute(vertices,k);lo.min(point);hi.max(point);
   }
   centre.value.addVectors(lo,hi).multiplyScalar(.5);
   half.value.subVectors(hi,lo).multiplyScalar(.5);
 });
}
export function clearContact() {
  weight.value=0;
  for(const pane of panes)pane.power.value=0;
  count=0;
}
export function syncFoot(mesh:Mesh){
 weight.value=mesh.visible?look.contact:0;
 if(mesh.visible){mesh.updateWorldMatrix(true,false);inverse.value.copy(mesh.matrixWorld).invert()}
}
export function contact(){
 const p=inverse.mul(vec4(positionWorld,1)).xyz;
 const distances=boxes.map(({centre,half})=>p.sub(centre).abs().sub(half).max(0).length());
 return distances.reduce((a,b)=>a.min(b)).mul(-5.6).exp().mul(weight).oneMinus();
}

// Only the raised cottage is close enough to resolve individual windows.
// Sample its actual glass quads once. Track the light and the moving home
// every draw so a seek is identical to continuous playback.
import type {Node} from "three/webgpu";
import {If, float, smoothstep} from "three/tsl";
const panes=Array.from({length:12},()=>({
  centre:uniform(new Vector3()), normal:uniform(new Vector3()),
  half:uniform(new Vector3()), power:uniform(0),lamp:0, local:new Vector3()
}));
const origin=uniform(new Vector3());
let count=0;
export function readGlass(mesh:Mesh){
  const {position:p,pane:g}=mesh.geometry.attributes;
  mesh.updateWorldMatrix(true,false);
  count=0;
  for(let i=0;i<g.count&&count<panes.length;i++){
    if(g.getX(i)<.5)continue;
    const a=new Vector3().fromBufferAttribute(p,i),b=new Vector3().fromBufferAttribute(p,i+1);
    const c=new Vector3().fromBufferAttribute(p,i+2);
    const w=panes[count++];
    w.local.copy(a).lerp(c,.5);
    w.half.value.set(a.distanceTo(b)*.5,c.distanceTo(b)*.5,0);
    w.normal.value.crossVectors(b.sub(a),c.sub(a)).transformDirection(mesh.matrixWorld);
    w.lamp=(g.getY(i)+g.getY(i+1)+g.getY(i+2)+g.getY(i+3))*.25;
    i+=3;
  }
}
export function syncGlass(mesh:Mesh){
  mesh.updateWorldMatrix(true,false);
  origin.value.setFromMatrixPosition(mesh.matrixWorld);
  const {light,lamp}=mesh.userData.panes;
  for(let i=0;i<count;i++){
    const w=panes[i];
    w.centre.value.copy(w.local).applyMatrix4(mesh.matrixWorld);
    w.power.value=light.value+.27*w.lamp*lamp.value;
  }
}
export function windowReturn(ray:Node<'vec3'>){
  const sum=float(0).toVar();
  const distance=positionWorld.sub(origin).length();
  If(distance.lessThan(16).and(ray.y.greaterThan(.02)),()=>{
    for(const w of panes){
      const facing=ray.dot(w.normal).negate();
      const t=positionWorld.sub(w.centre).dot(w.normal).div(facing.max(.08));
      const delta=positionWorld.add(ray.mul(t)).sub(w.centre);
      const blur=t.max(0).mul(.045).add(.052);
      const horizontal=delta.x.mul(w.normal.z).sub(delta.z.mul(w.normal.x)).abs();
      const hit=horizontal.sub(w.half.x).max(delta.y.abs().sub(w.half.y));
      const weight=smoothstep(blur.negate(),blur,hit).oneMinus()
        .mul(smoothstep(.08,.38,facing)).mul(smoothstep(.1,.5,t))
        .mul(w.half.x.div(blur.max(w.half.x.max(.001))));
      sum.addAssign(weight.mul(w.power));
    }
  });
  return sum.min(1).mul(smoothstep(9,16,distance).oneMinus());
}
