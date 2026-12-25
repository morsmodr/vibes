// Pure TypedArray builder for outer mountain ranges (zero Three.js WebGPU dependency).
// Runs in ranges.worker.ts during live cold load, or inline via generator in study mode.
import { clamp, smoothstep } from "three/src/math/MathUtils.js";
import { pad } from "../reach/constants.ts";
import { layRings, surfaceAt, type Ring } from "./ranges.rings.ts";
export { layRings, surfaceAt, type Ring };
import type { Outlet } from "../reach/outfalls.ts";
import { buildRangesBuckets, type CompactedBucketData } from "../engine/buckets.ts";
import { basinRim, type Rim } from "./basinRim.ts";
import { carve } from "./carve.ts";
import { riverbedMask, throat, valleyFloor } from "./downstreamFloor.ts";
import { horizon } from "./horizon.ts";
import { soilPalette } from "./materials.ts";
import { plantOutskirts, type Outskirts } from "./outskirts.ts";
import { secureRim } from "./rimSafety.ts";
import { subdivide } from "./subdivide.ts";
import { adoptRivers, coverAt, surveyed, surveyMouths, type Rivers } from "./threads.ts";

export interface RangesPalette {
  grass: readonly [number, number, number];
  rock: readonly [number, number, number];
  ice: readonly [number, number, number];
  slate: readonly [number, number, number];
  dry: readonly [number, number, number];
  moss: readonly [number, number, number];
}

export interface RangesBuildInput {
  n: number;
  cell: number;
  key: number;
  basin: boolean;
  bearing: number;
  pitch: number;
  balance: number;
  warmth: number;
  heights: Float32Array;
  outerBed?: Float32Array;
  original?: Float32Array;
  outlets?: Outlet[];
  // The traced rivers, when the outlets have crossed to another thread.
  rivers?: Rivers;
  rim?: Rim;
  landRange?: readonly [number, number];
  palette: RangesPalette;
  withBuckets: boolean;
  skipCache?: boolean;
  /** Follow the rings with land carved by running water. */
  carve?: boolean;
}

export interface RangesBuildOutput {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  riverbed: Float32Array;
  exposure: Float32Array;
  indices: Uint16Array | Uint32Array;
  boundingSphere?: [number, number, number, number];
  bucketData?: CompactedBucketData;
  // For the water: how far each margin cell lies from a river, and which rivers are dry.
  banks?: Float32Array;
  washes?: Uint8Array;
  plants?: Outskirts;
  /** Once carved: slopes finer than the triangles, and the plain rings the water was laid on. */
  relief?: Uint8Array;
  lines?: Uint8Array;
  rings?: Float32Array;
}

/** What the worker can still do with the rings once the page has them. */
export type Refine = (rings: RangesBuildOutput) => RangesBuildOutput;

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

/** Snow falls on high ground, stays where the slope can hold it, and slides on
 *  down the steepest ways to gather in the gullies and at the foot of the faces. */
