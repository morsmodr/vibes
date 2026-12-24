// Pure TypedArray relief + geology survey mesh builder with zero Three.js dependency,
// matching relief.ts + geology.ts bit-for-bit while stripping ~110 kB of Three.js from workers
// and allowing survey() Part 1 (grid + relief + dryArea + refine) to overlap FineWorker.
import type { TerrainKernel } from "../reach/terrainKernel.ts";
import { createIncision, supportedCuts } from "./cuts.ts";
import { landscapeOf } from "./landscape.ts";
import { subdivide } from "./subdivide.ts";

function s(x: number, min: number, max: number) {
  if (x <= min) return 0;
  if (x >= max) return 1;
  x = (x - min) / (max - min);
  return x * x * (3 - 2 * x);
}
const lerp = (x: number, y: number, t: number) => (1 - t) * x + t * y;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export interface RawSurveyMesh {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  exposure: Float32Array;
  shoulder: Float32Array;
  indices: Uint32Array;
}

const N = 256;

function weatheringRaw(pos: Float32Array, n: number) {
  const runoff = new Float32Array(n * n).fill(1);
  const next = new Int32Array(n * n);
  const step = 0.125;
  const bands = new Int32Array(64 / step).fill(-1);
  for (let z = 1; z < n - 1; z++) {
    for (let i = z * n + 1; i < (z + 1) * n - 1; i++) {
      const band = Math.min(bands.length - 1, Math.max(0, Math.floor(pos[i * 3 + 1] / step)));
      next[i] = bands[band];
      bands[band] = i;
    }
  }
  const offsets = [-n, n, -1, 1, -n - 1, -n + 1, n - 1, n + 1];
  const weights = new Float32Array(8);
  for (let band = bands.length - 1; band >= 0; band--) {
    for (let i = bands[band]; i >= 0; i = next[i]) {
      const height = pos[i * 3 + 1];
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const drop = Math.max(0, height - pos[(i + offsets[k]) * 3 + 1] - step);
        weights[k] = drop * drop * (k < 4 ? 1 : 0.5);
        sum += weights[k];
      }
      if (!sum) continue;
      const water = (runoff[i] * 0.93) / sum;
      for (let k = 0; k < 8; k++) runoff[i + offsets[k]] += weights[k] * water;
    }
  }
  return runoff;
}

function shouldersRaw(basin: boolean, pos: Float32Array, n: number) {
  const stride = n + 1;
  const sum = new Float64Array(stride * stride);
  for (let z = 0; z < n; z++) {
    let row = 0;
    for (let x = 0; x < n; x++) {
      row += pos[(z * n + x) * 3 + 1];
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
  const profile = new Float32Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const rise = mean(x, z, 3) - mean(x, z, 16);
      profile[z * n + x] = rise / (Math.abs(rise) + (basin ? 2.8 : 1.9));
    }
  }
  return profile;
}

