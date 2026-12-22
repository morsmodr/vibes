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
/** Instances whose radius covers fewer canvas pixels are not drawn. */
const SMALLEST = 0.5;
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
    /** Third row of the view matrix: depth along the view is -(dot(row.xyz, p) + row.w). */
    depth: uniform(new THREE.Vector4()),
    plane: (k: number) => view.planes.element(k) as unknown as THREE.Node<"vec4">,
  };
  const passes: THREE.ComputeNode[] = [];
  // A buffer must be drawn once before a compute pass writes it, so three
  // creates it with every usage it needs. Hold new passes for a frame.
  const waiting: THREE.ComputeNode[] = [];
  /** What each indirect draw holds: triangles drawn are args[slot] * per, out of most. */
  const counts: { name: string; args: THREE.IndirectStorageBufferAttribute; slot: number; per: number; most: number }[] = [];
  const updates: (() => boolean)[] = [];
  const culled = new WeakSet<THREE.Object3D>();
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
    const capacity = mesh.instanceMatrix.count, source = mesh.geometry;
    // The original keeps every instance, now readable by compute, for the shadow map.
    const matrices = new THREE.StorageInstancedBufferAttribute(mesh.instanceMatrix.array as Float32Array, 16);
    // Three pads three-float storage to four and swaps in the padded array,
    // which would break setColorAt. Compute reads the colours as plain floats.
    const original = mesh.instanceColor;
    const colors = original && new THREE.StorageInstancedBufferAttribute(original.array as Float32Array, 1);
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

    if (!source.boundingSphere) source.computeBoundingSphere();
    const sphere = source.boundingSphere!;
    // Pad frustum spheres on wind-swayed foliage so storm gusts do not pop at viewport edges.
    const sway = mesh.name === "Standing trees" || mesh.name === "Scrub" ? 0.75 : 0;
    const centre = uniform(sphere.center), radius = uniform(sphere.radius + sway), count = uniform(0, "uint");
    const from = storage(matrices, "mat4", capacity).toReadOnly(), to = storage(twin.instanceMatrix, "mat4", capacity);
    const tint = colors && storage(colors, "float", capacity * 3).toReadOnly(), tinted = colors && storage(twin.instanceColor!, "vec3", capacity);
    const counter = storage(args, "uint", 5).toAtomic();
    const reset = Fn(() => {
      atomicStore(counter.element(1), uint(0));
    })().compute(1);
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
        const slot = atomicAdd(counter.element(1), uint(1)).toVar();
        to.element(slot).assign(drawn);
        if (tint && tinted) {
          const at = instanceIndex.mul(3);
          tinted.element(slot).assign(vec3(tint.element(at), tint.element(at.add(1)), tint.element(at.add(2))));
        }
      });
    })().compute(capacity);
    let synced = original?.version, syncedMatrix = matrices.version, syncedBlades = blades?.version, syncedCount = -1;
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
      if (original && colors && original.version !== synced) {
        synced = original.version;
        colors.updateRanges.splice(0, Infinity, ...original.updateRanges);
        original.clearUpdateRanges();
        colors.needsUpdate = true;
        changed = true;
      }
      return changed;
    });
    waiting.push(reset, pass);
    counts.push({ name: mesh.name, args, slot: 1, per: first / 3, most: capacity * (first / 3) });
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
      dirty = true;
    },
    view,
    counts,
    land,
    /** Run a compute pass every frame from the next one. */
    add(...nodes: THREE.ComputeNode[]) {
      waiting.push(...nodes);
    },
    /** Take over newly added instanced meshes. Call before warm-up so their pipelines compile once. */
    scan() {
      for (const object of scene.children)
        if (object instanceof THREE.InstancedMesh && !culled.has(object) && CULLED.has(object.name) &&
            !object.userData.blades && object.instanceMatrix.usage !== THREE.DynamicDrawUsage) cull(object);
    },
    /** Take over grass, whose blades thin by their radius on screen. */
    grass(mesh: THREE.InstancedMesh, radius: THREE.StorageBufferAttribute) {
      cull(mesh, radius);
    },
    /** Decide this frame's work from the camera. Skip redundant compute when camera and scene are stationary. */
    frame(camera: THREE.PerspectiveCamera, full = false) {
      camera.updateMatrixWorld();
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const pixels = renderer.getDrawingBufferSize(size).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      const fullInt = full ? 1 : 0;
      let changed = dirty || fullInt !== lastFull || pixels !== lastPixels || !matrix.equals(lastMatrix);
      for (const update of updates) if (update()) changed = true;
      if (changed && passes.length) {
        frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
        frustum.planes.forEach((p, k) => (view.planes.array[k] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
        view.eye.value.setFromMatrixPosition(camera.matrixWorld);
        view.pixels.value = pixels;
        view.full.value = fullInt;
        const e = camera.matrixWorldInverse.elements;
        view.depth.value.set(e[2], e[6], e[10], e[14]);
        renderer.compute(passes);
        lastMatrix.copy(matrix);
        lastPixels = pixels;
        lastFull = fullInt;
        dirty = false;
      }
      if (waiting.length) {
        passes.push(...waiting.splice(0));
        dirty = true;
      }
    },
  };
}