function settleSnow(pos: Float32Array, normal: Float32Array, exposure: Float32Array, indices: Uint16Array | Uint32Array, half: number, noise: (x: number, z: number) => number) {
  const count = pos.length / 3, load = new Float32Array(count), snow = new Float32Array(count);
  // Each vertex's neighbours, from the one directed edge per triangle corner.
  const first = new Uint32Array(count + 1);
  for (let t = 0; t < indices.length; t++) first[indices[t] + 1]++;
  for (let i = 0; i < count; i++) first[i + 1] += first[i];
  const next = new Uint32Array(indices.length), fill = first.slice(0, count);
  for (let t = 0; t < indices.length; t += 3) for (let e = 0; e < 3; e++) next[fill[indices[t + e]]++] = indices[t + (e + 1) % 3];
  const order: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = pos[3 * i], h = pos[3 * i + 1], z = pos[3 * i + 2];
    if (h < 34 || Math.max(Math.abs(x), Math.abs(z)) - half < 12) continue;
    const line = 50 + 9 * noise(x * 0.029, z * 0.029) + 5 * noise(x * 0.081, z * 0.072);
    load[i] = smoothstep(h, line - 12, line + 12);
    order.push(i);
  }
  order.sort((a, b) => pos[3 * b + 1] - pos[3 * a + 1]);
  for (const i of order) {
    const have = load[i];
    if (have < 0.004) continue;
    const up = Math.max(0.1, normal[3 * i + 1]), slope = Math.sqrt(1 - up * up) / up;
    // A hollow shelters its snow on a steeper grade, and a crest loses it sooner.
    const kept = have * (1 - smoothstep(slope + 0.8 * exposure[i], 0.75, 2.1));
    snow[i] = Math.min(1, kept);
    let total = 0;
    const down = (j: number) => {
      const fall = pos[3 * i + 1] - pos[3 * j + 1];
      return fall > 0 ? fall * fall / ((pos[3 * i] - pos[3 * j]) ** 2 + (pos[3 * i + 2] - pos[3 * j + 2]) ** 2) : 0;
    };
    for (let k = first[i]; k < first[i + 1]; k++) total += down(next[k]);
    if (!total) { snow[i] = Math.min(1, have); continue; }
    // Some is lost to the wind and the melt on the way.
    const passed = 0.94 * (have - kept) / total;
    for (let k = first[i]; k < first[i + 1]; k++) load[next[k]] += passed * down(next[k]);
  }
  for (const i of order) snow[i] *= smoothstep(Math.max(Math.abs(pos[3 * i]), Math.abs(pos[3 * i + 2])) - half, 14, 50);
  return snow;
}

