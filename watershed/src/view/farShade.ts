// Where the mountains outside keep the sun off the land. The sun never moves,
// so the worker works this out once and the ground cache keeps it. The live
// shadow map ends some 25 units past the border.
import { smoothstep } from "three/src/math/MathUtils.js";

/** One pass away from the sun, a row at a time. Edges soften with distance, as in ridgeLight.ts. */
function sweep(h: Float32Array, n: number, bearing: number, pitch: number, casts: (i: number) => boolean) {
  const lit = new Float32Array(h.length).fill(1), low = new Float32Array(h.length).fill(-1e4), high = low.slice();
  const lean = Math.abs(bearing), step = bearing < 0 ? -1 : 1, spread = 0.06;
  for (let i = 0; i < h.length; i++) {
    const x = i % n, back = i - n;
    if (back >= 0) {
      const side = x + step < 0 || x + step >= n ? back : back + step;
      const bottom = low[back] + lean * (low[side] - low[back]) - pitch - spread, top = high[back] + lean * (high[side] - high[back]) - pitch + spread;
      if (h[i] < top) lit[i] = Math.max(0, (h[i] - bottom) / (top - bottom));
      low[i] = bottom;
      high[i] = top;
    }
    if (casts(i)) { low[i] = Math.max(low[i], h[i]); high[i] = Math.max(high[i], h[i]); }
  }
  return lit;
}

/** Sunlight over a square grid of land around the valley, zero to one. `out`
 *  is a sample's distance past the border, below zero inside. The mountains
 *  outside never shade the valley itself, so their shadows ease in from it. */
export function farShade(h: Float32Array, n: number, out: (i: number) => number, bearing: number, pitch: number) {
  const valley = sweep(h, n, bearing, pitch, (i) => out(i) <= 0), hills = sweep(h, n, bearing, pitch, (i) => out(i) > 0);
  for (let i = 0; i < h.length; i++) valley[i] = Math.min(valley[i], 1 - (1 - hills[i]) * smoothstep(out(i), 4, 60));
  return valley;
}
