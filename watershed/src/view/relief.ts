import { detailed } from "./studyMode.ts";
import * as THREE from "three/webgpu";
import { basin, key } from "./place.ts";
import { subdivide } from "./subdivide.ts";
import type { Rect } from "../terrain.ts";

// Route a thin sheet of historical runoff over the original hillsides.
// Share flow between downhill neighbours, so a shallow grade does not
// force a single diagonal path. Only the dry rock material uses this.
function* weathering(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, n: number) {
  const runoff = new Float32Array(n * n).fill(1);
  const next = new Int32Array(n * n);
  // Bucket the 0–58 unit landscape into eighths. Ignore smaller
  // drops so all contributing cells are processed before their outlet.
  const step = 0.125;
  const bands = new Int32Array(64 / step).fill(-1);
  for (let z = 1; z < n - 1; z++) {
    for (let i = z * n + 1; i < (z + 1) * n - 1; i++) {
      const band = Math.min(bands.length - 1, Math.max(0, Math.floor(position.getY(i) / step)));
      next[i] = bands[band];
      bands[band] = i;
    }
  }
  const offsets = [-n, n, -1, 1, -n - 1, -n + 1, n - 1, n + 1];
  const weights = new Float32Array(8);
  for (let band = bands.length - 1; band >= 0; band--) {
    if (band % 64 === 0) yield;
    for (let i = bands[band]; i >= 0; i = next[i]) {
      const height = position.getY(i);
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const drop = Math.max(0, height - position.getY(i + offsets[k]) - step);
        weights[k] = drop * drop * (k < 4 ? 1 : 0.5);
        sum += weights[k];
      }
      if (!sum) continue;
      const water = runoff[i] * 0.93 / sum;
      for (let k = 0; k < 8; k++) runoff[i + offsets[k]] += weights[k] * water;
    }
  }
  return runoff;
}

// Compare a local bench with the surrounding hillside. A summed area
// table keeps both window sizes constant cost. This broad underlying
// structure survives a brush stroke. Local runoff marks do not.
function* shoulders(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, n: number) {
  const stride = n + 1;
  const sum = new Float64Array(stride * stride);
  for (let z = 0; z < n; z++) {
    let row = 0;
    for (let x = 0; x < n; x++) {
      row += position.getY(z * n + x);
      const i = (z + 1) * stride + x + 1;
      sum[i] = sum[i - stride] + row;
    }
  }
  function mean(x: number, z: number, r: number) {
    const left = Math.max(0, x - r), right = Math.min(n, x + r + 1);
    const top = Math.max(0, z - r), bottom = Math.min(n, z + r + 1);
    const a = top * stride, b = bottom * stride;
    return (sum[b + right] - sum[b + left] - sum[a + right] + sum[a + left]) / ((right - left) * (bottom - top));
  }
  yield;
  const profile = new Float32Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const rise = mean(x, z, 3) - mean(x, z, 16);
      profile[z * n + x] = rise / (Math.abs(rise) + (basin ? 2.8 : 1.9));
    }
  }
  return new THREE.BufferAttribute(profile, 1);
}

