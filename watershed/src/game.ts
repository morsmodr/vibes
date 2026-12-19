// The game's rules, independent of threads and rendering: world creation, the run clock,
// weather and farms. The worker drives it in real time; the metrics drive it headless.

import { carveRivers, generateTerrain } from "./terrain.ts";
import { WaterSim, type Rect } from "./sim.ts";
import { forecast, phaseAt, RUN_SECONDS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS, placementProblem, updateFarms, type Farm } from "./farms.ts";

export const DT = 0.05; // sim seconds per step
export const STEPS_PER_SECOND = 240; // real time: 12 sim seconds per second
const SPRING_RATE = 6; // depth units per sim second at 256², enough to keep rivers visible in a drought
const WARMUP_STEPS = 600; // before the first frame, so rivers already run between the prefilled lakes
const WARMUP_BOOST = 3; // spring rate multiplier while warming up

export interface GameState {
  time: number; // run seconds
  harvest: number;
  farms: Farm[];
  ended: boolean;
}

export interface World {
  sim: WaterSim;
  phases: Phase[];
  game: GameState;
  stepsRun: number; // the run clock, so a throttled tab pauses the game
}

export function createWorld(n: number, seed: number): World {
  const terrain = generateTerrain(n, seed);
  const { springs, water } = carveRivers(terrain, n, seed);
  const sim = new WaterSim(n, terrain);
  sim.depth.set(water);
  const rate = SPRING_RATE * (256 / n) ** 2;
  sim.springs = springs.map((index) => ({ index, rate: rate * WARMUP_BOOST }));
  for (let s = 0; s < WARMUP_STEPS; s++) sim.step(DT);
  for (const sp of sim.springs) sp.rate = rate;
  return { sim, phases: forecast(seed), game: { time: 0, harvest: 0, farms: [], ended: false }, stepsRun: 0 };
}

/** Runs count steps under the current weather and advances farms and the clock. */
export function advance(world: World, count: number): void {
  const { sim, phases, game } = world;
  const weather = WEATHER[game.ended ? "calm" : phases[phaseAt(phases, game.time)].kind];
  sim.rain = weather.rain;
  sim.evaporation = weather.evaporation;
  for (let s = 0; s < count; s++) sim.step(DT);
  world.stepsRun += count;
  if (game.ended) return;
  game.harvest += updateFarms(sim, game.farms, count / STEPS_PER_SECOND, weather.dryness);
  game.time = Math.min(RUN_SECONDS, world.stepsRun / STEPS_PER_SECOND);
  game.ended = game.time >= RUN_SECONDS;
}

/** Places a farm on flattened ground, or says why it can't go there. */
export function placeFarm(world: World, x: number, y: number): { problem: string } | { rect: Rect } {
  const { sim, game } = world;
  x = Math.round(x);
  y = Math.round(y);
  const problem = game.ended ? "The run is over" : placementProblem(sim, game.farms, x, y);
  if (problem) return { problem };
  const rect = sim.flatten(x, y, FARM_RADIUS + 1, FARM_RADIUS + 4);
  game.farms.push({ x, y, health: 0.6, state: "dry" });
  return { rect };
}
