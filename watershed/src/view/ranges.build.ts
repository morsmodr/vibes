// Pure TypedArray builder for outer mountain ranges (zero Three.js WebGPU dependency).
// Runs in ranges.worker.ts during live cold load, or inline via generator in study mode.
import { clamp, lerp, smoothstep } from "three/src/math/MathUtils.js";
import { at, pad } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { buildRangesBuckets, type CompactedBucketData } from "../engine/buckets.ts";
import { basinRim, type Rim } from "./basinRim.ts";
import { riverbedMask, valleyFloor } from "./downstreamFloor.ts";
import { horizon } from "./horizon.ts";
import { secureRim } from "./rimSafety.ts";
import { subdivide } from "./subdivide.ts";

export interface RangesPalette {
  grass: readonly [number, number, number];
  rock: readonly [number, number, number];
  ice: readonly [number, number, number];
  slate: readonly [number, number, number];
}

export interface RangesBuildInput {
  n: number;
  cell: number;
  key: number;
  basin: boolean;
  bearing: number;
  balance: number;
  warmth: number;
  heights: Float32Array;
  inner: Float32Array;
  outerBed?: Float32Array;
  original?: Float32Array;
  outlets?: Outlet[];
  rim?: Rim;
  palette: RangesPalette;
  withBuckets: boolean;
}

export interface RangesBuildOutput {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  riverbed: Float32Array;
  exposure: Float32Array;
  indices: Uint16Array | Uint32Array;
  bucketData?: CompactedBucketData;
}

function computeIndexedVertexNormals(pos: Float32Array, indices: Uint16Array | Uint32Array, vertexCount: number): Float32Array {
  const normals = new Float32Array(vertexCount * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const vA = indices[i] * 3;
    const vB = indices[i + 1] * 3;
    const vC = indices[i + 2] * 3;
    const pAx = pos[vA], pAy = pos[vA + 1], pAz = pos[vA + 2];
    const pBx = pos[vB], pBy = pos[vB + 1], pBz = pos[vB + 2];
    const pCx = pos[vC], pCy = pos[vC + 1], pCz = pos[vC + 2];
    // Matches Three.js BufferGeometry.computeVertexNormals(): cb = pC - pB, ab = pA - pB, cb x ab
    const cbX = pCx - pBx, cbY = pCy - pBy, cbZ = pCz - pBz;
    const abX = pAx - pBx, abY = pAy - pBy, abZ = pAz - pBz;
    const nx = cbY * abZ - cbZ * abY;
    const ny = cbZ * abX - cbX * abZ;
    const nz = cbX * abY - cbY * abX;
    normals[vA] += nx; normals[vA + 1] += ny; normals[vA + 2] += nz;
    normals[vB] += nx; normals[vB + 1] += ny; normals[vB + 2] += nz;
    normals[vC] += nx; normals[vC + 1] += ny; normals[vC + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i], y = normals[i + 1], z = normals[i + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len > 0) {
      const inv = 1 / len;
      normals[i] = x * inv;
      normals[i + 1] = y * inv;
      normals[i + 2] = z * inv;
    }
  }
  return normals;
}

export function computeOuterHalf(n: number, cell: number, hasOuterBed: boolean): number {
  const half = (n - 1) * cell / 2;
  const step = (d: number) => hasOuterBed && d <= pad ? cell : cell + 0.052 * d;
  let lastD = 0;
  for (let d = 0; ; d += step(d)) {
    lastD = d;
    if (d >= 1250) break;
  }
  return half + lastD;
}

