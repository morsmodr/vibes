import * as T from 'three/webgpu';
import {direct} from '../../../src/view/film-live/camera.ts';

export async function setup(){
  const renderer=new T.WebGPURenderer({antialias:true});
  await renderer.init();
  if(!renderer.backend.isWebGPUBackend) throw Error('WebGPU required');
  renderer.setSize(960,540);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(40,16/9,.25,650);
  scene.background=new T.Color(0x45484b);
  const sun=new T.DirectionalLight(0xffffff,3.2);
  sun.position.set(-107,132,56);sun.castShadow=true;
  sun.shadow.mapSize.set(2048,2048);
  sun.shadow.normalBias=.32;sun.shadow.bias=-.0003;
  Object.assign(sun.shadow.camera,{left:-175,right:175,top:175,bottom:-175,near:.1,far:500});
  scene.add(sun,new T.HemisphereLight(0xffffff,0xbdbdbd,.84));
  const geo=new T.PlaneGeometry(255,255,255,255).rotateX(-Math.PI/2);
  const mesh=new T.Mesh(geo,new T.MeshStandardNodeMaterial({color:0xa9a9a9,roughness:1,metalness:0}));
  mesh.castShadow=mesh.receiveShadow=true;
  scene.add(mesh);
  return async (source,view)=>{
    const h=new Float32Array(await (await fetch('/field/'+source)).arrayBuffer());
    if(h.length!==256*256) throw Error('Invalid heightfield');
    const p=geo.attributes.position;
    for(let i=0;i<p.count;i++) p.setY(i,h[i]);
    p.needsUpdate=true;
    geo.computeVertexNormals();geo.computeBoundingSphere();
    if(view==='rim'||view==='bend')direct(camera,view==='rim'?19:32,true);
    else{
      const [eye,at]={
        ledge:[[-7,28,28],[33,18,-36]],
        reverse:[[5,77,-92],[-12,20,45]],
        across:[[-70,58,52],[53,24,-37]],
      }[view];
      camera.position.set(...eye);camera.lookAt(...at);
    }
    camera.fov=40;camera.updateProjectionMatrix();camera.updateMatrixWorld();
    renderer.render(scene,camera);
    const url=renderer.domElement.toDataURL();
    await renderer.backend.device.queue.onSubmittedWorkDone();
    return {url,eye:camera.matrixWorld.toArray(),projection:camera.projectionMatrix.toArray()};
  };
}
