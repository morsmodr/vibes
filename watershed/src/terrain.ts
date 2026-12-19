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
