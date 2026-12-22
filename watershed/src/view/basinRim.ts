import type { Outlet } from "../reach/outfalls.ts";

type Noise = (x: number, z: number) => number;
// Only the three angular profiles cross the worker boundary. Heights are
// read after settlement, in world units. No survey writes to the solver.
export type RimSignals = readonly [divides: Float32Array, washes: Float32Array, levels: Float32Array];
export type Rim = { signals: RimSignals; outlets: readonly Outlet[] };

const { min, max, abs, hypot, floor, PI } = Math;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function ramp(a: number, b: number, x: number) {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
// D8 spill tree. The priority flood works in scratch memory. A receiver
// always precedes its child, including on flats and in closed hollows.
export function surveyRim(bed: Float32Array, n: number, cell: number, noise: Noise): RimSignals {
  const N = n * n,
    heap = new Int32Array(N),
    order = new Int32Array(N);
  const receiver = new Int32Array(N).fill(-2),
    mouth = new Int32Array(N);
  const field = () => new Float32Array(N);
  const spill = field(),
    area = field(),
    slope = field(),
    divide = field(),
    rock = field(),
    relief = field();
  let count = 0,
    inserted = 0;
  const before = (i: number, j: number) => spill[i] < spill[j] || (spill[i] === spill[j] && i < j);
  function push(i: number, p: number) {
    receiver[i] = p;
    spill[i] = p < 0 ? bed[i] : max(spill[p], bed[i]);
    mouth[i] = p < 0 ? i : mouth[p];
    let k = count++;
    while (k && before(i, heap[(k - 1) >> 1])) {
      heap[k] = heap[(k - 1) >> 1];
      k = (k - 1) >> 1;
    }
    heap[k] = i;
  }
  for (let i = 0; i < N; i++) if (i < n || i >= N - n || i % n === 0 || i % n === n - 1) push(i, -1);
  const D = [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1];
  while (count) {
    const i = heap[0],
      v = heap[--count];
    let j = 0;
    while (j * 2 + 1 < count) {
      let k = j * 2 + 1;
      if (k + 1 < count && before(heap[k + 1], heap[k])) k++;
      if (!before(heap[k], v)) break;
      heap[j] = heap[k];
      j = k;
    }
    heap[j] = v;
    order[inserted++] = i;
    for (const d of D) {
      const t = i + d;
      if (t >= 0 && t < N && receiver[t] === -2 && abs((t % n) - (i % n)) <= 1) push(t, i);
    }
  }
  area.fill(cell * cell);
  for (let i = N - 1; i >= 0; i--) {
    const t = order[i];
    if (receiver[t] >= 0) area[receiver[t]] += area[t];
  }
  const index = (x: number, z: number) => min(n - 1, max(0, z)) * n + min(n - 1, max(0, x));
  const r = max(1, Math.round(15 / cell));
  for (let i = 0; i < N; i++) {
    const x = i % n,
      z = floor(i / n),
      l = index(x - r, z),
      h = index(x + r, z),
      u = index(x, z - r),
      v = index(x, z + r);
    const dx = bed[index(x + 1, z)] - bed[index(x - 1, z)],
      dz = bed[index(x, z + 1)] - bed[index(x, z - 1)];
    slope[i] = hypot(dx, dz) / (2 * cell);
    relief[i] = bed[i] - 0.25 * (bed[l] + bed[h] + bed[u] + bed[v]);
    const different = Number(mouth[l] !== mouth[h]) + Number(mouth[u] !== mouth[v]);
    divide[i] = ramp(-1, 4, relief[i]) * (0.45 + 0.275 * different);
    rock[i] = ramp(0.04, 0.68, slope[i]) * (0.68 + 0.32 * noise((x * cell) / 67, (z * cell) / 67 + 33));
  }
  // Aggregate multiple transects through each boundary sector. Sector
  // widths are in angles, independent of the draw mesh and solver spacing.
  const samples = transects(n, cell);
  const L = 512,
    raw = new Float32Array(L),
    wash = raw.slice(),
    strata = raw.slice();
  for (let k = 0; k < L; k++) {
    for (let j = 0; j < 24; j++) {
      const i = samples[k * 24 + j];
      raw[k] += (0.57 * divide[i] + 0.18 * rock[i] + 0.25 * ramp(-3, 5, relief[i])) / 24;
      wash[k] += (0.63 * ramp(5, 100, area[i]) + 0.37 * ramp(0, -3, relief[i])) / 24;
      strata[k] += bed[i] / 24;
    }
  }
  function blur(a: Float32Array) {
    const b = a.slice();
    for (let i = 0; i < L; i++) {
      let sum = 0;
      for (let j = -10; j <= 10; j++) sum += (11 - abs(j)) * a[(i + j + L) % L];
      b[i] = sum / 121;
    }
    return b;
  }
  const ridge = blur(raw),
    runoff = blur(wash),
    datum = blur(strata);
  const normalized = (a: Float32Array) => {
    const sorted = a.slice().sort();
    return a.map((t) => ramp(sorted[26], max(sorted[26] + 0.001, sorted[485]), t));
  };
  return [normalized(ridge), normalized(runoff), normalized(datum)];
}

// Fixed-point octant table. Normalize against the dominant axis *before*
// applying the grid radius. Half-cell ties always resolve toward +infinity.
const octant = Int32Array.from([
  0, 1227246, 2454862, 3683218, 4912685, 6143635, 7376443, 8611485, 9849140, 11089791, 12333824, 13581628, 14833599,
  16090136, 17351646, 18618540, 19891237, 21170162, 22455751, 23748445, 25048696, 26356966, 27673727, 28999463,
  30334668, 31679853, 33035538, 34402260, 35780572, 37171042, 38574257, 39990820, 41421356, 42866511, 44326951,
  45803368, 47296478, 48807021, 50335770, 51883523, 53451114, 55039406, 56649300, 58281737, 59937693, 61618193,
  63324302, 65057136, 66817864, 68607707, 70427946, 72279925, 74165055, 76084816, 78040766, 80034545, 82067879,
  84142588, 86260593, 88423922, 90634717, 92895247, 95207915, 97575265, 100000000,
]);
function transects(n: number, cell: number) {
  const samples = new Uint32Array(512 * 24);
  for (let k = 0; k < 512; k++) {
    const u = k % 128,
      side = Math.floor(k / 128);
    const a = u <= 64 ? 1 : octant[128 - u] / 1e8,
      b = u <= 64 ? octant[u] / 1e8 : 1;
    const x = [a, -b, -a, b][side],
      z = [b, a, -b, -a][side];
    for (let j = 0; j < 24; j++) {
      const h = (n - 1) / 2,
        s = h - (120 + j * 33) / (20 * cell);
      samples[k * 24 + j] = Math.floor(h + x * s + 0.5) + n * Math.floor(h + z * s + 0.5);
    }
  }
  return samples;
}

// Connected rim D. Use the same world-space profile for the approach
// height texture and both display meshes, independent of the camera.
export function basinRim(
  half: number,
  noise: Noise,
  bearing: number,
  { signals: [divides, streams, levels], outlets }: Rim,
) {
  const strike = noise(371, 85),
    tilt = noise(15, -435),
    axis = 585 * bearing,
    L = 512;
  return (x: number, z: number, h: number, protectedBank: number) => {
    const d = max(abs(x), abs(z)) - half;
    if (d <= 64 || d >= 735 || protectedBank || h <= 5) return h;
    let weight = ramp(64, 148, d) * (1 - ramp(399, 735, d)) * ramp(5, 14, h);
    for (const o of outlets) {
      const u = (o.side < 2 ? z : x) + half,
        v = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - half;
      weight *= ramp(0, 48, max(-v, v - 182, o.first - 80 - u, u - o.last - 80));
    }
    if (weight === 0) return h;
    const drift = noise(x / 141 + 4, z / 162 - 2),
      dome = noise(x / 219, z / 207 + 21);
    const angle = Math.round(Math.atan2(z, x) * 1e7) * 1e-7 + 0.081 * drift + 0.00014 * strike * d;
    const k = (angle / (2 * PI) + 1) * L,
      j = floor(k);
    const interp = (s: Float32Array) => mix(s[j % L], s[(j + 1) % L], k - j);
    const divide = interp(divides),
      wash = interp(streams),
      level = interp(levels);
    const rock = 0.47 * divide + 0.3 * level + 0.23 * (1 - wash);
    const r = Math.sqrt(x * x + z * z),
      north = ramp(0.18, 0.83, -z / r);
    const channel = abs(x - axis + 21 * drift + 10 * dome);
    const pass = north * (1 - ramp(53, 139, channel));
    const fracture = abs(noise((x + strike * 0.44 * z) / 61 + 0.32 * drift, z / 91));
    const joint = abs(noise((x - 0.32 * z) / 24, z / 41 + drift * 0.35));
    const rib = abs(noise((x + z * 0.17) / 12 + 0.2 * joint, z / 24));
    // Intersect a retreating erosion front with two resistant beds
    // dipping across the whole catchment. Washes breach the cap locally.
    // Broad changes in the local resistance of the bed allow weak
    // stretches of the cliff to retreat into the next bench.
    const seam = noise((x + 0.34 * z) / 202 + 17, z / 291 + 11);
    const resistance = ramp(-0.56, 0.84, 0.72 * seam + 0.66 * (rock - 0.36) + 0.44 * dome - 0.32 * wash);
    const bend = r - 47 * (1 - resistance) + 38 * drift + 30 * dome;
    const reach = ramp(208, 347, bend) * (1 - ramp(421, 583, bend));
    const bank = 1 - pass;
    const drain = wash * (0.41 + 0.59 * (1 - fracture)) + 0.21 * (1 - ramp(0.025, 0.23, fracture));
    const cut =
      0.81 * reach +
      0.24 * rock +
      0.14 * dome -
      0.18 * drain -
      0.066 * joint -
      0.029 * rib -
      0.42 * pass -
      0.12 * (1 - north) -
      0.126 * (1 - resistance);
    const blur = 0.019 + 0.045 * ramp(235, 460, d);
    const lip = (threshold: number, width: number) => ramp(threshold - width, threshold + width, cut);
    const rise = lip(0.321, blur + 0.039),
      cap = lip(0.539, blur);
    const bedding = 5 * drift + 0.021 * strike * x + 0.016 * tilt * z + 2.4 * dome;
    const debris = 8 + 8 * rock + 13 * max(0, cut) - 3 * drain;
    let y =
      debris +
      rise * (22 + bedding * 0.4) +
      cap * (32 + bedding * 0.6 + 6 * tilt) +
      5 * (1 - fracture) * rise -
      3.6 * joint * cap -
      2 * rib * cap +
      6 * reach * bank;
    // A second resistant contact follows the same dip. Thin talus
    // wedges occupy the recess, ending at the master wash.
    const baseLip = lip(0.447, blur * 0.91);
    const upper = lip(0.64 + 0.023 * drift, blur * 0.76);
    y += north * bank * (12 * baseLip + 13 * upper + 2.5 * cap * (1 - joint)) * (0.12 + 1.03 * resistance);
    y -= 6 * (1 - baseLip) * rise;
    // The distal apron breaks into older spurs downstream.
    y = mix(y, h, 0.085 + 0.29 * (1 - north));
    // Allow old low passes to broaden, never raise the main saddle.
    return mix(h, min(y, h + 175 * (1 - pass)), weight * (1 - 0.78 * pass));
  };
}
