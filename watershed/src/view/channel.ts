import type { WaterSim } from "../sim.ts";

// Keep a thin through-flow visible at the renderer's shoreline threshold.
// Never bridge a dry face, lake shore or stationary film. The caller lowers
// the reference bed by exactly the same amount to preserve surface level.
export function displayDepth(sim: WaterSim, i: number) {
  const { n, depth } = sim,
    d = depth[i];
  if (d <= 0.012 || d > 0.18) return d;
  const x = i % n,
    z = Math.floor(i / n);
  if (x < 1 || x >= n - 1 || z < 1 || z >= n - 1) return d;
  let incoming = 0,
    outgoing = 0;
  for (let side = 0; side < 4; side++) {
    const j = i + (side === 0 ? -1 : side === 1 ? 1 : side === 2 ? -n : n);
    if (depth[j] <= 0.012) continue;
    const flux = sim.inflow(x, z, side as 0 | 1 | 2 | 3);
    incoming = Math.max(incoming, flux);
    outgoing = Math.max(outgoing, -flux);
  }
  // Fade the optical thickness of a shallow moving sheet into the pool
  // response. Returning the bare threshold still left a nearly invisible
  // stripe through the gravel in Alpine 5.
  const flow = Math.min(incoming, outgoing);
  if (flow <= 0.15) return d;
  const film = 0.064 + 0.116 * Math.min(1, (flow - 0.15) / 0.28);
  return Math.max(d, film);
}

export function channels(sim: WaterSim) {
  const { n, depth, terrain } = sim,
    half = (n - 1) / 2;
  const runs: { side: number; mid: number; level: number; halfWidth: number; discharge: number }[] = [];
  for (const side of [0, 1, 2, 3] as const) {
    const cell = (j: number) => (side < 2 ? side * (n - 1) + n * j : j + (side - 2) * (n - 1) * n);
    let j = 0;
    while (j < n) {
      if (depth[cell(j)] <= 0.06) {
        j++;
        continue;
      }
      const start = j;
      let discharge = 0,
        center = 0,
        stage = 0;
      while (j < n && depth[cell(j)] > 0.06) {
        const i = cell(j),
          q = Math.max(0, -sim.inflow(i % n, Math.floor(i / n), side));
        center += q * (j - half);
        stage += q * (depth[i] + terrain[i]);
        discharge += q;
        j++;
      }
      if (discharge < 0.3) continue;
      const mid = center / discharge,
        halfWidth = (j - start) * 0.5,
        level = stage / discharge;
      // Two threads of the same outfall may straddle a dry bar. Merge
      // them beyond the boundary only if their water levels also agree.
      const prev = runs.at(-1);
      if (
        prev &&
        prev.side === side &&
        mid - prev.mid < prev.halfWidth + halfWidth + 6 &&
        Math.abs(level - prev.level) < 1.7
      ) {
        const q = prev.discharge + discharge;
        prev.halfWidth = (mid - prev.mid + halfWidth + prev.halfWidth) / 2;
        prev.mid = (prev.mid * prev.discharge + center) / q;
        prev.level = (prev.level * prev.discharge + stage) / q;
        prev.discharge = q;
      } else runs.push({ side, mid, level, halfWidth, discharge });
    }
  }
  return runs.map((run) => ({
    ...run,
    width: Math.min(10, 3 + 0.59 * Math.sqrt(run.discharge)),
    phase: run.mid * 0.75 + run.side,
  }));
}
