// The year: three seasons, each planned with the water still and then played. The interface
// calls createYear, act and advanceYear (see src/contract.ts) and reads year.game.
//
// Time: the year's clock is the weather's run seconds (0 to 300, 100 per season, as forecast()
// gives them). A season plays in SEASON_STEPS water steps, whatever the wall clock does, and the
// rules update every RULE_STEPS steps, so the batch sizes a caller uses never change the result.

import { brush } from "./terrain.ts";
import { createWorld, DT } from "./game.ts";
import { phaseAt, rainAt, SEASON_SECONDS, SEASONS, WEATHER, type PhaseKind } from "./weather.ts";
import { updateFarms } from "./farms.ts";
import type { Action, Loss, Outcome, Year, YearState } from "./contract.ts";
import { earthCost, patch, trySpend } from "./earthworks.ts";
import { planField, type Proposal } from "./planting.ts";
import { fertilityMap } from "./fertility.ts";
import { challengeOfSeed } from "./daily.ts";
import { nearestWater, placeHomes, setting, soakHome, type Home } from "./houses.ts";
import { BANK_HEIGHT, EARTH_LIMIT, SANDBAGS, HOME, RULE_STEPS, SEASON_STEPS } from "./tuning.ts";

export const N = 256; // every game runs the 256×256 CPU simulation
export const STEPS_PER_RUN_SECOND = SEASON_STEPS / SEASON_SECONDS;
const HOME_FOOTPRINT = 1.5; // cells from a home's centre to the corner of its 3×3 footprint
const EDIT_NEAR = 24; // cells: an edit this close to a loss in calm weather is named as its cause

/** The contract's actions, plus sandbagging a home (by id), the one action allowed while a season plays. */
export type RuleAction = Action | { type: "sandbag"; home: number };

/** A year as the seed and every accepted action, each with the water step it happened at. */
export interface YearRecord {
  seed: number;
  actions: { step: number; action: RuleAction }[];
}

/** A year as createYear makes it: the contract's Year, plus what the rules keep for themselves. */
export interface YearRun extends Year {
  game: YearState & { homes: Home[]; sandbags: number }; // sandbags left this year
  seed: number;
  played: number; // water steps played this year, not counting planning
  fertility: Float32Array; // N×N harvest multipliers, 1 to 1.5, highest on the low banks of the water at the start
  record: YearRecord; // every action the year accepted, so it can be replayed
  natural: Float32Array; // the ground as the year began, which caps how high Fill can build
}

export function createYear(seed: number, options?: { skipFertility?: boolean }): YearRun {
  const world = createWorld(N, seed);
  const game: YearRun["game"] = {
    time: 0, harvest: 0, farms: [], ended: false,
    mode: "planning", season: 0,
    earth: { limit: EARTH_LIMIT, used: 0 },
    homes: placeHomes(seed, N, world.sim.terrain, world.sim.depth),
    losses: [], result: null, sandbags: SANDBAGS.count,
  };
  const fertility = options?.skipFertility
    ? new Float32Array(0)
    : fertilityMap(N, world.sim.terrain, world.sim.depth);
  return { ...world, game, seed, played: 0, record: { seed, actions: [] }, fertility, natural: world.sim.terrain.slice() };
}

const inMap = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= N - 1 && y <= N - 1;
const nearWaterCache = new WeakMap<YearRun, { played: number; sim: YearRun["sim"]; distance: Float32Array; surface: Float32Array }>();

/** Applies one action, or says why it can't be done. Earthworks and planting only while planning. */
export function act(year: Year, action: RuleAction): Outcome {
  return apply(year as YearRun, action, true) as Outcome;
}

/**
 * What an action would cost in earth, without doing it: for showing a suggested bank or drain's
 * price before the player commits. Same checks and the same number act would charge.
 */
export type Quote = ({ cost: number } | { problem: string }) & { field?: Proposal };
export function quote(year: Year, action: RuleAction): Quote {
  const r = apply(year as YearRun, action, false);
  if ("rect" in r) throw new Error("A quote cannot commit an edit");
  return r;
}

