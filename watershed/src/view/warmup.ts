import * as THREE from "three/webgpu";
import { screenUV, texture, vec4 } from "three/tsl";

// Three's compileAsync skips the nested shadow render and the final
// colour conversion. WebGL has to wait on LINK_STATUS for both on the
// first draw. Compile the same programs while the opening is moving.
export async function compileShadows(renderer: THREE.WebGPURenderer, scene: THREE.Scene, sun: THREE.DirectionalLight) {
  const { shadow } = sun;
  if (!shadow.map) return;
  const target = renderer.getRenderTarget();
  const original = scene.overrideMaterial;
  const hidden = new Map<THREE.Object3D, number>();
  let opaque = true;
  try {
    shadow.updateMatrices(sun);
    scene.traverseVisible(object => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Sprite)) return;
      if (!object.castShadow) {
        hidden.set(object, object.layers.mask);
        object.layers.disableAll();
      } else {
        const m = object.material;
        if (Array.isArray(m) || m.transparent || m.map || m.castShadowNode || m.maskNode || m.maskShadowNode) opaque = false;
      }
    });
    const depth = new THREE.ShadowNode(sun, shadow).getShadowMaterial();
    // The current casters use solid silhouettes. Their RGB graphs
    // contribute no alpha to the shadow map. Keep all geometry and PCF.
    if (opaque) depth.fragmentNode = vec4(0, 0, 0, 1);
    scene.overrideMaterial = depth;
    renderer.setRenderTarget(shadow.map);
    await renderer.compileAsync(scene, shadow.camera);
  } finally {
    renderer.setRenderTarget(target);
    scene.overrideMaterial = original;
    for (const [object, mask] of hidden) object.layers.mask = mask;
  }
}

export async function compileOutput(renderer: THREE.WebGPURenderer) {
  // Match Three's full-screen output pass with a one-texel stand-in.
  const space = renderer.outputColorSpace;
  const pixel = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const material = new THREE.NodeMaterial();
  const quad = new THREE.QuadMesh(material);
  material.fragmentNode = texture(pixel, screenUV).renderOutput(renderer.toneMapping, space);
  try {
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    await renderer.compileAsync(quad, quad.camera);
  } catch (error) {
    material.dispose();
    pixel.dispose();
    throw error;
  } finally {
    renderer.outputColorSpace = space;
  }
  return () => { material.dispose(); pixel.dispose(); };
}
