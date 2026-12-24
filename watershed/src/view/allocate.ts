// Spend GPU work where the camera needs it. Each frame, before drawing,
// compute passes decide what to draw from the camera alone: land tiles
// register their own pass, and large instanced meshes are compacted to
// the instances in view at a visible size. WebGPU only. The full objects
// stay on SHADOW_LAYER for the cached shadow map, so shadows never depend
// on where the camera was.
import * as THREE from "three/webgpu";
import { Fn, If, Return, atomicAdd, atomicStore, float, instanceIndex, mat4, max, min, select, storage, uint, uniform, uniformArray, vec3, vec4 } from "three/tsl";

// Layer 1 is rain and smoke, which the main camera draws.
export const SHADOW_LAYER = 2;
/** Largest terrain surface error allowed on screen, in canvas pixels. */
export const PIXELS = 1;
export const CINEMATIC_PIXELS = 0.45;
/** Near-camera distance within which playable land stays full procedural (outside uses 31 texels/wu SVT). */
export const RVT_NEAR_PERF = 10;
export const RVT_NEAR_CINEMATIC = 14;
/** Instances whose radius covers fewer canvas pixels are not drawn. */
const SMALLEST = 0.5;
/** Projected sphere radius (px) below which Performance mode switches Standing trees to LOD1. */
const TREE_LOD1_PX = 14;
/** Instanced meshes worth culling: many static triangles, no per-instance data beyond matrix and colour. */
const CULLED = new Set(["Standing trees", "Scrub", "Loose stone", "Interior detail"]);

export type Allocation = ReturnType<typeof allocation>;