function apply(y: YearRun, action: RuleAction, commit: boolean): Outcome | Quote {
  const g = y.game;
  if (action.type === "sandbag") {
    if (g.mode === "over") return { problem: "The year is over" };
    if (g.mode !== "playing") return { problem: "Sandbags go down while the water moves" };
    const home = (g.homes as Home[]).find((h) => h.id === action.home);
    if (!home) return { problem: "There's no home there" };
    if (home.loss) return { problem: "That home is already lost" };
    if (home.sandbag) return { problem: "That home is already sandbagged" };
    if (g.sandbags <= 0) return { problem: "No sandbags left" };
    if (!commit) return { cost: 0 };
    home.sandbag = SANDBAGS.height;
    g.sandbags--;
    y.record.actions.push({ step: y.played, action: { ...action } });
    return { rect: null };
  }
  if (g.mode === "over") return { problem: "The year is over" };
  if (g.mode === "playing") return { problem: action.type === "start" ? "The season is already running" : "Wait for the season to end" };

  if (action.type === "start") {
    if (!commit) return { cost: 0 };
    g.mode = "playing";
    y.record.actions.push({ step: y.played, action: { ...action } });
    return { rect: null };
  }
  if (!inMap(action.x, action.y)) return { problem: "Outside the valley" };

  const { sim } = y;
  const { x, y: yy } = action;
  if (action.type === "plant") {
    const plan = planField(y, Math.round(x), Math.round(yy));
    if (plan.problem !== undefined) return { problem: plan.problem, field: plan.field };
    const { field, cost, rect, after } = plan;
    const earth = trySpend(g.earth, cost);
    if (!earth) return { problem: "Not enough earth · Try a flatter site", field };
    if (!commit) return { cost, field };
    for (let j = 0; j < rect.h; j++) {
      const rowOff = (rect.y0 + j) * N + rect.x0;
      sim.terrain.set(after.subarray(j * rect.w, (j + 1) * rect.w), rowOff);
      // Invalidate nearestWater cache only if a wet river cell (>= 0.3) was modified.
      for (let i = 0; i < rect.w; i++) {
        if (sim.depth[rowOff + i] >= 0.3) {
          nearWaterCache.delete(y);
          break;
        }
      }
    }
    g.earth = earth;
    const { x: cx, y: cy, fertility, plot } = field;
    g.farms.push({ x: cx, y: cy, plot, health: .6, state: field.watered ? "damp" : "dry",
      name: fieldName(y, cx, cy), fertility });
    y.record.actions.push({ step: y.played, action: { ...action } });
    sim.terrainChanged?.(rect);
    return { rect };
  }
  const { radius, amount } = action;
  if (!(radius > 0 && radius <= 32) || !Number.isFinite(amount)) return { problem: "That brush can't be used" };
  // Homes are buildings: earth can be moved beside one, never under it.
  if (g.homes.some((h) => Math.hypot(h.x - x, h.y - yy) < radius + HOME_FOOTPRINT)) return { problem: "Too close to a home" };
  const before = sim.terrain.slice();
  const rect = brush(sim.terrain, N, x, yy, radius, action.type === "fill" ? Math.abs(amount) : -Math.abs(amount));
  if (action.type === "fill") {
    for (let r = rect.y0; r < rect.y0 + rect.h; r++)
      for (let c = rect.x0; c < rect.x0 + rect.w; c++) {
        const i = r * N + c;
        sim.terrain[i] = Math.min(sim.terrain[i], Math.max(before[i], y.natural[i] + BANK_HEIGHT));
      }
  }

  // Pay for the ground that moved, or put it back.
  const cost = earthCost(patch(before, N, rect), patch(sim.terrain, N, rect));
  const earth = trySpend(g.earth, cost);
  if (!earth || !commit) {
    sim.terrain.set(before);
    if (!earth) return { problem: "Not enough earth left" };
    return { cost };
  }
  g.earth = earth;
  nearWaterCache.delete(y);
  y.record.actions.push({ step: y.played, action: { ...action } });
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
    sim.rain = rainAt(y.phases, tickStart / STEPS_PER_RUN_SECOND);
    sim.evaporation = weather.evaporation;
    sim.step(DT, k);
    y.played += k;
    y.stepsRun = y.played;
    count -= k;
    if (y.played % RULE_STEPS !== 0) continue;

    // One rule tick.
    const dt = RULE_STEPS / STEPS_PER_RUN_SECOND;
    g.time = y.played / STEPS_PER_RUN_SECOND;
    const alive = g.farms.filter((f) => f.state !== "dead");
    g.harvest += updateFarms(sim, g.farms, dt, weather.dryness);
    for (const f of alive) {
      if (f.state !== "dead") continue;
      const verb = f.cause === "drowned" ? "drowned" : "withered";
      g.losses.push({ atSec: g.time, kind: "field", x: f.x, y: f.y, reason: because(y, `The ${f.name} field ${verb}`, f.x, f.y, verb) });
    }
    for (const h of g.homes) {
      if (!soakHome(h, N, sim.depth, dt)) continue;
      h.loss = { atSec: g.time, reason: because(y, `The ${h.name} home flooded${h.sandbag ? " over its sandbags" : ""}`, h.x, h.y, "flooded") };
      g.losses.push({ atSec: g.time, kind: "home", x: h.x, y: h.y, reason: h.loss.reason });
    }
    if (y.played === (g.season + 1) * SEASON_STEPS) endSeason(y);
  }
}

