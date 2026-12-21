import * as T from "three/webgpu"
import {waveVersion} from "../../src/view/river-waves.ts"
export function chart(g,anchor){
    const a=g.attributes
    const uv=new T.BufferAttribute(new Float32Array(a.position.count*2),2)
    g.computeBoundingBox()
    const {min,max}=g.boundingBox
    // More samples per metre near the subject without excluding sidearms.
    // The chart is world-anchored for the entire camera rail. It is shared
    // by every map and by both Blender engines, including off-camera rays.
    const scale= Math.max(12,Math.hypot(anchor[0]-anchor[3],anchor[2]-anchor[5])*.52)
    function axis(lo,hi,mid) {
      const angle=x=>Math.atan((x-mid)/scale)
      const span=angle(hi)-angle(lo)
      return x=>.22*(x-lo)/(hi-lo)+.78*(angle(x)-angle(lo))/span
    }
    const u=axis(min.x,max.x,anchor[3]),v=axis(min.z,max.z,anchor[5])
    for(let i=0;i<a.position.count;i++)uv.setXY(i,u(a.position.getX(i)),1-v(a.position.getZ(i)))
    const model={id:"reach-optics/2",waves:waveVersion,anchor,scale,incident:"directional reflected light RGB, refracted transmittance A"}
    g.setAttribute("uv",uv)
    return model
}
