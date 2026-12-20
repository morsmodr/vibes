import * as THREE from "three/webgpu";
const { smoothstep } = THREE.MathUtils;
/** An n×n vertex grid in the XZ plane, centred, cell world units apart; vertex i = row * n + col. */
export function gridGeometry(n: number, cell: number) {
  // Both water and land used to grow four JS arrays, copy them to the
  // GPU layout and rotate every vertex. Write straight into the final grid.
  const last = n - 1,
    half = (last * cell) / 2;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(positions.length);
  const uv = new Float32Array(n * n * 2);
  const Index = n * n > 65535 ? Uint32Array : Uint16Array;
  const indices = new Index(last * last * 6);
  let k = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      positions[3 * i] = x * cell - half;
      positions[3 * i + 2] = y * cell - half;
      normals[3 * i + 1] = 1;
      uv[2 * i] = x / last;
      uv[2 * i + 1] = 1 - y / last;
      if (x === last || y === last) continue;
      indices[k++] = i;
      indices[k++] = i + n;
      indices[k++] = i + 1;
      indices[k++] = i + n;
      indices[k++] = i + n + 1;
      indices[k++] = i + 1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export function grade(heights: Float32Array, n: number, cell: number, x: number, y: number) {
  const i = y * n + x,
    h = heights[i];
  const w = Math.max(0, x - 3),
    e = Math.min(n - 1, x + 3);
  const a = Math.max(0, y - 3) * n,
    b = Math.min(n - 1, y + 3) * n;
  const nw = heights[a + w],
    ne = heights[a + e],
    sw = heights[b + w],
    se = heights[b + e];
  const west = heights[y * n + w],
    east = heights[y * n + e];
  const north = heights[a + x],
    south = heights[b + x];
  const broadX = (nw + 3 * west + sw - ne - 3 * east - se) / (30 * cell);
  const broadZ = (nw + 3 * north + ne - sw - 3 * south - se) / (30 * cell);
  const fineX = (heights[i - (x > 0 ? 1 : 0)] - heights[i + (x < n - 1 ? 1 : 0)]) / (2 * cell);
  const fineZ = (heights[i - (y > 0 ? n : 0)] - heights[i + (y < n - 1 ? n : 0)]) / (2 * cell);
  const crest = smoothstep(h, 13, 34);
  const fine = 0.38 + (0.62 - 0.21 * crest) * smoothstep(fineX * fineX + fineZ * fineZ, 0.12, 0.83);
  const dx = THREE.MathUtils.lerp(broadX, fineX, fine);
  const dz = THREE.MathUtils.lerp(broadZ, fineZ, fine);
  const hollow = (nw + ne + sw + se + 2 * (west + east + north + south) - 12 * h) / (19 * cell);
  return { dx, dz, hollow };
}
