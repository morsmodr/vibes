// The land outside, carved by running water. The rings give its broad shape;
// here that shape is laid on an even grid, worn down by streams (erosion.ts),
// and drawn again with its triangles where the relief needs them.
// Pure arrays, for a worker.
import { clamp, smoothstep } from "three/src/math/MathUtils.js";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { carveSize } from "./carveSize.ts";
import { erode } from "./erosion.ts";
import { farShade } from "./farShade.ts";
import { planted, type Outskirts } from "./outskirtsMeta.ts";
import { rightTriangles } from "./rightTriangles.ts";
import { washes } from "./washes.ts";
import type { Ring } from "./ranges.rings.ts";

/** How far the grid reaches from the middle. Its samples lie one unit apart, on the same half units as the map's own vertices. */
const carveReach = (carveSize - 1) / 2;
const n = carveSize, size = n * n, m = n / 2;
/** The mesh keeps its rings this far out, where the water and the solver's margin lie. */
const seam = 16;

/** The land as the rings draw it, before any water has run. */
export interface Rough {
  position: Float32Array;
  riverbed: Float32Array;
  exposure: Float32Array;
  indices: Uint16Array | Uint32Array;
  /** Vertices of the rivers' beds and banks. */
  banks: Uint8Array;
  half: number;
  basin: boolean;
  noise: (x: number, z: number) => number;
  rings: Ring[];
  /** Trees and scrub already standing on it. */
  plants?: Outskirts;
  /** Height of the same land anywhere past the solver's margin. */
  shape: (x: number, z: number) => number;
  /** The valley's own heights, and the way to the sun: across, and up, for each unit back. */
  valley: Float32Array;
  bearing: number;
  pitch: number;
  /** Depth of the calm rivers over the solver's cells, `width` to a side. */
  water?: Float32Array;
}
export interface Carved {
  /** One texel a sample: normal x and z, signed relief, and sunlight. */
  relief: Uint8Array;
  /** Where storm water runs, the valley included. Four bytes a sample: two left
   *  to the calm river, the wash, and how its banks lean toward the sun. */
  lines: Uint8Array;
  position: Float32Array;
  normal: Float32Array;
  riverbed: Float32Array;
  exposure: Float32Array;
  indices: Uint32Array;
}

const at = (i: number) => i - carveReach;

/** Lay the drawn triangles on the grid. */
function survey({ position: p, riverbed, indices, banks }: Rough) {
  const height = new Float32Array(size), bed = new Float32Array(size), river = new Uint8Array(size);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ax = p[3 * a] + carveReach, az = p[3 * a + 2] + carveReach;
    const bx = p[3 * b] + carveReach, bz = p[3 * b + 2] + carveReach;
    const cx = p[3 * c] + carveReach, cz = p[3 * c + 2] + carveReach;
    const z0 = Math.max(0, Math.ceil(Math.min(az, bz, cz) - 1e-4)), z1 = Math.min(n - 1, Math.floor(Math.max(az, bz, cz) + 1e-4));
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 1e-4)), x1 = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx) + 1e-4));
    if (z0 > z1 || x0 > x1) continue;
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    const near = banks[a] | banks[b] | banks[c];
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const v = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
      const w = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
      if (v < -1e-4 || w < -1e-4 || v + w > 1.0002) continue;
      const i = z * n + x, u = 1 - v - w;
      height[i] = u * p[3 * a + 1] + v * p[3 * b + 1] + w * p[3 * c + 1];
      bed[i] = Math.max(0, u * riverbed[a] + v * riverbed[b] + w * riverbed[c]);
      river[i] |= near;
    }
  }
  return { height, bed, river };
}

/** How far each cell lies from the marked ones, up to 60. */
function distances(river: Uint8Array) {
  const away = new Float32Array(size).fill(60);
  for (let i = 0; i < size; i++) if (river[i]) away[i] = 0;
  const pull = (i: number, j: number, d: number) => { const v = away[j] + d; if (v < away[i]) away[i] = v; };
  for (let z = 1; z < n - 1; z++) for (let x = 1; x < n - 1; x++) {
    const i = z * n + x;
    pull(i, i - 1, 1); pull(i, i - n, 1); pull(i, i - n - 1, 1.4142); pull(i, i - n + 1, 1.4142);
  }
  for (let z = n - 2; z; z--) for (let x = n - 2; x; x--) {
    const i = z * n + x;
    pull(i, i + 1, 1); pull(i, i + n, 1); pull(i, i + n + 1, 1.4142); pull(i, i + n - 1, 1.4142);
  }
  return away;
}

