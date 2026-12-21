import {measure} from "./timing.js"
import {bake,waterGrid,airPass} from './atlas.js'
import * as T from 'three/webgpu'
import {vec3,Fn,If,Discard} from 'three/tsl'
import {bearing,pitch,elevation,wind} from '../../src/view/light.ts'
import {field,clock,clearing,storm} from '../../src/view/atmosphere.ts'
import {basin,key,requested} from '../../src/view/place.ts'
import {expose} from './lens.js'
import {instanceData} from './instances.js'
import {air,surfaces,bankCutoff,sceneFormat} from '../../src/view/scene.ts'
import {optics,lightPalette} from '../../src/view/materials.ts'


// This route exists only on the ephemeral loopback still server.
async function send(filename,data) {
  const response=await fetch('/snapshot/'+__TOKEN__+'/'+filename,{method:'POST',body:data})
  if(!response.ok)throw Error('Could not save '+filename)
}
const png=(c)=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('png'))))
// Called only in a disposable film page. The reference is saved before
// replacing materials with the diagnostic and surface evaluation passes.
export async function save(valley,{build,shot,name}){
 const {scene,camera,renderer,heights,depth,flow,sun,canvas,moisture}=valley
 if(valley.source!=='natural-warmup/1')throw Error('Unverified scenery source')
 const t=shot.t
 const {state}=expose(valley,shot)
 let detail
 if (shot.recipe) {
   const {prepare} = await import('./trial.js');
   if(shot.recipe.glacier && !basin) {
     const {sculpt}=await import('./glacier.mjs')
     const {exclusion}=await import('./geology.js')
     if(!valley.contacts)throw Error('Time-stable water coverage required')
     const mask=exclusion({...valley,depth:valley.contacts})
     detail={protected:valley.contacts.reduce((a,b)=>a+b,0)}
     scene.traverse(o=>{
       if(!o.isMesh)return
       const kind=surfaces.get(o.material)?.kind
       if(kind==='terrain'||kind==='ranges')detail[kind]=sculpt(o.geometry,{
         local:kind==='terrain',heights:valley.naturalRelief,mask,key,amount:shot.recipe.glacier,cirque:!!shot.recipe.cirque
       })
     })
   }
   prepare(valley,shot.recipe)(shot.recipe);
   renderer.render(scene,camera);
 }
 const still=png(canvas)
 if(!renderer.backend.isWebGPUBackend)throw Error('WebGPU required for float readback')
 const sky=scene.children.find(o=>o.isHemisphereLight)
 const m={detail,format:sceneFormat,recipe:shot.recipe,profile:shot.study?"photographic":"rail",build,requested,shot:name,provenance:{kind:valley.source,scope:'composition-only',actions:[],simulation:'256-cpu',weather:'light study'},forecast:null,
  units:'world',axes:'Y-up',color:'linear-sRGB',bankCutoff,optics,palette:lightPalette(basin),omitted:[],frame:{width:canvas.width,height:canvas.height},
  lighting:{diameterDegrees:shot.study ? .65:4.2,color:sun.color.toArray(),power:sun.intensity,sky:sky.color.toArray(),ground:sky.groundColor.toArray(),fill:sky.intensity},
  name:basin?'basin':'alpine',key,t,state,backend:renderer.backend.constructor.name,eye:camera.matrixWorld.toArray(),proj:camera.projectionMatrix.toArray(),near:camera.near,far:camera.far,fov:camera.fov,sun:sun.position.clone().normalize().toArray(),bearing,pitch,elevation,wind,clock:clock.value,storm:storm.value,clearing:clearing.value,exposure:renderer.toneMappingExposure,meshes:[]}
 console.log('SCENE',m.name,JSON.stringify(state),m.backend)
 await send('live.png',await still)
 await send('timing.json',JSON.stringify(await measure(valley),null,2))
 const bytes=[]
 let size=0
 function add(a){const part=[size,a.byteLength,a.constructor.name];bytes.push(a);size+=a.byteLength;return part}
 m.depth=add(depth);m.heights=add(heights);m.flow=add(flow.data);m.wet=add(moisture);m.cloud=add(field.image.data)
 const all=[]
 scene.traverseVisible(o=>{
  if(!o.isMesh||!o.layers.test(camera.layers))return
  const g=o.geometry,a=g.attributes,mat=o.material
  if(o===air.get(scene).dome)return
  const surface=surfaces.get(mat)
  const kind=surface?.kind ?? (a.pane?'house':a.canopy?'farm':null)
  if(!kind) {
   m.omitted.push({material:mat.type,attributes:Object.keys(a)})
   return
  }
  const item={kind,world:o.matrixWorld.toArray(),attrs:{},instances:o.isInstancedMesh?o.count:1}
  if(o.isInstancedMesh){
    const instances=instanceData(o)
    if(!instances.count)return
    item.instances=instances.count
    item.mats=add(instances.mats)
    item.colors=add(instances.colors)
  }
  if(g.index)item.faces=add(g.index.array)
  for(const [k,v] of Object.entries(a))item.attrs[k]=[v.itemSize,...add(v.array)]
  if(kind==='tree')item.alphaTest=mat.alphaTest
  if(o.userData.cropState)item.crop=o.userData.cropState.toArray()
  if(kind==='house')item.projected=o.getWorldPosition(new T.Vector3()).project(camera).toArray()
  all.push([o,kind,mat,item]);m.meshes.push(item)
 })

 if(all.some(a=>['house','farm','dam','gate'].includes(a[1])))throw Error('Gameplay props in scenery')
 for(const kind of ['terrain','ranges','water','tree']){
   if(!all.some(a=>a[1]===kind))throw Error('Missing '+kind)
 }
 const tree=all.find(a=>a[1]==='tree')
 await send('leaf.png',await png(surfaces.get(tree[2]).leaves))
 scene.fogNode=null;scene.background=new T.Color(0);renderer.toneMapping=T.NoToneMapping;renderer.toneMappingExposure=1
 scene.traverse(o=>{if(o.isMesh||o.isPoints||o.isSprite)o.visible=false})
 for(const [o,kind,mat] of all){
  if(!['terrain','ranges','water','house'].includes(kind))continue
  o.visible=true
  const id=new T.MeshBasicNodeMaterial()
  if(kind==='water'){id.positionNode=mat.positionNode;id.colorNode=Fn(()=>{If(surfaces.get(mat).depth.lessThanEqual(bankCutoff),()=>{Discard()});return vec3(0,0,1)})()}
  else id.colorNode=kind==='house'?vec3(1,0,0):vec3(0,1,0)
  o.material=id
 }
 renderer.render(scene,camera)
 await send('id.png',await png(canvas))
 await airPass(renderer,camera,scene,all,m,send)
 for(const [o,kind,mat,item] of all){
   if(kind==='water')await waterGrid(renderer,camera,o,mat,item,send)
   if(['terrain','ranges'].includes(kind))await bake(renderer,camera,o,mat,item,send,add,m.frame.width,m.frame.height,!!shot.recipe)
 }
 await send('data.bin',new Blob(bytes));await send('source.json',JSON.stringify(m,null,2))
 document.body.dataset.status='Exported'
}