/** Pure TypedArray equivalent of relief.ts (exact Float32 parity). */
export function buildReliefRaw(
  source: { position: Float32Array; normal: Float32Array; uv: Float32Array; indices: Uint16Array | Uint32Array },
  n: number,
  depth: Float32Array,
  cell: number,
  key: number,
  basin: boolean,
  detailed: boolean,
): RawSurveyMesh {
  const base = source.indices;
  const srcPos = source.position;
  const srcNorm = source.normal;
  const srcUv = source.uv;
  const count = n * n;

  const runoff = weatheringRaw(srcPos, n);
  const srcExp = new Float32Array(count);
  for (let z = 3; z < n - 3; z++) {
    for (let x = 3; x < n - 3; x++) {
      const i = z * n + x;
      const near = srcPos[(i - 1) * 3 + 1] + srcPos[(i + 1) * 3 + 1]
        + srcPos[(i - n) * 3 + 1] + srcPos[(i + n) * 3 + 1];
      const far = srcPos[(i - 3) * 3 + 1] + srcPos[(i + 3) * 3 + 1]
        + srcPos[(i - n * 3) * 3 + 1] + srcPos[(i + n * 3) * 3 + 1];
      const rise = 4 * srcPos[i * 3 + 1] - (near + far) * 0.5;
      const wear = s(runoff[i], 3, 26);
      srcExp[i] = clamp(rise * srcNorm[i * 3 + 1] * 0.34 - 0.59 * wear, -1, 1);
    }
  }
  const srcShl = shouldersRaw(basin, srcPos, n);

  const mask = new Float32Array(count);
  for (let z = 2; z < n - 2; z++) {
    for (let x = 2; x < n - 2; x++) {
      const i = z * n + x;
      const rise = srcPos[i * 3 + 1];
      const ny = srcNorm[i * 3 + 1];
      if (rise < 3 || ny > 0.94) continue;
      let wet = false;
      for (let j = i - n; j <= i + n; j += n) {
        if (depth[j - 1] + depth[j] + depth[j + 1] > 0.01) wet = true;
      }
      if (!wet) mask[i] = s(rise, 3, 14) * s(1 - ny, 0.06, 0.38);
    }
  }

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
  const indices = new Uint32Array(4 * base.length);
  indices.set(base);
  const sub = subdivide(indices, base.length, split);
  let step = sub.next();
  while (!step.done) step = sub.next();
  const used = step.value;

  const total = count + ends.length / 2;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const exp = new Float32Array(total);
  const shl = new Float32Array(total);

  pos.set(srcPos);
  norm.set(srcNorm);
  uv.set(srcUv);
  exp.set(srcExp);
  shl.set(srcShl);

  for (let k = 0; k < ends.length; k += 2) {
    const a = ends[k], b = ends[k + 1], i = count + (k >> 1);
    const a3 = a * 3, b3 = b * 3, i3 = i * 3;
    pos[i3] = (srcPos[a3] + srcPos[b3]) * 0.5;
    pos[i3 + 1] = (srcPos[a3 + 1] + srcPos[b3 + 1]) * 0.5;
    pos[i3 + 2] = (srcPos[a3 + 2] + srcPos[b3 + 2]) * 0.5;
    norm[i3] = (srcNorm[a3] + srcNorm[b3]) * 0.5;
    norm[i3 + 1] = (srcNorm[a3 + 1] + srcNorm[b3 + 1]) * 0.5;
    norm[i3 + 2] = (srcNorm[a3 + 2] + srcNorm[b3 + 2]) * 0.5;
    const a2 = a * 2, b2 = b * 2, i2 = i * 2;
    uv[i2] = (srcUv[a2] + srcUv[b2]) * 0.5;
    uv[i2 + 1] = (srcUv[a2 + 1] + srcUv[b2 + 1]) * 0.5;
    exp[i] = (srcExp[a] + srcExp[b]) * 0.5;
    shl[i] = (srcShl[a] + srcShl[b]) * 0.5;
  }

  const phase = key % 381;
  const carve = basin && detailed;
  function shelf(h: number, width: number) {
    const v = h / width;
    return s(v, -1.9, -0.45) * (s(v, -0.45, 0.33) * 1.59 - 1) * (1 - s(v, 0.33, 2));
  }
  function shape(i: number, weight: number) {
    const i3 = i * 3;
    const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
    const bed = y + x * 0.068 - z * 0.036 + Math.sin(x * 0.17 + z * 0.073 + phase) * 0.31;
    const seam = Math.sin(x * 1.53 + z * 0.63 + phase + Math.sin(z * 0.67));
    const crack = Math.sin(x * 2.47 - z * 1.77 + phase * 0.3);
    let cut = basin
      ? Math.tanh(3.1 * Math.sin(bed * 1.42 + seam * 0.26)) * 0.67 - 0.38 * Math.abs(seam) + crack * 0.15
      : 0.74 - 1.04 * Math.abs(seam) - 0.39 * Math.abs(Math.sin(3.34 * x + 0.92 * z + seam));
    if (carve) {
      const e = exp[i];
      const m =
        s(y, 6, 13) *
        (1 - s(y, 38, 46)) *
        (1 - s(e, 0.38, 0.88)) *
        (1 - s(norm[i3 + 1], 0.62, 0.9));
      const h = y + x * 0.051 - z * 0.024 - shl[i] * 1.25;
      const bedding =
        1.08 * shelf(h - 16.4, 1.43) +
        0.48 * shelf(h - 23, 0.95) +
        0.84 * shelf(h - 26, 1.34) +
        1.37 * shelf(h - 35.2, 1.78);
      const a = 0.32 * x - 0.119 * z + phase + 0.77 * Math.sin(x * 0.118 + z * 0.061);
      const b = 0.28 * z + 0.093 * x + phase * 2 + 0.64 * Math.sin(0.112 * z - x * 0.049);
      const joint = 1 - s(Math.min(Math.abs(Math.sin(a)), Math.abs(Math.sin(b))), 0.03, 0.48);
      const trench = Math.min(1, joint * 0.76 + s(-e, 0.22, 0.83));
      const ledge = bedding * (1 - 0.77 * trench) - 1.17 * trench + 0.23 * seam + 0.07 * crack;
      cut += m * (ledge - cut);
    }
    const push = clamp(cut * weight * 0.12, -0.105, 0.105) * cell;
    pos[i3] = x + norm[i3] * push;
    pos[i3 + 1] = y + cut * weight;
    pos[i3 + 2] = z + norm[i3 + 2] * push;
  }

  for (let i = 0; i < count; i++) if (mask[i]) shape(i, mask[i]);
  for (let k = 0; k < ends.length; k += 2) {
    shape(count + (k >> 1), (mask[ends[k]] + mask[ends[k + 1]]) * 0.5);
  }

  return {
    position: pos,
    normal: norm,
    uv,
    exposure: exp,
    shoulder: shl,
    indices: indices.slice(0, used),
  };
}

