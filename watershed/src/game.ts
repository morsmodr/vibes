// The world the year is played on: terrain, rivers warmed up before the first frame, and the
// Water interface the rules drive. The year itself is src/year.ts.

import { carveRivers, generateTerrain, type Rect } from "./terrain.ts";
import { WaterSim, type Spring } from "./sim.ts";
import { forecast, type Phase } from "./weather.ts";
import type { Farm } from "./farms.ts";

export const DT = 0.05; // sim seconds per step
export const STEPS_PER_SECOND = 240; // the worker plays this many water steps per wall second
const SPRING_RATE = 6; // world volume per sim second, enough to keep rivers visible in a drought
const WARMUP_STEPS = 600; // before the first frame, so rivers already run between the prefilled lakes
const WARMUP_BOOST = 3; // spring rate multiplier while warming up

/**
 * A water simulation the rules can drive. terrain is the authoritative ground; depth may be a
 * copy that lags the simulation slightly (the GPU path refreshes it a few times a second).
 */
export interface Water {
  readonly n: number;
  readonly terrain: Float32Array;
  readonly depth: Float32Array;
  rain: number;
  evaporation: number;
  springs: Spring[];
  step(dt: number, count: number): void;
  volume(): number;
  /** Called after the rules change terrain cells, so a copy elsewhere can follow. */
  terrainChanged?(rect: Rect): void;
}

export interface GameState {
  time: number; // run seconds
  harvest: number;
  farms: Farm[];
  ended: boolean;
}

export interface CarvedRivers {
  springs: number[];
  water: Float32Array;
}

export interface World {
  sim: Water;
  phases: Phase[];
  game: GameState;
  stepsRun: number; // the run clock, so a throttled tab pauses the game
  carved?: CarvedRivers;
}

export type MakeWater = (n: number, terrain: Float32Array, depth: Float32Array) => Water;

export function createWorld(n: number, seed: number, make: MakeWater = (n, t, d) => new WaterSim(n, t, d)): World {
  const terrain = generateTerrain(n, seed);
  const { springs, water } = carveRivers(terrain, n, seed);
  // Keep a pristine pre-warmup snapshot of carved rivers so coupled Catchment
  // doesn't have to re-run generateTerrain(256) + carveRivers(256) a second time.
  const carved: CarvedRivers = { springs: springs.slice(), water: water.slice() };
  const sim = make(n, terrain, water);
  const rate = SPRING_RATE * (n / 256) ** 2; // depth per sim second on one cell of area (256/n)²
  sim.springs = springs.map((index) => ({ index, rate: rate * WARMUP_BOOST }));
  sim.step(DT, WARMUP_STEPS);
  sim.springs = springs.map((index) => ({ index, rate }));
  return { sim, phases: forecast(seed), game: { time: 0, harvest: 0, farms: [], ended: false }, stepsRun: 0, carved };
}
