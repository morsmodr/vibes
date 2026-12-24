// Opt-in dry catchment study. The source grids use the game's x/n convention,
// so a sample at 4*x on the 1024 map coincides with x on the 256 map.
import * as THREE from "three/webgpu";
import { createIncision, supportedCuts } from "./cuts.ts";
import { subdivide } from "./subdivide.ts";
import { landscapeOf } from "./landscape.ts";

const { smoothstep: s, lerp, clamp } = THREE.MathUtils;
const n = 256;
const sample = (a: Float32Array, x: number, z: number, size = n) => {
  const ix = Math.floor(x), iz = Math.floor(z), i = ix + iz * size;
  const u = x - ix;
  return lerp(lerp(a[i], a[i + 1], u), lerp(a[i + size], a[i + size + 1], u), z - iz);
};

// A separable tent with the same support in world space on both grids.
// Uses cache-friendly row-major vertical sweeps and reuses one scratch buffer
// across passes to eliminate ~44 MB of temporary Float32Array allocations.
function smooth(a: Float32Array, scale: number, r: number, scratch: Float32Array, colSums: Float64Array) {
  const width = n * scale;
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
        const s = colSums[x];
        dst[dstRow + x] = s / denom;
        colSums[x] = s + src[addRow + x] - src[subRow + x];
      }
    }
  }

  horiz(a, scratch);
  vert(scratch, out);
  horiz(out, scratch);
  vert(scratch, out);
  return out;
}

export function dryArea(terrain: Float32Array, depth: Float32Array) {
  const dist = Float32Array.from(depth, (d, i) => (d > 0.001 || terrain[i] < 3 ? 0 : 16));
  for (const dir of [1, -1]) {
    for (let j = 1; j < n - 1; j++)
      for (let i = 1; i < n - 1; i++) {
        const k = dir === 1 ? j * n + i : (n - 1 - j) * n + n - 1 - i;
        dist[k] = Math.min(
          dist[k],
          1 + dist[k - dir],
          1 + dist[k - dir * n],
          1.414 + dist[k - dir * n + 1],
          1.414 + dist[k - dir * n - 1],
        );
      }
  }
  return Float32Array.from(terrain, (h, i) => {
    const x = i % n,
      z = Math.floor(i / n);
    return s(Math.min(x, 255 - x, z, 233 - z), 10, 26) * s(dist[i], 2.6, 8) * s(h, 5, 12) * (1 - s(h, 47, 53));
  });
}

// Split shared edges, including those crossing from the study to the
// unmodified mesh. UVs track the undisplaced position of every sample.
function refine(source: THREE.BufferGeometry, mask: Float32Array) {
  const uv = source.attributes.uv,
    base = source.index!.array;
  const idx = new Uint32Array(base.length * 4);
  idx.set(base);
  // The input triangulation has no crossing edges and uses half-cell
  // vertices. Each edge therefore has a unique quarter-cell midpoint.
  // Adding the packed endpoints gives its index with no rounding or hash.
  const stride = n * 4;
  const active = new Uint8Array(uv.count);
  const points = new Uint32Array(uv.count);
  for (let i = 0; i < uv.count; i++) {
    const x = uv.getX(i) * 255, z = (1 - uv.getY(i)) * 255;
    active[i] = mask[Math.round(x) + Math.round(z) * n] > 0 ? 1 : 0;
    points[i] = Math.round(x * 2) + Math.round(z * 2) * stride;
  }
  const edges = new Uint32Array(stride * stride);
  const pairs: number[] = [];
  const split = subdivide(idx, base.length, (a, b) => {
    if (!active[a] && !active[b]) return -1;
    const k = points[a] + points[b];
    if (edges[k]) return edges[k];
    const next = uv.count + pairs.length / 2;
    pairs.push(a, b);
    edges[k] = next;
    return next;
  });
  let out = split.next();
  while (!out.done) out = split.next();
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(idx.slice(0, out.value), 1));
  for (const [name, attr] of Object.entries(source.attributes)) {
    const width = attr.itemSize,
      ctor = attr.array instanceof Uint8Array ? Uint8Array : Float32Array;
    const values = new ctor((uv.count + pairs.length / 2) * width);
    values.set(attr.array);
    let offset = attr.array.length;
    for (let k = 0; k < pairs.length; k += 2)
      for (let j = 0; j < width; j++)
        values[offset++] = (attr.array[pairs[k] * width + j] + attr.array[pairs[k + 1] * width + j]) * 0.5;
    g.setAttribute(name, new THREE.BufferAttribute(values, width, attr.normalized));
  }
  return g;
}