export function dryAreaRaw(terrain: Float32Array, depth: Float32Array) {
  const dist = Float32Array.from(depth, (d, i) => (d > 0.001 || terrain[i] < 3 ? 0 : 16));
  for (const dir of [1, -1]) {
    for (let j = 1; j < N - 1; j++) {
      for (let i = 1; i < N - 1; i++) {
        const k = dir === 1 ? j * N + i : (N - 1 - j) * N + N - 1 - i;
        dist[k] = Math.min(
          dist[k],
          1 + dist[k - dir],
          1 + dist[k - dir * N],
          1.414 + dist[k - dir * N + 1],
          1.414 + dist[k - dir * N - 1],
        );
      }
    }
  }
  return Float32Array.from(terrain, (h, i) => {
    const x = i % N, z = Math.floor(i / N);
    return s(Math.min(x, 255 - x, z, 233 - z), 10, 26) * s(dist[i], 2.6, 8) * s(h, 5, 12) * (1 - s(h, 47, 53));
  });
}

export function refineRaw(source: RawSurveyMesh, mask: Float32Array): RawSurveyMesh {
  const srcUv = source.uv;
  const uvCount = srcUv.length / 2;
  const base = source.indices;
  const idx = new Uint32Array(base.length * 4);
  idx.set(base);
  const stride = N * 4;
  const active = new Uint8Array(uvCount);
  const points = new Uint32Array(uvCount);
  for (let i = 0; i < uvCount; i++) {
    const x = srcUv[i * 2] * 255, z = (1 - srcUv[i * 2 + 1]) * 255;
    active[i] = mask[Math.round(x) + Math.round(z) * N] > 0 ? 1 : 0;
    points[i] = Math.round(x * 2) + Math.round(z * 2) * stride;
  }
  const edges = new Uint32Array(stride * stride);
  const pairs: number[] = [];
  const split = subdivide(idx, base.length, (a, b) => {
    if (!active[a] && !active[b]) return -1;
    const k = points[a] + points[b];
    if (edges[k]) return edges[k];
    const next = uvCount + pairs.length / 2;
    pairs.push(a, b);
    edges[k] = next;
    return next;
  });
  let out = split.next();
  while (!out.done) out = split.next();

  const total = uvCount + pairs.length / 2;
  function interp(src: Float32Array, width: number) {
    const values = new Float32Array(total * width);
    values.set(src);
    let offset = src.length;
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k] * width, b = pairs[k + 1] * width;
      for (let j = 0; j < width; j++) {
        values[offset++] = (src[a + j] + src[b + j]) * 0.5;
      }
    }
    return values;
  }
  return {
    position: interp(source.position, 3),
    normal: interp(source.normal, 3),
    uv: interp(source.uv, 2),
    exposure: interp(source.exposure, 1),
    shoulder: interp(source.shoulder, 1),
    indices: idx.slice(0, out.value),
  };
}

