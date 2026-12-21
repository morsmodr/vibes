// Spend GPU work where the camera needs it. Each frame, before drawing,
// compute passes decide what to draw from the camera alone: land tiles
// register their own pass, and large instanced meshes are compacted to
// the instances in view at a visible size. WebGPU only. The full objects
// stay on SHADOW_LAYER for the cached shadow map, so shadows never depend
// on where the camera was.
import * as THREE from "three/webgpu";
import { Fn, If, Return, atomicAdd, atomicStore, float, instanceIndex, max, storage, uint, uniform, uniformArray, vec3, vec4 } from "three/tsl";

// Layer 1 is rain and smoke, which the main camera draws.
export const SHADOW_LAYER = 2;
/** Instances whose radius covers fewer canvas pixels are not drawn. */
const SMALLEST = 0.5;
/** Instanced meshes worth culling: many static triangles, no per-instance data beyond matrix and colour. */
const CULLED = new Set(["Standing trees", "Scrub", "Loose stone", "Interior detail"]);

export type Allocation = ReturnType<typeof allocation>;

export function allocation(renderer: THREE.WebGPURenderer, scene: THREE.Scene) {
  const view = {
    /** Frustum planes as (normal, constant). Visible where dot(normal, p) + constant >= 0. */
    planes: uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), "vec4"),
    eye: uniform(new THREE.Vector3()),
    /** Canvas pixels covered by one world unit at distance one. */
    pixels: uniform(1),
    /** 1 draws everything, for comparisons. */
    full: uniform(0, "uint"),
    plane: (k: number) => view.planes.element(k) as unknown as THREE.Node<"vec4">,
  };
  const passes: THREE.ComputeNode[] = [];
  // A buffer must be drawn once before a compute pass writes it, so three
  // creates it with every usage it needs. Hold new passes for a frame.
  const waiting: THREE.ComputeNode[] = [];
  /** What each indirect draw holds: triangles drawn are args[slot] * per, out of most. */
  const counts: { name: string; args: THREE.IndirectStorageBufferAttribute; slot: number; per: number; most: number }[] = [];
  const updates: (() => void)[] = [];
  const culled = new WeakSet<THREE.Object3D>();
  scene.traverse((light) => {
    if (light instanceof THREE.DirectionalLight) light.shadow.camera.layers.enable(SHADOW_LAYER);
  });

  /** Is a sphere at c with radius r in view and at least SMALLEST pixels across? */
  const inView = (c: THREE.Node<"vec3">, r: THREE.Node<"float">) => {
    let visible = view.full.equal(uint(1));
    let inside: THREE.Node<"bool"> | undefined;
    for (let k = 0; k < 6; k++) {
      const plane = view.plane(k);
      const test = plane.xyz.dot(c).add(plane.w).greaterThanEqual(r.negate());
      inside = inside ? inside.and(test) : test;
    }
    const large = r.mul(view.pixels).greaterThanEqual(max(c.sub(view.eye).length(), float(1)).mul(SMALLEST));
    return visible.or(inside!.and(large));
  };

  function cull(mesh: THREE.InstancedMesh) {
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
    const centre = uniform(sphere.center), radius = uniform(sphere.radius), count = uniform(0, "uint");
    const from = storage(matrices, "mat4", capacity).toReadOnly(), to = storage(twin.instanceMatrix, "mat4", capacity);
    const tint = colors && storage(colors, "float", capacity * 3).toReadOnly(), tinted = colors && storage(twin.instanceColor!, "vec3", capacity);
    const counter = storage(args, "uint", 5).toAtomic();
    const reset = Fn(() => {
      atomicStore(counter.element(1), uint(0));
    })().compute(1);
    const pass = Fn(() => {
      If(instanceIndex.greaterThanEqual(count), () => {
        Return();
      });
      const m = from.element(instanceIndex).toVar();
      const c = m.mul(vec4(centre, 1)).xyz;
      const scale = max(m.mul(vec4(1, 0, 0, 0)).xyz.length(), max(m.mul(vec4(0, 1, 0, 0)).xyz.length(), m.mul(vec4(0, 0, 1, 0)).xyz.length()));
      If(inView(c, radius.mul(scale)), () => {
        const slot = atomicAdd(counter.element(1), uint(1)).toVar();
        to.element(slot).assign(m);
        if (tint && tinted) {
          const at = instanceIndex.mul(3);
          tinted.element(slot).assign(vec3(tint.element(at), tint.element(at.add(1)), tint.element(at.add(2))));
        }
      });
    })().compute(capacity);
    let synced = original?.version;
    updates.push(() => {
      count.value = mesh.count;
      if (!original || !colors || original.version === synced) return;
      synced = original.version;
      colors.updateRanges.splice(0, Infinity, ...original.updateRanges);
      original.clearUpdateRanges();
      colors.needsUpdate = true;
    });
    waiting.push(reset, pass);
    counts.push({ name: mesh.name, args, slot: 1, per: first / 3, most: capacity * (first / 3) });
  }

  const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4(), size = new THREE.Vector2();
  /** Land tiles, once built: the version each drew this frame, and how long the build took. */
  const land: { side?: number; versions?: number; lengths?: Uint32Array; shown?: THREE.StorageBufferAttribute; ms?: number; workers?: number } = {};
  return {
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
            object.instanceMatrix.usage !== THREE.DynamicDrawUsage) cull(object);
    },
    /** Decide this frame's work from the camera. */
    frame(camera: THREE.PerspectiveCamera, full = false) {
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      frustum.planes.forEach((p, k) => (view.planes.array[k] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
      view.eye.value.setFromMatrixPosition(camera.matrixWorld);
      view.pixels.value = renderer.getDrawingBufferSize(size).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      view.full.value = full ? 1 : 0;
      for (const update of updates) update();
      if (passes.length) renderer.compute(passes);
      passes.push(...waiting.splice(0));
    },
  };
}
