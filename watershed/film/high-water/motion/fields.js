import {chart} from "../chart.js"
// Reuse the game's WebGPU nodes for every dynamic surface in the test.
import * as T from 'three/webgpu'
import {float,vec4,varying,uv,vertexIndex,Fn,If,Discard} from 'three/tsl'
import {air,surfaces,bankCutoff,cloudHeight} from '../../../src/view/scene.ts'
import {clock,clearing,daylight} from '../../../src/view/atmosphere.ts'

export function passes(v,anchor){
 const {renderer:r,scene,camera:c}=v, houses=[], farms=[], sky=air.get(scene);
 let water,land,gate;
 const objs=[];
 scene.traverseVisible(o=>{
   if(!o.isMesh)return;
   const surface=surfaces.get(o.material);
   if(o.userData.panes)houses.push(o);
   if(o.userData.cropState)farms.push(o);
   if(surface?.kind==='water')water=o;
   if(surface?.kind==='terrain')land=o;
   if(o.parent.position.x===-59 && o.parent.position.z===118.5 && o.parent.children[1]===o)gate=o;
   if(surface||o.userData.panes)objs.push(o);
 });
 if(!water||!land||houses.length!==5)throw Error('Expected a verified Year N valley');
 const wg=water.geometry,pos=wg.attributes.position, waterMat=water.material,surf=surfaces.get(waterMat);
 const model=chart(wg,anchor);
 const graph=(obj,w,h,type=T.HalfFloatType)=>{
   const sc=new T.Scene();sc.add(obj);obj.frustumCulled=false;
   const target=new T.RenderTarget(w,h,{type,depthBuffer:false,samples:0});
   return async()=>{
     r.setRenderTarget(target);r.render(sc,c);
     const data=await r.readRenderTargetPixelsAsync(target,0,0,w,h);
     r.setRenderTarget(null);return data
   };
 };
 const quad=()=>{const mat=new T.NodeMaterial();mat.side=T.DoubleSide;
   mat.vertexNode=vec4(uv().x.mul(2).sub(1),uv().y.mul(2).sub(1),.5,1);return mat};
 const tex=['wave','optics','incident'].map(name=>{
   const mat=quad();mat.positionNode=waterMat.positionNode;mat.fragmentNode=surf.layer(name);
   return graph(new T.Mesh(wg,mat),1024,1024)
 });
 const cloud=quad();cloud.fragmentNode=vec4(daylight,daylight,daylight,1);
 const plane=new T.Mesh(new T.PlaneGeometry(960,960),cloud);
 plane.rotation.x=-Math.PI/2;plane.position.y=cloudHeight;
 const shadow=graph(plane,480,480);
 const point=new T.NodeMaterial(),g=wg.clone();g.setIndex(null);
 const w=512,h=Math.ceil(pos.count/w),i=float(vertexIndex);
 point.vertexNode=vec4(i.mod(w).add(.5).mul(2/w).sub(1),i.div(w).floor().add(.5).mul(-2/h).add(1),.5,1);
 point.fragmentNode=varying(vec4(waterMat.positionNode.y,surf.offset,surf.current));
 const grid=graph(new T.Points(g,point),w,h,T.FloatType);
 scene.fogNode=null;scene.background=null;r.toneMapping=T.NoToneMapping;r.setClearColor(0,0);
 scene.traverse(o=>{if(o.isMesh||o.isSprite||o.isPoints)o.visible=false});
 sky.dome.visible=true;
 const veil=[];
 for(const o of objs){
   if(!o.userData.panes&&!['water','terrain','ranges'].includes(surfaces.get(o.material)?.kind))continue;
   const m=new T.NodeMaterial();m.positionNode=o.material.positionNode;
   m.fragmentNode=o===water?Fn(()=>{If(surf.depth.lessThanEqual(bankCutoff),()=>Discard());return sky.veil})():sky.veil;
   o.material=m;o.visible=true;veil.push(o);
 }
 const airTarget=new T.RenderTarget(innerWidth,innerHeight,{type:T.HalfFloatType,samples:0});
 return async({j,f,t,pose,mix})=>{
   const state=v.draw(t,pose,false);
   if(j===7&&!gate)throw Error('Missing gate');
   const panes=houses.map(o=>[o.userData.panes.light.value,o.userData.panes.lamp.value]);
   const crops=farms.map(o=>o.userData.cropState.toArray());
   const parts=[],ranges={};
   let bytes=0;
   function save(key,data){ranges[key]=[bytes,data.byteLength];parts.push(data);bytes+=data.byteLength}
   // Keep only the depth-tested air graph. Changes in marker visibility must not leak into the veil.
   scene.traverse(o=>{if(o.isMesh||o.isSprite||o.isPoints)o.visible=o===sky.dome||veil.includes(o)});
   r.setRenderTarget(airTarget);r.render(scene,c);
   save('air',await r.readRenderTargetPixelsAsync(airTarget,0,0,innerWidth,innerHeight));r.setRenderTarget(null);
   save('sun',await shadow());save('grid',await grid());
   save('wave',await tex[0]());save('optics',await tex[1]());save('incident',await tex[2]());
   save('depth',v.depth);save('heights',v.heights);
   if(j===7){
     save('logs',gate.geometry.attributes.position.array);
     if(f===810)save('terrain',land.geometry.attributes.position.array);
   }
   const meta={wakeModel:v.wakeModel,waterModel:model,sunColor:v.sun.color.toArray(),j,f,t,mix,state,panes,crops,lifts:houses.map(o=>o.position.y),exposure:r.toneMappingExposure,clock:clock.value,
    clearing:clearing.value,power:v.sun.intensity,eye:c.matrixWorld.toArray(),proj:c.projectionMatrix.toArray(),ranges};
   const header=new TextEncoder().encode(JSON.stringify(meta));
   const res=await fetch('/fields/'+__TOKEN__+'/'+j+'-'+f,{method:'POST',body:new Blob([new Uint32Array([header.length]),header,...parts])});
   if(!res.ok)throw Error(await res.text())
 };
}
