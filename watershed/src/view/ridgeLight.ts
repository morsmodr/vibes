import { seededRandom } from "../random.ts";
import type { Rect } from "../terrain.ts";

export interface RidgeLightData {
  light: Uint8Array<ArrayBuffer>;
  lo: Float32Array<ArrayBuffer>;
  hi: Float32Array<ArrayBuffer>;
}

/** Exact sun bearing & pitch matching src/view/light.ts (zero DOM/location dependency). */
export function sunAngleFor(key: number, basin: boolean): { bearing: number; pitch: number } {
  const random = seededRandom(key ^ 0x82af99);
  random(); // cloudDrift
  random(); // balance
  const bearing = -0.166 + 0.25 * random();
  return { bearing, pitch: basin ? 0.57 : 0.67 };
}

/**
 * Pure zero-Three two-elevation sun sweep for terrain penumbra shadows.
 * Runs off-thread in sim.worker for initial full-grid build (0 ms main thread)
 * and incrementally in land.ts for brush/farm edits.
 */
export function sweepRidgeLight(
  n: number,
  cell: number,
  heights: Float32Array,
  bearing: number,
  pitch: number,
  light: Uint8Array,
  lo: Float32Array,
  hi: Float32Array,
  { x0, y0, w, h }: Rect,
): number {
  const stride = 4;
  const reach = Math.abs(bearing);
  const step = bearing < 0 ? -1 : 1;
  const fall = pitch * cell, spread = 0.06 * cell;
  let y = y0;
  if (y === 0) {
    lo.set(heights.subarray(0, n));
    hi.set(heights.subarray(0, n));
    y++;
  }
  for (; y < n; y++) {
    let changed = false;
    const first = step > 0 ? Math.max(0, x0 - (y - y0)) : x0;
    const end = step < 0 ? Math.min(n, x0 + w + y - y0) : x0 + w;
    for (let x = first; x < end; x++) {
      const i = y * n + x, prev = i - n;
      const side = x + step < 0 || x + step >= n ? prev : prev + step;
      const bottom = lo[prev] + reach * (lo[side] - lo[prev]) - fall - spread;
      const top = hi[prev] + reach * (hi[side] - hi[prev]) - fall + spread;
      const oldLo = lo[i], oldHi = hi[i];
      lo[i] = Math.max(heights[i], bottom);
      hi[i] = Math.max(heights[i], top);
      if (lo[i] !== oldLo || hi[i] !== oldHi) changed = true;
      const width = top - bottom;
      const weight = Math.min(1, Math.max(0, (width / cell - 0.36) * 0.96));
      const sun = Math.min(1, Math.max(0, (heights[i] - bottom) / width));
      light[i * stride] = weight * 255;
      light[i * stride + 1] = weight * sun * 255;
    }
    if (!changed && y >= y0 + h) break;
  }
  return Math.min(n, y + 1);
}

export function computeRidgeLight(
  n: number,
  cell: number,
  heights: Float32Array,
  bearing: number,
  pitch: number,
): RidgeLightData {
  const light = new Uint8Array(n * n * 4);
  const lo = new Float32Array(n * n);
  const hi = new Float32Array(n * n);
  sweepRidgeLight(n, cell, heights, bearing, pitch, light, lo, hi, { x0: 0, y0: 0, w: n, h: n });
  return { light, lo, hi };
}
