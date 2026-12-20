// Farms want steady water but drown when flooded. Rain waters every field; between rains a
// field stays damp only with water nearby, so the player brings water to farms or farms to water.

import type { Water } from "./game.ts";

export const MAX_FARMS = 5;
export const FARM_RADIUS = 5; // world units (cells at 256²); the field the farm flattens and floods
const WET_RADIUS = 10; // world units: water within this distance keeps the soil damp
const WET_DEPTH = 0.3; // about where water becomes visible
const FLOOD_DEPTH = 0.6; // mean depth over the field
const GROW = 0.08; // health per second while damp
const WITHER = 0.012; // per second while dry, times the weather's dryness
const DROWN = 0.08; // per second while flooded: a short storm is survivable, a long one is not

export type FarmState = "dry" | "damp" | "flooded" | "dead";

export interface Farm {
  x: number;
  y: number;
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

/** Why a field can't go here, or null if it can. */
export function placementProblem(sim: Water, farms: Farm[], x: number, y: number): string | null {
  if (farms.length >= MAX_FARMS) return "No fields left to plant";
  const cells = sim.n / 256; // cells per world unit
  const margin = (FARM_RADIUS + 2) * cells;
  if (x < margin || y < margin || x >= sim.n - margin || y >= sim.n - margin) return "Too close to the edge";
  if (farms.some((f) => Math.hypot(f.x - x, f.y - y) < FARM_RADIUS * 2.5 * cells)) return "Too close to another field";
  const s = survey(sim, x, y, Math.round(FARM_RADIUS * cells));
  if (s.meanDepth > WET_DEPTH) return "Too wet for a field here";
  if (s.relief > 7) return "Too steep for a field here";
  return null;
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
