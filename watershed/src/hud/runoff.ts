// Worker only. Follow actual net pipe flow at one instant, not terrain slope.
import { WaterSim } from "../sim.ts";
import type { YearRun } from "../year.ts";

export type Cell = { x: number; y: number };
export type Trace = { path: Cell[]; at: number };
export type Traces = Record<number, Trace>;

const sides = [0, 1, 2, 3] as const;
const dx = [-1, 1, 0, 0], dy = [0, 0, -1, 1];

// Each of the twelve edges of the 3×3 footprint has one inward-facing pipe.
function incoming(sim: WaterSim, h: Cell) {
  let best = 0, x = 0, y = 0, from = 0;
  for (const side of sides) for (let k = -1; k <= 1; k++) {
    const i = h.x + dx[side] + k * dy[side], j = h.y + dy[side] + k * dx[side];
    const rate = sim.inflow(i, j, side);
    if (rate > best) { best = rate; x = i; y = j; from = side; }
  }
  return { best, x, y, from };
}

function upstream(sim: WaterSim, home: Cell, edge: ReturnType<typeof incoming>) {
  const path: Cell[] = [{ x: edge.x, y: edge.y }];
  let x = edge.x + dx[edge.from], y = edge.y + dy[edge.from];
  while (path.length < 36 && Math.hypot(x - home.x, y - home.y) <= 24) {
    path.push({ x, y });
    let strongest = 0, from = -1;
    for (const side of sides) {
      const rate = sim.inflow(x, y, side);
      if (rate <= strongest) continue;
      const i = x + dx[side], j = y + dy[side];
      if (i < 0 || j < 0 || i >= sim.n || j >= sim.n) continue;
      if (Math.abs(i - home.x) <= 1 && Math.abs(j - home.y) <= 1) continue;
      if (path.some(p => p.x === i && p.y === j)) continue;
      strongest = rate;
      from = side;
    }
    if (from < 0) break;
    x += dx[from];
    y += dy[from];
  }
  return path.reverse();
}

// Keep the strongest entry in the wet spell that actually flooded a home.
// For survivors keep this season's strongest approach. No per-frame messages.
export function recordRunoff() {
  type Sample = Trace & { rate: number };
  const lost: Traces = {};
  const wet = new Map<number, Sample>();
  const season = new Map<number, Sample>();
  return {
    start() { season.clear(); },
    sample(year: YearRun) {
      const { sim, game } = year;
      if (!(sim instanceof WaterSim)) return;
      for (const h of game.homes) {
        if (h.loss && h.loss.atSec !== game.time) continue;
        if (!h.wet) wet.delete(h.id);
        const edge = incoming(sim, h);
        const peak = edge.best > (season.get(h.id)?.rate ?? 0);
        const soaking = h.wet && edge.best > (wet.get(h.id)?.rate ?? 0);
        if (peak || soaking) {
          const sample = { path: upstream(sim, h, edge), rate: edge.best, at: game.time };
          if (peak) season.set(h.id, sample);
          if (soaking) wet.set(h.id, sample);
        }
        if (h.loss) {
          const sample = wet.get(h.id);
          if (sample) lost[h.id] = sample;
          season.delete(h.id);
        }
      }
    },
    traces(): Traces { return { ...Object.fromEntries(season), ...lost }; },
  };
}