function geology(key: number, field: Float32Array, scale: number, cuts?: Float32Array) {
  const width = n * scale;
  const scratch = new Float32Array(field.length);
  const colSums = new Float64Array(width);
  const local = smooth(field, scale, 1, scratch, colSums),
    mass = smooth(field, scale, 3, scratch, colSums),
    region = smooth(field, scale, 7, scratch, colSums);
  const basin = landscapeOf(key) === "basin";
  const evalIncision = cuts ? createIncision(basin, key) : null;
  const phase = key % 239;
  const ax0i = Math.cos(0) * 3, ax0j = Math.sin(0) * 3;
  const ax1i = Math.cos(0.7854) * 3, ax1j = Math.sin(0.7854) * 3;
  const ax2i = Math.cos(1.571) * 3, ax2j = Math.sin(1.571) * 3;
  const ax3i = Math.cos(2.356) * 3, ax3j = Math.sin(2.356) * 3;
  return (x: number, z: number, h: number, runoff: number, bank: number, index: number) => {
    const read = (a: Float32Array, dx = 0, dz = 0) => sample(a, (x + dx) * scale, (z + dz) * scale, width);
    // The fine survey lands exactly on the quarter-cell grid.
    const center = (x + z * width) * scale;
    const short = scale === 4 ? local[center] : read(local),
      body = scale === 4 ? mass[center] : read(mass),
      broad = scale === 4 ? region[center] : read(region);
    const dx = (scale === 4 ? mass[center + 8] - mass[center - 8] : read(mass, 2) - read(mass, -2)) * 0.25,
      dz = (scale === 4 ? mass[center + 8 * width] - mass[center - 8 * width] : read(mass, 0, 2) - read(mass, 0, -2)) * 0.25;
    const grade = Math.hypot(dx, dz),
      u = dx / (grade + 0.001),
      v = dz / (grade + 0.001);
    let support = Math.min(read(local, ax0i, ax0j), read(local, -ax0i, -ax0j));
    const s1 = Math.min(read(local, ax1i, ax1j), read(local, -ax1i, -ax1j));
    if (s1 > support) support = s1;
    const s2 = Math.min(read(local, ax2i, ax2j), read(local, -ax2i, -ax2j));
    if (s2 > support) support = s2;
    const s3 = Math.min(read(local, ax3i, ax3j), read(local, -ax3i, -ax3j));
    if (s3 > support) support = s3;
    // Preserve a connected crest even with a large drop on both sides.
    const orphan = s(short - support, 1.1, 4.8);
    const rock = s(grade, 0.35, 1.55);
    const wx = x - 127.5,
      wz = z - 127.5;
    const weather = (height: number) => {
      if (cuts && evalIncision) cuts[index] = evalIncision(wx, wz, height, bank, grade, u, v, orphan, short, body);
      return height;
    };
    if (basin) {
      // The long wave defines a single plateau. Keep the actual
      // face abrupt where several adjacent columns support its height.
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
      // A resistant upper ledge above a recessed softer band. Rejoin the
      // wall above and below, depositing debris where the grade breaks.
      const ledge = s(level, -0.55, 0.63) * (1 - s(level, 1.1, 4.8));
      const alcove = s(level, -4.7, -1.35) * (1 - s(level, -0.85, 0.36));
      const apron = s(body - short, 0.04, 1.3) * (1 - rock) * s(-bank, -0.16, 0.39);
      const slots = (1 - s(fault, 0.014, 0.16)) * s(grade, 0.67, 2.15);
      const cap = lerp(
        face,
        bed + 1.2 - 0.051 * wx + 0.024 * wz + 1.25 * bank,
        0.61 * ledgeTop * (1 - s(Math.abs(level - 1.2), 1.1, 3.9)),
      );
      return weather(
        cap +
        rock * ((1.34 * ledge - 0.67 * alcove) * (1 - opening) - 1.23 * opening) -
        0.81 * slots * (1 - 0.57 * orphan) +
        0.47 * apron
      );
    }
    // Trace uphill along the coarse grade. Each spur inherits its divide
    // from the shoulder upstream. In troughs, keep a broad floor instead.
    const left = read(local, -v * 3, u * 3),
      right = read(local, v * 3, -u * 3);
    const divide = short - (left + right) * 0.5;
    const fork =
      read(local, u * 3, v * 3) -
      0.5 * (read(local, 3 * u - 2 * v, 3 * v + 2 * u) + read(local, 3 * u + 2 * v, 3 * v - 2 * u));
    const crest = s(body - broad, -0.8, 2.4) * (1 - orphan);
    const high = s(body, 11, 33),
      meadow = (1 - s(grade, 0.2, 0.86)) * (1 - high);
    const spine = Math.tanh(0.64 * divide + 0.45 * fork);
    // Carry narrow channels across elevation contours. Choose the
    // upstream continuation with the stronger connection, never an
    // unrelated ridge on the opposite side of the trough.
    const neck = read(local, 1.55 * u, 1.55 * v);
    const lobe =
      neck -
      0.5 *
        (read(local, 1.55 * u - v * 1.48, 1.55 * v + u * 1.48) +
          read(local, 1.55 * u + v * 1.48, 1.55 * v - u * 1.48));
    const link = s(Math.abs(fork + divide), 0.18, 1.17);
    const rib = link * Math.tanh(0.91 * lobe + 0.41 * fork);
    const slope = lerp(body, short, (0.58 + 0.16 * crest + 0.15 * rock) * (1 - 0.59 * orphan));
    const trough = s(broad - body, 0.2, 2.5) * (1 - rock);
    const fluting =
      (0.17 + 0.82 * rock) * (0.55 * spine + 0.98 * rib - 0.56 * s(-runoff, 0.22, 0.8)) * (1 - 0.76 * orphan);
    const shoulder = lerp(slope, broad, 0.065 + 0.42 * meadow);
    return weather(
      shoulder +
      (1 - meadow) * ((0.26 + 0.28 * rock) * (h - short) + fluting + 0.68 * crest * Math.max(0, spine)) +
      0.31 * trough
    );
  };
}

