// Dry relief study. Align cuts to the gradient of the existing landform.
// A patch carries its own phase and spacing. Blending nearby patches
// keeps a gully running across the slope without a global stripe pattern.
import { MathUtils } from "three/webgpu";
const { smoothstep: s, lerp } = MathUtils;

function random(i: number, j: number, salt: number) {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ salt;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function groove(x: number, z: number, u: number, v: number, size: number, seed: number) {
  x /= size;
  z /= size;
  const fx = Math.floor(x), fz = Math.floor(z);
  let sum = 0, weights = 0;
  for (let j = fz - 1; j <= fz + 1; j++) {
    for (let i = fx - 1; i <= fx + 1; i++) {
      const dx = x - i - 0.2 - 0.6 * random(i, j, seed);
      const dz = z - j - 0.2 - 0.6 * random(i, j, seed + 51);
      const w = 1.44 - dx * dx - dz * dz;
      if (w <= 0) continue;
      const cross = u * dz - v * dx;
      const along = u * dx + v * dz;
      const tilt = 0.47 * (random(i, j, seed + 714) - 0.5);
      const angle = (cross + along * tilt) * (8 + 4 * random(i, j, seed + 94));
      const w3 = w * w * w;
      sum += w3 * Math.sin(angle + random(i, j, seed + 67) * 6.283);
      weights += w3;
    }
  }
  return sum / weights;
}

// Intersect two families of joint planes. Overlapping broad and narrow
// fractures meet at a common floor instead of digging a pit at a crossing.
function joint(t: number, salt: number) {
  const j = Math.floor(t);
  let value = 0;
  for (let i = j - 1; i <= j + 1; i++) {
    const width = 0.15 + 0.21 * random(i, 5, salt);
    const distance = Math.abs(t - i - 0.12 - 0.76 * random(i, 9, salt));
    value = Math.max(value, (1 - s(distance, 0.012, width)) * (0.46 + 0.54 * random(i, 21, salt)));
  }
  return value;
}

export function incision(
  basin: boolean, seed: number, x: number, z: number, height: number, bank: number,
  grade: number, u: number, v: number, orphan: number, short: number, body: number,
) {
  const exposed = s(grade, 0.19, 0.94) * (1 - 0.87 * orphan) * (1 - s(short - body, 1.65, 3.8));
  if (!exposed) return 0;
  const main = groove(x, z, u, v, 8.4, seed);
  // Bring secondary cuts toward the main channel as it widens. Give
  // the next catchment a different angle and a different amount of wear.
  const catchment = groove(x, z, u, v, 19, seed + 421);
  const turn = 0.32 * catchment;
  const branches = groove(x + 0.47 * v * main, z - 0.47 * u * main, u + turn * v, v - turn * u, 3.8, seed + 203);
  const channel = s(main + 0.28 * branches, -0.32, 0.91);
  const notch = s(branches + 0.24 * main, -0.25, 0.99);
  const strike = x * 0.89 + z * 0.456;
  const cross = z * 0.89 - x * 0.456;
  const bend = Math.sin(cross * 0.15 + seed % 91);
  const dip = basin ? 0.042 : 0.21;
  const a = joint((strike + 1.27 * bend + 0.24 * branches + height * dip) / 4.8, seed + 119);
  const b = joint((cross + 0.22 * strike - 0.71 * main - 0.42 * height * dip) / 6.9, seed + 17);
  const crack = Math.max(a, b * 0.94);
  const scour = (1.23 * channel + 0.42 * notch) * (0.99 + 0.32 * catchment);
  const hollow = s(body - short, -0.72, 1.15);
  const gully = s(catchment + 0.42 * main, 0, 0.97) * (0.44 + 0.56 * hollow);
  if (!basin) {
    const outcrop = s(grade, 0.42, 1.41) * s(short - body + main, -1.65, 0.45);
    return exposed * (scour * (1.06 - 0.24 * outcrop) + 1.31 * crack * outcrop + 1.38 * gully);
  }
  // A more resistant cap retreats when its support is split. Vary the
  // thickness of the dipping beds and weather each bench from below.
  const h = height + 0.051 * x - 0.024 * z - 1.25 * bank;
  const phase = h * 0.19 + 0.095 * Math.sin(h * 0.61) + 0.061 * main;
  const layer = phase - Math.floor(phase);
  const recess = s(layer, 0.04, 0.72) * (1 - s(layer, 0.72, 0.98));
  return exposed * (0.56 * scour + 1.87 * crack + 1.64 * recess * lerp(1, 0.19, crack) + 0.91 * gully);
}

// Each vertex must retain a route up to an existing crest and down to
// an existing hollow. Protect the greatest rise and fall on adjacent edges. Both
// constraints can be solved in one pass from low to high, since only the
// upper endpoint ever has to give up some of its proposed incision.
export function supportedCuts(y: Float32Array, index: ArrayLike<number>, cut: Float32Array) {
  const up = new Uint32Array(y.length);
  for (let i = 0; i < y.length; i++) up[i] = i;
  const down = up.slice();
  const total = new Float32Array(y.length);
  const count = new Uint8Array(y.length);
  function edge(i: number, j: number) {
    total[i] += cut[j];
    total[j] += cut[i];
    count[i]++;
    count[j]++;
    if (y[i] < y[j]) [i, j] = [j, i];
    if (y[i] > y[up[j]]) up[j] = i;
    if (y[j] < y[down[i]]) down[i] = j;
  }
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k], b = index[k + 1], c = index[k + 2];
    edge(a, b);
    edge(b, c);
    edge(c, a);
  }
  // Feather sub-edge features before enforcing the routes. Never bleed
  // a cut into a protected vertex or the original waterline.
  const floor = y.slice();
  for (let i = 0; i < y.length; i++) {
    if (cut[i] && count[i]) {
      // Saturate where several joints meet, so they cannot cut a deep shaft.
      const depth = lerp(cut[i], total[i] / count[i], 0.62);
      floor[i] -= 3 * Math.tanh(depth / 3);
    }
  }
  const order = heightOrder(y);
  function limit(low: number, high: number) {
    if (low === high) return;
    // Keep a strict rise even when an almost level edge would round flat
    // in the Float32 position attribute. Never exceed the original ground.
    const rise = Math.max(0.28 * (y[high] - y[low]), Math.max(1, Math.abs(floor[low])) * 2 ** -23);
    floor[high] = Math.min(y[high], Math.max(floor[high], floor[low] + rise));
  }
  for (const i of order) {
    limit(down[i], i);
    limit(i, up[i]);
  }
  return floor;
}

// Sort the survey's finite Float32 heights in two stable 16-bit passes.
// Negative floats have reversed magnitude order. Equal heights never
// constrain one another, so the order of the two signed zeros is immaterial.
function heightOrder(y: Float32Array) {
  const bits = new Uint32Array(y.buffer, y.byteOffset, y.length);
  const count = new Uint32Array(65536);
  let order = new Uint32Array(y.length), scratch = new Uint32Array(y.length);
  for (let i = 0; i < y.length; i++) order[i] = i;
  for (const shift of [0, 16]) {
    count.fill(0);
    for (let i = 0; i < y.length; i++) count[digit(bits[i], shift)]++;
    let at = 0;
    for (let k = 0; k < count.length; k++) {
      const total = count[k];
      count[k] = at;
      at += total;
    }
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      scratch[count[digit(bits[i], shift)]++] = i;
    }
    [order, scratch] = [scratch, order];
  }
  return order;
}

function digit(bits: number, shift: number) {
  const key = bits ^ (bits >>> 31 ? 0xffffffff : 0x80000000);
  return (key >>> shift) & 0xffff;
}
