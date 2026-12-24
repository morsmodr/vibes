import * as THREE from "three/webgpu";
import { Fn, float, reference, screenUV, texture, vec3, vec4 } from "three/tsl";
import { surfaces } from "./scene.ts";

// Mirror Three r187's ShadowNode/Renderer _getShadowNodes(material) so compileShadows
// precompiles the exact shadow pipeline used by real shadow passes (zero cache misses).
function shadowNodesFor(m: THREE.Material) {
  const isNode = m instanceof THREE.NodeMaterial;
  const map = "map" in m ? (m.map as THREE.Texture | null | undefined) : null;
  const hasMap = !!(map && map.isTexture);
  const hasColorNode = isNode && !!m.colorNode;
  const hasCastShadowNode = isNode && !!m.castShadowNode;
  const maskNode = isNode ? (m.maskShadowNode || m.maskNode) : null;
  const hasMaskNode = !!maskNode;

  let colorNode: THREE.NodeMaterial["colorNode"] = null;
  if (hasMap || hasColorNode || hasCastShadowNode || hasMaskNode) {
    let shadowRGB: THREE.Node<"vec3"> = vec3(0);
    let shadowAlpha: THREE.Node<"float"> = float(1);
    if (hasCastShadowNode) {
      const cast = m.castShadowNode as unknown as THREE.Node<"vec4">;
      shadowRGB = cast.rgb;
      shadowAlpha = cast.a;
    }
    if (hasMap) {
      shadowAlpha = shadowAlpha.mul((reference("map", "texture", m) as unknown as THREE.Node<"vec4">).a);
    }
    if (hasColorNode) {
      shadowAlpha = shadowAlpha.mul((m.colorNode as unknown as THREE.Node<"vec4">).a);
    }
    let composed: THREE.Node<"vec4"> = vec4(shadowRGB, shadowAlpha);
    if (hasMaskNode) {
      const mask = maskNode as unknown as THREE.Node<"bool">;
      composed = Fn(([color]: [THREE.Node<"vec4">]) => {
        mask.not().discard();
        return color;
      })(composed);
    }
    colorNode = composed as unknown as THREE.NodeMaterial["colorNode"];
  }
  const depthNode = isNode && m.depthNode ? m.depthNode : null;
  const positionNode = isNode
    ? (m.castShadowPositionNode || m.positionNode || null)
    : null;
  return { colorNode, depthNode, positionNode };
}

