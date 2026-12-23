import { landscapeOf } from "./view/landscape.ts";
import { seededRandom } from "./random.ts";

// Seeded terrain: a tilted, domain-warped mix of ridged mountains and rolling hills,
// so rain gathers into valleys and drains toward the low (front) edge.

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(seed, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// Adjacent survey samples reuse the same lattice corners across the entire
// 1024² relief. Cache the exact direction by its full hash, including the
// zero hash, whose angle is zero. A collision only costs another sin/cos.
const directions = 4096;
const tags = new Uint32Array(directions);
const cosine = new Float64Array(directions).fill(1);
const sine = new Float64Array(directions);

function direction(ix: number, iy: number, seed: number, corners: Float64Array, offset: number) {
  const h = hash(ix, iy, seed), i = h & (directions - 1);
  if (tags[i] !== h) {
    tags[i] = h;
    const a = (h / 4294967296) * Math.PI * 2;
    cosine[i] = Math.cos(a);
    sine[i] = Math.sin(a);
  }
  corners[offset] = cosine[i];
  corners[offset + 1] = sine[i];
}

// Adjacent points in a row usually stay in the same lattice cell.
// Keep each octave's four directions in flat typed arrays to eliminate closure overhead.
class Field {
  private readonly seeds: Int32Array;
  private readonly octaves: number;
  private readonly ridged: boolean;
  private readonly g: Float64Array;
  private readonly x0: Int32Array;
  private readonly y0: Int32Array;

  constructor(seed: number, octaves: number, ridged = false) {
    this.octaves = octaves;
    this.ridged = ridged;
    this.seeds = new Int32Array(octaves);
    const step = ridged ? 211 : 101;
    for (let i = 0; i < octaves; i++) this.seeds[i] = seed + i * step;
    this.g = new Float64Array(octaves * 8);
    this.x0 = new Int32Array(octaves).fill(0x7fffffff);
    this.y0 = new Int32Array(octaves).fill(0x7fffffff);
  }

  sample(x: number, y: number): number {
    let sum = 0, amp = 0.5, freq = 1;
    const { octaves, ridged, seeds, g, x0, y0 } = this;
    for (let o = 0; o < octaves; o++) {
      const sx = x * freq, sy = y * freq;
      const ix = Math.floor(sx), iy = Math.floor(sy);
      const base = o * 8;
      if (ix !== x0[o] || iy !== y0[o]) {
        x0[o] = ix;
        y0[o] = iy;
        const s = seeds[o];
        direction(ix, iy, s, g, base);
        direction(ix + 1, iy, s, g, base + 2);
        direction(ix, iy + 1, s, g, base + 4);
        direction(ix + 1, iy + 1, s, g, base + 6);
      }
      const fx = sx - ix, fy = sy - iy;
      const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
      const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
      const a = g[base] * fx + g[base + 1] * fy;
      const b = g[base + 2] * (fx - 1) + g[base + 3] * fy;
      const c = g[base + 4] * fx + g[base + 5] * (fy - 1);
      const d = g[base + 6] * (fx - 1) + g[base + 7] * (fy - 1);
      const value = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
      if (ridged) {
        const r = 1 - Math.abs(value * 1.4);
        sum += amp * r * r;
      } else sum += amp * value;
      amp *= 0.5;
      freq *= 2;
    }
    return sum;
  }
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const MAX_HEIGHT = 56;

// Observe one synchronous world build without changing the rules API. The
// worker only sees a copy. Never leave an observer installed for a replay.
let carved: ((heights: Float32Array) => void) | undefined;
export function withTerrainSnapshot<T>(snapshot: NonNullable<typeof carved>, build: () => T): T {
  const previous = carved;
  carved = snapshot;
  try {
    return build();
  } finally {
    carved = previous;
  }
}

/** Heights in world units, row-major n×n (row = z, col = x). */
export function generateTerrain(n: number, seed: number): Float32Array {
  const h = relief(n, seed);
  erode(h, n, seed);
  return h;
}

/**
 * The unscaled landform at any point. The map covers 0 to 1 in both directions.
 * The function carries on past it, so the surrounding country can be the same land.
 */
export function landform(seed: number) {
  const basin = landscapeOf(seed) === "basin";
  const warpX = new Field(seed, 3), warpY = new Field(seed + 7, 3);
  const ridge = new Field(seed + 13, 5, true), hill = new Field(seed + 29, 5);
  return (u: number, v: number) => {
    const wx = u + 0.18 * warpX.sample(u * 2 + 5.2, v * 2 + 1.3);
    const wy = v + 0.18 * warpY.sample(u * 2 + 8.7, v * 2 + 2.8);
    const back = 1 - wy; // high at the back (row 0), low at the front
    const mountains = ridge.sample(wx * 3, wy * 3) * smoothstep(0.2, 0.9, back);
    const hills = hill.sample(wx * 5, wy * 5);
    let value = back * 0.45 + mountains * 0.5 + hills * 0.22;
    if (basin) {
      // Resistant sandstone benches above a gently tilted trunk wash.
      // Tributaries run between the outcrops into a much wider plain.
      const wash = Math.abs(wx - 0.5 - 0.115 * Math.sin(7 * wy + seed % 11));
      const shelf = smoothstep(0.09, 0.29, wash) * smoothstep(0.06, 0.52, back);
      const rock = hills + mountains * 0.25 + shelf * 0.42 + back * 0.12;
      const mesa = 0.18 * smoothstep(0.2, 0.31, rock) + 0.19 * smoothstep(0.4, 0.52, rock)
        + 0.13 * smoothstep(0.59, 0.69, rock);
      const flat = 1 - smoothstep(0.32, 0.69, back);
      value = (0.3 + 0.08 * flat) * (1 - v) + 0.105 * (1 - 0.8 * flat) * hills
        + 0.055 * mountains + mesa * smoothstep(0.13, 0.33, back) + 0.08 * wash;
    }
    return value;
  };
}

/** The same broad landforms at postcard and simulation resolution, before runoff. */
export function relief(n: number, seed: number): Float32Array {
  const basin = landscapeOf(seed) === "basin", land = landform(seed);
  const h = new Float32Array(n * n);
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < n; y++) {
    const v = y / n, row = y * n;
    for (let x = 0; x < n; x++) {
      const value = land(x / n, v);
      h[row + x] = value;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  const span = max - min;
  const offset = basin ? 2 : 0;
  for (let i = 0; i < h.length; i++) {
    const t = Math.max(0, (h[i] - min) / span); // float32 rounding can dip below min
    // Leave enough elevation above zero for an incised outlet through
    // the broad, nearly flat wash. Otherwise the bed hits the floor early.
    h[i] = Math.pow(t, 1.4) * MAX_HEIGHT + offset;
  }
  return h;
}

// Short rain paths converge as they cut into earlier paths. Sediment picked
// up on a slope settles where the slope eases, fanning out below the gullies.
// Distances are in world units, including on the denser practice grid.
function erode(h: Float32Array, n: number, seed: number) {
  const rand = seededRandom(seed * 65537 + 17);
  const scale = n / 256;
  const scale2 = scale * scale;
  const bedrock = h.slice();
  const bed078 = new Float64Array(h.length);
  for (let i = 0; i < h.length; i++) bed078[i] = bedrock[i] * 0.78;
  const radius = Math.max(1.6, 1.9 * scale);
  const kernel: [number, number][] = [];
  let weight = 0;
  for (let y = -Math.floor(radius); y <= radius; y++) {
    for (let x = -Math.floor(radius); x <= radius; x++) {
      const w = Math.max(0, 1 - Math.hypot(x, y) / radius);
      if (w) { kernel.push([y * n + x, w]); weight += w; }
    }
  }
  // The inner erosion loop visits these offsets millions of times.
  const offsets = Int32Array.from(kernel, tap => tap[0]);
  const weights = Float64Array.from(kernel, tap => tap[1]);
  const tapCount = offsets.length;
  const margin = Math.ceil(radius) + 1;
  const hiBound = n - margin;
  for (let drop = 0; drop < 21000; drop++) {
    let x = rand() * n, y = rand() * n;
    let vx = 0, vy = 0, load = 0, water = 1;
    for (let k = 0; k < 36 && x >= margin && x < hiBound && y >= margin && y < hiBound; k++) {
      const ix = Math.floor(x), iy = Math.floor(y), i = iy * n + ix;
      const u = x - ix, v = y - iy;
      const a = h[i], b = h[i + 1], c = h[i + n], d = h[i + n + 1];
      const dx = ((a - b) * (1 - v) + (c - d) * v) * scale;
      const dy = ((a - c) * (1 - u) + (b - d) * u) * scale;
      vx = 0.24 * vx + dx;
      vy = 0.24 * vy + dy;
      const speed = Math.sqrt(vx * vx + vy * vy);
      if (speed < 0.0001) break;
      vx /= speed;
      vy /= speed;
      const slope = Math.max(0, vx * dx + vy * dy);
      const capacity = Math.min(2.3, slope * 3.6) * water;
      // Resistant strata leave benches along the sides of the cut.
      const softness = 0.7 + 0.3 * Math.cos(bedrock[i] * 1.9);
      const cut = capacity > load ? (capacity - load) * 0.29 * softness : (capacity - load) * 0.36;
      const centre = Math.round(y) * n + Math.round(x);
      let moved = 0;
      // Keep exact Float64 associative order for all grid sizes (both 256² and 1024²
      // survey grids feed the authoritative PlayableWater bed via couple()).
      for (let j = 0; j < tapCount; j++) {
        const index = centre + offsets[j];
        const hi = h[index];
        const l1 = hi - bed078[index];
        const l2 = hi - bedrock[index] + 4;
        const desired = cut * weights[j] * scale2 / weight;
        const lim = l1 < l2 ? l1 : l2;
        const amount = lim < desired ? lim : desired;
        h[index] = hi - amount;
        moved += amount;
      }
      load += moved / scale2;
      x += vx * scale;
      y += vy * scale;
      water *= 0.965;
    }
  }
  // Repeated runoff deepens tributaries in proportion to contributing area.
  // Trace in reverse priority-flood order so every inlet feeds its outlet.
  const { order, next, level } = drainage(h, n);
  const area = new Float32Array(n * n).fill(1 / scale2);
  const incision = new Float32Array(n * n);
  const nMinus1 = n - 1;
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], to = next[i];
    if (to < 0) continue;
    area[to] += area[i];
    if (level[i] - h[i] > 0.05) continue;
    const slope = Math.max(0, (h[i] - h[to]) * scale);
    const power = Math.min(2.6, h[i] * 0.16, Math.log1p(area[i] / 9) * (0.28 + Math.min(1, slope)));
    if (power < 0.12) continue;
    const r = Math.min(5, 1.6 + Math.sqrt(area[i]) * 0.14) * scale;
    const r2 = r * r;
    const x = i % n, y = (i / n) | 0;
    const v0 = Math.max(0, Math.ceil(y - r));
    const v1 = Math.min(nMinus1, Math.floor(y + r));
    for (let v = v0; v <= v1; v++) {
      const dy = y - v;
      const dy2 = dy * dy;
      if (dy2 >= r2) continue;
      const dxMax = Math.floor(Math.sqrt(r2 - dy2));
      const u0 = x - dxMax > 0 ? x - dxMax : 0;
      const u1 = x + dxMax < nMinus1 ? x + dxMax : nMinus1;
      const row = v * n;
      for (let u = u0; u <= u1; u++) {
        const dx = x - u;
        const t = 1 - (dx * dx + dy2) / r2;
        if (t > 0) {
          const val = power * t * t;
          const j = row + u;
          if (val > incision[j]) incision[j] = val;
        }
      }
    }
  }
  for (let i = 0; i < h.length; i++) h[i] = Math.max(0, h[i] - incision[i]);
}

/**
 * Where water drains: for every cell, the neighbour it flows to on the way off the map, and the
 * level it flows at once hollows are filled (lakes). Priority-flood inward from the low front
 * edge only, so every river crosses the map instead of slipping off the back or sides.
 */
function drainage(h: Float32Array, n: number) {
  const level = new Float32Array(n * n);
  const next = new Int32Array(n * n).fill(-1);
  const seen = new Uint8Array(n * n);
  // Binary min-heap of cells keyed by level.
  // A cell enters the heap at most once. Move one item at a time,
  // preserving the original left-first ordering at equal levels.
  const heap = new Int32Array(n * n);
  let size = 0;
  const push = (i: number) => {
    let c = size++;
    const li = level[i];
    while (c > 0) {
      const p = (c - 1) >> 1;
      const hp = heap[p];
      if (level[hp] <= li) break;
      heap[c] = hp;
      c = p;
    }
    heap[c] = i;
  };
  const pop = () => {
    const top = heap[0], last = heap[--size];
    const lLast = level[last];
    let c = 0;
    while (2 * c + 1 < size) {
      const l = 2 * c + 1, r = l + 1;
      const m = r < size && level[heap[r]] < level[heap[l]] ? r : l;
      const hm = heap[m];
      if (level[hm] >= lLast) break;
      heap[c] = hm;
      c = m;
    }
    heap[c] = last;
    return top;
  };
  for (let i = (n - 1) * n; i < n * n; i++) { level[i] = h[i]; seen[i] = 1; push(i); }
  const order = new Int32Array(n * n);
  let k = 0;
  const nMinus1 = n - 1;
  const visit = (i: number, c: number, lc: number) => {
    if (seen[i]) return;
    seen[i] = 1;
    const hi = h[i];
    level[i] = hi > lc ? hi : lc;
    next[i] = c;
    push(i);
  };
  while (size) {
    const c = pop();
    order[k++] = c;
    const cx = c % n, cy = (c / n) | 0;
    const lc = level[c] + 1e-3;
    if (cx > 0 && cx < nMinus1 && cy > 0 && cy < nMinus1) {
      // Exact visitation order matching dy=-1..1, dx=-1..1 (skipping 0,0 which is already seen).
      visit(c - n - 1, c, lc);
      visit(c - n, c, lc);
      visit(c - n + 1, c, lc);
      visit(c - 1, c, lc);
      visit(c + 1, c, lc);
      visit(c + n - 1, c, lc);
      visit(c + n, c, lc);
      visit(c + n + 1, c, lc);
    } else {
      for (let dy = -1; dy <= 1; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= n) continue;
        const row = y * n;
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= n) continue;
          visit(row + x, c, lc);
        }
      }
    }
  }
  return { level, next, order };
}