const sample = (a: Float32Array, x: number, z: number, size = N) => {
  const ix = Math.floor(x), iz = Math.floor(z), i = ix + iz * size;
  const u = x - ix;
  return lerp(lerp(a[i], a[i + 1], u), lerp(a[i + size], a[i + size + 1], u), z - iz);
};

function smooth(a: Float32Array, scale: number, r: number, scratch: Float32Array, colSums: Float64Array) {
  const width = N * scale;
  const reach = r * scale;
  const denom = 2 * reach + 1;
  const out = new Float32Array(a.length);
  const wMinus1 = width - 1;

  function horiz(src: Float32Array, dst: Float32Array) {
    const midEnd = width - reach - 1;
    for (let j = 0; j < width; j++) {
      const base = j * width;
      let sum = src[base] * (reach + 1);
      for (let k = 1; k <= reach; k++) sum += src[base + k];
      for (let x = 0; x <= reach; x++) {
        dst[base + x] = sum / denom;
        sum += src[base + (x + reach + 1 < width ? x + reach + 1 : wMinus1)] - src[base];
      }
      for (let x = reach + 1; x < midEnd; x++) {
        dst[base + x] = sum / denom;
        sum += src[base + x + reach + 1] - src[base + x - reach];
      }
      for (let x = midEnd; x < width; x++) {
        dst[base + x] = sum / denom;
        sum += src[base + (x + reach + 1 < width ? x + reach + 1 : wMinus1)] - src[base + (x - reach > 0 ? x - reach : 0)];
      }
    }
  }

  function vert(src: Float32Array, dst: Float32Array) {
    for (let x = 0; x < width; x++) colSums[x] = src[x] * (reach + 1);
    for (let k = 1; k <= reach; k++) {
      const row = k * width;
      for (let x = 0; x < width; x++) colSums[x] += src[row + x];
    }
    for (let y = 0; y < width; y++) {
      const dstRow = y * width;
      const addRow = (y + reach + 1 < width ? y + reach + 1 : wMinus1) * width;
      const subRow = (y - reach > 0 ? y - reach : 0) * width;
      for (let x = 0; x < width; x++) {
        const sumVal = colSums[x];
        dst[dstRow + x] = sumVal / denom;
        colSums[x] = sumVal + src[addRow + x] - src[subRow + x];
      }
    }
  }

  horiz(a, scratch);
  vert(scratch, out);
  horiz(out, scratch);
  vert(scratch, out);
  return out;
}

export function smooth1024(field: Float32Array, r: number): Float32Array {
  const scratch = new Float32Array(field.length);
  const colSums = new Float64Array(N * 4);
  return smooth(field, 4, r, scratch, colSums);
}

export interface SmoothFields {
  local: Float32Array;
  mass: Float32Array;
  region: Float32Array;
}

export interface GeologySliceResult {
  start: number;
  end: number;
  posX: Float32Array;
  posY: Float32Array;
  posZ: Float32Array;
  mix: Float32Array;
  cut?: Float32Array;
}

const AX0_I = Math.cos(0) * 3, AX0_J = Math.sin(0) * 3;
const AX1_I = Math.cos(0.7854) * 3, AX1_J = Math.sin(0.7854) * 3;
const AX2_I = Math.cos(1.571) * 3, AX2_J = Math.sin(1.571) * 3;
const AX3_I = Math.cos(2.356) * 3, AX3_J = Math.sin(2.356) * 3;

