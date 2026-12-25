import * as THREE from "three/webgpu";
import type { Rect } from "../terrain.ts";

// Bake the footprint of the actual stones and tree stands. Supports both full
// rebuilds and incremental dirty-rect patching for localized edits.
export function contacts(n: number, cell: number) {
  const size = 2 * n, scale = 2 / cell;
  const data = new Uint8Array(size * size);
  const map = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  let count = 0, whole = false;

  function stamp(
    mesh: THREE.InstancedMesh,
    reach: number,
    strength: number,
    clipU0 = 0,
    clipV0 = 0,
    clipU1 = size - 1,
    clipV1 = size - 1,
  ) {
    const end = mesh.count * 16;
    for (let i = 0; i < end; i += 2048)
      stampRange(mesh.instanceMatrix.array, i, Math.min(i + 2048, end), reach, strength, clipU0, clipV0, clipU1, clipV1);
  }

  function stampRange(
    m: ArrayLike<number>,
    start: number,
    end: number,
    reach: number,
    strength: number,
    clipU0: number,
    clipV0: number,
    clipU1: number,
    clipV1: number,
  ) {
    for (let i = start; i < end; i += 16) {
      const x = m[i + 12] * scale + (size - 1) * 0.5;
      const y = m[i + 14] * scale + (size - 1) * 0.5;
      const radius = Math.max(1.2, scale * reach * Math.hypot(m[i], m[i + 1], m[i + 2]));
      if (x + radius < clipU0 || x - radius > clipU1 || y + radius < clipV0 || y - radius > clipV1) continue;
      const r2 = 1 / (radius * radius);
      const left = Math.max(clipU0, Math.ceil(x - radius));
      const right = Math.min(clipU1, Math.floor(x + radius));
      const top = Math.max(clipV0, Math.ceil(y - radius));
      const bottom = Math.min(clipV1, Math.floor(y + radius));
      for (let v = top; v <= bottom; v++) {
        const row = v * size, fall = 1 - (v - y) * (v - y) * r2;
        for (let u = left; u <= right; u++) {
          const d = fall - (u - x) * (u - x) * r2;
          if (d > 0) data[row + u] = Math.min(255, data[row + u] + strength * d * d);
        }
      }
    }
  }
  return {
    map,
    copyData: () => data.slice(),
    /** Whether every tree and stone has been stamped. */
    laid: () => whole,
    restore(src: Uint8Array, totalCount: number) {
      data.set(src);
      count = totalCount;
      whole = true;
      map.needsUpdate = true;
    },
    *updateAsync(trees: THREE.InstancedMesh, brush: THREE.InstancedMesh, stones: THREE.InstancedMesh) {
      if (count === trees.count + brush.count + stones.count) return;
      count = trees.count + brush.count + stones.count;
      data.fill(0);
      for (const [mesh, reach, strength] of [
        [trees, 0.71, 189],
        [brush, 0.89, 104],
        [stones, 1.84, 215],
      ] as const) {
        const end = mesh.count * 16;
        for (let i = 0; i < end; i += 2048) {
          stampRange(mesh.instanceMatrix.array, i, Math.min(i + 2048, end), reach, strength, 0, 0, size - 1, size - 1);
          yield;
        }
      }
      whole = true;
      map.needsUpdate = true;
    },
    update(trees: THREE.InstancedMesh, brush: THREE.InstancedMesh, stones: THREE.InstancedMesh) {
      if (count === trees.count + brush.count + stones.count) return;
      count = trees.count + brush.count + stones.count;
      data.fill(0);
      stamp(trees, 0.71, 189);
      stamp(brush, 0.89, 104);
      stamp(stones, 1.84, 215);
      whole = true;
      map.needsUpdate = true;
    },
    patch(rect: Rect, trees: THREE.InstancedMesh, brush: THREE.InstancedMesh, stones: THREE.InstancedMesh) {
      if (count === trees.count + brush.count + stones.count) return;
      count = trees.count + brush.count + stones.count;
      const pad = Math.ceil(0.71 * 5.3 * scale) + 4;
      const u0 = Math.max(0, rect.x0 * 2 - pad);
      const v0 = Math.max(0, rect.y0 * 2 - pad);
      const u1 = Math.min(size - 1, (rect.x0 + rect.w) * 2 + pad);
      const v1 = Math.min(size - 1, (rect.y0 + rect.h) * 2 + pad);
      for (let v = v0; v <= v1; v++) data.fill(0, v * size + u0, v * size + u1 + 1);
      stamp(trees, 0.71, 189, u0, v0, u1, v1);
      stamp(brush, 0.89, 104, u0, v0, u1, v1);
      stamp(stones, 1.84, 215, u0, v0, u1, v1);
      map.needsUpdate = true;
    },
  };
}