/** Find a major confluence or incised channel, favouring the playable middle reach. */
export function valleyFocus(h: Float32Array, n: number) {
  const { next, order } = drainage(h, n);
  const area = new Uint32Array(n * n).fill(1);
  const scale = n / 256;
  const r = Math.round(6 * scale);
  let best = 0, target = Math.floor(n / 2) * (n + 1);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], x = (i % n) / scale, y = Math.floor(i / n) / scale;
    if (next[i] >= 0) area[next[i]] += area[i];
    if (x < 24 || x > 232 || y < 125 || y > 188) continue;
    const shoulder = Math.min(h[i - r], h[i + r]) - h[i];
    const weight = 1 + Math.max(0, Math.min(1.5, shoulder));
    const score = area[i] * weight / (1 + ((x - 128) / 84) ** 2 + ((y - 159) / 24) ** 2);
    if (score > best) { best = score; target = i; }
  }
  return { x: target % n, y: Math.floor(target / n) };
}

/**
 * Picks spring sites high in the mountains and carves a shallow bed along the path their water
 * drains, so rivers run in visible channels instead of spreading too thin to see. Hollows on
 * the way stay as lakes; the bed only cuts through the saddle a lake spills over.
 * Returns the spring cells and starting water: those lakes, already full.
 */
export function carveRivers(h: Float32Array, n: number, seed: number, count = 3) {
  const rand = seededRandom(seed * 7919 + 1);
  const { level, next } = drainage(h, n);
  const natural = h.slice(); // before carving: a cell is in a lake where its fill level is above this
  const springs: number[] = [];
  const BED = 1.4; // depth of the bed below the river's level, at its centre
  const path: number[] = [];
  for (let k = 0; k < count; k++) {
    // The highest of a few random spots, each spring in its own band across the map.
    let best = 0, bestH = -Infinity;
    for (let c = 0; c < 40; c++) {
      const i = Math.floor(n * (0.1 + 0.35 * rand())) * n + Math.floor(n * (0.1 + (0.8 * (k + rand())) / count));
      if (h[i] > bestH) { bestH = h[i]; best = i; }
    }
    springs.push(best);
    for (let i = best; i >= 0; i = next[i]) path.push(i);
  }
  // Carve after tracing, so one river's bed doesn't reroute the next.
  const steps = new Map<number, number>(); // cell → distance from its spring, for width
  for (let k = 0, s = 0; k < path.length; k++, s++) {
    if (springs.includes(path[k])) s = 0;
    steps.set(path[k], Math.max(steps.get(path[k]) ?? 0, s));
  }
  // Continue the bed parabola above the waterline until it meets the
  // hillside. Stopping exactly at r left vertical, grid-shaped cliffs
  // wherever the channel crossed a saddle.
  const banks = new Float32Array(h.length);
  for (const [i, s] of steps) {
    const x = i % n, y = (i / n) | 0;
    const r = (1.5 + Math.min(2.5, s / (60 * n / 256))) * (n / 256); // widens downstream; world units → cells
    const reach = r + 6 * n / 256;
    for (let yy = Math.max(0, Math.floor(y - reach)); yy <= Math.min(n - 1, Math.ceil(y + reach)); yy++) {
      for (let xx = Math.max(0, Math.floor(x - reach)); xx <= Math.min(n - 1, Math.ceil(x + reach)); xx++) {
        const j = yy * n + xx;
        const d2 = ((xx - x) ** 2 + (yy - y) ** 2) / (r * r);
        const bed = Math.max(0, level[i] + BED * (d2 - 1));
        if (bed >= h[j]) continue;
        h[j] = bed;
        banks[j] = Math.min(1, Math.max(0, (d2 - 0.25) * 2));
      }
    }
  }
  // Round the joins between overlapping cuts, leaving the thalweg and
  // uncut floodplain alone. Read a snapshot so the result has no scan bias.
  for (let pass = 0; pass < 2; pass++) {
    const src = h.slice();
    for (let i = n; i < h.length - n; i++) {
      if (!banks[i] || i % n === 0 || i % n === n - 1) continue;
      const mean = (src[i - n] + src[i + n] + src[i - 1] + src[i + 1]) / 4;
      h[i] = Math.min(natural[i], src[i] + 0.64 * banks[i] * (mean - src[i]));
    }
  }
  // Fill each lake a river passes through, so rivers run from the first frame.
  const water = new Float32Array(n * n);
  for (const i of steps.keys()) {
    const surface = level[i];
    if (surface - natural[i] < 0.05 || water[i] > 0) continue;
    const stack = [i];
    water[i] = surface - h[i];
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % n, cy = (c / n) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx, y = cy + dy, j = y * n + x;
          if (x < 0 || y < 0 || x >= n || y >= n || water[j] > 0) continue;
          if (natural[j] >= surface || level[j] < surface - 0.5) continue; // not in this lake
          water[j] = surface - h[j];
          stack.push(j);
        }
      }
    }
  }
  carved?.(h.slice());
  return { springs, water };
}