function createGeologyEval(
  key: number,
  local: Float32Array,
  mass: Float32Array,
  region: Float32Array,
  scale: number,
  cuts?: Float32Array,
  cutOffset = 0,
) {
  const width = N * scale;
  const basin = landscapeOf(key) === "basin";
  const evalIncision = cuts ? createIncision(basin, key) : null;
  const phase = key % 239;
  // Hoisted helpers eliminate ~900k per-vertex closure allocations across 448k vertices.
  return (x: number, z: number, h: number, runoff: number, bank: number, index: number) => {
    const center = (x + z * width) * scale;
    const short = scale === 4 ? local[center] : sample(local, x * scale, z * scale, width),
      body = scale === 4 ? mass[center] : sample(mass, x * scale, z * scale, width),
      broad = scale === 4 ? region[center] : sample(region, x * scale, z * scale, width);
    const dx = (scale === 4 ? mass[center + 8] - mass[center - 8] : sample(mass, (x + 2) * scale, z * scale, width) - sample(mass, (x - 2) * scale, z * scale, width)) * 0.25,
      dz = (scale === 4 ? mass[center + 8 * width] - mass[center - 8 * width] : sample(mass, x * scale, (z + 2) * scale, width) - sample(mass, x * scale, (z - 2) * scale, width)) * 0.25;
    const grade = Math.hypot(dx, dz),
      u = dx / (grade + 0.001),
      v = dz / (grade + 0.001);
    let support = Math.min(
      sample(local, (x + AX0_I) * scale, (z + AX0_J) * scale, width),
      sample(local, (x - AX0_I) * scale, (z - AX0_J) * scale, width),
    );
    const s1 = Math.min(
      sample(local, (x + AX1_I) * scale, (z + AX1_J) * scale, width),
      sample(local, (x - AX1_I) * scale, (z - AX1_J) * scale, width),
    );
    if (s1 > support) support = s1;
    const s2 = Math.min(
      sample(local, (x + AX2_I) * scale, (z + AX2_J) * scale, width),
      sample(local, (x - AX2_I) * scale, (z - AX2_J) * scale, width),
    );
    if (s2 > support) support = s2;
    const s3 = Math.min(
      sample(local, (x + AX3_I) * scale, (z + AX3_J) * scale, width),
      sample(local, (x - AX3_I) * scale, (z - AX3_J) * scale, width),
    );
    if (s3 > support) support = s3;
    const orphan = s(short - support, 1.1, 4.8);
    const rock = s(grade, 0.35, 1.55);
    const wx = x - 127.5, wz = z - 127.5;
    let height: number;
    if (basin) {
      const wall = s(Math.abs(body - broad) + grade, 0.7, 3.5);
      const core = lerp(short, body, 0.25 + 0.43 * orphan);
      const ledgeTop = s(short - body, 0.35, 2.8) * (1 - orphan);
      const bevel = (core - broad) * (0.83 + 0.13 * wall);
      const buttress = 1.43 * Math.tanh(bevel) * rock;
      const beds =
        0.38 * Math.sin(0.37 * wx + 0.17 * wz + phase) + 0.27 * Math.sin(0.52 * wz - 0.098 * wx + phase);
      const face = core + (0.16 + 0.19 * rock) * (h - short) + buttress + 0.29 * beds * rock;
      const contact = face + 0.051 * wx - 0.024 * wz - 1.25 * bank;
      const along = wx * 0.35 + wz * 0.141 + 1.34 * Math.sin(0.135 * wz + 0.069 * wx + phase) + phase;
      const across = wz * 0.214 - 0.086 * wx + 0.61 * Math.sin(0.112 * wx + phase) + phase * 0.71;
      const fault = Math.min(Math.abs(Math.sin(along)), Math.abs(Math.sin(across)) + 0.12);
      const joint = (1 - s(fault, 0.02, 0.33)) * (0.57 + 0.43 * Math.sin(across + along * 0.47));
      const opening = clamp(0.82 * joint + 0.78 * s(-runoff, 0.19, 0.78) + 0.23 * orphan, 0, 1);
      const bed = contact < 20 ? 16.4 : contact < 30 ? 26 : 35.2;
      const level = contact - bed;
      const ledge = s(level, -0.55, 0.63) * (1 - s(level, 1.1, 4.8));
      const alcove = s(level, -4.7, -1.35) * (1 - s(level, -0.85, 0.36));
      const apron = s(body - short, 0.04, 1.3) * (1 - rock) * s(-bank, -0.16, 0.39);
      const slots = (1 - s(fault, 0.014, 0.16)) * s(grade, 0.67, 2.15);
      const cap = lerp(
        face,
        bed + 1.2 - 0.051 * wx + 0.024 * wz + 1.25 * bank,
        0.61 * ledgeTop * (1 - s(Math.abs(level - 1.2), 1.1, 3.9)),
      );
      height =
        cap +
        rock * ((1.34 * ledge - 0.67 * alcove) * (1 - opening) - 1.23 * opening) -
        0.81 * slots * (1 - 0.57 * orphan) +
        0.47 * apron;
    } else {
      const left = sample(local, (x - v * 3) * scale, (z + u * 3) * scale, width),
        right = sample(local, (x + v * 3) * scale, (z - u * 3) * scale, width);
      const divide = short - (left + right) * 0.5;
      const fork =
        sample(local, (x + u * 3) * scale, (z + v * 3) * scale, width) -
        0.5 *
          (sample(local, (x + 3 * u - 2 * v) * scale, (z + 3 * v + 2 * u) * scale, width) +
            sample(local, (x + 3 * u + 2 * v) * scale, (z + 3 * v - 2 * u) * scale, width));
      const crest = s(body - broad, -0.8, 2.4) * (1 - orphan);
      const high = s(body, 11, 33),
        meadow = (1 - s(grade, 0.2, 0.86)) * (1 - high);
      const spine = Math.tanh(0.64 * divide + 0.45 * fork);
      const neck = sample(local, (x + 1.55 * u) * scale, (z + 1.55 * v) * scale, width);
      const lobe =
        neck -
        0.5 *
          (sample(local, (x + 1.55 * u - v * 1.48) * scale, (z + 1.55 * v + u * 1.48) * scale, width) +
            sample(local, (x + 1.55 * u + v * 1.48) * scale, (z + 1.55 * v - u * 1.48) * scale, width));
      const link = s(Math.abs(fork + divide), 0.18, 1.17);
      const rib = link * Math.tanh(0.91 * lobe + 0.41 * fork);
      const slope = lerp(body, short, (0.58 + 0.16 * crest + 0.15 * rock) * (1 - 0.59 * orphan));
      const trough = s(broad - body, 0.2, 2.5) * (1 - rock);
      const fluting =
        (0.17 + 0.82 * rock) * (0.55 * spine + 0.98 * rib - 0.56 * s(-runoff, 0.22, 0.8)) * (1 - 0.76 * orphan);
      const shoulder = lerp(slope, broad, 0.065 + 0.42 * meadow);
      height =
        shoulder +
        (1 - meadow) * ((0.26 + 0.28 * rock) * (h - short) + fluting + 0.68 * crest * Math.max(0, spine)) +
        0.31 * trough;
    }
    if (cuts && evalIncision) {
      cuts[index - cutOffset] = evalIncision(wx, wz, height, bank, grade, u, v, orphan, short, body);
    }
    return height;
  };
}

