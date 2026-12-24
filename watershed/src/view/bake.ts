import { clamp, lerp, smoothstep } from "three/src/math/MathUtils.js";
import { seededRandom } from "../random.ts";

// A seamless bank of cloud, built once. Each octave wraps across both edges.
function cloudMap() {
  const size = 256;
  const sum = new Float32Array(size * size);
  // Keep the short wavelengths separately. Ground and water can reuse
  // the same sample without inheriting the four large cloud shapes.
  const fine = new Float32Array(size * size);
  let seed = 31;
  const ease = (v: number) => v * v * (3 - 2 * v);
  for (let period = 4, weight = 0.46; period <= 128; period *= 2, weight *= 0.56) {
    const grid = Float32Array.from({ length: period ** 2 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    });
    const at = (x: number, y: number) => grid[(y % period) * period + x % period];
    for (let i = 0; i < sum.length; i++) {
      const u = (i % size) * period / size, v = Math.floor(i / size) * period / size;
      const x = Math.floor(u), y = Math.floor(v), f = ease(u - x);
      const octave = weight * lerp(lerp(at(x, y), at(x + 1, y), f),
        lerp(at(x, y + 1), at(x + 1, y + 1), f), ease(v - y));
      sum[i] += octave;
      if (period >= 16) fine[i] += octave - weight * 0.5;
    }
  }
  // Pack the periodic gradients alongside the height. The river samples
  // these at a much shorter wavelength to perturb both reflection axes.
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < sum.length; i++) {
    const x = i % size;
    const dx = sum[x ? i - 1 : i + size - 1] - sum[x < size - 1 ? i + 1 : i - size + 1];
    const dy = sum[(i + sum.length - size) % sum.length] - sum[(i + size) % sum.length];
    data[4 * i] = sum[i] * 255;
    data[4 * i + 1] = clamp(128 + 3100 * dx, 0, 255);
    data[4 * i + 2] = clamp(128 + 3100 * dy, 0, 255);
    data[4 * i + 3] = clamp(128 + fine[i] * 800, 0, 255);
  }
  return data;
}

// A seamless tile of fractured stone. Bake the two slopes, height and
// mineral variation once so a cliff and its gravel can share one sampler.
function fractureMap() {
  const size = 256, count = 16;
  let seed = 41;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const cells = Float32Array.from({ length: count * count * 3 }, random);
  // Break up the straight edges with weathering at several scales.
  // Bake it once, including the fine grit on the exposed faces.
  const erosion = new Float32Array(size * size);
  for (let span = 32, gain = 0.47; span >= 1; span /= 2, gain *= 0.77) {
    const width = size / span, mask = width - 1;
    const grid = Float32Array.from({ length: width * width }, () => random() - 0.5);
    for (let i = 0; i < erosion.length; i++) {
      const x = (i % size) / span, y = Math.floor(i / size) / span;
      const a = Math.floor(x), b = Math.floor(y), next = (a + 1) & mask;
      const row = b * width, below = ((b + 1) & mask) * width;
      const u = x - a, v = y - b;
      erosion[i] += gain * ((grid[row + a] * (1 - u) + grid[row + next] * u) * (1 - v)
        + (grid[below + a] * (1 - u) + grid[below + next] * u) * v);
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const u = (i % size) * count / size + erosion[i] * 0.71;
    const v = Math.floor(i / size) * count / size + erosion[(i + size * 81) % erosion.length] * 0.73;
    let near = Infinity, second = Infinity, tone = 0;
    for (let y = Math.floor(v) - 1; y <= Math.floor(v) + 1; y++) {
      for (let x = Math.floor(u) - 1; x <= Math.floor(u) + 1; x++) {
        const j = 3 * (((y + count) % count) * count + (x + count) % count);
        const dx = x + 0.1 + cells[j] * 0.8 - u, dy = y + 0.1 + cells[j + 1] * 0.8 - v;
        const d = dx * dx + dy * dy;
        if (d < near) {
          second = near;
          near = d;
          tone = cells[j + 2];
        } else second = Math.min(second, d);
      }
    }
    const edge = Math.sqrt(second) - Math.sqrt(near);
    const cut = (1 - Math.min(1, edge * 5)) * smoothstep(tone, 0.39, 0.86);
    data[4 * i + 2] = clamp(132 + erosion[i] * 151 + tone * 37 - 68 * cut + random() * 28, 0, 255);
    data[4 * i + 3] = clamp(45 + tone * 165 + erosion[i] * 139, 0, 255);
  }
  const height = (x: number, y: number) => data[4 * ((y & (size - 1)) * size + (x & (size - 1))) + 2];
  const pack = (s: number) => clamp(128 + s, 0, 255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      data[i] = pack(height(x - 1, y) - height(x + 1, y));
      data[i + 1] = pack(height(x, y - 1) - height(x, y + 1));
    }
  }
  return data;
}

function cedarMap() {
  const n = 256, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i * 2 * Math.PI / n, v = j * 2 * Math.PI / n;
    const fibre = v * 8 + .67 * Math.sin(u + v * 2) + .36 * Math.sin(2 * u - v) + .14 * Math.cos(5 * u + 4 * v);
    const knot = Math.exp(4 * (Math.cos(u - v) - 1) + 9 * (Math.cos(v - .4) - 1));
    const grain = 221 + 12 * Math.cos(fibre) + 8 * Math.sin(fibre * 3 + u) + 6 * Math.cos(53 * v + 5 * u) - 26 * knot;
    const o = 4 * (j * n + i);
    data[o] = grain;
    data[o + 1] = grain - 5;
    data[o + 2] = grain - 13;
    data[o + 3] = 255;
  }
  return data;
}

function houseMap() {
  const n = 128, bytes = new Uint8ClampedArray(n * n * 4);
  const random = seededRandom(7391);
  const boards = Array.from({ length: 16 }, () => random() * 32 - 16);
  const shakes = Array.from({ length: 16 * 8 }, () => random() * 56 - 28);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    const row = y >> 4, joint = (x + (row % 2) * 8) % n;
    const grit = (random() - .5) * 25;
    const seam = y % 16 < 2 ? -52 : y % 16 === 2 ? 24 : 4;
    bytes[i] = 128 + grit + seam + shakes[row * 8 + (joint >> 4)] - (joint % 16 === 0 ? 32 : 0);
    bytes[i + 1] = 128 + boards[y >> 3] + grit * .4 + 9 * Math.sin(y * 3 + Math.sin(x * Math.PI / 32))
      + (y % 8 === 0 ? -54 : 8);
    bytes[i + 2] = 128 + grit + seam * .6 + 42 * Math.sin(x * Math.PI / 8) + 13 * Math.cos(x * Math.PI / 4);
    bytes[i + 3] = 128 + grit + 8 * Math.sin(y * Math.PI / 16) * Math.sin(x * Math.PI / 32);
  }
  return new Uint8Array(bytes.buffer);
}

export function bake() {
  return { cloud: cloudMap(), rock: fractureMap(), cedar: cedarMap(), house: houseMap() };
}