/** A rectangle of cells, used to send only the part of the map that changed. */
export interface Rect {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

function rectAround(n: number, cx: number, cy: number, r: number): Rect {
  const x0 = Math.max(0, Math.floor(cx - r)), y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(n - 1, Math.ceil(cx + r)), y1 = Math.min(n - 1, Math.ceil(cy + r));
  return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Raises (amount > 0) or lowers the ground in a disc with a soft edge. */
export function brush(h: Float32Array, n: number, cx: number, cy: number, radius: number, amount: number): Rect {
  const rect = rectAround(n, cx, cy, radius);
  const top = MAX_HEIGHT * 1.2;
  for (let y = rect.y0; y < rect.y0 + rect.h; y++) {
    for (let x = rect.x0; x < rect.x0 + rect.w; x++) {
      const d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (radius * radius);
      if (d2 >= 1) continue;
      const i = y * n + x;
      h[i] = Math.min(top, Math.max(0, h[i] + amount * (1 - d2) ** 2));
    }
  }
  return rect;
}

/** Levels a disc to its mean height, blending back to the natural ground by the outer radius. */
export function flatten(h: Float32Array, n: number, cx: number, cy: number, inner: number, outer: number): Rect {
  const rect = rectAround(n, cx, cy, outer);
  let sum = 0, count = 0;
  for (let y = rect.y0; y < rect.y0 + rect.h; y++)
    for (let x = rect.x0; x < rect.x0 + rect.w; x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= inner * inner) { sum += h[y * n + x]; count++; }
  const level = sum / count;
  for (let y = rect.y0; y < rect.y0 + rect.h; y++) {
    for (let x = rect.x0; x < rect.x0 + rect.w; x++) {
      const t = Math.min(1, Math.max(0, (Math.hypot(x - cx, y - cy) - inner) / (outer - inner)));
      const keep = t * t * (3 - 2 * t);
      const i = y * n + x;
      h[i] = level + (h[i] - level) * keep;
    }
  }
  return rect;
}
