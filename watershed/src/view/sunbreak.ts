import * as T from "three/webgpu";
import { look } from "./high-water/preview.ts";
export const surfaceRecipe = {section:0,bounce:.42,snow:.76,carve:0,rock:1.18,fill:.22,chroma:.04};
export function returnLight(scene:T.Scene,fill:T.HemisphereLight) {
  fill.intensity *= look.fill;
  const sky = new T.DirectionalLight();
  sky.position.set(.64,.43,.78);
  sky.name = "Valley return";
  scene.add(sky);
  scene.userData.returnLight = sky;
}
export function daylight(renderer:T.WebGPURenderer, sun:T.DirectionalLight,
  sky:T.DirectionalLight|undefined, cover:number, clearing:number) {
  sun.intensity = 3.95*(1-.58*cover+.16*clearing)*look.key;
  renderer.toneMappingExposure = 1.08+.24*cover;
  sun.color.setRGB(1,.78*(1-.043*(1-cover)),.49*(1-.091*(1-cover)));
  if (sky) {
    sky.intensity = look.returnLight*(1.18-.44*cover);
    sky.color.setRGB(1-.28*cover,.82-.01*cover,.6+.4*cover);
  }
}
