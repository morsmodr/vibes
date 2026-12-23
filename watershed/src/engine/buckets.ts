// Pure TypedArray spatial triangle bucketing with zero Three.js dependency,
// so Web Workers (ranges.worker.ts) can pre-sort and compute tight AABBs off the main thread.

export interface SpatialBucket {
  id: number;
  start: number;
  count: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  cx: number;
  cy: number;
  cz: number;
  minNormalY: number;
}

export interface CompactedBucketData {
  buckets: SpatialBucket[];
  sourceIndices: Uint32Array;
}

export function buildCompactedBuckets(
  pa: Float32Array,
  na: Float32Array | undefined,
  raw: Uint16Array | Uint32Array,
  bucketCount: number,
  classifyTriangle: (a: number, b: number, c: number, pa: Float32Array, na?: Float32Array) => number,
): CompactedBucketData {
  const triCount = Math.floor(raw.length / 3);
  const counts = new Uint32Array(bucketCount);
  const triBucket = new Uint16Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const a = raw[t * 3], b = raw[t * 3 + 1], c = raw[t * 3 + 2];
    const bid = Math.max(0, Math.min(bucketCount - 1, classifyTriangle(a, b, c, pa, na)));
    triBucket[t] = bid;
    counts[bid] += 3;
  }

  const offsets = new Uint32Array(bucketCount);
  let cursor = 0;
  const buckets: SpatialBucket[] = new Array(bucketCount);
  for (let b = 0; b < bucketCount; b++) {
    offsets[b] = cursor;
    buckets[b] = {
      id: b,
      start: cursor,
      count: counts[b],
      minX: Infinity, minY: Infinity, minZ: Infinity,
      maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
      cx: 0, cy: 0, cz: 0,
      minNormalY: 1,
    };
    cursor += counts[b];
  }

  const source = new Uint32Array(cursor);
  const write = offsets.slice();
  for (let t = 0; t < triCount; t++) {
    const bid = triBucket[t];
    const dst = write[bid];
    source[dst] = raw[t * 3];
    source[dst + 1] = raw[t * 3 + 1];
    source[dst + 2] = raw[t * 3 + 2];
    write[bid] = dst + 3;
  }

  for (let b = 0; b < bucketCount; b++) {
    const bk = buckets[b];
    if (bk.count === 0) continue;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let minNy = 1;
    const end = bk.start + bk.count;
    for (let i = bk.start; i < end; i++) {
      const vi3 = source[i] * 3;
      const x = pa[vi3], y = pa[vi3 + 1], z = pa[vi3 + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
      if (na) {
        const ny = na[vi3 + 1];
        if (ny < minNy) minNy = ny;
      }
    }
    bk.minX = minX; bk.minY = minY; bk.minZ = minZ;
    bk.maxX = maxX; bk.maxY = maxY; bk.maxZ = maxZ;
    bk.cx = (minX + maxX) * 0.5;
    bk.cy = (minY + maxY) * 0.5;
    bk.cz = (minZ + maxZ) * 0.5;
    bk.minNormalY = minNy;
  }

  return { buckets, sourceIndices: source };
}

export const RANGES_RADIAL = 32;
export const RANGES_SECTORS = 12;
// The surface cache is baked from above, so a steep face smears in it.
// Sort each sector's steep faces apart: they keep full shading at any
// distance without holding the gentle ground around them to it.
export const RANGES_STEEP = RANGES_RADIAL * RANGES_SECTORS;
export const RANGES_BUCKETS = 2 * RANGES_STEEP;

export function buildRangesBuckets(
  position: Float32Array,
  normal: Float32Array,
  indices: Uint16Array | Uint32Array,
  half: number,
  basin: boolean,
): CompactedBucketData {
  const invSqrtMax = RANGES_RADIAL / Math.sqrt(1260);
  const invTwoPi = RANGES_SECTORS / (Math.PI * 2);
  const limit = basin ? 0.62 : 0.72;
  return buildCompactedBuckets(position, normal, indices, RANGES_BUCKETS, (a, b, c, p) => {
    const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2];
    const ux = p[3 * b] - ax, uy = p[3 * b + 1] - ay, uz = p[3 * b + 2] - az;
    const vx = p[3 * c] - ax, vy = p[3 * c + 1] - ay, vz = p[3 * c + 2] - az;
    const cx = ax + (ux + vx) / 3, cz = az + (uz + vz) / 3;
    const d = Math.max(Math.abs(cx), Math.abs(cz)) - half;
    const rb = Math.min(RANGES_RADIAL - 1, Math.max(0, Math.floor(Math.sqrt(Math.max(0, d)) * invSqrtMax)));
    const angle = Math.atan2(cz, cx) + Math.PI;
    const sb = Math.min(RANGES_SECTORS - 1, Math.floor(angle * invTwoPi));
    const nx = uy * vz - uz * vy, ny = Math.abs(uz * vx - ux * vz), nz = ux * vy - uy * vx;
    const steep = ny < limit * Math.sqrt(nx * nx + ny * ny + nz * nz);
    // Cached ground is cheap to draw in any order, so wider rings will do.
    const ring = steep || rb < 14 ? rb : rb - (rb % 3);
    return ring * RANGES_SECTORS + sb + (steep ? RANGES_STEEP : 0);
  });
}
