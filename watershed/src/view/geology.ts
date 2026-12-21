// Opt-in dry catchment study. The source grids use the game's x/n convention,
// so a sample at 4*x on the 1024 map coincides with x on the 256 map.
import * as THREE from "three/webgpu";
import { incision, supportedCuts } from "./cuts.ts";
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
function smooth(a: Float32Array, scale: number, r: number) {
  const width = n * scale,
    reach = r * scale;
  let field = a;
  for (const step of [1, width, 1, width]) {
    const b = new Float32Array(field.length);
    for (let j = 0; j < width; j++) {
      const base = step === 1 ? j * width : j;
      let sum = field[base] * (reach + 1);
      for (let k = 1; k <= reach; k++) sum += field[base + k * step];
      for (let x = 0; x < width; x++) {
        b[base + x * step] = sum / (2 * reach + 1);
        sum +=
          field[base + Math.min(width - 1, x + reach + 1) * step] - field[base + Math.max(0, x - reach) * step];
      }
    }
    field = b;
  }
  return field;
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
  const width = n * scale,
    local = smooth(field, scale, 1),
    mass = smooth(field, scale, 3),
    region = smooth(field, scale, 7);
  const basin = landscapeOf(key) === "basin";
  const phase = key % 239;
  const axes = [0, 0.7854, 1.571, 2.356].map(a => ({ i: Math.cos(a) * 3, j: Math.sin(a) * 3 }));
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
    let support = -Infinity;
    for (let k = 0; k < axes.length; k++) {
      const { i, j } = axes[k];
      support = Math.max(support, Math.min(read(local, i, j), read(local, -i, -j)));
    }
    // Preserve a connected crest even with a large drop on both sides.
    const orphan = s(short - support, 1.1, 4.8);
    const rock = s(grade, 0.35, 1.55);
    const wx = x - 127.5,
      wz = z - 127.5;
    const weather = (height: number) => {
      if (cuts) cuts[index] = incision(basin, key, wx, wz, height, bank, grade, u, v, orphan, short, body);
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
  const scale = fine ? 4 : 1;
  const cut = cuts ? new Float32Array(p.count) : undefined;
  const shape = rules ? geology(key, fine ?? terrain, scale, cut) : null;
  const mix = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = Math.round(uv.getX(i) * 1020) / 4,
      z = Math.round((1 - uv.getY(i)) * 1020) / 4;
    if (x < 9 || x > 246 || z < 9 || z > 246) continue;
    const w = sample(mask, x, z);
    if (!w) continue;
    // Match the existing triangular interpolation, keeping the current
    // weathering offsets in B while replacing its underlying eroded relief.
    const j = Math.floor(x) + n * Math.floor(z),
      a = x - Math.floor(x),
      b = z - Math.floor(z);
    const old =
      a + b <= 1
        ? terrain[j] * (1 - a - b) + terrain[j + 1] * a + terrain[j + n] * b
        : terrain[j + n + 1] * (a + b - 1) + terrain[j + n] * (1 - a) + terrain[j + 1] * (1 - b);
    const h = fine ? fine[Math.round(x * 4) + Math.round(z * 4) * 1024] : old;
    const goal = shape ? shape(x, z, h, exposure.getX(i), shoulder.getX(i), i) : p.getY(i) + h - old;
    p.setY(i, lerp(p.getY(i), goal, w));
    if (shape) {
      p.setX(i, lerp(p.getX(i), x - 127.5, w));
      p.setZ(i, lerp(p.getZ(i), z - 127.5, w));
    }
    mix[i] = w;
  }
  if (cut) {
    const y = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      y[i] = p.getY(i);
      cut[i] *= mix[i];
    }
    const floor = supportedCuts(y, g.index!.array, cut);
    for (let i = 0; i < p.count; i++) p.setY(i, floor[i]);
  }
  const before = normal.array.slice();
  g.computeVertexNormals();
  for (let i = 0; i < p.count; i++) {
    const w = mix[i];
    for (let k = 0; k < 3; k++) normal.array[i * 3 + k] = lerp(before[i * 3 + k], normal.array[i * 3 + k], w);
  }
  g.computeBoundingSphere();
  return g;
}
