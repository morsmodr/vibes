import * as THREE from "three/webgpu";
import { basin, key } from "./place.ts";
import { subdivide } from "./subdivide.ts";
import type { Rect } from "../terrain.ts";

// Only split the exposed slopes. The reservoir, riverbed and editable
// flats keep the exact simulation triangles, as does the shared perimeter.
export function* relief(source: THREE.BufferGeometry, n: number, depth: Float32Array, cell: number) {
  const base = source.getIndex()!.array;
  const position = source.getAttribute("position"), normal = source.getAttribute("normal");
  const count = n * n;
  const mask = new Float32Array(count);
  const { smoothstep } = THREE.MathUtils;
  for (let z = 2; z < n - 2; z++) {
    for (let x = 2; x < n - 2; x++) {
      const i = z * n + x;
      const rise = position.getY(i);
      if (rise < 3 || normal.getY(i) > 0.94) continue;
      let wet = false;
      for (let j = i - n; j <= i + n; j += n) {
        if (depth[j - 1] + depth[j] + depth[j + 1] > 0.01) wet = true;
      }
      if (!wet) mask[i] = smoothstep(rise, 3, 14) * smoothstep(1 - normal.getY(i), 0.06, 0.38);
    }
  }
  // Only three edges per grid point can be encountered. A direct table
  // avoids hashing both directions of every edge in the regular grid.
  const edges = new Uint32Array(3 * count);
  const ends: number[] = [];
  const split = (i: number, j: number) => {
    const a = Math.min(i, j), b = Math.max(i, j);
    if (!mask[a] || !mask[b]) return -1;
    const id = 3 * a + (b - a === 1 ? 0 : b - a === n ? 1 : 2);
    if (!edges[id]) {
      edges[id] = count + ends.length / 2;
      ends.push(a, b);
    }
    return edges[id];
  };
  yield;
  const indices = new Uint32Array(4 * base.length);
  indices.set(base);
  const used = yield* subdivide(indices, base.length, split);
  // Edge insertion follows the two triangles of each cell, in row order.
  // Remember the affected span for each endpoint row to bound brush work.
  const first = new Uint32Array(n).fill(ends.length), last = new Uint32Array(n);
  for (let k = 0; k < ends.length; k += 2) {
    for (let j = k; j < k + 2; j++) {
      const row = Math.floor(ends[j] / n);
      first[row] = Math.min(first[row], k);
      last[row] = k + 2;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(indices.slice(0, used), 1));
  const total = count + ends.length / 2;
  const attrs = Object.entries(source.attributes).map(([name, attribute]) => {
    const original = attribute as THREE.BufferAttribute;
    const size = original.itemSize;
    const data = original.array instanceof Uint8Array ? new Uint8Array(total * size) : new Float32Array(total * size);
    const target = new THREE.BufferAttribute(data, size, original.normalized);
    geometry.setAttribute(name, target);
    return { name, original, target, size };
  });
  const pos = geometry.getAttribute("position"), normals = geometry.getAttribute("normal");
  const phase = key % 381;
  function shape(i: number, weight: number) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const bed = y + x * 0.068 - z * 0.036 + Math.sin(x * 0.17 + z * 0.073 + phase) * 0.31;
    const seam = Math.sin(x * 1.53 + z * 0.63 + phase + Math.sin(z * 0.67));
    const crack = Math.sin(x * 2.47 - z * 1.77 + phase * 0.3);
    const cut = basin
      ? Math.tanh(3.1 * Math.sin(bed * 1.42 + seam * 0.26)) * 0.67 - 0.38 * Math.abs(seam) + crack * 0.15
      : 0.74 - 1.04 * Math.abs(seam) - 0.39 * Math.abs(Math.sin(3.34 * x + 0.92 * z + seam));
    // Keep the lateral offset below a quarter of the shortest split edge.
    const push = THREE.MathUtils.clamp(cut * weight * 0.12, -0.105, 0.105) * cell;
    pos.setXYZ(i, x + normals.getX(i) * push, y + cut * weight, z + normals.getZ(i) * push);
  }
  // The grid tracks dirty rows separately for surface and penumbra. Keep
  // the same upload ranges and extend them to the incident edge vertices.
  function sync(initial: boolean) {
    for (const { name, original, target, size } of attrs) {
      const range = original.updateRanges[0];
      if (!initial && !range) continue;
      const start = initial ? 0 : range.start / size;
      const end = initial ? count : start + range.count / size;
      original.clearUpdateRanges();
      let from = ends.length, to = 0;
      for (let y = start / n; y < end / n; y++) {
        from = Math.min(from, first[y]);
        to = Math.max(to, last[y]);
      }
      const values = original.array;
      target.array.set(values.subarray(start * size, end * size), start * size);
      for (let k = from; k < to; k += 2) {
        const a = ends[k], b = ends[k + 1], i = count + k / 2;
        for (let c = 0; c < size; c++) {
          target.array[i * size + c] = (values[a * size + c] + values[b * size + c]) * 0.5;
        }
      }
      if (name === "position") {
        for (let i = start; i < end; i++) if (mask[i]) shape(i, mask[i]);
        for (let k = from; k < to; k += 2) shape(count + k / 2, (mask[ends[k]] + mask[ends[k + 1]]) * 0.5);
      }
      if (!initial) {
        target.addUpdateRange(start * size, (end - start) * size);
        if (to > from) target.addUpdateRange((count + from / 2) * size, (to - from) / 2 * size);
      }
      target.needsUpdate = true;
    }
  }
  yield;
  // Interpolate normals before offsetting the extra positions.
  attrs.sort((a, b) => Number(a.name === "position") - Number(b.name === "position"));
  sync(true);
  return {
    geometry,
    patch(rect: Rect) {
      for (let y = rect.y0; y < rect.y0 + rect.h; y++) {
        mask.fill(0, y * n + rect.x0, y * n + rect.x0 + rect.w);
      }
      sync(false);
    },
  };
}