export function* buildRangesGeometryGen(input: RangesBuildInput): Generator<void, RangesBuildOutput, void> {
  const { n, cell, key, basin, bearing, balance, warmth, heights, inner, outerBed, original, outlets, rim, palette, withBuckets } = input;
  const half = (n - 1) * cell / 2;
  const width = 4 * (n - 1);

  const rings: { d: number; side: number; start: number }[] = [];
  let count = 0;
  const step = (d: number) => outerBed && d <= pad ? cell : cell + 0.052 * d;
  for (let d = 0; ; d += step(d)) {
    const side = Math.round(2 * (half + d) / step(d));
    rings.push({ d, side, start: count });
    count += 4 * side;
    if (d >= 1250) break;
  }

  const { noise, ridgeHeight } = horizon({ key, basin, bearing, balance, warmth }, original ?? heights, n);
  const model = rim ? basinRim(half, noise, bearing, rim) : undefined;
  const budget = Math.max(count, 96000);
  const capacity = model ? budget + 32000 : budget;
  const proposal = model ? new Float32Array(capacity) : undefined;
  const banks = new Uint8Array(capacity);
  const riverbed = new Float32Array(capacity).fill(-Infinity);
  const pos = new Float32Array(capacity * 3);
  const colors = new Float32Array(capacity * 3);
  const IndexArray = capacity <= 65535 ? Uint16Array : Uint32Array;
  const indices = new IndexArray(3 * (2 * capacity - width - 4 * rings.at(-1)!.side));

  const [gr, gg, gb] = palette.grass;
  const [rr, rg, rb] = palette.rock;
  const [ir, ig, ib] = palette.ice;
  const [sr, sg, sb] = palette.slate;

  function read(data: Float32Array, stride: number, channel: number, x: number, z: number) {
    const u = Math.min(n - 2, Math.floor(x)), v = Math.min(n - 2, Math.floor(z));
    const a = (v * n + u) * stride + channel, b = a + n * stride;
    return lerp(lerp(data[a], data[a + stride], x - u), lerp(data[b], data[b + stride], x - u), z - v);
  }

  function cornerHeight(i: number, j: number) {
    const bed = outerBed![at(i, j)];
    const x = clamp(i, 0, n - 1);
    const z = clamp(j, 0, n - 1);
    const a = Math.abs(i - x), b = Math.abs(j - z);
    if (!a || !b) return bed;
    const distance = Math.min(a, b);
    const bank = lerp(outerBed![at(x, j)], outerBed![at(i, z)], a * a / (a * a + b * b));
    const flank = bank + 0.18 * distance;
    return lerp(Math.min(flank, bed), bed, smoothstep(distance, 0, pad));
  }

  function sample(index: number, x: number, z: number, d: number) {
    const warp = noise(x * 0.029, z * 0.029);
    const scale = Math.max(0, half - d * (0.73 + 0.34 * warp)) / (half + d);
    const px = clamp((x * scale + half) / cell, 0, n - 1);
    const pz = clamp((z * scale + half) / cell, 0, n - 1);
    const blend = smoothstep(d, 0, 38 + 18 * warp);
    const far = ridgeHeight(x, z, d);
    let h = blend === 1 ? far : lerp(read(heights, 1, 0, px, pz), far, blend);
    if (outerBed && d <= pad + 68) {
      const i = Math.round(clamp(x + half, -pad, n - 1 + pad));
      const j = Math.round(clamp(z + half, -pad, n - 1 + pad));
      const bed = cornerHeight(i, j);
      if (d <= pad) {
        h = bed;
      } else {
        const u = d - pad;
        const fold = noise(x * 0.013 + 17, z * 0.011 - 26);
        const swale = smoothstep(0.63 * warp + 0.61 * fold + 0.25 * noise(x * 0.067, z * 0.067), -0.69, 0.74);
        const t = smoothstep(u, 1 + 12 * swale, 26 + 42 * swale);
        const spur = (0.5 + 0.5 * noise(x * 0.043 + 3 * fold, z * 0.037 + warp)) ** 2;
        const rise = (1 - t) * smoothstep(u, 0, 15);
        const side = Math.abs(x) > Math.abs(z);
        const cross = side ? z : x;
        const sampleBank = (v: number) => {
          const q = clamp(v + half, -pad, n - 1 + pad);
          const a = Math.min(n - 2 + pad, Math.floor(q));
          const left = side ? cornerHeight(i, a) : cornerHeight(a, j);
          const right = side ? cornerHeight(i, a + 1) : cornerHeight(a + 1, j);
          return lerp(left, right, q - a);
        };
        const spread = Math.min(7, u * 0.32);
        const bank = 0.4 * sampleBank(cross) + 0.3 * (sampleBank(cross - spread) + sampleBank(cross + spread));
        h = lerp(bank, h, t) + rise * (1.4 + 9 * spur) * (1 - swale);
      }
    }
    if (outlets && d > pad) h = valleyFloor(outlets, x, z, h, banks, index, riverbed);
    const p3 = index * 3;
    pos[p3] = x; pos[p3 + 1] = h; pos[p3 + 2] = z;
    if (model && proposal) proposal[index] = model(x, z, pos[p3 + 1], banks[index]) - pos[p3 + 1];

    const tRock = smoothstep(d, 0, 220);
    let cr = gr + (rr - gr) * tRock;
    let cg = gg + (rg - gg) * tRock;
    let cb = gb + (rb - gb) * tRock;
    const high = smoothstep(h, 48, 92);
    cr += (sr - cr) * high;
    cg += (sg - cg) * high;
    cb += (sb - cb) * high;
    const snowLine = 88 + 11 * warp + 5 * noise(x * 0.081, z * 0.072);
    const tIce = smoothstep(h, snowLine - 10, snowLine + 12);
    cr += (ir - cr) * tIce;
    cg += (ig - cg) * tIce;
    cb += (ib - cb) * tIce;

    if (blend === 1) {
      colors[p3] = cr; colors[p3 + 1] = cg; colors[p3 + 2] = cb;
      return;
    }
    colors[p3] = lerp(read(inner, 3, 0, px, pz), cr, blend);
    colors[p3 + 1] = lerp(read(inner, 3, 1, px, pz), cg, blend);
    colors[p3 + 2] = lerp(read(inner, 3, 2, px, pz), cb, blend);
  }

  let idxAt = 0;
  for (const [k, { d, side, start }] of rings.entries()) {
    if (k % 4 === 0) yield;
    const extent = half + d;
    for (let j = 0; j < 4 * side; j++) {
      const index = start + j;
      const along = extent * (2 * (j % side) / side - 1);
      const x = j < side ? along : j < 2 * side ? extent : j < 3 * side ? -along : -extent;
      const z = j < side ? -extent : j < 2 * side ? along : j < 3 * side ? extent : -along;
      sample(index, x, z, d);
    }
    if (!k) continue;
    const previous = rings[k - 1];
    const a = 4 * previous.side, b = 4 * side;
    for (let i = 0, j = 0; i < a || j < b;) {
      indices[idxAt++] = start + j % b;
      indices[idxAt++] = previous.start + i % a;
      if ((j + 0.5) * a <= (i + 0.5) * b) indices[idxAt++] = start + ++j % b;
      else indices[idxAt++] = previous.start + ++i % a;
    }
  }
  yield;

  // Refine tall relief and steep edges.
  const midpoints = new Map<number, number>();
  function split(a: number, b: number) {
    const a3 = a * 3, b3 = b * 3;
    const ax = pos[a3], ay = pos[a3 + 1], az = pos[a3 + 2];
    const bx = pos[b3], by = pos[b3 + 1], bz = pos[b3 + 2];
    const x = (ax + bx) * 0.5;
    const z = (az + bz) * 0.5;
    const d = Math.max(Math.abs(x), Math.abs(z)) - half;
    const river = banks[a] || banks[b];
    if ((!river && d < 45) || d > 495) return -1;
    const h = Math.max(ay, by);
    const dy = ay - by;
    const dx = ax - bx, dz = az - bz;
    const flank = smoothstep(z, -375, -130);
    const span = 1.58 + d * 0.0075 + (basin ? 1.72 : 3.5) * flank;
    const importance = smoothstep(h, 47, 93);
    if (river ? dx * dx + dz * dz < 7 : (dx * dx + dz * dz) * importance + dy * dy * 0.43 < span * span) return -1;
    const id = Math.min(a, b) * budget + Math.max(a, b);
    const existing = midpoints.get(id);
    if (existing !== undefined) return existing;
    if (count >= budget) return -1;
    midpoints.set(id, count);
    sample(count, x, z, d);
    return count++;
  }
  for (let pass = 0; pass < 4 && count < budget; pass++) {
    midpoints.clear();
    idxAt = yield* subdivide(indices, idxAt, split);
  }
  yield;

  // Smooth the sampled surface and compute signed relief exposure.
  const sums = new Float32Array(count), weights = new Float32Array(count);
  for (let t = 0; t < idxAt; t += 3) {
    if (t && t % 24576 === 0) yield;
    for (let e = 0; e < 3; e++) {
      const i = indices[t + e], j = indices[t + (e + 1) % 3];
      const i3 = i * 3, j3 = j * 3;
      const dx = pos[i3] - pos[j3], dz = pos[i3 + 2] - pos[j3 + 2];
      const w = 1 / (dx * dx + dz * dz);
      sums[i] += w * (pos[j3 + 1] - pos[i3 + 1]);
      weights[i] += w;
    }
  }
  yield;
  const exposure = new Float32Array(capacity);
  for (let i = width; i < count; i++) {
    if (i % 16384 === 0) yield;
    const i3 = i * 3;
    const d = Math.max(Math.abs(pos[i3]), Math.abs(pos[i3 + 2])) - half;
    const amount = smoothstep(d, outerBed ? pad : 1, 42)
      * (0.1 + 0.58 * smoothstep(d, 265, 540));
    const offset = sums[i] / weights[i];
    exposure[i] = clamp(-offset / (0.42 + d * 0.0028), -1, 1) * smoothstep(d, 0, 20);
    pos[i3 + 1] += amount * offset;
  }
  yield;
  for (let i = 0; i < count; i++) riverbed[i] = riverbedMask(riverbed[i], pos[i * 3 + 1]);
  riverbed.fill(0, count);

  if (model && proposal) {
    yield;
    const source = pos.slice();
    const parents = count;
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = pos[i3], h = pos[i3 + 1], z = pos[i3 + 2];
      const d = Math.max(Math.abs(x), Math.abs(z)) - half;
      if (d <= 64 || d >= 735 || h <= 5 || banks[i]) continue;
      const planned = h + proposal[i];
      if (planned === h) continue;
      pos[i3 + 1] = planned;
    }
    yield;
    const cache = new Map<number, number>();
    for (let pass = 0; pass < 2 && count < capacity; pass++) {
      cache.clear();
      const request = (a: number, b: number) => {
        const a3 = a * 3, b3 = b * 3;
        const x = (pos[a3] + pos[b3]) * 0.5, z = (pos[a3 + 2] + pos[b3 + 2]) * 0.5;
        const d = Math.max(Math.abs(x), Math.abs(z)) - half;
        if (d < 195 || d > 425 || banks[a] || banks[b]) return;
        const id = Math.min(a, b) * capacity + Math.max(a, b);
        if (cache.has(id)) return;
        const dx = pos[a3] - pos[b3], dy = pos[a3 + 1] - pos[b3 + 1], dz = pos[a3 + 2] - pos[b3 + 2];
        const span = 3.4 + 0.006 * d;
        const delta = proposal[a] - proposal[b];
        const error = (0.16 * (dx * dx + dz * dz) + 0.48 * dy * dy + 0.32 * delta * delta) / (span * span);
        if (error > 1) cache.set(id, Math.floor(error * 1024));
      };
      for (let i = 0; i < idxAt; i += 3) {
        if (i && i % 24576 === 0) yield;
        request(indices[i], indices[i + 1]);
        request(indices[i + 1], indices[i + 2]);
        request(indices[i + 2], indices[i]);
      }
      const available = Math.min(capacity, parents + 32000) - count;
      if (!cache.size || available <= 0) break;
      yield;
      const entries = Array.from(cache.entries());
      yield;
      entries.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      const edges = entries.slice(0, available).map((e) => e[0]);
      yield;
      cache.clear();
      for (const id of edges) cache.set(id, -1);
      idxAt = yield* subdivide(indices, idxAt, (a, b) => {
        const id = Math.min(a, b) * capacity + Math.max(a, b);
        const prior = cache.get(id);
        if (prior === undefined) return -1;
        if (prior >= 0) return prior;
        const a3 = a * 3, b3 = b * 3;
        const x = (pos[a3] + pos[b3]) * 0.5, z = (pos[a3 + 2] + pos[b3 + 2]) * 0.5;
        const i = count++, i3 = i * 3;
        const h = 0.5 * (source[a3 + 1] + source[b3 + 1]);
        cache.set(id, i);
        pos[i3] = x; pos[i3 + 1] = model(x, z, h, 0); pos[i3 + 2] = z;
        proposal[i] = pos[i3 + 1] - h;
        source[i3] = x; source[i3 + 1] = h; source[i3 + 2] = z;
        colors[i3] = (colors[a3] + colors[b3]) * 0.5;
        colors[i3 + 1] = (colors[a3 + 1] + colors[b3 + 1]) * 0.5;
        colors[i3 + 2] = (colors[a3 + 2] + colors[b3 + 2]) * 0.5;
        exposure[i] = (exposure[a] + exposure[b]) * 0.5;
        return i;
      });
    }
    const triangles = indices.subarray(0, idxAt);
    yield* secureRim(source, pos, triangles);
  }
  yield;

  // Trim output buffers tightly to the exact active vertex/index counts.
  const finalPos = pos.length === count * 3 ? pos : pos.slice(0, count * 3);
  const finalColor = colors.length === count * 3 ? colors : colors.slice(0, count * 3);
  const finalRiverbed = riverbed.length === count ? riverbed : riverbed.slice(0, count);
  const finalExposure = exposure.length === count ? exposure : exposure.slice(0, count);
  const finalIndices = indices.length === idxAt ? indices : indices.slice(0, idxAt);

  const finalNormal = computeIndexedVertexNormals(finalPos, finalIndices, count);
  yield;

  const bucketData = withBuckets
    ? buildRangesBuckets(finalPos, finalNormal, finalIndices, half)
    : undefined;

  return {
    position: finalPos,
    normal: finalNormal,
    color: finalColor,
    riverbed: finalRiverbed,
    exposure: finalExposure,
    indices: finalIndices,
    bucketData,
  };
}

export function buildRangesGeometry(input: RangesBuildInput): RangesBuildOutput {
  const gen = buildRangesGeometryGen(input);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}
