// A face-corner chart never flattens a cliff onto the XZ plane.
// Only clip coordinates change. Position, normal, wetness and material
// expressions still evaluate in the real world with the original camera.
import * as T from 'three/webgpu'
import {daylight} from '../../src/view/atmosphere.ts'
import {air,bankCutoff,cloudHeight,surfaces} from '../../src/view/scene.ts'
import {attribute,vec4,uv,float,vertexIndex,varying,Fn,If,Discard} from 'three/tsl'

function pack(mesh,camera,width,height,adaptive) {
  const src=mesh.geometry, p=src.attributes.position, ix=src.index.array
  const corners=new Float32Array(ix.length*2), rects=[]
  const points=[new T.Vector3(),new T.Vector3(),new T.Vector3()]
  const tmp=new T.Vector3()
  const view=new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
  const focal=height*.5*camera.projectionMatrix.elements[5]
  for(let i=0;i<ix.length;i+=3) {
    for(let k=0;k<3;k++)points[k].fromBufferAttribute(p,ix[i+k]).applyMatrix4(view)
    const lens=points.map((a,k)=>a.distanceTo(points[(k+1)%3]))
    const corner=(lens.indexOf(Math.max(...lens))+2)%3
    const center=tmp.copy(points[0]).add(points[1]).add(points[2]).multiplyScalar(1/3)
    const depth=-center.z, margin=Math.max(...lens)
    const inView=depth+margin>0 && (Math.abs(center.x)-margin)*focal < .54*width*(depth+margin)
      && (Math.abs(center.y)-margin)*focal < .54*height*(depth+margin)
    // Keep every face, but give less of the fixed texture budget to
    // backwards-facing triangles. These still contribute to indirect light.
    let rate=inView?focal/Math.max(depth,1):0
    if (adaptive && inView) {
      const [a,b,c]=points
      const signed=a.x*(b.y*c.z-b.z*c.y)+a.y*(b.z*c.x-b.x*c.z)+a.z*(b.x*c.y-b.y*c.x)
      if (signed>=0) rate*=.26
    }
    rects.push({i,corner,w:lens[corner]*rate,h:lens[(corner+2)%3]*rate})
  }
  rects.sort((a,b)=>b.h-a.h)
  const size=src.attributes.penumbra?4608:3584
  let density=adaptive?2.6:1.8
  for(;;density*=.88){
    if(density<.1)throw Error('Atlas size exceeded')
    let x=0,y=0,row=0
    for(const r of rects){
      const w=Math.min(96,Math.ceil(r.w*density)+2),h=Math.min(96,Math.ceil(r.h*density)+2)
      if(x+w>size){y+=row;x=0;row=0}
      row=Math.max(row,h)
      if(y+row>size)break
      // Keep all bilinear taps in this rectangle. The empty diagonal
      // receives a one-texel dilation before mip-free image lookup.
      for(let j=0;j<3;j++){
        const k=2*(r.i+(r.corner+j)%3)
        corners[k]=(x+(j===1?w-.01:.4961))/size
        corners[k+1]=(y+(j===2?h-.01:.4961))/size
      }
      x+=w
    }
    if(y+row<=size)break
  }
  console.log('atlas',size,density)
  return {corners,size,density}
}
async function read(renderer,camera,obj,width,height,type,send,filename){
  const scene=new T.Scene()
  scene.add(obj)
  obj.frustumCulled=false
  const rt=new T.RenderTarget(width,height,{type,depthBuffer:false,samples:0})
  renderer.setRenderTarget(rt)
  renderer.setClearColor(0,0)
  renderer.render(scene,camera)
  const data=await renderer.readRenderTargetPixelsAsync(rt,0,0,width,height)
  renderer.setRenderTarget(null)
  rt.dispose()
  await send(filename,new Blob([data]))
}
export async function bake(renderer,camera,mesh,material,item,send,add,width,height,adaptive){
  const {corners,size,density}=pack(mesh,camera,width,height,adaptive)
  const g=mesh.geometry.toNonIndexed()
  g.setAttribute('chart',new T.BufferAttribute(corners,2))
  const surface=surfaces.get(material)
  item.surface={size,density,uv:add(corners),channels:{}}
  for(const [kind,output] of [['base',vec4(surface.base,1)],['normal',vec4(surface.normal,surface.roughness)]]){
    const mat=new T.NodeMaterial()
    const uv=attribute('chart','vec2')
    mat.vertexNode=vec4(uv.x.mul(2).sub(1),uv.y.mul(-2).add(1),.5,1)
    mat.fragmentNode=output
    mat.side=T.DoubleSide
    const o=new T.Mesh(g,mat)
    o.matrixAutoUpdate=false;o.matrix.copy(mesh.matrixWorld)
    const file=item.kind+'-'+kind+'.f16'
    item.surface.channels[kind]=file.replace('.f16','.exr')
    await read(renderer,camera,o,size,size,T.HalfFloatType,send,file)
    mat.dispose()
  }
  g.dispose()
}
// Evaluate the same bank interpolation, current and displaced Y as WebGPU.
// Draw one point per original vertex into an RGBA32F buffer in index order.
export async function waterGrid(renderer,camera,mesh,material,item,send){
  const mat=new T.NodeMaterial()
  const g=mesh.geometry.clone();g.setIndex(null)
  const w=512,h=Math.ceil(g.attributes.position.count/w)
  const i=float(vertexIndex)
  mat.vertexNode=vec4(i.mod(w).add(.5).mul(2/w).sub(1),i.div(w).floor().add(.5).mul(-2/h).add(1),.5,1)
  mat.fragmentNode=varying(vec4(material.positionNode.y,surfaces.get(material).offset,surfaces.get(material).current))
  const file='water.f32'
  await read(renderer,camera,new T.Points(g,mat),w,h,T.FloatType,send,file)
  item.evaluated={file,count:g.attributes.position.count,layout:'height,offset,flowX,flowZ'}
  mat.dispose();g.dispose()
}
export async function airPass(renderer,camera,scene,all,m,send) {
  const {width,height}=m.frame
  const target=new T.RenderTarget(width,height,{type:T.HalfFloatType,samples:0})
  renderer.setRenderTarget(target)
  renderer.setClearColor(0,0)
  scene.background=null
  air.get(scene).dome.visible=true
  for(const [o,kind,original] of all){
    o.visible=['terrain','ranges','water','house'].includes(kind)
    if(!o.visible)continue
    const mat=new T.NodeMaterial()
    mat.positionNode=original.positionNode
    mat.fragmentNode=kind==='water'?Fn(()=>{
      If(surfaces.get(original).depth.lessThanEqual(bankCutoff),()=>{Discard()})
      return air.get(scene).veil
    })():air.get(scene).veil
    o.material=mat
  }
  renderer.render(scene,camera)
  const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height)
  renderer.setRenderTarget(null)
  target.dispose()
  m.air='atmosphere.f16'
  await send(m.air,new Blob([pixels]))
  // Sample the original daylight graph on its cloud plane.
  const mat=new T.NodeMaterial()
  mat.fragmentNode=vec4(daylight,daylight,daylight,1)
  mat.vertexNode=vec4(uv().x.mul(2).sub(1),uv().y.mul(2).sub(1),.5,1)
  mat.side=T.DoubleSide
  const plane=new T.Mesh(new T.PlaneGeometry(960,960),mat)
  plane.rotation.x=-Math.PI/2;plane.position.y=cloudHeight
  m.sunMask={size:480,span:960,y:cloudHeight,file:'sun.f16'}
  await read(renderer,camera,plane,480,480,T.HalfFloatType,send,m.sunMask.file)
  const [o,,original,it]=all.find(a=>a[1]==='water')
  const size=3072
  it.maps={size}
  for(const channel of (m.waterModel ? ['optics','wave','incident'] : ['optics','wave'])){
    const mat=new T.NodeMaterial()
    mat.vertexNode=vec4(uv().x.mul(2).sub(1),uv().y.mul(2).sub(1),.5,1)
    mat.positionNode=original.positionNode
    mat.fragmentNode=surfaces.get(original).layer(channel)
    mat.side=T.DoubleSide
    const path=channel+'.f16'
    await read(renderer,camera,new T.Mesh(o.geometry,mat),size,size,T.HalfFloatType,send,path)
    it.maps[channel]=path.replace('.f16','.exr')
    mat.dispose()
  }
}
