import {surfaceRecipe} from "../../src/view/sunbreak.ts"
import {chart} from "./chart.js"
import {bake,waterGrid,airPass} from '../scene/atlas.js'
import * as T from 'three/webgpu'
import {vec3,Fn,If,Discard} from 'three/tsl'
import {bearing,pitch,elevation,wind} from '../../src/view/light.ts'
import {field,clock,clearing,storm} from '../../src/view/atmosphere.ts'
import {basin,key,requested} from '../../src/view/place.ts'

import {instanceData} from '../scene/instances.js'
import {air,surfaces,bankCutoff,sceneFormat} from '../../src/view/scene.ts'
import {optics,lightPalette} from '../../src/view/materials.ts'
import {forecastTime} from '../../src/view/high-water/time.ts'

// This route exists only on the ephemeral loopback still server.
async function send(filename,data) {
  const response=await fetch('/snapshot/'+__TOKEN__+'/'+filename,{method:'POST',body:data})
  if(!response.ok)throw Error('Could not save '+filename)
}
const png=(c)=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('png'))))
// Called only in a disposable film page. The reference is saved before
// replacing materials with the diagnostic and surface evaluation passes.
export async function save(valley,{build,source,shot,name}){
 const {scene,camera,renderer,heights,depth,flow,sun,canvas,moisture}=valley
 const t=shot.t
 const state=valley.draw(t,shot.pose)
 if(scene.userData.allocation || scene.getObjectByName('Land shadow'))throw Error('Cannot export an allocated view')
 if(scene.userData.quality?.full)shot.recipe=surfaceRecipe
 else (await import('../scene/trial.js')).prepare(valley)(shot.recipe)
 renderer.render(scene,camera)
 const still=png(canvas)
 if(!renderer.backend.isWebGPUBackend)throw Error('WebGPU required for float readback')
 const sky=scene.children.find(o=>o.isHemisphereLight)
 const m={plan:valley.plan,format:sceneFormat,recipe:shot.recipe,profile:shot.study?"photographic":"rail",build,requested,shot:name,forecast:forecastTime(basin,t,key),
  units:'world',axes:'Y-up',color:'linear-sRGB',bankCutoff,optics,palette:lightPalette(basin),omitted:[],frame:{width:canvas.width,height:canvas.height},
  lighting:{diameterDegrees:shot.study ? .65:4.2,color:sun.color.toArray(),power:sun.intensity,sky:sky.color.toArray(),ground:sky.groundColor.toArray(),fill:sky.intensity},
  name:basin?'basin':'alpine',key,t,state,backend:renderer.backend.constructor.name,eye:camera.matrixWorld.toArray(),proj:camera.projectionMatrix.toArray(),near:camera.near,far:camera.far,fov:camera.fov,sun:sun.position.clone().normalize().toArray(),bearing,pitch,elevation,wind,clock:clock.value,storm:storm.value,clearing:clearing.value,exposure:renderer.toneMappingExposure,meshes:[]}
 console.log('SCENE',m.name,JSON.stringify(state),m.backend)
 await send('live.png',await still)

 const bytes=[]
 let size=0
 function add(a){const part=[size,a.byteLength,a.constructor.name];bytes.push(a);size+=a.byteLength;return part}
 m.wakeModel=valley.wakeModel;if(m.wakeModel)m.aeration=add(valley.bubbles)
 m.micro=add(valley.pixels);m.displayDepth=add(valley.river.river)
 m.bed=add(valley.river.bed);m.depth=add(depth);m.heights=add(heights);m.flow=add(flow.data);m.wet=add(moisture);m.cloud=add(field.image.data)
 const all=[]
 scene.traverseVisible(o=>{
  if(o.isInstancedMesh&&(!o.count||!o.instanceColor))return
  if(!o.isMesh||!o.layers.test(camera.layers))return
  const g=o.geometry,a=g.attributes,mat=o.material
  if(o===air.get(scene).dome)return
  const surface=surfaces.get(mat)
  const building=a.pane && g.drawRange.start===0 && Number.isFinite(g.drawRange.count)
  const kind=surface?.kind ?? (building?'house':a.canopy?'farm':a.color&&!o.isInstancedMesh&&a.normal?'stone':null)
  if(kind==='water'&&!a.uv){
    // The current game extends mouths beyond the core grid. Project the entire
    // expanded sheet into one world-space chart, including those strips.
    m.waterModel=chart(g,shot.anchor)
  }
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
  if(g.index)item.faces=add(g.index.array.slice(g.drawRange.start,g.drawRange.start+g.drawRange.count))
  for(const [k,v] of Object.entries(a))item.attrs[k]=[v.itemSize,...add(v.array)]
  if(kind==='tree')item.alphaTest=mat.alphaTest
  if(o.userData.cropState)item.crop=o.userData.cropState.toArray()
  if(kind==='house')item.panes=[o.userData.panes.light.value,o.userData.panes.lamp.value]
  if(kind==='house')item.projected=o.getWorldPosition(new T.Vector3()).project(camera).toArray()
  all.push([o,kind,mat,item]);m.meshes.push(item)
 })

 for(const kind of ['terrain','ranges','water','tree','house']){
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