export function* buildRangesGeometryGen(input: RangesBuildInput, then?: (refine: Refine) => void): Generator<void, RangesBuildOutput, void> {
  const { n, cell, key, basin, bearing, balance, warmth, heights, outerBed, original, outlets, rivers, rim, landRange, palette, withBuckets } = input;
  const half = (n - 1) * cell / 2;
  const width = 4 * (n - 1);

  const laid = layRings(n, cell, !!outerBed), { rings } = laid;
  let count = laid.count;
  if (outerBed && outlets) {
    if (rivers) adoptRivers(outlets, outerBed, rivers);
    else if (!surveyed(outlets)) surveyMouths(outlets, outerBed);
  }
  const survey = outlets && surveyed(outlets);
  const margin = outerBed && outlets ? throat(outlets, outerBed) : undefined;

  const { noise, ridgeHeight } = horizon({ key, basin, bearing, balance, warmth }, original ?? heights, n, heights, landRange);
  const model = rim ? basinRim(half, noise, bearing, rim) : undefined;
  const budget = Math.max(count, 96000);
  const capacity = model ? budget + 32000 : budget;
  const proposal = model ? new Float32Array(capacity) : undefined;
  const banks = new Uint8Array(capacity);
  const riverbed = new Float32Array(capacity).fill(-Infinity);
  const pos = new Float32Array(capacity * 3);
  const IndexArray = capacity <= 65535 ? Uint16Array : Uint32Array;
  const indices = new IndexArray(3 * (2 * capacity - width - 4 * rings.at(-1)!.side));

  function sample(index: number, x: number, z: number, d: number) {
    let h = ridgeHeight(x, z, d);
    if (margin && d <= pad) {
      const { height, channel } = margin(x, z, h);
      h = height;
      // Classified against the finished bed below: one is a channel.
      riverbed[index] = h - 0.12 + 0.27 * channel + (channel - 0.5);
    }
    if (outlets && d > pad && d < 2 * pad + 90) h = Math.max(h, coverAt(survey, x + half, z + half));
    if (outlets && d > pad) h = valleyFloor(outlets, x, z, h, banks, index, riverbed);
    const p3 = index * 3;
    pos[p3] = x; pos[p3 + 1] = h; pos[p3 + 2] = z;
    if (model && proposal) proposal[index] = model(x, z, pos[p3 + 1], banks[index]) - pos[p3 + 1];
  }

  let idxAt = 0;
  for (const [k, { d, side, start }] of rings.entries()) {
    if (k % 4 === 0 || d <= pad) yield;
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
  // Classify the finished bed, including vertices added during refinement.
  for (let i = 0; i < count; i++) riverbed[i] = riverbedMask(riverbed[i], pos[i * 3 + 1]);
  // Vertices still to be added on the Basin rim start with no channel.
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
    // Flat open-addressed edge table replacing Map + tuple Array.sort (~60-80 ms faster on Basin).
    // Uses exact (a, b) 32-bit pairs and identical (score DESC, id ASC) tie-breaking for 0-diff parity.
    let hashSize = 1 << 18; // 262,144 slots (>3x max ~50k rim edges -> ~1.1 avg probe)
    let hashMask = hashSize - 1;
    let slots = new Int32Array(hashSize);
    let edgeCap = 65536;
    let edgeIds = new Float64Array(edgeCap);
    let edgeScore = new Int32Array(edgeCap);
    let edgeVert = new Int32Array(edgeCap);
    const growEdges = () => {
      edgeCap *= 2;
      const nIds = new Float64Array(edgeCap); nIds.set(edgeIds); edgeIds = nIds;
      const nSc = new Int32Array(edgeCap); nSc.set(edgeScore); edgeScore = nSc;
      const nVt = new Int32Array(edgeCap); nVt.set(edgeVert); edgeVert = nVt;
    };
    const hashEdge = (lo: number, hi: number) =>
      (Math.imul(lo ^ 0x9e3779b1, 0x85ebca6b) ^ Math.imul(hi, 0xc2b2ae35)) & hashMask;
    const rehashSlots = (countEdges: number) => {
      hashSize *= 2;
      hashMask = hashSize - 1;
      slots = new Int32Array(hashSize).fill(-1);
      for (let e = 0; e < countEdges; e++) {
        const id = edgeIds[e];
        const lo = Math.floor(id / capacity), hi = id - lo * capacity;
        let h = hashEdge(lo, hi);
        while (slots[h] !== -1) h = (h + 1) & hashMask;
        slots[h] = e;
      }
    };

    for (let pass = 0; pass < 2 && count < capacity; pass++) {
      slots.fill(-1);
      let edgeCount = 0;
      const request = (a: number, b: number) => {
        const a3 = a * 3, b3 = b * 3;
        const x = (pos[a3] + pos[b3]) * 0.5, z = (pos[a3 + 2] + pos[b3 + 2]) * 0.5;
        const d = Math.max(Math.abs(x), Math.abs(z)) - half;
        if (d < 195 || d > 425 || banks[a] || banks[b]) return;
        const lo = a < b ? a : b, hi = a < b ? b : a;
        const id = lo * capacity + hi;
        let h = hashEdge(lo, hi);
        while (true) {
          const e = slots[h];
          if (e === -1) break;
          if (edgeIds[e] === id) return;
          h = (h + 1) & hashMask;
        }
        const dx = pos[a3] - pos[b3], dy = pos[a3 + 1] - pos[b3 + 1], dz = pos[a3 + 2] - pos[b3 + 2];
        const span = 3.4 + 0.006 * d;
        const delta = proposal[a] - proposal[b];
        const error = (0.16 * (dx * dx + dz * dz) + 0.48 * dy * dy + 0.32 * delta * delta) / (span * span);
        if (error > 1) {
          if (edgeCount === edgeCap) growEdges();
          if (edgeCount * 4 >= hashSize * 3) {
            rehashSlots(edgeCount);
            h = hashEdge(lo, hi);
            while (slots[h] !== -1) h = (h + 1) & hashMask;
          }
          slots[h] = edgeCount;
          edgeIds[edgeCount] = id;
          edgeScore[edgeCount] = Math.floor(error * 1024);
          edgeCount++;
        }
      };
      for (let i = 0; i < idxAt; i += 3) {
        if (i && i % 24576 === 0) yield;
        request(indices[i], indices[i + 1]);
        request(indices[i + 1], indices[i + 2]);
        request(indices[i + 2], indices[i]);
      }
      const available = Math.min(capacity, parents + 32000) - count;
      if (!edgeCount || available <= 0) break;
      yield;
      const order = new Int32Array(edgeCount);
      for (let i = 0; i < edgeCount; i++) order[i] = i;
      order.sort((i, j) => edgeScore[j] - edgeScore[i] || edgeIds[i] - edgeIds[j]);
      const take = Math.min(edgeCount, available);
      yield;
      slots.fill(-1);
      for (let k = 0; k < take; k++) {
        const e = order[k];
        edgeVert[e] = -1;
        const id = edgeIds[e];
        const lo = Math.floor(id / capacity), hi = id - lo * capacity;
        let h = hashEdge(lo, hi);
        while (slots[h] !== -1) h = (h + 1) & hashMask;
        slots[h] = e;
      }
      idxAt = yield* subdivide(indices, idxAt, (a, b) => {
        const lo = a < b ? a : b, hi = a < b ? b : a;
        const id = lo * capacity + hi;
        let h = hashEdge(lo, hi);
        let e = -1;
        while (true) {
          const s = slots[h];
          if (s === -1) return -1;
          if (edgeIds[s] === id) { e = s; break; }
          h = (h + 1) & hashMask;
        }
        const prior = edgeVert[e];
        if (prior >= 0) return prior;
        const a3 = a * 3, b3 = b * 3;
        const x = (pos[a3] + pos[b3]) * 0.5, z = (pos[a3 + 2] + pos[b3 + 2]) * 0.5;
        const i = count++, i3 = i * 3;
        const h0 = 0.5 * (source[a3 + 1] + source[b3 + 1]);
        edgeVert[e] = i;
        pos[i3] = x; pos[i3 + 1] = model(x, z, h0, 0); pos[i3 + 2] = z;
        proposal[i] = pos[i3 + 1] - h0;
        source[i3] = x; source[i3 + 1] = h0; source[i3 + 2] = z;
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
  const finalRiverbed = riverbed.length === count ? riverbed : riverbed.slice(0, count);
  const finalExposure = exposure.length === count ? exposure : exposure.slice(0, count);
  const finalIndices = indices.length === idxAt ? indices : indices.slice(0, idxAt);

  const drawn = yield* dress({ position: finalPos, riverbed: finalRiverbed, exposure: finalExposure, indices: finalIndices });
  // The land itself, without the rings' facets.
  const spare = new Uint8Array(1);
  const shape = (x: number, z: number) => {
    const d = Math.max(Math.abs(x), Math.abs(z)) - half;
    let h = ridgeHeight(x, z, d);
    if (outlets) {
      if (d < 2 * pad + 90) h = Math.max(h, coverAt(survey, x + half, z + half));
      h = valleyFloor(outlets, x, z, h, spare, 0);
    }
    return model && d > 64 && d < 735 && h > 5 ? model(x, z, h, 0) : h;
  };
  if (cell === 1 && outerBed) then?.((base) => {
    const { relief, lines, normal, ...mesh } = carve({ ...base, rings, banks, half, basin, noise, shape, valley: heights, bearing, pitch: input.pitch, water: survey?.depth });
    const work = dress(mesh, normal);
    let step = work.next();
    while (!step.done) step = work.next();
    return { ...step.value, relief, lines, rings: base.position.slice(0, 3 * laid.count), banks: base.banks, washes: base.washes, plants: base.plants };
  });
  return {
    ...drawn,
    banks: survey?.banks,
    washes: survey?.washes,
    plants: outerBed && outlets && cell === 1
      ? plantOutskirts(key, basin, outlets, (x, z) => surfaceAt(rings, half, finalPos, x, z)) : undefined,
  };

  // Light, snow and soil for a finished surface, and its order for culling.
  function* dress(mesh: Pick<RangesBuildOutput, "position" | "riverbed" | "exposure" | "indices">, finer?: Float32Array): Generator<void, RangesBuildOutput, void> {
    const { position: finalPos, riverbed: finalRiverbed, exposure: finalExposure, indices: finalIndices } = mesh, count = finalPos.length / 3;
    const finalNormal = computeIndexedVertexNormals(finalPos, finalIndices, count);
    if (finer) for (let i = 0; i < finer.length; i++) if (finer[i - i % 3 + 1]) finalNormal[i] = finer[i];
    yield;

    // Settled snow travels to the shader in the riverbed channel, below zero.
    const snow = basin ? undefined : settleSnow(finalPos, finalNormal, finalExposure, finalIndices, half, noise);
    if (snow) for (let i = 0; i < count; i++) if (snow[i] > 0 && !finalRiverbed[i]) finalRiverbed[i] = -snow[i];
    yield;

    // Colour the finished surface with the playable valley's own soils, and
    // let the paler tones of the ranges take over with distance.
    const color = new Float32Array(count * 3);
    const soils = soilPalette(basin, false), c = { r: 0, g: 0, b: 0 }, tone = { r: 0, g: 0, b: 0 };
    const mix = (to: typeof c, [r, g, b]: readonly [number, number, number], t: number) => {
      to.r += (r - to.r) * t;
      to.g += (g - to.g) * t;
      to.b += (b - to.b) * t;
    };
    for (let i = 0; i < count; i++) {
      if (i % 16384 === 16383) yield;
      const i3 = i * 3, x = finalPos[i3], h = finalPos[i3 + 1], z = finalPos[i3 + 2];
      const d = Math.max(Math.abs(x), Math.abs(z)) - half;
      const up = Math.max(0.08, finalNormal[i3 + 1]), dx = finalNormal[i3] / up;
      const hollow = -0.4 * finalExposure[i];
      soils(c, h, Math.hypot(dx, finalNormal[i3 + 2] / up), hollow);
      const relief = clamp(-hollow + dx * 0.33, -1, 1);
      mix(c, relief > 0 ? palette.dry : palette.moss, Math.abs(relief) * (1 - smoothstep(h, 13, 25)) * 0.6);
      const t = smoothstep(d, 60, 260);
      if (t) {
        const warp = noise(x * 0.029, z * 0.029);
        [tone.r, tone.g, tone.b] = palette.grass;
        mix(tone, palette.rock, smoothstep(d, 0, 220));
        mix(tone, palette.slate, smoothstep(h, 48, 92));
        if (snow) mix(tone, palette.ice, smoothstep(snow[i], 0.2, 0.8));
        else {
          const snowLine = 88 + 11 * warp + 5 * noise(x * 0.081, z * 0.072);
          mix(tone, palette.ice, smoothstep(h, snowLine - 10, snowLine + 12));
        }
        mix(c, [tone.r, tone.g, tone.b], t);
      }
      color[i3] = c.r; color[i3 + 1] = c.g; color[i3 + 2] = c.b;
    }
    yield;

    // Precompute exact bounding sphere off-thread so main thread skips lazy 96k-vertex scan on warm render.
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < finalPos.length; i += 3) {
      const x = finalPos[i], y = finalPos[i + 1], z = finalPos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    let maxR2 = 0;
    for (let i = 0; i < finalPos.length; i += 3) {
      const dx = finalPos[i] - cx, dy = finalPos[i + 1] - cy, dz = finalPos[i + 2] - cz;
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > maxR2) maxR2 = r2;
    }
    const boundingSphere: [number, number, number, number] = [cx, cy, cz, Math.sqrt(maxR2)];

    const bucketData = withBuckets
      ? buildRangesBuckets(finalPos, finalNormal, finalIndices, half, basin)
      : undefined;

    return {
      position: finalPos,
      normal: finalNormal,
      color,
      riverbed: finalRiverbed,
      exposure: finalExposure,
      indices: finalIndices,
      boundingSphere,
      bucketData,
    };
  }
}

export function buildRangesGeometry(input: RangesBuildInput, then?: (refine: Refine) => void): RangesBuildOutput {
  const gen = buildRangesGeometryGen(input, then);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}
