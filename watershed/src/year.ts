// The year: three seasons, each planned with the water still and then played. The interface
// calls createYear, act and advanceYear (see src/contract.ts) and reads year.game.
//
// Time: the year's clock is the weather's run seconds (0 to 300, 100 per season, as forecast()
// gives them). A season plays in SEASON_STEPS water steps, whatever the wall clock does, and the
// rules update every RULE_STEPS steps, so the batch sizes a caller uses never change the result.

import { brush, flatten, type Rect } from "./terrain.ts";
import { createWorld, DT } from "./game.ts";
import { phaseAt, SEASON_SECONDS, WEATHER } from "./weather.ts";
import { FARM_RADIUS, placementProblem, updateFarms } from "./farms.ts";
import type { Action, Outcome, Year, YearState } from "./contract.ts";
import { earthCost, patch, trySpend } from "./earthworks.ts";
import { EARTH_LIMIT, RULE_STEPS, SEASON_STEPS } from "./tuning.ts";

export const N = 256; // every game runs the 256×256 CPU simulation
export const STEPS_PER_RUN_SECOND = SEASON_STEPS / SEASON_SECONDS;
const SEASONS = 3;

/** A year as createYear makes it: the contract's Year, plus what the rules keep for themselves. */
export interface YearRun extends Year {
  seed: number;
  played: number; // water steps played this year, not counting planning
}

export function createYear(seed: number): YearRun {
  const world = createWorld(N, seed);
  const game: YearState = {
    time: 0, harvest: 0, farms: [], ended: false,
    mode: "planning", season: 0,
    earth: { limit: EARTH_LIMIT, used: 0 },
    homes: [], losses: [], result: null,
  };
  return { ...world, game, seed, played: 0 };
}

const inMap = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= N - 1 && y <= N - 1;

/** Applies one action, or says why it can't be done. Earthworks and planting only while planning. */
export function act(year: Year, action: Action): Outcome {
  const y = year as YearRun, g = y.game;
  if (g.mode === "over") return { problem: "The year is over" };
  if (g.mode === "playing") return { problem: action.type === "start" ? "The season is already running" : "Wait for the season to end" };

  if (action.type === "start") {
    g.mode = "playing";
    return { rect: null };
  }
  if (!inMap(action.x, action.y)) return { problem: "Outside the valley" };

  const { sim } = y;
  const before = sim.terrain.slice();
  let rect: Rect;
  let x = action.x, yy = action.y;
  if (action.type === "plant") {
    x = Math.round(x);
    yy = Math.round(yy);
    const problem = placementProblem(sim, g.farms, x, yy);
    if (problem) return { problem };
    rect = flatten(sim.terrain, N, x, yy, FARM_RADIUS + 1, FARM_RADIUS + 4);
  } else {
    const { radius, amount } = action;
    if (!(radius > 0 && radius <= 32) || !Number.isFinite(amount)) return { problem: "That brush can't be used" };
    rect = brush(sim.terrain, N, x, yy, radius, action.type === "fill" ? Math.abs(amount) : -Math.abs(amount));
  }

  // Pay for the ground that moved, or put it back.
  const earth = trySpend(g.earth, earthCost(patch(before, N, rect), patch(sim.terrain, N, rect)));
  if (!earth) {
    sim.terrain.set(before);
    return { problem: action.type === "plant" ? "Not enough earth left to level a field" : "Not enough earth left" };
  }
  g.earth = earth;
  if (action.type === "plant") g.farms.push({ x, y: yy, health: 0.6, state: "dry" });
  sim.terrainChanged?.(rect);
  return { rect };
}

/** Plays up to count water steps of the current season. Does nothing unless a season is playing. */
export function advanceYear(year: Year, count: number): void {
  const y = year as YearRun, g = y.game, { sim } = y;
  while (count > 0 && g.mode === "playing") {
    const tickStart = y.played - (y.played % RULE_STEPS);
    const k = Math.min(count, tickStart + RULE_STEPS - y.played);
    const weather = WEATHER[y.phases[phaseAt(y.phases, tickStart / STEPS_PER_RUN_SECOND)].kind];
    sim.rain = weather.rain;
    sim.evaporation = weather.evaporation;
    sim.step(DT, k);
    y.played += k;
    y.stepsRun = y.played;
    count -= k;
    if (y.played % RULE_STEPS !== 0) continue;

    // One rule tick.
    g.harvest += updateFarms(sim, g.farms, RULE_STEPS / STEPS_PER_RUN_SECOND, weather.dryness);
    g.time = y.played / STEPS_PER_RUN_SECOND;
    if (y.played === (g.season + 1) * SEASON_STEPS) endSeason(y);
  }
}

function endSeason(y: YearRun): void {
  const g = y.game;
  if (g.season < SEASONS - 1) {
    g.season = (g.season + 1) as 1 | 2;
    g.mode = "planning";
    return;
  }
  g.mode = "over";
  g.ended = true;
}
