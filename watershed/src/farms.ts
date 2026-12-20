// Farms want steady water but drown when flooded. Rain waters every field; between rains a
// field stays damp only with water nearby, so the player brings water to farms or farms to water.

import type { Plot } from "./view/plot.ts";
import type { Water } from "./game.ts";
import { FIELD } from "./tuning.ts";

export const MAX_FARMS = 5;
export const FARM_RADIUS = 5; // world units (cells at 256²); the growing and flood footprint
const { WET_RADIUS, WET_DEPTH, FLOOD_DEPTH, GROW, WITHER, DROWN } = FIELD;

export type FarmState = "dry" | "damp" | "flooded" | "dead";

export interface Farm {
  x: number;
  y: number;
  plot?: Plot; // fixed when planted, independent of later water and edits
  health: number; // 0..1
  state: FarmState;
  name?: string; // how a loss sentence names the field, from its setting
  cause?: "drowned" | "withered"; // set when it dies
  fertility?: number; // harvest multiplier from the ground it was planted on (src/fertility.ts); 1 if unset
}

/** Mean and max depth over a disc, and the ground's height range. */
function survey(sim: Water, cx: number, cy: number, r: number) {
  const { n, depth, terrain } = sim;
  let sum = 0, count = 0, maxDepth = 0, lo = Infinity, hi = -Infinity;
  for (let y = Math.max(0, cy - r); y <= Math.min(n - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(n - 1, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const i = y * n + x;
      sum += depth[i];
      count++;
      if (depth[i] > maxDepth) maxDepth = depth[i];
      if (terrain[i] < lo) lo = terrain[i];
      if (terrain[i] > hi) hi = terrain[i];
    }
  }
  return { meanDepth: sum / count, maxDepth, relief: hi - lo };
}

/** Fit the local plane to the same disc the rules flood. The two axes
 * have equal second moments and zero covariance on this symmetric grid. */
export function fieldSite(sim: Water, farms: Farm[], x: number, y: number) {
  const { n, terrain, depth } = sim;
  const r = Math.round(FARM_RADIUS * n / 256);
  const edge = Math.min(x, y, n - 1 - x, n - 1 - y) < r + 2;
  let total = 0, count = 0, moment = 0, sx = 0, sy = 0, water = 0;
  if (!edge) for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) {
    if (u*u + v*v > r*r) continue;
    const i = (y + v) * n + x + u;
    const h = terrain[i];
    total += h;
    count++;
    moment += u*u;
    sx += u*h;
    sy += v*h;
    water = Math.max(water, depth[i]);
  }
  const level = total / (count || 1), dx = sx / (moment || 1), dy = sy / (moment || 1);
  const grade = Math.hypot(dx, dy);
  let relief = 0, step = 0;
  if (!edge) for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) {
    if (u*u + v*v > r*r) continue;
    const i = (y + v) * n + x + u;
    relief = Math.max(relief, Math.abs(terrain[i] - level - u*dx - v*dy));
    if ((u+1)**2 + v*v <= r*r) step = Math.max(step, Math.abs(terrain[i] - terrain[i+1]));
    if ((v+1)**2 + u*u <= r*r) step = Math.max(step, Math.abs(terrain[i] - terrain[i+n]));
  }
  const problem = farms.length >= MAX_FARMS ? "No fields left to plant"
    : edge ? "Move farther inside the valley"
    : farms.some(f => Math.hypot(f.x - x, f.y - y) < r * 2.5) ? "Leave more space between fields"
    : water >= .075 ? "Water crosses this field · Move up the bank"
    : grade > .42 || step > .9 ? "Too steep · Find a gentler slope"
    : !(relief <= .95) ? "Uneven ground · Try a smoother bench"
    : null;
  return { level, dx, dy, grade, problem };
}

export function placementProblem(sim: Water, farms: Farm[], x: number, y: number): string | null {
  return fieldSite(sim, farms, Math.round(x), Math.round(y)).problem;
}

/** Advances every farm by dt seconds and returns the harvest gathered, times each field's fertility. */
export function updateFarms(sim: Water, farms: Farm[], dt: number, dryness: number): number {
  let harvest = 0;
  const cells = sim.n / 256;
  for (const f of farms) {
    if (f.state === "dead") continue;
    const field = survey(sim, f.x, f.y, Math.round(FARM_RADIUS * cells));
    if (field.meanDepth >= FLOOD_DEPTH) f.state = "flooded";
    else f.state = dryness === 0 || survey(sim, f.x, f.y, Math.round(WET_RADIUS * cells)).maxDepth >= WET_DEPTH ? "damp" : "dry";
    const rate = f.state === "flooded" ? -DROWN : f.state === "damp" ? GROW : -WITHER * dryness;
    f.health = Math.min(1, f.health + rate * dt);
    if (f.health <= 0) { f.health = 0; f.cause = f.state === "flooded" ? "drowned" : "withered"; f.state = "dead"; }
    if (f.state === "damp") harvest += f.health * dt * (f.fertility ?? 1);
  }
  return harvest;
}
