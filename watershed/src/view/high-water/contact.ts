import * as T from 'three/webgpu';
import type {Body} from './wake.ts';

// Read final transforms after site clearing. The visible trunk is the
// first eight vertices in groves.ts. Brush cards have no solid trunk.
export function treeBody(a:ArrayLike<number>,i:number):Body {
  const k=i*16,v=a[k+5],bottom=a[k+13]-.18*v;
  const r=.032*Math.hypot(a[k],a[k+2]);
  return {kind:"tree",x:a[k+12]-.18*a[k+4],z:a[k+14]-.18*a[k+6],bottom,top:a[k+13]+.84*v,
    leanX:a[k+4]/v,leanZ:a[k+6]/v,rx:r,rz:r,yaw:0};
}
export function contacts(scene:T.Scene, selected?:number){
  const bodies:Body[]=[];
  scene.updateMatrixWorld(true);
  const world=new T.Matrix4();
  scene.traverse(o=>{
    if(o instanceof T.InstancedMesh && o.name==="Standing trees"){
      for(let i=0;i<o.count;i++){
        o.getMatrixAt(i,world);world.premultiply(o.matrixWorld);
        if(world.elements[5]>0) bodies.push(treeBody(world.elements,0));
      }
    }
    if(!(o instanceof T.Mesh))return;
    const stone=o.userData.footIndex!==undefined,piers=o.userData.abutments;
    const staff=o.userData.staff;
    if(!stone&&!piers&&!staff)return;
    if(piers && selected!==undefined && o.userData.site!==selected)return;
    // One block per course. Work in local space so rotated houses cast
    // a narrow wake when the flow is aligned with their long axis.
    const p=o.geometry.attributes.position;
    const m=o.matrixWorld.elements,yaw=Math.atan2(m[8],m[0]);
    for(let i=0;i<(piers?2:1);i++){
      const box=new T.Box3(),q=new T.Vector3();
      for(let k=i*144;k<(staff?24:(i+1)*144);k++)box.expandByPoint(q.fromBufferAttribute(p,k));
      const size=box.getSize(new T.Vector3());
      box.getCenter(q).applyMatrix4(o.matrixWorld);
      // The plinth is parked below grade in planning. Its footprint stays
      // fixed as the building rises, and the wall continues above it.
      const y=stone?o.parent!.matrixWorld.elements[13]:q.y-size.y*.5;
      bodies.push({kind:stone?"house":"post",x:q.x,z:q.z,bottom:y-.03,
        staff,top:stone?y+3.4:y+size.y,rx:size.x*.5,rz:size.z*.5,yaw});
    }
  });
  return bodies;
}
