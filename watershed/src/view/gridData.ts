// Pure TypedArray grid generator and slope grader with zero Three.js dependency,
// allowing sim.worker.ts and comparison.worker.ts to skip bundling Three.js (~110 kB).

function smoothstep(x: number, min: number, max: number) {
  if (x <= min) return 0;
  if (x >= max) return 1;
  x = (x - min) / (max - min);
  return x * x * (3 - 2 * x);
}

const lerp = (x: number, y: number, t: number) => (1 - t) * x + t * y;

/** An n×n vertex grid in the XZ plane, centred, cell world units apart; vertex i = row * n + col. */
export function rawGrid(n: number, cell: number) {
  const last = n - 1,
    half = (last * cell) / 2;
  const position = new Float32Array(n * n * 3);
  const normal = new Float32Array(position.length);
  const uv = new Float32Array(n * n * 2);
  const Index = n * n > 65535 ? Uint32Array : Uint16Array;
  const indices = new Index(last * last * 6);
  let k = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      position[3 * i] = x * cell - half;
      position[3 * i + 2] = y * cell - half;
      normal[3 * i + 1] = 1;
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
  return { position, normal, uv, indices };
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
  const dx = lerp(broadX, fineX, fine);
  const dz = lerp(broadZ, fineZ, fine);
  const hollow = (nw + ne + sw + se + 2 * (west + east + north + south) - 12 * h) / (19 * cell);
  return { dx, dz, hollow };
}