/** A blur with its own reach at each sample. */
function blur(source: Float32Array, reach: Float32Array) {
  // Running sums make every width cost the same.
  let a = source;
  const sums = new Float64Array(n + 1);
  for (const across of [false, true]) {
    const out = new Float32Array(size), o = across ? n : 1, line = across ? 1 : n;
    for (let l = 0; l < n; l++) {
      const first = l * line;
      for (let k = 0; k < n; k++) sums[k + 1] = sums[k] + a[first + k * o];
      for (let k = 0; k < n; k++) {
        const i = first + k * o, r = Math.min(reach[i], k, n - 1 - k), q = Math.floor(r), t = r - q;
        let sum = sums[k + q + 1] - sums[k - q];
        if (t && k - q > 0 && k + q < n - 1) sum += t * (a[i - (q + 1) * o] + a[i + (q + 1) * o]);
        out[i] = sum / (1 + 2 * (t && k - q > 0 && k + q < n - 1 ? r : q));
      }
    }
    a = out;
  }
  return a;
}

export function carve(rough: Rough): Carved {
  const { half, basin, noise, plants } = rough;
  const { height: before, bed, river } = survey(rough);
  const beside = distances(river), rooted = new Uint8Array(size);
  for (const stand of plants ? [plants.trees, plants.scrub] : []) for (let k = 0; k < stand.length; k += planted) {
    const x = Math.round(stand[k] + carveReach), z = Math.round(stand[k + 2] + carveReach);
    if (x >= 0 && z >= 0 && x < n && z < n) rooted[z * n + x] = 1;
  }
  // Nothing is cut from under a standing tree.
  const stood = distances(rooted);
  const outside = (i: number, m = n, step = 1) => {
    const x = i % m, z = (i - x) / m, mid = (m - 1) / 2;
    return Math.max(Math.abs(x - mid), Math.abs(z - mid)) * step - half;
  };
  const fixed = new Uint8Array(size), amount = new Float32Array(size), reach = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % n, d = outside(i);
    if (d <= seam) { fixed[i] = 1; if (d < 0) before[i] = 5; continue; }
    if (river[i] || !x || x === n - 1 || i < n || i >= size - n) fixed[i] = 1;
    amount[i] = smoothstep(d, seam, 46) * smoothstep(beside[i], 6, 40) * smoothstep(stood[i], 2, 15) * (1 - smoothstep(d, carveReach - half - 34, carveReach - half));
  }
  // The rings lie farther apart the farther out. Read the land itself where
  // they would leave facets.
  const soft = before.slice(), read = new Float32Array(m * m);
  for (let z = 0; z < m; z++) for (let x = 0; x < m; x++) {
    const u = 2 * x + 0.5 - carveReach, v = 2 * z + 0.5 - carveReach;
    if (Math.max(Math.abs(u), Math.abs(v)) - half > seam - 3) read[z * m + x] = rough.shape(u, v);
  }
  const cubic = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  for (let z = 4; z < n - 4; z++) for (let x = 4; x < n - 4; x++) {
    const i = z * n + x, d = outside(i);
    if (fixed[i] || d <= seam) continue;
    const u = (x - 0.5) / 2, v = (z - 0.5) / 2, a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b;
    const row = (k: number) => cubic(read[k - 1], read[k], read[k + 1], read[k + 2], s), k = b * m + a;
    const direct = cubic(row(k - m), row(k), row(k + m), row(k + 2 * m), t);
    soft[i] += (direct - before[i]) * smoothstep(d, seam + 2, 40) * smoothstep(beside[i], 4, 20);
  }
  const fbm = (x: number, z: number, q: number, octaves: number) => {
    let v = 0;
    for (let k = 0, a = 0.55; k < octaves; k++, a *= 0.5, q *= 2.07) {
      v += a * noise(x * q + k * 7, z * q - k * 3);
      const t = x * 0.8 - z * 0.6;
      z = x * 0.6 + z * 0.8;
      x = t;
    }
    return v;
  };
  const wear = (h: Float32Array, m: number, step: number, rounds: number, rough: number, held: Uint8Array, given?: { hard: Float32Array; much: Float32Array }) => {
    const base = h.slice(), hard = new Float32Array(m * m), much = new Float32Array(m * m), octaves = given ? 2 : 3;
    for (let z = 1; z < m - 1; z++) for (let x = 1; x < m - 1; x++) {
      const i = z * m + x;
      if (held[i]) continue;
      const u = (x - (m - 1) / 2) * step, w = (z - (m - 1) / 2) * step;
      const slope = Math.hypot(base[i + 1] - base[i - 1], base[i + m] - base[i - m]) / (2 * step);
      h[i] += rough * (0.3 + 2.6 * smoothstep(slope, 0.12, 1.1))
        * (fbm(u, w, 0.13 / step, octaves) + 0.5 * (1 - 2 * Math.abs(fbm(u + 91, w - 37, 0.05 / step, octaves))));
      // The rock is the same at either size.
      if (given) { const k = (z >> 1) * (m / 2) + (x >> 1); much[i] = given.much[k]; hard[i] = given.hard[k]; continue; }
      much[i] = smoothstep(outside(i, m, step), seam, 60);
      // Some stretches of a wall are sound and stand smooth. Others are notched deep.
      much[i] *= basin ? 0.12 + 1.9 * smoothstep(fbm(u - 60, w + 23, 0.028, 3), -0.32, 0.42) : 0.55 + 0.9 * smoothstep(fbm(u - 60, w + 23, 0.02, 2), -0.4, 0.4);
      hard[i] = basin ? noise(u * 0.006, w * 0.006) * 4 + 1.2 * noise(u * 0.03, w * 0.03) : 0.5 + 0.8 * fbm(u, w, 0.021, 3);
    }
    // Hard beds stand in steep faces. The softer ones between them wear back.
    // Erosion asks how fast a cell cuts, then how steep it stands.
    let ledge = 0;
    const bed = (i: number, y: number) => {
      const b = (y + hard[i]) / 14, t = b - Math.floor(b);
      const s = t < 0.2 ? 0 : t < 0.4 ? (t - 0.2) * 5 : t < 0.86 ? 1 : (1 - t) / 0.14;
      return (ledge = s * s * (3 - 2 * s));
    };
    erode(h, m, held, {
      step, rounds, keep: basin ? 0.14 : 0.09,
      cut: basin ? (i, y) => much[i] * (0.06 - 0.052 * bed(i, y)) : (i) => much[i] * 0.075 * (1.35 - 0.8 * hard[i]),
      hold: basin ? () => 1.5 + 7 * ledge : (i) => 2 + 2.2 * hard[i],
    });
    return { hard, much };
  };
  // The large valleys first, on a coarse grid, then their finest branches.
  const coarse = new Float32Array(m * m), held = new Uint8Array(m * m);
  for (let z = 0; z < m; z++) for (let x = 0; x < m; x++) {
    const i = 2 * z * n + 2 * x, k = z * m + x;
    coarse[k] = (soft[i] + soft[i + 1] + soft[i + n] + soft[i + n + 1]) / 4;
    held[k] = fixed[i] | fixed[i + 1] | fixed[i + n] | fixed[i + n + 1];
  }
  const start = coarse.slice();
  const rock = wear(coarse, m, 2, 14, 1, held);
  const h = new Float32Array(size);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const i = z * n + x;
    h[i] = soft[i];
    if (fixed[i]) { h[i] = before[i]; continue; }
    const u = clamp((x - 0.5) / 2, 0, m - 1.001), v = clamp((z - 0.5) / 2, 0, m - 1.001);
    const a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b, k = b * m + a;
    const g = (o: number) => coarse[o] - start[o];
    h[i] += (g(k) * (1 - s) + g(k + 1) * s) * (1 - t) + (g(k + m) * (1 - s) + g(k + m + 1) * s) * t;
  }
  wear(h, n, 1, 6, 0.45, fixed, rock);
  for (let i = 0; i < size; i++) h[i] = before[i] + (h[i] - before[i]) * amount[i];

  // Signed relief: how far a point stands out of the ground around it.
  for (let i = 0; i < size; i++) reach[i] = 1.5 + 0.02 * Math.max(0, outside(i));
  const around = blur(h, reach);

  const stands = (i: number) => {
    const d = Math.max(0, outside(i));
    return clamp(1.3 * (h[i] - around[i]) / (0.42 + d * 0.0028), -1, 1) * smoothstep(d, 0, 20);
  };

  // Keep the rings near the map, and the far ones past the grid.
  const p = rough.position, given = rough.indices, old = p.length / 3, far = carveReach;
  const kept = new Int32Array(size).fill(-1), oldKept = new Int32Array(old).fill(-1);
  const position: number[] = [], normal: number[] = [], riverbed: number[] = [], exposure: number[] = [], out: number[] = [];
  const oldOut = (i: number) => Math.max(Math.abs(p[3 * i]), Math.abs(p[3 * i + 2])) - half;
  const fromOld = (i: number) => {
    if (oldKept[i] >= 0) return oldKept[i];
    position.push(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
    normal.push(0, 0, 0);
    riverbed.push(rough.riverbed[i]);
    exposure.push(rough.exposure[i]);
    return (oldKept[i] = riverbed.length - 1);
  };
  // The rows beside the map keep their order. Edits there write to them by it.
  for (let i = 0; i < old; i++) {
    const d = oldOut(i);
    if (d > seam + 0.01) continue;
    fromOld(i);
    if (d > seam - 0.01) kept[Math.round(p[3 * i + 2] + far) * n + Math.round(p[3 * i] + far)] = oldKept[i];
  }
  // The first ring past the grid, with room for a row of triangles between.
  const next = rough.rings.find(({ d }) => d > far - half + 4)!.d;
  for (let t = 0; t < given.length; t += 3) {
    const a = oldOut(given[t]), b = oldOut(given[t + 1]), c = oldOut(given[t + 2]);
    if (Math.max(a, b, c) < seam + 0.01 || Math.min(a, b, c) > next - 0.01) out.push(fromOld(given[t]), fromOld(given[t + 1]), fromOld(given[t + 2]));
  }
  const across = 2 * half + 1, first = far - half, lie = h.slice();
  for (let z = 0; z < across; z++) lie.set(rough.valley.subarray(z * across, (z + 1) * across), (first + z) * n + first);
  const sunlight = farShade(lie, n, outside, rough.bearing, rough.pitch);
  const lines = new Uint8Array(4 * size);
  {
    const sinks = new Uint8Array(size), { water } = rough, wide = water ? Math.sqrt(water.length) : 0;
    for (let i = 0; i < size; i++) {
      const x = i % n, z = (i - x) / n, u = x - (n - wide) / 2, v = z - (n - wide) / 2;
      sinks[i] = +(!x || !z || x === n - 1 || z === n - 1 || (u >= 0 && v >= 0 && u < wide && v < wide ? water![v * wide + u] > 0.06 : river[i] > 0));
    }
    const run = washes(lie, n, sinks, noise, half, seam + 2, basin ? 130 : 55, basin ? 1 : 1.5);
    // The sun never moves, so the lean of a bank is one number, and the ground
    // needs no reads of its neighbours to find it.
    const long = Math.hypot(rough.bearing, 1);
    for (let i = 0; i < size; i++) {
      const lean = (((run[i + 1] ?? 0) - run[i]) * rough.bearing - ((run[i + n] ?? 0) - run[i])) / long;
      const x = i % n, rim = Math.max(Math.abs(x - far), Math.abs((i - x) / n - far));
      lines[4 * i + 2] = run[i] * (1 - smoothstep(rim, 470, 505));
      lines[4 * i + 3] = clamp(Math.round(128 + lean / 2), 0, 255);
    }
  }
  // Draw the grid between them.
  const relief = new Uint8Array(4 * size);
  const miss = new Float32Array(size), normals = new Float32Array(3 * size);
  for (let i = 0; i < size; i++) {
    const x = i % n, z = (i - x) / n, d = outside(i);
    const l = x ? i - 1 : i, r = x < n - 1 ? i + 1 : i, u = z ? i - n : i, b = z < n - 1 ? i + n : i;
    const gx = (h[r] - h[l]) / (r - l), gz = (h[b] - h[u]) / ((b - u) / n), inv = 1 / Math.hypot(gx, 1, gz);
    normals[3 * i] = -gx * inv; normals[3 * i + 1] = inv; normals[3 * i + 2] = -gz * inv;
    // Seen from the map, a fault far away counts for less. Under a tree it shows.
    miss[i] = Math.abs(d - seam) < 0.01 ? Infinity : d < seam ? 0 : 1 / (stood[i] < 1.5 ? 0.06 : 0.05 + 0.0011 * d);
    relief[4 * i] = 127.5 * (1 - gx * inv) + 0.5;
    relief[4 * i + 1] = 127.5 * (1 - gz * inv) + 0.5;
    relief[4 * i + 2] = 127.5 * (1 + stands(i)) + 0.5;
    relief[4 * i + 3] = 255 * sunlight[i] + 0.5;
  }
  const hole = half + seam;
  const rightAngled = rightTriangles(h, n, (i, off) => miss[i] === Infinity ? 2 : off * miss[i],
    (x, z) => Math.max(Math.abs(at(x)), Math.abs(at(z))) > hole);
  // Then take out whatever the slopes can spare, weighing each error by its distance.
  const rank = new Int32Array(size).fill(-1), cells: number[] = [];
  const packed = rightAngled.map((i) => rank[i] >= 0 ? rank[i] : (cells.push(i), rank[i] = cells.length - 1));
  const near = new Float32Array(3 * cells.length), slopes = new Float32Array(3 * cells.length), lock = new Uint8Array(cells.length);
  for (const [k, i] of cells.entries()) {
    const x = at(i % n), z = at(Math.floor(i / n)), r = Math.hypot(x, z), scale = Math.log(1 + r / 120) / r;
    near.set([x * scale, h[i] / (120 + r), z * scale], 3 * k);
    slopes.set(normals.subarray(3 * i, 3 * i + 3), 3 * k);
    lock[k] = +(Math.abs(outside(i) - seam) < 0.01 || stood[i] < 1.5 || Math.abs(x) === far || Math.abs(z) === far);
  }
  const [left] = MeshoptSimplifier.simplifyWithAttributes(packed, near, 3, slopes, 3, [0.0008, 0.0008, 0.0008], lock, Math.min(packed.length, given.length - out.length), 1, ["ErrorAbsolute"]);
  const reduced = left.map((k) => cells[k]);

  const fromGrid = (i: number) => {
    if (kept[i] >= 0) return kept[i];
    position.push(at(i % n), h[i], at(Math.floor(i / n)));
    normal.push(normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]);
    riverbed.push(bed[i]);
    exposure.push(stands(i));
    return (kept[i] = riverbed.length - 1);
  };
  for (let t = 0; t < reduced.length; t++) out.push(fromGrid(reduced[t]));
  const total = riverbed.length;
  // Sew the two together, clockwise from the back left corner.
  const inner: [number, number][] = [], outer: [number, number][] = [];
  for (let v = 0; v < total; v++) {
    const x = position[3 * v], z = position[3 * v + 2], e = Math.max(Math.abs(x), Math.abs(z));
    const list = Math.abs(e - far) < 0.01 ? inner : Math.abs(e - half - next) < 0.01 ? outer : undefined;
    if (!list) continue;
    const right = x / e, down = z / e;
    list.push([1 + (down <= -1 + 1e-6 ? right : right >= 1 - 1e-6 ? 2 + down : down >= 1 - 1e-6 ? 4 - right : 6 - down), v]);
  }
  for (const list of [inner, outer]) list.sort((a, b) => a[0] - b[0]);
  for (let i = 0, j = 0; i < inner.length || j < outer.length;) {
    const a = inner[i % inner.length], b = outer[j % outer.length];
    out.push(b[1], a[1]);
    const u = i + 1 < inner.length ? inner[i + 1][0] : i < inner.length ? 8 : 9, w = j + 1 < outer.length ? outer[j + 1][0] : j < outer.length ? 8 : 9;
    if (w <= u) out.push(outer[++j % outer.length][1]);
    else out.push(inner[++i % inner.length][1]);
  }
  return { relief, lines, position: Float32Array.from(position), normal: Float32Array.from(normal), riverbed: Float32Array.from(riverbed), exposure: Float32Array.from(exposure), indices: Uint32Array.from(out) };
}
