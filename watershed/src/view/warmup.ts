import * as THREE from "three/webgpu";
import { screenUV, texture, vec4 } from "three/tsl";

// Three's compileAsync skips the nested shadow render and the final
// colour conversion. Both backends can otherwise create pipelines
// synchronously on the first draw, blocking browser presentation.
export async function compileShadows(renderer: THREE.WebGPURenderer, scene: THREE.Scene, sun: THREE.DirectionalLight) {
  const { shadow } = sun;
  if (!shadow.map) return;
  const target = renderer.getRenderTarget();
  const original = scene.overrideMaterial;
  const hidden = new Map<THREE.Object3D, number>();
  const casters = new Map<THREE.Object3D, THREE.NodeMaterial["positionNode"]>();
  let opaque = true;
  try {
    shadow.updateMatrices(sun);
    scene.traverseVisible(object => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Sprite)) return;
      hidden.set(object, object.layers.mask);
      object.layers.disableAll();
      if (object.castShadow) {
        const m = object.material;
        casters.set(object, m instanceof THREE.NodeMaterial ? m.positionNode : null);
        if (
          Array.isArray(m) ||
          m.transparent ||
          m.alphaTest > 0 ||
          m.map ||
          (m instanceof THREE.NodeMaterial && !!m.opacityNode) ||
          m.castShadowNode ||
          m.maskNode ||
          m.maskShadowNode
        ) opaque = false;
      }
    });
    const depth = new THREE.ShadowNode(sun, shadow).getShadowMaterial();
    // The current casters use solid silhouettes. Their RGB graphs
    // contribute no alpha to the shadow map. Keep all geometry and PCF.
    if (opaque) depth.fragmentNode = vec4(0, 0, 0, 1);
    scene.overrideMaterial = depth;
    renderer.setRenderTarget(shadow.map);
    // Three queues the override by reference, then restores its position
    // before compiling. Keep a single vertex graph active per batch so
    // wind-bent trees compile their own silhouette alongside static rock.
    const originalPosition = depth.positionNode;
    try {
      for (const position of new Set(casters.values())) {
        for (const [object, graph] of casters)
          object.layers.mask = graph === position ? hidden.get(object)! : 0;
        depth.positionNode = position;
        depth.needsUpdate = true;
        await renderer.compileAsync(scene, shadow.camera);
      }
    } finally {
      depth.positionNode = originalPosition;
      depth.needsUpdate = true;
    }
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

// A linked WebGL program may still need a native pipeline at first use.
// On a slow link, avoid queuing every such draw ahead of the compositor.
// Keep the full mesh intact. The first draw can nest a cached shadow
// pass, which must see every triangle even on a two-pixel target.
export async function pacePipelines(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera,
    gl: WebGL2RenderingContext) {
  const target = new THREE.RenderTarget(2, 2, {
    samples: renderer.samples, type: renderer.getOutputBufferType(), resolveDepthBuffer: false,
  });
  const seen = new Set<THREE.Material>();
  const original = renderer.getRenderObjectFunction();
  const previous = renderer.getRenderTarget();
  try {
    let longestGap = 0;
    let remaining = true;
    while (remaining && !gl.isContextLost()) {
      remaining = false;
      let submitted = false;
      renderer.setRenderTarget(target);
      renderer.setRenderObjectFunction((...args) => {
        const material = args[4];
        if (seen.has(material)) return;
        if (submitted) { remaining = true; return; }
        seen.add(material);
        renderer.renderObject(...args);
        submitted = true;
      });
      try { renderer.render(scene, camera); }
      finally {
        renderer.setRenderObjectFunction(original);
        renderer.setRenderTarget(previous);
      }
      longestGap = Math.max(longestGap, await waitForDraw(gl, true));
      // Slow setup alone can reflect CPU pressure. Leave the fast path
      // only if the initial draws actually interrupt animation. Later
      // cheap draws (e.g. repeated houses) tell us little about the river.
      if (seen.size === 2 && longestGap < 90) break;
    }
  } finally { target.dispose(); }
}

export async function waitForDraw(gl: WebGL2RenderingContext, probe = false) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return 0;
  let previous = performance.now(), longest = 0;
  gl.flush();
  try {
    // Yield a browser task before polling the tiny probe. A cached draw
    // can complete in that turn without spending an entire refresh.
    if (probe) await new Promise(resolve => setTimeout(resolve, 0));
    while (true) {
      const now = performance.now();
      longest = Math.max(longest, now - previous);
      previous = now;
      if (gl.clientWaitSync(fence, 0, 0) !== gl.TIMEOUT_EXPIRED) return longest;
      await new Promise(requestAnimationFrame);
    }
  } finally { gl.deleteSync(fence); }
}
