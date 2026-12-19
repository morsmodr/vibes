// The game's rules, independent of threads, devices and rendering: world creation, the run
// clock, weather, terrain edits and farms. The CPU worker, the GPU path and the metrics all
// drive the same rules through the Water interface.

import { brush, carveRivers, flatten, generateTerrain, type Rect } from "./terrain.ts";
import { WaterSim, type Spring } from "./sim.ts";
import { forecast, phaseAt, RUN_SECONDS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS, placementProblem, updateFarms, type Farm } from "./farms.ts";

export const DT = 0.05; // sim seconds per step
export const STEPS_PER_SECOND = 240; // real time: 12 sim seconds per second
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

export interface World {
  sim: Water;
  phases: Phase[];
  game: GameState;
  stepsRun: number; // the run clock, so a throttled tab pauses the game
}

export type MakeWater = (n: number, terrain: Float32Array, depth: Float32Array) => Water;

export function createWorld(n: number, seed: number, make: MakeWater = (n, t, d) => new WaterSim(n, t, d)): World {
  const terrain = generateTerrain(n, seed);
  const { springs, water } = carveRivers(terrain, n, seed);
  const sim = make(n, terrain, water);
  const rate = SPRING_RATE * (n / 256) ** 2; // depth per sim second on one cell of area (256/n)²
  sim.springs = springs.map((index) => ({ index, rate: rate * WARMUP_BOOST }));
  sim.step(DT, WARMUP_STEPS);
  sim.springs = springs.map((index) => ({ index, rate }));
  return { sim, phases: forecast(seed), game: { time: 0, harvest: 0, farms: [], ended: false }, stepsRun: 0 };
}

/** Runs count steps under the current weather and advances farms and the clock. */
export function advance(world: World, count: number): void {
  const { sim, phases, game } = world;
  const weather = WEATHER[game.ended ? "calm" : phases[phaseAt(phases, game.time)].kind];
  sim.rain = weather.rain;
  sim.evaporation = weather.evaporation;
  sim.step(DT, count);
  world.stepsRun += count;
  if (game.ended) return;
  game.harvest += updateFarms(sim, game.farms, count / STEPS_PER_SECOND, weather.dryness);
  game.time = Math.min(RUN_SECONDS, world.stepsRun / STEPS_PER_SECOND);
  game.ended = game.time >= RUN_SECONDS;
}

/** Raises (amount > 0) or lowers the ground under the brush. Radius is in 256² cells. */
export function brushAt(world: World, x: number, y: number, radius: number, amount: number): Rect {
  const { sim } = world;
  const rect = brush(sim.terrain, sim.n, x, y, radius * (sim.n / 256), amount);
  sim.terrainChanged?.(rect);
  return rect;
}

/** Places a farm on flattened ground, or says why it can't go there. */
export function placeFarm(world: World, x: number, y: number): { problem: string } | { rect: Rect } {
  const { sim, game } = world;
  x = Math.round(x);
  y = Math.round(y);
  const problem = game.ended ? "The run is over" : placementProblem(sim, game.farms, x, y);
  if (problem) return { problem };
  const scale = sim.n / 256;
  const rect = flatten(sim.terrain, sim.n, x, y, (FARM_RADIUS + 1) * scale, (FARM_RADIUS + 4) * scale);
  sim.terrainChanged?.(rect);
  game.farms.push({ x, y, health: 0.6, state: "dry" });
  return { rect };
}
