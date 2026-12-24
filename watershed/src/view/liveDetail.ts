import * as T from "three/webgpu";
import {unpack, type Detail} from "./flowUnpack.ts";
import {clearContact, captureShape, readGlass, syncFoot, syncGlass} from "./high-water/preview.ts";
export function liveDetail(scene:T.Scene,n:number) {
  const side=2*n-1;
  function field() {
    const data=new Uint8Array(side*side*2);
    new Uint16Array(data.buffer).fill(128);
    const texture=new T.DataTexture(data,side,side,T.RGFormat);
    texture.magFilter=texture.minFilter=T.LinearFilter;
    texture.needsUpdate=true;
    return {data,texture};
  }
  const waves=field(), churn=field();
  let tick=0, count=0;
  scene.userData.ripples=()=>({tick,count});
  // One near-field pane reflection, as in the film. Every structure
  // contributes to the wake calculation regardless of the focus.
  let plinth:T.Mesh|undefined, house:T.Mesh|undefined;
  return {
    waves:waves.texture, churn:churn.texture,
    active:()=>count>0 || !!plinth,
    sync(id:number|undefined) {
      if(plinth?.userData.footIndex!==id) {
        clearContact();
        plinth=house=undefined;
        if(id===undefined)return;
        scene.traverse(o=>{if(o instanceof T.Mesh && o.userData.footIndex===id)plinth=o});
        const base=plinth as T.Mesh|undefined;
        if(base) {
          captureShape(base);
          house=base.parent?.parent?.children.find((o):o is T.Mesh=>o instanceof T.Mesh && !!o.userData.panes);
          if(house)readGlass(house);
        }
      }
      if(plinth)syncFoot(plinth);
      if(house)syncGlass(house);
    },
    update(packet:Detail|undefined,d:Float32Array) {
      if(!packet || packet.tick<=tick)return;
      tick=packet.tick;
      count=packet.wake.length+packet.waves.length;
      unpack(waves.data,churn.data,packet,d,n);
      waves.texture.needsUpdate=churn.texture.needsUpdate=true;
    },
    reset() {
      tick=0;
      count=0;
      new Uint16Array(waves.data.buffer).fill(128);
      new Uint16Array(churn.data.buffer).fill(128);
      waves.texture.needsUpdate=churn.texture.needsUpdate=true;
      plinth=house=undefined;
      clearContact();
    }
  };
}
