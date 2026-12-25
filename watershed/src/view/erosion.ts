// Running water on the land outside. The ranges are drawn from broad folds, so
// close to they looked like cloth. Route rain over them on a grid, let every
// stream cut in proportion to the ground it drains, and let steep slopes shed.
// Pure arrays, for a worker.

/** Fixed cells keep their height and take the water. */
export interface ErodeOptions {
  /** World units between samples. */
  step: number;
  rounds: number;
  /** How hard a stream cuts at a height. */
  cut: (i: number, height: number) => number;
  /** Steepest slope the ground holds at a height. */
  hold: (i: number, height: number) => number;
  /** Pull back toward the original land each round, zero to one. */
  keep: number;
}

const bins = 1 << 14;

// The ground a cell drains, to the power 0.45, looked up by the top bits of the number.
const bits = new DataView(new ArrayBuffer(4)), shift = 14, lowest = 0x3f800000 >>> shift;
const power45 = Float32Array.from({ length: ((0x4c000000 >>> shift) - lowest) }, (_, k) => {
  bits.setUint32(0, ((k + lowest) << shift) | (1 << (shift - 1)));
  return Math.pow(bits.getFloat32(0), 0.45);
});

/** A flood inward from the fixed cells: the order water reaches them, and where each drains. */
export function route(h: Float32Array, n: number, fixed: Uint8Array, level: Float32Array, order: Int32Array, next: Int32Array) {
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < h.length; i++) { if (h[i] < low) low = h[i]; if (h[i] > high) high = h[i]; }
  const scale = (bins - 2) / Math.max(1, high - low + 2);
  const first = new Int32Array(bins).fill(-1), link = new Int32Array(h.length);
  const seen = new Uint8Array(h.length);
  let at = bins;
  const put = (i: number) => {
    const b = Math.min(bins - 1, Math.max(0, Math.floor((level[i] - low) * scale)));
    link[i] = first[b];
    first[b] = i;
    if (b < at) at = b;
  };
  for (let i = 0; i < h.length; i++) if (fixed[i]) { level[i] = h[i]; seen[i] = 1; next[i] = -1; put(i); }
  let count = 0;
  while (at < bins) {
    const i = first[at];
    if (i < 0) { at++; continue; }
    first[at] = link[i];
    order[count++] = i;
    const x = i % n, y = (i - x) / n;
    for (let v = y > 0 ? -1 : 0; v <= (y < n - 1 ? 1 : 0); v++)
      for (let u = x > 0 ? -1 : 0; u <= (x < n - 1 ? 1 : 0); u++) {
        const j = i + v * n + u;
        if (seen[j]) continue;
        seen[j] = 1;
        level[j] = Math.max(h[j], level[i] + 1e-4);
        next[j] = i;
        put(j);
      }
  }
  return count;
}

export function erode(h: Float32Array, n: number, fixed: Uint8Array, { step, rounds, cut, hold, keep }: ErodeOptions) {
  const original = h.slice(), size = h.length;
  const level = new Float32Array(size), area = new Float32Array(size);
  const order = new Int32Array(size), next = new Int32Array(size);
  const near = Int32Array.of(-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1);
  const nearness = [Math.SQRT1_2, 1, Math.SQRT1_2, 1, 1, Math.SQRT1_2, 1, Math.SQRT1_2];
  const words = new Uint32Array(area.buffer);
  let count = 0;
  for (let round = 0; round < rounds; round++) {
    // The land changes little in one round, so each routing serves two.
    if (round % 2) { cutDown(); continue; }
    count = route(h, n, fixed, level, order, next);
    area.fill(step * step);
    // Down the steepest way, unless the cell lies in a hollow.
    for (let k = 0; k < count; k++) {
      const i = order[k], x = i % n;
      if (fixed[i] || x === 0 || x === n - 1 || i < n || i >= size - n) continue;
      // Eight ways are too few: water would run in ruled lines. Sway the choice
      // a little, differently each round, and the streams wander.
      let roll = Math.imul(i + Math.imul(round, 0x3d4d51cb), 0x9e3779b1);
      roll = Math.imul(roll ^ (roll >>> 15), 0x85ebca6b);
      roll ^= roll >>> 13;
      const here = level[i];
      let best = 0, to = next[i];
      for (let e = 0; e < 8; e++) {
        const fall = (here - level[i + near[e]]) * (((roll >>> (4 * e)) & 15) + 7) * nearness[e];
        if (fall > best) { best = fall; to = i + near[e]; }
      }
      next[i] = to;
    }
    for (let k = count - 1; k >= 0; k--) if (next[order[k]] >= 0) area[next[order[k]]] += area[order[k]];
    cutDown();
  }
  function cutDown() {
    for (let k = 0; k < count; k++) {
      const i = order[k], j = next[i];
      if (j < 0) continue;
      let height = h[i] + (original[i] - h[i]) * keep;
      const o = Math.abs(i - j), x = o === 1 || o === n ? step : Math.SQRT2 * step;
      const down = h[j];
      if (height > down) {
        const power = cut(i, height) * power45[(words[i] >>> shift) - lowest] / x;
        height = (height + power * down) / (1 + power);
        height = Math.min(height, down + hold(i, height) * x);
      }
      h[i] = height;
    }
  }
}