// Three's compileAsync skips the nested shadow render and the final
// colour conversion. Both backends can otherwise create pipelines
// synchronously on the first draw, blocking browser presentation.
export async function compileShadows(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  sun: THREE.DirectionalLight,
  yieldFrame?: () => Promise<void>,
) {
  const { shadow } = sun;
  if (!shadow.map) return;
  const target = renderer.getRenderTarget();
  const original = scene.overrideMaterial;
  const hidden = new Map<THREE.Object3D, number>();
  const hiddenVisible: THREE.Object3D[] = [];
  const revealForCompile = (objects: THREE.Object3D[]) => {
    for (const object of objects) {
      for (let cur: THREE.Object3D | null = object; cur && cur !== scene; cur = cur.parent) {
        if (!cur.visible) {
          cur.visible = true;
          hiddenVisible.push(cur);
        }
      }
    }
  };
  const restoreVisible = () => {
    for (const o of hiddenVisible) o.visible = false;
    hiddenVisible.length = 0;
  };
  interface ShadowVariant {
    key: string;
    material: THREE.Material;
    position: THREE.NodeMaterial["positionNode"];
    depth: THREE.NodeMaterial["depthNode"];
    color: THREE.NodeMaterial["colorNode"];
    alphaTest: number;
    alphaMap: THREE.Texture | null;
    transparent: boolean;
    side: THREE.Side;
    objects: THREE.Object3D[];
  }
  const variants = new Map<string, ShadowVariant>();
  const refIds = new WeakMap<object, number>();
  let nextId = 1;
  const objId = (n: object | null | undefined) => {
    if (!n) return 0;
    let id = refIds.get(n);
    if (!id) {
      id = nextId++;
      refIds.set(n, id);
    }
    return id;
  };
  let opaque = true;
  try {
    const getShadowNodes = (renderer as unknown as {
      _getShadowNodes?: (m: THREE.Material) => ReturnType<typeof shadowNodesFor>;
    })._getShadowNodes;
    const rawCasters: { object: THREE.Object3D; mats: THREE.Material[] }[] = [];
    shadow.updateMatrices(sun);
    // Traverse all casters (including initially hidden dam stoplogs, abutments, and raised
    // plinths) so their exact shadow depth pipelines are compiled at cold load, never on click.
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Sprite)) return;
      hidden.set(object, object.layers.mask);
      object.layers.disableAll();
      if (!object.castShadow) return;
      const mats = (Array.isArray(object.material) ? object.material : [object.material]).filter(
        (m): m is THREE.Material => !!m,
      );
      if (!mats.length) return;
      for (const m of mats) {
        const isNode = m instanceof THREE.NodeMaterial;
        const hasAlpha = !!(
          m.alphaTest > 0 ||
          m.transparent ||
          ("map" in m && !!m.map) ||
          ("alphaMap" in m && !!m.alphaMap) ||
          (isNode && (!!m.opacityNode || !!m.castShadowNode || !!m.maskNode || !!m.maskShadowNode))
        );
        if (hasAlpha) opaque = false;
      }
      rawCasters.push({ object, mats });
    });

    for (const { object, mats } of rawCasters) {
      const m = mats[0];
      const isNode = m instanceof THREE.NodeMaterial;
      const alphaTest = m.alphaTest ?? 0;
      const alphaMap = "alphaMap" in m ? ((m.alphaMap as THREE.Texture | null) ?? null) : null;
      const transparent = !!(
        m.transparent ||
        ("transmission" in m && (m as THREE.MeshPhysicalMaterial).transmission > 0) ||
        (isNode && ("transmissionNode" in m && !!m.transmissionNode)) ||
        (isNode && ("backdropNode" in m && !!m.backdropNode))
      );
      // Reuse Three's own _getShadowNodes(m) cache when available so both Nodes.nodeBuilderCache
      // and Pipelines hit 100% on the first real shadow pass.
      const nodes = getShadowNodes ? getShadowNodes.call(renderer, m) : shadowNodesFor(m);
      const shadowSide =
        m.shadowSide != null
          ? m.shadowSide
          : renderer.shadowMap.type === THREE.VSMShadowMap
            ? m.side
            : m.side === THREE.DoubleSide
              ? THREE.DoubleSide
              : m.side === THREE.BackSide
                ? THREE.FrontSide
                : THREE.BackSide;
      const key = mats
        .map((mat) => {
          const isN = mat instanceof THREE.NodeMaterial;
          const pos = isN ? (mat.castShadowPositionNode || mat.positionNode) : null;
          const dep = isN ? mat.depthNode : null;
          const colorPart = opaque
            ? "0"
            : `${objId(isN ? mat.colorNode : null)}:${objId(isN ? mat.castShadowNode : null)}:${objId(isN ? (mat.maskShadowNode || mat.maskNode) : null)}:${objId("map" in mat ? (mat.map as object | null) : null)}:${objId("alphaMap" in mat ? (mat.alphaMap as object | null) : null)}:${mat.alphaTest}:${mat.transparent ? 1 : 0}`;
          return `${objId(pos)}:${objId(dep)}:${colorPart}:${mat.shadowSide ?? -1}:${mat.side}`;
        })
        .join("|");
      let group = variants.get(key);
      if (!group) {
        group = {
          key,
          material: m,
          position: nodes.positionNode,
          depth: nodes.depthNode,
          color: opaque ? null : nodes.colorNode,
          alphaTest,
          alphaMap,
          transparent,
          side: shadowSide,
          objects: [],
        };
        variants.set(key, group);
      }
      group.objects.push(object);
    }

    const depth = new THREE.ShadowNode(sun, shadow).getShadowMaterial() as THREE.NodeMaterial & {
      alphaMap?: THREE.Texture | null;
    };
    const origPos = depth.positionNode;
    const origDepth = depth.depthNode;
    const origColor = depth.colorNode;
    const origFrag = depth.fragmentNode;
    const origAlphaTest = depth.alphaTest;
    const origAlphaMap = depth.alphaMap;
    const origTransparent = depth.transparent;
    const origSide = depth.side;
    if (opaque) depth.fragmentNode = vec4(0, 0, 0, 1);
    scene.overrideMaterial = depth;
    renderer.setRenderTarget(shadow.map);

    // Three queues the override by reference, then restores position/color/depth/side
    // before compiling. Keep one exact shadow override variant active per batch, and
    // restore global scene/target/layer state cleanly around any animation-frame yield.
    try {
      let idx = 0;
      let sliceSyncMs = 0;
      for (const variant of variants.values()) {
        for (const [object] of hidden) object.layers.disableAll();
        for (const object of variant.objects) object.layers.mask = hidden.get(object)!;
        revealForCompile(variant.objects);
        depth.positionNode = variant.position;
        depth.depthNode = variant.depth;
        depth.colorNode = variant.color ?? origColor;
        depth.alphaTest = variant.alphaTest;
        depth.alphaMap = variant.alphaMap;
        depth.transparent = variant.transparent;
        depth.side = variant.side;
        depth.needsUpdate = true;
        // Measure only synchronous main-thread TSL build time before the first await,
        // not async GPU driver wall time, so fast CPUs avoid needless rAF gaps.
        const syncStart = performance.now();
        const compiling = renderer.compileAsync(scene, shadow.camera);
        sliceSyncMs += performance.now() - syncStart;
        await compiling;
        restoreVisible();
        idx++;
        if (yieldFrame && idx < variants.size && sliceSyncMs >= 7) {
          renderer.setRenderTarget(target);
          scene.overrideMaterial = original;
          for (const [object, mask] of hidden) object.layers.mask = mask;
          await yieldFrame();
          sliceSyncMs = 0;
          scene.overrideMaterial = depth;
          renderer.setRenderTarget(shadow.map);
        }
      }
    } finally {
      restoreVisible();
      depth.positionNode = origPos;
      depth.depthNode = origDepth;
      depth.colorNode = origColor;
      // Preserve solid-only vec4(0,0,0,1) fast path when opaque === true so the real shadow pass hits the compiled pipeline.
      if (!opaque) depth.fragmentNode = origFrag;
      depth.alphaTest = origAlphaTest;
      depth.alphaMap = origAlphaMap;
      depth.transparent = origTransparent;
      depth.side = origSide;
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
  // Keep renderer.depth intact: Three's default-canvas output pass renders with renderContext.depth = renderer.depth.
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
// Defer the 2048² shadow pass until after all main-pass materials & geometry
// buffers have been uploaded across paced probes so probe #1 never stalls 100+ ms.
export async function pacePipelines(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera,
    gl: WebGL2RenderingContext) {
  const target = new THREE.RenderTarget(2, 2, {
    samples: renderer.samples, type: renderer.getOutputBufferType(), resolveDepthBuffer: false,
  });
  const seen = new Set<THREE.Material>();
  const original = renderer.getRenderObjectFunction();
  const previous = renderer.getRenderTarget();
  const isHeavy = (m: THREE.Material) => {
    const kind = surfaces.get(m)?.kind;
    return kind === "terrain" || kind === "ranges" || kind === "water";
  };
  // Pause shadow-map updates while main-pass shaders keep USE_SHADOWMAP active (shadow.map
  // was already initialized by compileShadows), then run the shadow pass in its own probe.
  const pausedShadows: { shadow: THREE.LightShadow; autoUpdate: boolean; needsUpdate: boolean }[] = [];
  scene.traverse((obj) => {
    const light = obj as THREE.Light & { shadow?: THREE.LightShadow };
    if (light.isLight && light.castShadow && light.shadow) {
      pausedShadows.push({
        shadow: light.shadow,
        autoUpdate: light.shadow.autoUpdate,
        needsUpdate: light.shadow.needsUpdate,
      });
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = false;
    }
  });
  let shadowRestored = false;
  const restoreShadows = () => {
    if (shadowRestored) return;
    shadowRestored = true;
    for (const s of pausedShadows) {
      s.shadow.autoUpdate = s.autoUpdate;
      s.shadow.needsUpdate = s.needsUpdate;
    }
  };
  try {
    let remaining = true;
    while (remaining && !gl.isContextLost()) {
      remaining = false;
      let submitted = 0;
      let batchHasHeavy = false;
      renderer.setRenderTarget(target);
      renderer.setRenderObjectFunction((...args) => {
        const material = args[4];
        if (seen.has(material)) return;
        const heavy = isHeavy(material);
        // Isolate heavy terrain/ranges/water shaders 1 per frame, while batching up to
        // 4 lightweight materials per probe so all materials warm cleanly with 0 late hangs.
        if (submitted > 0 && (batchHasHeavy || heavy || submitted >= 4)) {
          remaining = true;
          return;
        }
        seen.add(material);
        renderer.renderObject(...args);
        submitted++;
        if (heavy) batchHasHeavy = true;
      });
      try { renderer.render(scene, camera); }
      finally {
        renderer.setRenderObjectFunction(original);
        renderer.setRenderTarget(previous);
      }
      await waitForDraw(gl, true);
    }
    // Now run the 2048² shadow pass in isolation with all caster geometry buffers already warm.
    // Invoke renderObject for one receiveShadow object so Three r187's ShadowNode.updateBefore() runs.
    restoreShadows();
    if (!gl.isContextLost() && pausedShadows.some((s) => s.needsUpdate || s.autoUpdate)) {
      let triggered = false;
      renderer.setRenderTarget(target);
      renderer.setRenderObjectFunction((...args) => {
        if (!triggered && args[0].receiveShadow) {
          triggered = true;
          renderer.renderObject(...args);
        }
      });
      try { renderer.render(scene, camera); }
      finally {
        renderer.setRenderObjectFunction(original);
        renderer.setRenderTarget(previous);
      }
      await waitForDraw(gl, true);
    }
  } finally {
    restoreShadows();
    target.dispose();
  }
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
