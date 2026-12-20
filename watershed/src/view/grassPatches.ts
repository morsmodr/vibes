import * as THREE from "three/webgpu";
import type { Rect } from "../terrain.ts";

// Immutable source clumps, grouped by 8 x 8 world patches. Only blades
// are culled here. Rock and tree casters stay in the cached sun view.
export function grassPatches(scene: THREE.Scene, mesh: THREE.InstancedMesh, ids: number[], n: number) {
  const size = 8,
    columns = n / size;
  const groups = new Map<number, { bounds: THREE.Box3; ids: number[] }>();
  const src = mesh.instanceMatrix.array.slice(0, ids.length * 16);
  const colors = mesh.instanceColor!.array.slice(0, ids.length * 3);
  const radius = new Float32Array(ids.length);
  const point = new THREE.Vector3();
  for (let j = 0; j < ids.length; j++) {
    const x = ids[j] % n,
      z = Math.floor(ids[j] / n);
    const k = Math.floor(x / size) + columns * Math.floor(z / size);
    let group = groups.get(k);
    if (!group) {
      group = { bounds: new THREE.Box3(), ids: [] };
      groups.set(k, group);
    }
    group.bounds.expandByPoint(point.fromArray(src, j * 16 + 12));
    group.ids.push(j);
    // Subpixel error of a blade cluster. Stagger the fade within the
    // patch, retaining the largest tufts longest.
    radius[j] = Math.abs(src[j * 16 + 5]) * (0.16 + 0.59 * ((j * 0.618033989) % 1));
  }
  for (const g of groups.values()) g.bounds.expandByScalar(0.85);
  const frustum = new THREE.Frustum(),
    view = new THREE.Matrix4(),
    last = new THREE.Matrix4();
  const dims = new THREE.Vector2(),
    dst = mesh.instanceMatrix.array,
    rgb = mesh.instanceColor!.array;
  let dirty = true,
    pixels = 0;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  const before = scene.onBeforeRender;
  scene.onBeforeRender = function (...args) {
    const [renderer, , camera] = args;
    before.apply(this, args);
    const height = renderer.getDrawingBufferSize(dims).y;
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!dirty && last.equals(view) && pixels === height) return;
    dirty = false;
    pixels = height;
    last.copy(view);
    frustum.setFromProjectionMatrix(view, camera.coordinateSystem);
    const m = camera.matrixWorldInverse.elements;
    const scale = height * camera.projectionMatrix.elements[5] * 0.5;
    let count = 0;
    for (const group of groups.values()) {
      if (!frustum.intersectsBox(group.bounds)) continue;
      for (const j of group.ids) {
        const at = j * 16;
        const depth = -(m[2] * src[at + 12] + m[6] * src[at + 13] + m[10] * src[at + 14] + m[14]);
        const px = (radius[j] * scale) / Math.max(0.1, depth);
        if (px <= 0.72) continue;
        const fade = Math.min(1, (px - 0.72) * 1.67);
        const to = count * 16;
        for (let k = 0; k < 12; k++) dst[to + k] = src[at + k] * fade;
        for (let k = 12; k < 16; k++) dst[to + k] = src[at + k];
        for (let k = 0; k < 3; k++) rgb[count * 3 + k] = colors[j * 3 + k];
        count++;
      }
    }
    mesh.count = count;
    if (count)
      for (const a of [mesh.instanceMatrix, mesh.instanceColor!]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, a.itemSize * count);
        a.needsUpdate = true;
      }
  };
  return {
    mesh,
    patch(rect: Rect) {
      for (let z = Math.floor((rect.y0 - 1) / size); z <= Math.floor((rect.y0 + rect.h) / size); z++)
        for (let x = Math.floor((rect.x0 - 1) / size); x <= Math.floor((rect.x0 + rect.w) / size); x++) {
          const group = groups.get(z * columns + x);
          if (!group) continue;
          for (const j of group.ids) {
            const u = (ids[j] % n) - rect.x0,
              v = Math.floor(ids[j] / n) - rect.y0;
            if (u >= -1 && u <= rect.w && v >= -1 && v <= rect.h && radius[j]) {
              radius[j] = 0;
              dirty = true;
            }
          }
        }
    },
  };
}
