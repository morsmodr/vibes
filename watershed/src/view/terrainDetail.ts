// Draw each tile of the surveyed land at the version the camera needs.
// The full mesh keeps casting into the cached shadow map on its own
// layer, so the shadow never depends on where the camera was.
import * as THREE from "three/webgpu";
import { TILE, type Tiles } from "./terrainDetail.build.ts";

/** Largest surface error allowed on screen, in canvas pixels. */
const PIXELS = 1;
// Layer 1 is rain and smoke, which the main camera draws.
const SHADOW_LAYER = 2;

export function landDetail(scene: THREE.Scene, mesh: THREE.Mesh, n: number) {
  const full = mesh.geometry;
  const { position, normal } = full.attributes;
  const worker = new Worker(new URL("./terrainDetail.worker.ts", import.meta.url), { type: "module" });
  worker.onerror = () => worker.terminate();
  worker.onmessage = ({ data }: MessageEvent<Tiles>) => {
    worker.terminate();
    start(data);
  };
  // Copies, so the worker reads the mesh as surveyed while edits continue here.
  worker.postMessage({ position: position.array.slice(), normal: normal.array.slice(), indices: full.index!.array, n });

  function start(tiles: Tiles) {
    const { side, versions, indices, starts, lengths, errors, floor, ceiling } = tiles;
    const drawn = new Uint32Array(full.index!.count);
    // Not DynamicDrawUsage: three uploads those whole every frame.
    const index = new THREE.BufferAttribute(drawn, 1);
    const geometry = new THREE.BufferGeometry().setIndex(index);
    for (const [name, attribute] of Object.entries(full.attributes)) geometry.setAttribute(name, attribute);
    geometry.boundingSphere = full.boundingSphere ?? (full.computeBoundingSphere(), full.boundingSphere);

    const caster = new THREE.Mesh(full, mesh.material);
    caster.name = "Land shadow";
    caster.castShadow = true;
    caster.layers.set(SHADOW_LAYER);
    scene.traverse((light) => {
      if (light instanceof THREE.DirectionalLight) light.shadow.camera.layers.enable(SHADOW_LAYER);
    });
    mesh.castShadow = false;
    mesh.geometry = geometry;
    scene.add(caster);

    const half = (n - 1) / 2;
    const chosen = new Int8Array(side * side).fill(-2);
    const frustum = new THREE.Frustum(), view = new THREE.Matrix4(), box = new THREE.Box3(), eye = new THREE.Vector3();
    const size = new THREE.Vector2();
    mesh.onBeforeRender = (renderer, _scene, camera) => {
      if (!(camera instanceof THREE.PerspectiveCamera)) return;
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      eye.setFromMatrixPosition(camera.matrixWorld);
      // World units that cover one canvas pixel at distance 1.
      const unit = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / renderer.getDrawingBufferSize(size).y;
      let changed = false;
      for (let t = 0; t < side * side; t++) {
        const x = (t % side) * TILE - half, z = Math.floor(t / side) * TILE - half;
        box.min.set(x, floor[t], z);
        box.max.set(x + TILE, ceiling[t], z + TILE);
        let v = -1;
        // Checks set fullLand to compare against the whole mesh in one session.
        if (scene.userData.fullLand) v = lengths[t * versions] ? 0 : -1;
        else if (lengths[t * versions] && frustum.intersectsBox(box)) {
          const allowed = PIXELS * unit * Math.max(camera.near, box.distanceToPoint(eye));
          v = 0;
          while (v + 1 < versions && errors[t * versions + v + 1] <= allowed) v++;
        }
        if (chosen[t] !== v) changed = true;
        chosen[t] = v;
      }
      if (!changed) return;
      let count = 0;
      for (let t = 0; t < side * side; t++) {
        if (chosen[t] < 0) continue;
        const k = t * versions + chosen[t];
        drawn.set(indices.subarray(starts[k], starts[k] + lengths[k]), count);
        count += lengths[k];
      }
      geometry.setDrawRange(0, count);
      index.clearUpdateRanges();
      index.addUpdateRange(0, count);
      index.needsUpdate = true;
    };
  }
}