export function variant(
  key: number,
  base: THREE.BufferGeometry,
  terrain: Float32Array,
  mask: Float32Array,
  fine: Float32Array | null,
  rules: boolean,
  cuts: boolean,
) {
  const g = fine ? refine(base, mask) : base.clone();
  const { position: p, normal, uv, exposure, shoulder } = g.attributes;
  const count = p.count;
  const pa = p.array as Float32Array;
  const na = normal.array as Float32Array;
  const uva = uv.array as Float32Array;
  const expa = exposure.array as Float32Array;
  const shla = shoulder.array as Float32Array;
  const scale = fine ? 4 : 1;
  const cut = cuts ? new Float32Array(count) : undefined;
  const shape = rules ? geology(key, fine ?? terrain, scale, cut) : null;
  const mix = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = Math.round(uva[i * 2] * 1020) / 4,
      z = Math.round((1 - uva[i * 2 + 1]) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const w = sample(mask, x, z);
    if (!w) continue;
    // Match the existing triangular interpolation, keeping the current
    // weathering offsets in B while replacing its underlying eroded relief.
    const fx = Math.floor(x), fz = Math.floor(z);
    const j = fx + n * fz,
      a = x - fx,
      b = z - fz;
    const old =
      a + b <= 1
        ? terrain[j] * (1 - a - b) + terrain[j + 1] * a + terrain[j + n] * b
        : terrain[j + n + 1] * (a + b - 1) + terrain[j + n] * (1 - a) + terrain[j + 1] * (1 - b);
    const h = fine ? fine[Math.round(x * 4) + Math.round(z * 4) * 1024] : old;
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
  if (cut) {
    const y = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      y[i] = pa[i * 3 + 1];
      cut[i] *= mix[i];
    }
    const floor = supportedCuts(y, g.index!.array, cut);
    for (let i = 0; i < count; i++) pa[i * 3 + 1] = floor[i];
  }
  const before = na.slice();
  // Direct indexed vertex normal pass (exact same cb x ab cross order as BufferGeometry.computeVertexNormals).
  na.fill(0);
  const idx = g.index!.array;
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
    const nx = x * inv;
    const ny = y * inv;
    const nz = z * inv;
    const w = mix[i];
    na[i3] = lerp(before[i3], nx, w);
    na[i3 + 1] = lerp(before[i3 + 1], ny, w);
    na[i3 + 2] = lerp(before[i3 + 2], nz, w);
  }
  g.computeBoundingSphere();
  return g;
}