export function allocation(renderer: THREE.WebGPURenderer, scene: THREE.Scene, lossless = false) {
  const view = {
    /** Frustum planes as (normal, constant). Visible where dot(normal, p) + constant >= 0. */
    planes: uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), "vec4"),
    eye: uniform(new THREE.Vector3()),
    /** Canvas pixels covered by one world unit at distance one. */
    pixels: uniform(1),
    /** 1 draws everything, for comparisons. */
    full: uniform(0, "uint"),
    /** 1 disables distance thinning (Cinematic lossless mode). */
    lossless: uniform(lossless ? 1 : 0, "uint"),
    /** Maximum terrain surface error in canvas pixels (0.45 Cinematic, 1.0 Performance). */
    pixelLimit: uniform(lossless ? CINEMATIC_PIXELS : PIXELS),
    /** Distance inside which playable land tiles stay full procedural (10 Performance, 14 Cinematic). */
    rvtNearDist: uniform(lossless ? RVT_NEAR_CINEMATIC : RVT_NEAR_PERF),
    /** Third row of the view matrix: depth along the view is -(dot(row.xyz, p) + row.w). */
    depth: uniform(new THREE.Vector4()),
    plane: (k: number) => view.planes.element(k) as unknown as THREE.Node<"vec4">,
  };
  const passes: THREE.ComputeNode[] = [];
  // A buffer must be drawn once before a compute pass writes it, so three
  // creates it with every usage it needs. Hold new passes for a frame.
  const waiting: THREE.ComputeNode[] = [];
  type AtomicCounter = { element(i: number): THREE.Node<"uint"> };
  const pendingResets: AtomicCounter[] = [];
  function flushWaiting() {
    if (pendingResets.length) {
      // Pack up to 7 atomic counters per reset shader (WebGPU maxStorageBuffersPerShaderStage = 8),
      // cutting 7 per-mesh reset pipelines on Alpine down to 2 (4 -> 1 on Basin).
      const batch = pendingResets.splice(0);
      for (let i = 0; i < batch.length; i += 7) {
        const chunk = batch.slice(i, i + 7);
        passes.push(
          Fn(() => {
            for (const c of chunk) atomicStore(c.element(1), uint(0));
          })().compute(1),
        );
      }
    }
    if (waiting.length) passes.push(...waiting.splice(0));
  }
  /** What each indirect draw holds: triangles drawn are args[slot] * per, out of most. */
  const counts: { name: string; args: THREE.IndirectStorageBufferAttribute; slot: number; per: number; most: number }[] = [];
  const updates: (() => boolean)[] = [];
  /** Pass A hooks: cache updates (sky LUT, RVT terrain bakes) run BEFORE any culling pass. Return true if a bake ran (or more warmup steps remain). */
  const bakeHooks: ((renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, full: boolean, stepOnly?: boolean) => boolean | void)[] = [];
  /** Pass B hooks: CPU spatial frustum culling (e.g. distant ranges) run AFTER cache bakes. */
  const cullHooks: ((camera: THREE.PerspectiveCamera, full: boolean, lossless: boolean) => void)[] = [];
  /** Cleanup callbacks for offscreen engine resources (RVT RenderTargets, bake materials, LOD geometries). */
  const disposeHooks: (() => void)[] = [];
  const culled = new WeakSet<THREE.Object3D>();
  // Shared 0-tap shadow materials for opaque SHADOW_LAYER-only instanced casters
  // (Loose stone, Interior detail) so Three r187 never compiles or runs PBR colorNodes in shadows.
  const opaqueShadowMats = new Map<string, THREE.MeshBasicNodeMaterial>();
  const shadowNodeIds = new WeakMap<object, number>();
  let nextShadowNodeId = 1;
  const opaqueShadowMatFor = (mat: THREE.Material | THREE.Material[]): THREE.MeshBasicNodeMaterial | null => {
    if (Array.isArray(mat)) return null;
    const isNode = mat instanceof THREE.NodeMaterial;
    if (
      mat.transparent ||
      mat.alphaTest > 0 ||
      ("map" in mat && !!mat.map) ||
      ("alphaMap" in mat && !!mat.alphaMap) ||
      (isNode && (!!mat.opacityNode || !!mat.castShadowNode || !!mat.maskNode || !!mat.maskShadowNode || !!mat.depthNode))
    ) return null;
    const pos = isNode ? (mat.castShadowPositionNode || mat.positionNode || null) : null;
    let pid = 0;
    if (pos) {
      pid = shadowNodeIds.get(pos) ?? 0;
      if (!pid) { pid = nextShadowNodeId++; shadowNodeIds.set(pos, pid); }
    }
    const key = `${pid}:${mat.side}:${mat.shadowSide ?? -1}`;
    let shared = opaqueShadowMats.get(key);
    if (!shared) {
      shared = new THREE.MeshBasicNodeMaterial({ side: mat.side });
      if (mat.shadowSide != null) shared.shadowSide = mat.shadowSide;
      if (pos) shared.positionNode = pos;
      opaqueShadowMats.set(key, shared);
    }
    return shared;
  };
  let dirty = true;
  scene.traverse((light) => {
    if (light instanceof THREE.DirectionalLight) light.shadow.camera.layers.enable(SHADOW_LAYER);
  });

  /** Is a sphere at c with radius r in view (and at least SMALLEST pixels across unless lossless)? */
  const inView = (c: THREE.Node<"vec3">, r: THREE.Node<"float">, frustumOnly = false) => {
    let inside: THREE.Node<"bool"> | undefined;
    for (let k = 0; k < 6; k++) {
      const plane = view.plane(k);
      const test = plane.xyz.dot(c).add(plane.w).greaterThanEqual(r.negate());
      inside = inside ? inside.and(test) : test;
    }
    if (frustumOnly) return inside!;
    const large = r.mul(view.pixels).greaterThanEqual(max(c.sub(view.eye).length(), float(1)).mul(SMALLEST));
    return view.full.equal(uint(1)).or(inside!.and(view.lossless.equal(uint(1)).or(large)));
  };

  /**
   * Draw only the instances in view. With blades, Performance mode thins grass
   * with distance (drawn above 0.72 px, grown over the next 0.6 px), while
   * Cinematic lossless mode keeps every non-cleared blade in view at full size.
   */
  function cull(mesh: THREE.InstancedMesh, blades?: THREE.StorageBufferAttribute) {
    culled.add(mesh);
    if (!mesh.matrixWorld.equals(new THREE.Matrix4())) return;
    // Shrink static instanced storage buffers to exact populated count (e.g., ~4k chips instead of
    // 24k capacity), cutting ~80% of wasted compute threads and ~12 MiB of storage VRAM.
    const fullCapacity = mesh.instanceMatrix.count;
    const capacity = Math.max(1, blades ? fullCapacity : Math.min(fullCapacity, mesh.count));
    const source = mesh.geometry;
    const rawMatrices = mesh.instanceMatrix.array as Float32Array;
    const matrixArray = capacity < fullCapacity ? rawMatrices.slice(0, capacity * 16) : rawMatrices;
    // The original keeps every instance, now readable by compute, for the shadow map.
    const matrices = new THREE.StorageInstancedBufferAttribute(matrixArray, 16);
    // Three pads three-float storage to four and swaps in the padded array,
    // which would break setColorAt. Compute reads the colours as plain floats.
    const original = mesh.instanceColor;
    const colorArray = original && (capacity < fullCapacity ? (original.array as Float32Array).slice(0, capacity * 3) : (original.array as Float32Array));
    if (original && capacity < fullCapacity) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArray!, 3);
    }
    const colors = colorArray && new THREE.StorageInstancedBufferAttribute(colorArray, 1);
    mesh.instanceMatrix = matrices;
    mesh.layers.set(SHADOW_LAYER);

    const geometry = new THREE.BufferGeometry();
    if (source.index) geometry.setIndex(source.index);
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    const first = source.index ? source.index.count : source.attributes.position.count;
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array([first, 0, 0, 0, 0]), 5);
    geometry.setIndirect(args);
    const twin = new THREE.InstancedMesh(geometry, mesh.material, capacity);
    twin.name = mesh.name + " in view";
    twin.instanceMatrix = new THREE.StorageInstancedBufferAttribute(capacity, 16);
    twin.instanceColor = colors && new THREE.StorageInstancedBufferAttribute(capacity, 3);
    twin.frustumCulled = false;
    twin.receiveShadow = mesh.receiveShadow;
    // A child follows the original's visibility.
    mesh.add(twin);
    culled.add(twin);

    const lodSource = !blades ? (mesh.userData.lodGeometry as THREE.BufferGeometry | undefined) : undefined;
    const lodMat = (mesh.userData.lodMaterial as THREE.Material | undefined) ?? mesh.material;
    const lodPxPerf = (mesh.userData.lodPx as number | undefined) ?? TREE_LOD1_PX;
    const lodPxCin = (mesh.userData.lodPxCinematic as number | undefined) ?? 0;
    let twinLod1: THREE.InstancedMesh | undefined;
    let argsLod1: THREE.IndirectStorageBufferAttribute | undefined;
    let firstLod1 = 0;
    if (lodSource) {
      const geo1 = new THREE.BufferGeometry();
      if (lodSource.index) geo1.setIndex(lodSource.index);
      for (const [name, attribute] of Object.entries(lodSource.attributes)) geo1.setAttribute(name, attribute);
      firstLod1 = lodSource.index ? lodSource.index.count : lodSource.attributes.position.count;
      argsLod1 = new THREE.IndirectStorageBufferAttribute(new Uint32Array([firstLod1, 0, 0, 0, 0]), 5);
      geo1.setIndirect(argsLod1);
      twinLod1 = new THREE.InstancedMesh(geo1, lodMat, capacity);
      twinLod1.name = mesh.name + " lod1";
      twinLod1.instanceMatrix = new THREE.StorageInstancedBufferAttribute(capacity, 16);
      twinLod1.instanceColor = colors && new THREE.StorageInstancedBufferAttribute(capacity, 3);
      twinLod1.frustumCulled = false;
      twinLod1.receiveShadow = mesh.receiveShadow;
      mesh.add(twinLod1);
      culled.add(twinLod1);
    }
    // Now that visible twins hold the PBR material, replace opaque SHADOW_LAYER-only
    // parents (Loose stone, Interior detail) with a shared 0-tap shadow material.
    if (mesh.castShadow) {
      const fastShadowMat = opaqueShadowMatFor(mesh.material);
      if (fastShadowMat) mesh.material = fastShadowMat;
    }

    if (!source.boundingSphere) source.computeBoundingSphere();
    const sphere = source.boundingSphere!;
    // Pad frustum spheres on wind-swayed foliage so storm gusts do not pop at viewport edges.
    const sway = mesh.name === "Standing trees" || mesh.name === "Scrub" ? 0.75 : 0;
    const centre = uniform(sphere.center), radius = uniform(sphere.radius + sway), count = uniform(0, "uint");
    const from = storage(matrices, "mat4", capacity).toReadOnly(), to = storage(twin.instanceMatrix, "mat4", capacity);
    const tint = colors && storage(colors, "float", capacity * 3).toReadOnly(), tinted = colors && storage(twin.instanceColor!, "vec3", capacity);
    const counter = storage(args, "uint", 5).toAtomic();
    const to1 = twinLod1 && storage(twinLod1.instanceMatrix, "mat4", capacity);
    const tinted1 = twinLod1 && colors && storage(twinLod1.instanceColor!, "vec3", capacity);
    const counter1 = argsLod1 && storage(argsLod1, "uint", 5).toAtomic();
    pendingResets.push(counter);
    if (counter1) pendingResets.push(counter1);
    const size = blades && storage(blades, "float", capacity).toReadOnly();
    const pass = Fn(() => {
      If(instanceIndex.greaterThanEqual(count), () => {
        Return();
      });
      const m = from.element(instanceIndex).toVar();
      const column = (k: number) => m.mul(vec4(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0, k === 3 ? 1 : 0));
      let c: THREE.Node<"vec3">, r: THREE.Node<"float">, shown: THREE.Node<"bool">, drawn: THREE.Node<"mat4"> = m;
      if (size) {
        c = column(3).xyz;
        r = float(0.85);
        const isLossless = view.lossless.equal(uint(1));
        const inFrustum = inView(c, r, true);
        const depth = view.depth.xyz.dot(c).add(view.depth.w).negate();
        const px = size.element(instanceIndex).mul(view.pixels).div(max(depth, float(0.1))).toVar();
        const fade = select(isLossless, float(1), min(px.sub(0.72).mul(1.67), float(1)));
        const shownFull = size.element(instanceIndex).greaterThan(0).and(view.full.equal(uint(1)).or(inFrustum));
        const shownThin = px.greaterThan(0.72).and(inFrustum);
        shown = isLossless.and(shownFull).or(isLossless.not().and(shownThin));
        drawn = mat4(column(0).mul(fade), column(1).mul(fade), column(2).mul(fade), column(3));
      } else {
        c = m.mul(vec4(centre, 1)).xyz;
        r = radius.mul(max(column(0).xyz.length(), max(column(1).xyz.length(), column(2).xyz.length())));
        shown = inView(c, r);
      }
      If(shown, () => {
        if (to1 && counter1) {
          const dist = max(c.sub(view.eye).length(), float(1));
          // Stands past the border are scenery. They change over nearer the camera.
          const beyond = max(c.x.abs(), c.z.abs()).greaterThan(128);
          const lodThreshold = select(view.lossless.equal(uint(1)), float(lodPxCin), select(beyond, float(3 * lodPxPerf), float(lodPxPerf)));
          const useLod0 = view.full.equal(uint(1))
            .or(lodThreshold.lessThanEqual(float(0)))
            .or(r.mul(view.pixels).greaterThanEqual(dist.mul(lodThreshold)));
          If(useLod0, () => {
            const slot = atomicAdd(counter.element(1), uint(1)).toVar();
            to.element(slot).assign(drawn);
            if (tint && tinted) {
              const at = instanceIndex.mul(3);
              tinted.element(slot).assign(vec3(tint.element(at), tint.element(at.add(1)), tint.element(at.add(2))));
            }
          }).Else(() => {
            const slot = atomicAdd(counter1.element(1), uint(1)).toVar();
            to1.element(slot).assign(drawn);
            if (tint && tinted1) {
              const at = instanceIndex.mul(3);
              tinted1.element(slot).assign(vec3(tint.element(at), tint.element(at.add(1)), tint.element(at.add(2))));
            }
          });
        } else {
          const slot = atomicAdd(counter.element(1), uint(1)).toVar();
          to.element(slot).assign(drawn);
          if (tint && tinted) {
            const at = instanceIndex.mul(3);
            tinted.element(slot).assign(vec3(tint.element(at), tint.element(at.add(1)), tint.element(at.add(2))));
          }
        }
      });
    })().compute(capacity);
    let synced = mesh.instanceColor?.version, syncedMatrix = matrices.version, syncedBlades = blades?.version, syncedCount = -1;
    updates.push(() => {
      let changed = false;
      if (syncedCount !== mesh.count) {
        syncedCount = mesh.count;
        count.value = mesh.count;
        changed = true;
      }
      if (matrices.version !== syncedMatrix) {
        syncedMatrix = matrices.version;
        changed = true;
      }
      if (blades && blades.version !== syncedBlades) {
        syncedBlades = blades.version;
        changed = true;
      }
      const liveColor = mesh.instanceColor;
      if (liveColor && colors && liveColor.version !== synced) {
        synced = liveColor.version;
        colors.updateRanges.splice(0, Infinity, ...liveColor.updateRanges);
        liveColor.clearUpdateRanges();
        colors.needsUpdate = true;
        changed = true;
      }
      return changed;
    });
    waiting.push(pass);
    counts.push({ name: mesh.name, args, slot: 1, per: first / 3, most: capacity * (first / 3) });
    if (argsLod1) counts.push({ name: mesh.name, args: argsLod1, slot: 1, per: firstLod1 / 3, most: 0 });
  }

  const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4(), lastMatrix = new THREE.Matrix4(), size = new THREE.Vector2();
  let lastPixels = -1, lastFull = -1;
  /** Land tiles, once built: the version each drew this frame, and how long the build took. */
  const land: { side?: number; versions?: number; lengths?: Uint32Array; shown?: THREE.StorageBufferAttribute; ms?: number; workers?: number } = {};
  return {
    get lossless() {
      return view.lossless.value === 1;
    },
    setLossless(on: boolean) {
      const next = on ? 1 : 0;
      if (view.lossless.value === next) return;
      view.lossless.value = next;
      view.pixelLimit.value = on ? CINEMATIC_PIXELS : PIXELS;
      view.rvtNearDist.value = on ? RVT_NEAR_CINEMATIC : RVT_NEAR_PERF;
      scene.userData.invalidateSky?.();
      dirty = true;
    },
    view,
    counts,
    land,
    /** Run a compute pass every frame from the next one. */
    add(...nodes: THREE.ComputeNode[]) {
      waiting.push(...nodes);
    },
    /** Register a Pass A cache bake hook (runs before culling). */
    onBake(fn: (renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, full: boolean, stepOnly?: boolean) => boolean | void) {
      bakeHooks.push(fn);
    },
    /** Register a Pass B CPU culling hook (runs after cache bakes, only when camera/mode changed). */
    onCull(fn: (camera: THREE.PerspectiveCamera, full: boolean, lossless: boolean) => void) {
      cullHooks.push(fn);
    },
    /** Register an engine resource cleanup callback invoked on pagehide. */
    onDispose(fn: () => void) {
      disposeHooks.push(fn);
    },
    /** Release offscreen engine caches and auxiliary materials/geometries. */
    dispose() {
      for (const fn of disposeHooks.splice(0)) fn();
    },
    /** Take over newly added instanced meshes. Call before warm-up so their pipelines compile once. */
    scan() {
      for (const object of scene.children)
        if (object instanceof THREE.InstancedMesh && !culled.has(object) && CULLED.has(object.name) &&
            !object.userData.blades && object.instanceMatrix.usage !== THREE.DynamicDrawUsage) cull(object);
    },
    /** Paced version of scan() for startup so slow CPUs never stall slicing 20k+ instance arrays. */
    async scanAsync(nextFrame: () => Promise<void>) {
      let sliceStart = performance.now();
      for (const object of scene.children) {
        if (object instanceof THREE.InstancedMesh && !culled.has(object) && CULLED.has(object.name) &&
            !object.userData.blades && object.instanceMatrix.usage !== THREE.DynamicDrawUsage) {
          cull(object);
          if (performance.now() - sliceStart >= 3.5) {
            await nextFrame();
            sliceStart = performance.now();
          }
        }
      }
    },
    /** Take over grass, whose blades thin by their radius on screen. */
    grass(mesh: THREE.InstancedMesh, radius: THREE.StorageBufferAttribute) {
      cull(mesh, radius);
    },
    /**
     * Step 1 of warmup (safe BEFORE first main render): upload Ranges + Land vertex buffers
     * and bake initial RVT/SVT offscreen caches 1 layer per animation frame.
     */
    async warmBakes(camera: THREE.PerspectiveCamera, full: boolean, nextFrame: () => Promise<void>, slowCpu = false) {
      camera.updateMatrixWorld();
      let sliceStart = performance.now();
      for (let i = 0; i < bakeHooks.length; i++) {
        const bake = bakeHooks[i];
        let guard = 0;
        let more = true;
        while (more && guard < 8) {
          more = !!bake(renderer, camera, full, true);
          guard++;
          // Time-budget yields on fast 1x GPUs (6 ms slice) while keeping 1 step/rAF on slow/4x CPUs.
          if ((more || i + 1 < bakeHooks.length) && (slowCpu || performance.now() - sliceStart >= 6)) {
            await nextFrame();
            sliceStart = performance.now();
          }
        }
      }
    },
    /**
     * Step 2 of warmup (runs AFTER first hidden render creates indirect buffers):
     * compile GPU compute pipelines asynchronously in paced batches, then execute initial spatial cull.
     */
    async warmCompute(camera: THREE.PerspectiveCamera, full: boolean, nextFrame: () => Promise<void>, slowCpu = false) {
      camera.updateMatrixWorld();
      const isLossless = view.lossless.value === 1;
      for (const cullFn of cullHooks) cullFn(camera, full, isLossless);
      for (const update of updates) update();
      flushWaiting();
      if (passes.length) {
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const pixels = renderer.getDrawingBufferSize(size).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
        frustum.planes.forEach((p, k) => (view.planes.array[k] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
        view.eye.value.setFromMatrixPosition(camera.matrixWorld);
        view.pixels.value = pixels;
        view.full.value = full ? 1 : 0;
        const e = camera.matrixWorldInverse.elements;
        view.depth.value.set(e[2], e[6], e[10], e[14]);
        // Precompile compute pipelines asynchronously in paced batches so TSL->WGSL codegen
        // never triggers a single-frame burst on Alpine's instanced cull passes.
        const compileCompute = (renderer as unknown as { compileComputeAsync?: (nodes: THREE.ComputeNode[]) => Promise<void> }).compileComputeAsync;
        if (compileCompute) {
          let sliceSync = 0;
          const batchSize = slowCpu ? 2 : 4;
          for (let i = 0; i < passes.length; ) {
            const batch = passes.slice(i, i + batchSize);
            const t0 = performance.now();
            const pending = compileCompute.call(renderer, batch);
            sliceSync += performance.now() - t0;
            await pending;
            i += batch.length;
            if (i < passes.length && (slowCpu || sliceSync >= 5)) {
              await nextFrame();
              sliceSync = 0;
            }
          }
          if (slowCpu || sliceSync >= 5) await nextFrame();
        }
        let sliceStart = performance.now();
        for (const pass of passes) {
          renderer.compute([pass]);
          if (performance.now() - sliceStart >= 4) {
            await nextFrame();
            sliceStart = performance.now();
          }
        }
        lastMatrix.copy(matrix);
        lastPixels = pixels;
        lastFull = full ? 1 : 0;
      }
      dirty = false;
    },
    /**
     * Pace initial RVT/SVT cache bakes and first-time GPU compute pipeline compiles
     * across animation frames so startup warmup never drops a frame.
     */
    async warm(camera: THREE.PerspectiveCamera, full: boolean, nextFrame: () => Promise<void>) {
      await this.warmBakes(camera, full, nextFrame);
      await this.warmCompute(camera, full, nextFrame);
    },
    /** Decide this frame's work from the camera. Skip redundant compute when camera and scene are stationary. */
    frame(camera: THREE.PerspectiveCamera, full = false, flying = false) {
      camera.updateMatrixWorld();
      // Pass A: Update cached sky LUT and any pending dirty RVT terrain bakes first.
      const isLossless = view.lossless.value === 1;
      scene.userData.updateSky?.(renderer, camera, isLossless, flying);
      let baked = false;
      for (const bake of bakeHooks) if (bake(renderer, camera, full)) baked = true;

      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const pixels = renderer.getDrawingBufferSize(size).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      const fullInt = full ? 1 : 0;
      let changed = dirty || baked || fullInt !== lastFull || pixels !== lastPixels || !matrix.equals(lastMatrix);
      for (const update of updates) if (update()) changed = true;
      if (changed) {
        // Pass B: Spatial frustum culling + GPU compute culling.
        for (const cullFn of cullHooks) cullFn(camera, full, isLossless);
        if (passes.length) {
          frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
          frustum.planes.forEach((p, k) => (view.planes.array[k] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
          view.eye.value.setFromMatrixPosition(camera.matrixWorld);
          view.pixels.value = pixels;
          view.full.value = fullInt;
          const e = camera.matrixWorldInverse.elements;
          view.depth.value.set(e[2], e[6], e[10], e[14]);
          renderer.compute(passes);
        }
        lastMatrix.copy(matrix);
        lastPixels = pixels;
        lastFull = fullInt;
        dirty = false;
      }
      if (waiting.length || pendingResets.length) {
        flushWaiting();
        dirty = true;
      }
    },
  };
}