// Only split the exposed slopes. The reservoir, riverbed and editable
// flats keep the exact simulation triangles, as does the shared perimeter.
export function* relief(source: THREE.BufferGeometry, n: number, depth: Float32Array, cell: number) {
  const base = source.getIndex()!.array;
  const position = source.getAttribute("position"), normal = source.getAttribute("normal");
  const count = n * n;
  // A ridge sheds debris and a hollow collects it. Compare the surface
  // with the grade on either side, leaving the shared border neutral.
  const runoff = yield* weathering(position, n);
  const exposure = new THREE.BufferAttribute(new Float32Array(count), 1);
  source.setAttribute("exposure", exposure);
  function updateExposure(x0: number, z0: number, x1: number, z1: number) {
    const y0 = Math.max(3, z0 - 3), y1 = Math.min(n - 3, z1 + 3);
    if (y0 >= y1) return;
    for (let z = y0; z < y1; z++) {
      for (let x = Math.max(3, x0 - 3); x < Math.min(n - 3, x1 + 3); x++) {
        const i = z * n + x;
        const near = position.getY(i - 1) + position.getY(i + 1)
          + position.getY(i - n) + position.getY(i + n);
        const far = position.getY(i - 3) + position.getY(i + 3)
          + position.getY(i - n * 3) + position.getY(i + n * 3);
        const rise = 4 * position.getY(i) - (near + far) * 0.5;
        const wear = THREE.MathUtils.smoothstep(runoff[i], 3, 26);
        exposure.setX(i, THREE.MathUtils.clamp(rise * normal.getY(i) * 0.34 - 0.59 * wear, -1, 1));
      }
    }
    exposure.addUpdateRange(y0 * n, (y1 - y0) * n);
  }
  updateExposure(0, 0, n, n);
  source.setAttribute("shoulder", yield* shoulders(position, n));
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
  const carve = basin && detailed;
  const shoulder = geometry.getAttribute("shoulder");
  const wear = geometry.getAttribute("exposure");
  // A soft recess below the face of a resistant course, then a shelf.
  // Keep these contacts at the same heights as the sandstone section.
  function shelf(h: number, width: number) {
    const v = h / width;
    return smoothstep(v, -1.9, -0.45) * (smoothstep(v, -0.45, 0.33) * 1.59 - 1) * (1 - smoothstep(v, 0.33, 2));
  }
  function shape(i: number, weight: number) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const bed = y + x * 0.068 - z * 0.036 + Math.sin(x * 0.17 + z * 0.073 + phase) * 0.31;
    const seam = Math.sin(x * 1.53 + z * 0.63 + phase + Math.sin(z * 0.67));
    const crack = Math.sin(x * 2.47 - z * 1.77 + phase * 0.3);
    let cut = basin
      ? Math.tanh(3.1 * Math.sin(bed * 1.42 + seam * 0.26)) * 0.67 - 0.38 * Math.abs(seam) + crack * 0.15
      : 0.74 - 1.04 * Math.abs(seam) - 0.39 * Math.abs(Math.sin(3.34 * x + 0.92 * z + seam));
    if (carve) {
      const e = wear.getX(i);
      // Preserve crowns and the low bank. Gullies widen along the
      // weaker layers, interrupting the ledge where runoff collects.
      const mask =
        smoothstep(y, 6, 13) *
        (1 - smoothstep(y, 38, 46)) *
        (1 - smoothstep(e, 0.38, 0.88)) *
        (1 - smoothstep(normals.getY(i), 0.62, 0.9));
      const h = y + x * 0.051 - z * 0.024 - shoulder.getX(i) * 1.25;
      const bedding =
        1.08 * shelf(h - 16.4, 1.43) +
        0.48 * shelf(h - 23, 0.95) +
        0.84 * shelf(h - 26, 1.34) +
        1.37 * shelf(h - 35.2, 1.78);
      const a = 0.32 * x - 0.119 * z + phase + 0.77 * Math.sin(x * 0.118 + z * 0.061);
      const b = 0.28 * z + 0.093 * x + phase * 2 + 0.64 * Math.sin(0.112 * z - x * 0.049);
      const joint = 1 - smoothstep(Math.min(Math.abs(Math.sin(a)), Math.abs(Math.sin(b))), 0.03, 0.48);
      const trench = Math.min(1, joint * 0.76 + smoothstep(-e, 0.22, 0.83));
      const ledge = bedding * (1 - 0.77 * trench) - 1.17 * trench + 0.23 * seam + 0.07 * crack;
      cut += mask * (ledge - cut);
    }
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
      // Fresh earth has no old gullies. Only refresh the local grade.
      for (let y = rect.y0; y < rect.y0 + rect.h; y++) {
        runoff.fill(0, y * n + rect.x0, y * n + rect.x0 + rect.w);
        mask.fill(0, y * n + rect.x0, y * n + rect.x0 + rect.w);
      }
      updateExposure(rect.x0, rect.y0, rect.x0 + rect.w, rect.y0 + rect.h);
      sync(false);
    },
  };
}