/** Evaluates geology + incision over an independent vertex range [start, end) (0 ULP parallel split). */
export function evalGeologySlice(
  key: number,
  start: number,
  end: number,
  position: Float32Array,
  uv: Float32Array,
  exposure: Float32Array,
  shoulder: Float32Array,
  mask: Float32Array,
  fine: Float32Array,
  fields: SmoothFields,
  cuts: boolean,
): GeologySliceResult {
  const len = end - start;
  const posX = new Float32Array(len);
  const posY = new Float32Array(len);
  const posZ = new Float32Array(len);
  const mix = new Float32Array(len);
  const cut = cuts ? new Float32Array(len) : undefined;
  const shape = createGeologyEval(key, fields.local, fields.mass, fields.region, 4, cut, start);
  for (let k = 0; k < len; k++) {
    const i = start + k;
    const i3 = k * 3;
    const px = position[i3], py = position[i3 + 1], pz = position[i3 + 2];
    posX[k] = px;
    posY[k] = py;
    posZ[k] = pz;
    const x = Math.round(uv[k * 2] * 1020) / 4,
      z = Math.round((1 - uv[k * 2 + 1]) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const w = sample(mask, x, z);
    if (!w) continue;
    const h = fine[Math.round(x * 4) + Math.round(z * 4) * 1024];
    const goal = shape(x, z, h, exposure[k], shoulder[k], i);
    posY[k] = lerp(py, goal, w);
    posX[k] = lerp(px, x - 127.5, w);
    posZ[k] = lerp(pz, z - 127.5, w);
    mix[k] = w;
  }
  return { start, end, posX, posY, posZ, mix, cut };
}

/** Applies geology + incision in-place over [start, end) so sim.worker runs [0..mid) concurrently with FineWorker. */
export function applyGeologyRange(
  key: number,
  start: number,
  end: number,
  refined: RawSurveyMesh,
  mask: Float32Array,
  fine: Float32Array,
  fields: SmoothFields,
  mix: Float32Array,
  cut?: Float32Array,
) {
  const pa = refined.position;
  const uva = refined.uv;
  const expa = refined.exposure;
  const shla = refined.shoulder;
  const shape = createGeologyEval(key, fields.local, fields.mass, fields.region, 4, cut, 0);
  for (let i = start; i < end; i++) {
    const x = Math.round(uva[i * 2] * 1020) / 4,
      z = Math.round((1 - uva[i * 2 + 1]) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const w = sample(mask, x, z);
    if (!w) continue;
    const h = fine[Math.round(x * 4) + Math.round(z * 4) * 1024];
    const i3 = i * 3;
    const py = pa[i3 + 1];
    const goal = shape(x, z, h, expa[i], shla[i], i);
    pa[i3 + 1] = lerp(py, goal, w);
    pa[i3] = lerp(pa[i3], x - 127.5, w);
    pa[i3 + 2] = lerp(pa[i3 + 2], z - 127.5, w);
    mix[i] = w;
  }
}

export interface PreEvaluatedGeology {
  mix: Float32Array;
  cut?: Float32Array;
  secondHalf?: GeologySliceResult;
}

/** Computes the 50/50 active-vertex split index so 2-way parallel geology finishes symmetrically. */
export function findActiveGeologyMidpoint(uv: Float32Array, mask: Float32Array): number {
  const count = uv.length >>> 1;
  let totalActive = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.round(uv[i * 2] * 1020) / 4;
    const z = Math.round((1 - uv[i * 2 + 1]) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const ix = Math.floor(x), iz = Math.floor(z), idx = ix + iz * N;
    if (mask[idx] || mask[idx + 1] || mask[idx + N] || mask[idx + N + 1]) totalActive++;
  }
  const target = totalActive >>> 1;
  let seen = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.round(uv[i * 2] * 1020) / 4;
    const z = Math.round((1 - uv[i * 2 + 1]) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const ix = Math.floor(x), iz = Math.floor(z), idx = ix + iz * N;
    if (mask[idx] || mask[idx + 1] || mask[idx + N] || mask[idx + N + 1]) {
      if (++seen >= target) return i + 1;
    }
  }
  return count >>> 1;
}

/** Applies geology, cuts, and indexed vertex normals onto an already-refined RawSurveyMesh. */
export function finishVariantRaw(
  key: number,
  refined: RawSurveyMesh,
  terrain: Float32Array,
  mask: Float32Array,
  fine: Float32Array,
  rules: boolean,
  cuts: boolean,
  precomputed?: { fields?: SmoothFields; preEvaluated?: PreEvaluatedGeology; kernel?: TerrainKernel },
): RawSurveyMesh {
  const pa = refined.position;
  const na = refined.normal;
  const uva = refined.uv;
  const expa = refined.exposure;
  const shla = refined.shoulder;
  const count = pa.length / 3;
  let cut: Float32Array | undefined;
  let mix: Float32Array;
  if (rules && precomputed?.preEvaluated) {
    mix = precomputed.preEvaluated.mix;
    cut = precomputed.preEvaluated.cut;
    if (precomputed.preEvaluated.secondHalf) {
      const { start, end, posX, posY, posZ, mix: mix2, cut: cut2 } = precomputed.preEvaluated.secondHalf;
      for (let k = 0, i = start; i < end; k++, i++) {
        const i3 = i * 3;
        pa[i3] = posX[k];
        pa[i3 + 1] = posY[k];
        pa[i3 + 2] = posZ[k];
        mix[i] = mix2[k];
        if (cut && cut2) cut[i] = cut2[k];
      }
    }
  } else {
    cut = cuts ? new Float32Array(count) : undefined;
    let shape: ReturnType<typeof createGeologyEval> | null = null;
    if (rules) {
      let fields = precomputed?.fields;
      if (!fields) {
        const scratch = new Float32Array(fine.length);
        const colSums = new Float64Array(N * 4);
        fields = {
          local: smooth(fine, 4, 1, scratch, colSums),
          mass: smooth(fine, 4, 3, scratch, colSums),
          region: smooth(fine, 4, 7, scratch, colSums),
        };
      }
      shape = createGeologyEval(key, fields.local, fields.mass, fields.region, 4, cut, 0);
    }
    mix = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = Math.round(uva[i * 2] * 1020) / 4,
        z = Math.round((1 - uva[i * 2 + 1]) * 1020) / 4;
      if (x < 9 || x > 246 || z < 9 || z > 246) continue;
      const w = sample(mask, x, z);
      if (!w) continue;
      const fx = Math.floor(x), fz = Math.floor(z);
      const j = fx + N * fz, a = x - fx, b = z - fz;
      const old =
        a + b <= 1
          ? terrain[j] * (1 - a - b) + terrain[j + 1] * a + terrain[j + N] * b
          : terrain[j + N + 1] * (a + b - 1) + terrain[j + N] * (1 - a) + terrain[j + 1] * (1 - b);
      const h = fine[Math.round(x * 4) + Math.round(z * 4) * 1024];
      const i3 = i * 3;
      const py = pa[i3 + 1];
      const goal = shape ? shape(x, z, h, expa[i], shla[i], i) : py + h - old;
      pa[i3 + 1] = lerp(py, goal, w);
      if (shape) {
        pa[i3] = lerp(pa[i3], x - 127.5, w);
        pa[i3 + 2] = lerp(pa[i3 + 2], z - 127.5, w);
      }
      mix[i] = w;
    }
  }
  if (cut) {
    const y = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      y[i] = pa[i * 3 + 1];
      cut[i] *= mix[i];
    }
    const floor = precomputed?.kernel?.supportedCuts(y, refined.indices, cut) ?? supportedCuts(y, refined.indices, cut);
    for (let i = 0; i < count; i++) pa[i * 3 + 1] = floor[i];
  }
  const before = na.slice();
  if (!precomputed?.kernel?.accumulateNormals(pa, refined.indices, before, mix, na)) {
    na.fill(0);
    const idx = refined.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const vA = idx[i] * 3, vB = idx[i + 1] * 3, vC = idx[i + 2] * 3;
      const pAx = pa[vA], pAy = pa[vA + 1], pAz = pa[vA + 2];
      const pBx = pa[vB], pBy = pa[vB + 1], pBz = pa[vB + 2];
      const pCx = pa[vC], pCy = pa[vC + 1], pCz = pa[vC + 2];
      const cbX = pCx - pBx, cbY = pCy - pBy, cbZ = pCz - pBz;
      const abX = pAx - pBx, abY = pAy - pBy, abZ = pAz - pBz;
      const nx = cbY * abZ - cbZ * abY;
      const ny = cbZ * abX - cbX * abZ;
      const nz = cbX * abY - cbY * abX;
      na[vA] += nx; na[vA + 1] += ny; na[vA + 2] += nz;
      na[vB] += nx; na[vB + 1] += ny; na[vB + 2] += nz;
      na[vC] += nx; na[vC + 1] += ny; na[vC + 2] += nz;
    }
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = na[i3], y = na[i3 + 1], z = na[i3 + 2];
      const len = Math.sqrt(x * x + y * y + z * z);
      const inv = len > 0 ? 1 / len : 0;
      const w = mix[i];
      na[i3] = lerp(before[i3], x * inv, w);
      na[i3 + 1] = lerp(before[i3 + 1], y * inv, w);
      na[i3 + 2] = lerp(before[i3 + 2], z * inv, w);
    }
  }
  return refined;
}
