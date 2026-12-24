// Zero-dependency simulation & world dimension constants shared across main thread and workers.
// Importing from here instead of domain.ts / terrain.ts / game.ts / year.ts keeps the simulation
// engine (WaterSim, Catchment, generateTerrain, erode) completely tree-shaken out of engine-main.
import { SEASON_STEPS } from "../tuning.ts";
import { SEASON_SECONDS } from "../weather.ts";

export const size = 256,
  pad = 16,
  width = size + 2 * pad;

export const at = (x: number, z: number) => (z + pad) * width + x + pad;

export type Side = 0 | 1 | 2 | 3;
export const sides = [0, 1, 2, 3] as const;

export function face(side: Side, j: number, r = 0) {
  if (side < 2) return at(side === 0 ? -r : 255 + r, j);
  return at(j, side === 2 ? -r : 255 + r);
}

export const MAX_HEIGHT = 56;
export const STEPS_PER_SECOND = 240;
export const STEPS_PER_RUN_SECOND = SEASON_STEPS / SEASON_SECONDS;