/**
 * Plays a recorded year again from its seed. Same seed and same actions give the same year, bit
 * for bit. Plays on to the end of the last season the record started. Throws if the record
 * doesn't fit the year, for example an action the year refuses.
 */
export function replayYear(record: YearRecord): YearRun {
  const y = createYear(record.seed);
  record.actions.forEach(({ step, action }, k) => {
    advanceYear(y, step - y.played);
    if (y.played !== step) throw new Error(`Replay: action ${k} is at step ${step}, but the year is at ${y.played}`);
    const outcome = act(y, action);
    if ("problem" in outcome) throw new Error(`Replay: action ${k} was refused: ${outcome.problem}`);
  });
  advanceYear(y, Infinity);
  return y;
}

function endSeason(y: YearRun): void {
  const g = y.game;
  if (g.season < SEASONS.length - 1) {
    g.season = (g.season + 1) as 1 | 2;
    g.mode = "planning";
    return;
  }
  g.mode = "over";
  g.ended = true;
  const challenge = challengeOfSeed(y.seed);
  const seasonOf = (atSec: number) => Math.ceil(atSec / SEASON_SECONDS) - 1;
  const symbol = (season: number) => {
    const lost = g.losses.filter((l) => seasonOf(l.atSec) === season);
    return lost.some((l) => l.kind === "home") ? "🔴" : lost.length ? "🟡" : "🟢";
  };
  g.result = {
    day: challenge?.day ?? "practice",
    year: challenge?.year ?? 0,
    seed: y.seed,
    homesSaved: g.homes.filter((h) => !h.loss).length,
    harvest: g.harvest,
    earthUsed: g.earth.used,
    seasons: [symbol(0), symbol(1), symbol(2)],
  };
}

/**
 * The same valley with nobody acting: what the player's year is measured against. Takes about
 * 14,400 water steps (11 s in Node at 256²), so run it off the main thread, in its own worker.
 */
export function leftAlone(seed: number): { homesSaved: number; losses: Loss[] } {
  const y = createYear(seed);
  while (y.game.mode !== "over") {
    if (y.game.mode === "planning") act(y, { type: "start" });
    advanceYear(y, SEASON_STEPS);
  }
  return { homesSaved: y.game.result!.homesSaved, losses: y.game.losses.filter((l) => l.kind === "home") };
}

/** Names a new field by its setting, as homes are named: "riverside", then "second riverside". */
function fieldName(y: YearRun, x: number, yy: number): string {
  let near = nearWaterCache.get(y);
  if (!near || near.played !== y.played || near.sim !== y.sim) {
    near = { played: y.played, sim: y.sim, ...nearestWater(N, y.sim.terrain, y.sim.depth, HOME.maxDistance) };
    nearWaterCache.set(y, near);
  }
  const { distance, surface } = near;
  const i = yy * N + x;
  const name = setting(distance[i], y.sim.terrain[i] - surface[i]);
  const same = y.game.farms.filter((f) => f.name?.endsWith(name)).length;
  return same === 0 ? name : `${["second", "third", "fourth", "fifth"][same - 1]} ${name}`;
}

/**
 * Finishes a loss sentence with its cause, from what the player saw: the weather and season it
 * happened in, or in calm and drought the player's own earthworks beside it.
 */
function because(y: YearRun, subject: string, x: number, yy: number, verb: "flooded" | "drowned" | "withered"): string {
  const season = SEASONS[y.game.season].toLowerCase();
  const index = phaseAt(y.phases, y.game.time);
  const kind: PhaseKind = y.phases[index].kind;
  if (kind === "rain" || kind === "storm" || (verb === "withered" && kind === "drought")) {
    // "the second summer storm" when the season has more than one.
    const from = y.game.season * SEASON_SECONDS, to = from + SEASON_SECONDS;
    const same = y.phases.filter((p) => p.kind === kind && p.end > from && p.start < to);
    const nth = same.length > 1 ? `${["first", "second", "third", "fourth", "fifth"][same.indexOf(y.phases[index])] ?? "last"} ` : "";
    return `${subject} in the ${nth}${season} ${kind}.`;
  }
  if (verb === "withered") return `${subject}, too far from water in the calm ${season}.`;
  let near: "dig" | "fill" | "plant" | null = null, best = EDIT_NEAR;
  for (const { action: a } of y.record.actions) {
    if (a.type === "start" || a.type === "sandbag") continue;
    const d = Math.hypot(a.x - x, a.y - yy);
    if (d <= best) { best = d; near = a.type; }
  }
  if (near) return `${subject} after ${{ dig: "the ground beside it was dug", fill: "earth was piled beside it", plant: "a field was levelled beside it" }[near]}.`;
  return `${subject} when the river rose in the ${kind === "calm" ? `calm ${season}` : `${season} drought`}.`;
}
