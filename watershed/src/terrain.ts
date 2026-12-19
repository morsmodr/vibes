import { seededRandom } from "./random.ts";

// Seeded terrain: a tilted, domain-warped mix of ridged mountains and rolling hills,
// so rain gathers into valleys and drains toward the low (front) edge.

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(seed, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function grad(ix: number, iy: number, seed: number, fx: number, fy: number): number {
  const a = (hash(ix, iy, seed) / 4294967296) * Math.PI * 2;
  return Math.cos(a) * fx + Math.sin(a) * fy;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise in roughly [-0.7, 0.7]. */
function noise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fade(fx), v = fade(fy);
  const a = grad(ix, iy, seed, fx, fy);
  const b = grad(ix + 1, iy, seed, fx - 1, fy);
  const c = grad(ix, iy + 1, seed, fx, fy - 1);
  const d = grad(ix + 1, iy + 1, seed, fx - 1, fy - 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0, amp = 0.5, freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq, y * freq, seed + o * 101);
    amp *= 0.5;
    freq *= 2;
  }
  return sum;
}

function ridged(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0, amp = 0.5, freq = 1;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(noise(x * freq, y * freq, seed + o * 211) * 1.4);
    sum += amp * r * r;
    amp *= 0.5;
    freq *= 2;
  }
  return sum;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const MAX_HEIGHT = 56;

/** Heights in world units, row-major n×n (row = z, col = x). */
export function generateTerrain(n: number, seed: number): Float32Array {
  const h = new Float32Array(n * n);
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n;
      const wx = u + 0.18 * fbm(u * 2 + 5.2, v * 2 + 1.3, seed, 3);
      const wy = v + 0.18 * fbm(u * 2 + 8.7, v * 2 + 2.8, seed + 7, 3);
      const back = 1 - wy; // high at the back (row 0), low at the front
      const mountains = ridged(wx * 3, wy * 3, seed + 13, 5) * smoothstep(0.2, 0.9, back);
      const hills = fbm(wx * 5, wy * 5, seed + 29, 5);
      const value = back * 0.45 + mountains * 0.5 + hills * 0.22;
      h[y * n + x] = value;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  for (let i = 0; i < h.length; i++) {
    const t = Math.max(0, (h[i] - min) / (max - min)); // float32 rounding can dip below min
    h[i] = Math.pow(t, 1.4) * MAX_HEIGHT;
  }
  return h;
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
  const heap: number[] = [];
  const push = (i: number) => {
    heap.push(i);
    for (let c = heap.length - 1; c > 0; ) {
      const p = (c - 1) >> 1;
      if (level[heap[p]] <= level[heap[c]]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ; ) {
        const l = 2 * c + 1, r = l + 1;
        let m = c;
        if (l < heap.length && level[heap[l]] < level[heap[m]]) m = l;
        if (r < heap.length && level[heap[r]] < level[heap[m]]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  for (let i = (n - 1) * n; i < n * n; i++) { level[i] = h[i]; seen[i] = 1; push(i); }
  while (heap.length) {
    const c = pop();
    const cx = c % n, cy = (c / n) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const i = y * n + x;
        if (seen[i]) continue;
        seen[i] = 1;
        level[i] = Math.max(h[i], level[c] + 1e-3);
        next[i] = c;
        push(i);
      }
    }
  }
  return { level, next };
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
  for (const [i, s] of steps) {
    const x = i % n, y = (i / n) | 0;
    const r = (1.5 + Math.min(2.5, s / (60 * n / 256))) * (n / 256); // widens downstream; world units → cells
    for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(n - 1, Math.ceil(y + r)); yy++) {
      for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(n - 1, Math.ceil(x + r)); xx++) {
        const d = Math.hypot(xx - x, yy - y) / r;
        if (d < 1) h[yy * n + xx] = Math.max(0, Math.min(h[yy * n + xx], level[i] - BED * (1 - d * d)));
      }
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
