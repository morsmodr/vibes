// Bots that play a whole year, for the bot scorecard in run.ts. Three kinds:
//   fixed    plan once, before spring, and let the seasons play. If one wins on every seed, the
//            game has a dominant layout and fails "Challenging" in BRIEF.md.
//   dumb     spend earth the way a careless player might, to check that carelessness costs.
//   search   replans before every season by trying banks and drains ahead on copies of the
//            year, the closest a machine gets to a skilled player. If it doesn't clearly beat the
//            careful fixed plan, skill doesn't pay.

import { act, advanceYear, createYear, type YearRun } from "../src/year.ts";
import { WaterSim } from "../src/sim.ts";
import { nearestWater } from "../src/houses.ts";
import { compareScores, type Score } from "../src/daily.ts";

const N = 256;
const REACH = 60; // how far to measure distance from water

/**
 * An independent copy of a year at this moment, water and all, so a bot can try a plan ahead
 * and throw it away. Copies every array and number the water keeps, so the copy plays on
 * exactly as the original would. Fertility, the forecast and the year's starting ground never
 * change, so they are shared.
 */
export function cloneYear(y: YearRun): YearRun {
  const from = y.sim as unknown as Record<string, unknown>;
  const sim = new WaterSim(N, y.sim.terrain.slice(), y.sim.depth.slice());
  const to = sim as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(from)) {
    if (v instanceof Float32Array) (to[k] as Float32Array).set(v);
    else if (typeof v === "number") to[k] = v;
    else if (k === "springs") to[k] = (v as object[]).map((s) => ({ ...s }));
  }
  return { ...y, sim, game: structuredClone(y.game), record: structuredClone(y.record) };
}

/** Plantable-looking cells with their distance to water and fertility, every 3 cells. */
function sites(year: YearRun) {
  const { terrain, depth } = year.sim;
  const { distance, surface } = nearestWater(N, terrain, depth, REACH);
  const out: { x: number; y: number; distance: number; above: number; fertility: number }[] = [];
  for (let y = 10; y < N - 10; y += 3) for (let x = 10; x < N - 10; x += 3) {
    const i = y * N + x;
    if (distance[i] < 3) continue;
    out.push({ x, y, distance: distance[i], above: terrain[i] - surface[i], fertility: year.fertility[i] });
  }
  return out;
}

/** Plants up to five fields, trying sites in the given order. */
function plantInOrder(year: YearRun, order: { x: number; y: number }[]) {
  for (const s of order) {
    if (year.game.farms.length >= 5) return;
    act(year, { type: "plant", x: s.x, y: s.y });
  }
}

const byRiver = (year: YearRun) =>
  plantInOrder(year, sites(year).filter((s) => s.distance <= 8).sort((a, b) => b.fertility - a.fertility || a.distance - b.distance));

/**
 * Builds a levee on the uphill side of each home: an arc of earth 8 cells out, facing up the
 * slope where storm runoff comes from, open below so the home still drains. The most exposed
 * home (lowest above its water) first, until the earth runs out.
 */
function leveeHomes(year: YearRun) {
  for (const h of byExposure(year)) if (!leveeHome(year, h, 6)) return;
}

/** Homes, most exposed (lowest above their nearest water) first. */
function byExposure(year: YearRun) {
  const { terrain, depth } = year.sim;
  const { surface } = nearestWater(N, terrain, depth, REACH);
  const exposure = (h: { x: number; y: number }) => terrain[h.y * N + h.x] - surface[h.y * N + h.x];
  return [...year.game.homes].sort((a, b) => exposure(a) - exposure(b));
}

/** One home's uphill levee, in rounds of fill strokes. False once the earth runs out. */
function leveeHome(year: YearRun, h: { x: number; y: number }, rounds: number): boolean {
  const uphill = upslope(year.sim.terrain, h.x, h.y, 12);
  for (let round = 0; round < rounds; round++) for (let k = -4; k <= 4; k++) {
    const a = uphill + (k / 4) * (Math.PI * 0.45);
    if ("problem" in act(year, { type: "fill", x: h.x + Math.cos(a) * 8, y: h.y + Math.sin(a) * 8, radius: 4, amount: 0.5 })) {
      if (year.game.earth.limit - year.game.earth.used < 50) return false;
    }
  }
  return true;
}

/** Angle up the mean slope of the ground within r cells. */
function upslope(terrain: Float32Array, x: number, y: number, r: number): number {
  const at = (xx: number, yy: number) => terrain[Math.min(N - 1, Math.max(0, yy)) * N + Math.min(N - 1, Math.max(0, xx))];
  return Math.atan2(at(x, y + r) - at(x, y - r), at(x + r, y) - at(x - r, y)) ;
}

/**
 * Digs a drain from beside each home down the steepest slope, so water standing round it runs
 * off. The most exposed home first, until the earth runs out.
 */
function drainHomes(year: YearRun) {
  for (const h of byExposure(year)) if (!drainHome(year, h)) return;
}

/** One home's drain, down the steepest slope to the water. False once the earth runs out. */
function drainHome(year: YearRun, h: { x: number; y: number }): boolean {
  const { terrain, depth } = year.sim;
  let x = h.x, y = h.y;
  for (let k = 0; k < 30; k++) {
    let bx = x, by = y;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx > 0 && yy > 0 && xx < N - 1 && yy < N - 1 && terrain[yy * N + xx] < terrain[by * N + bx]) { bx = xx; by = yy; }
    }
    if (bx === x && by === y) { bx = x + Math.sign(x - h.x || 1); by = y + Math.sign(y - h.y || 1); } // a hollow: keep going outward
    x = bx; y = by;
    if (Math.hypot(x - h.x, y - h.y) < 5) continue;
    if (depth[y * N + x] > 0.3) break; // reached the water
    for (let r = 0; r < 2; r++) act(year, { type: "dig", x, y, radius: 3, amount: 0.6 });
    if (year.game.earth.limit - year.game.earth.used < 50) return false;
  }
  return true;
}

/** A bot: what it does before each season it plans (0, 1, 2), and whether it sandbags mid-season. */
export interface Bot {
  kind: "fixed" | "dumb" | "search";
  plan: (year: YearRun) => void; // called at every planning stop; year.game.season says which
  sandbags?: boolean;
}

const beforeSpring = (plan: (year: YearRun) => void) => (year: YearRun) => { if (year.game.season === 0) plan(year); };
const fixed = (plan: (year: YearRun) => void, sandbags = false): Bot => ({ kind: "fixed", plan: beforeSpring(plan), sandbags });
const dumb = (plan: (year: YearRun) => void): Bot => ({ kind: "dumb", plan: beforeSpring(plan) });

export const STRATEGIES: Record<string, Bot> = {
  "Do nothing": fixed(() => {}),
  "Fields by the river": fixed(byRiver),
  "Fields in between": fixed(between),
  "Fields high and dry": fixed((year) => plantInOrder(year, sites(year).sort((a, b) => b.distance - a.distance || b.above - a.above))),
  "Fields by the river, levees by homes": fixed((year) => { byRiver(year); leveeHomes(year); }),
  "Fields in between, drains by homes": fixed((year) => { between(year); drainHomes(year); }),
  "Sandbags only": fixed(() => {}, true),
  "Fields by the river, levees and sandbags": fixed((year) => { byRiver(year); leveeHomes(year); }, true),
  "All the earth in one place": dumb((year) => { byRiver(year); heapOnePlace(year); }),
  "Random earthworks": dumb((year) => { byRiver(year); randomEarthworks(year); }),
  "Dam the river": dumb((year) => { byRiver(year); damRiver(year); }),
  "Searching": { kind: "search", plan: searchSeason, sandbags: true },
};

function between(year: YearRun) {
  plantInOrder(year, sites(year).filter((s) => s.distance >= 9 && s.distance <= 16).sort((a, b) => b.fertility - a.fertility || a.distance - b.distance));
}

const earthLeft = (year: YearRun) => year.game.earth.limit - year.game.earth.used;

/** Fills one spot, then the spots around it as each reaches the bank height cap, until the earth is gone. */
function heapOnePlace(year: YearRun) {
  const { distance } = nearestWater(N, year.sim.terrain, year.sim.depth, REACH);
  // The open ground farthest from water and homes: where a careless player might start a mound.
  let cx = N / 2, cy = N / 2, best = -1;
  for (let y = 20; y < N - 20; y += 4) for (let x = 20; x < N - 20; x += 4) {
    const away = Math.min(distance[y * N + x], ...year.game.homes.map((h) => Math.hypot(h.x - x, h.y - y)));
    if (away > best) { best = away; cx = x; cy = y; }
  }
  for (let k = 0; k < 4000 && earthLeft(year) > 20; k++) {
    const a = k * 2.4, r = Math.sqrt(k) * 0.8; // a slow spiral out from the middle
    act(year, { type: "fill", x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, radius: 5, amount: 1 });
  }
}

/** Digs and fills at random, anywhere it's allowed, until the earth is gone. */
function randomEarthworks(year: YearRun) {
  let r = year.seed % 2147483647 || 1;
  const rand = () => (r = (r * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 4000 && earthLeft(year) > 20; k++)
    act(year, { type: rand() < 0.5 ? "dig" : "fill", x: 10 + rand() * (N - 20), y: 10 + rand() * (N - 20), radius: 2 + rand() * 6, amount: 0.2 + rand() });
}

/** Piles earth into the river where it passes closest to each home, as if to keep it away. */
function damRiver(year: YearRun) {
  const { depth } = year.sim;
  for (const h of year.game.homes) {
    let bx = -1, by = -1, best = Infinity;
    for (let y = Math.max(1, h.y - 30); y < Math.min(N - 1, h.y + 30); y++)
      for (let x = Math.max(1, h.x - 30); x < Math.min(N - 1, h.x + 30); x++) {
        const d = Math.hypot(x - h.x, y - h.y);
        if (depth[y * N + x] > 0.3 && d < best && d > 8) { best = d; bx = x; by = y; }
      }
    if (bx < 0) continue;
    for (let k = 0; k < 40 && earthLeft(year) > 20; k++) act(year, { type: "fill", x: bx + (k % 5) - 2, y: by + Math.floor(k / 5) % 5 - 2, radius: 4, amount: 1 });
  }
}

// --- The searching bot ---

const SANDBAG_AFTER = 0.5; // run seconds wet: about when a watching player sees a home in trouble
const SEARCH_STEPS = 6; // most homes it tries to save before one season
const LOOK_PAST = 10; // run seconds past a predicted flood that a trial must keep the home dry

/** Sandbags each home that has stood in water for half a second, while bags last. */
function sandbagWet(year: YearRun) {
  for (const h of year.game.homes) if (!h.loss && !h.sandbag && h.wet >= SANDBAG_AFTER) act(year, { type: "sandbag", home: h.id });
}

/** Plays a copy of the year on, with no more planning, sandbagging as it goes: to the end, or to run second until. */
function rollout(year: YearRun, until = Infinity): YearRun {
  const y = cloneYear(year);
  while (y.game.mode !== "over" && y.game.time < until) {
    if (y.game.mode === "planning") act(y, { type: "start" });
    advanceYear(y, 24);
    sandbagWet(y);
  }
  return y;
}

/**
 * Before each season: play the rest of the year ahead on a copy and find the first home that
 * would flood. Try a small levee, a big levee and a drain at it, each on its own copy played to
 * a little past that flood. Of those that keep the home dry that long, least earth first, play
 * the year out and keep the first that scores better (homes, then harvest, then earth) than
 * building nothing. If none does, that home can't be saved this way; move to the next. Fields
 * go by the river before spring, as the careful plan does.
 */
function searchSeason(year: YearRun) {
  if (year.game.season === 0) byRiver(year);
  let ahead = rollout(year);
  const hopeless = new Set<number>();
  for (let step = 0; step < SEARCH_STEPS && earthLeft(year) > 50; step++) {
    const doomed = ahead.game.homes
      .filter((h) => h.loss && !hopeless.has(h.id) && !year.game.homes.find((o) => o.id === h.id)!.loss)
      .sort((a, b) => a.loss!.atSec - b.loss!.atSec);
    const h = doomed[0];
    if (!h) return;
    const until = h.loss!.atSec + LOOK_PAST;
    const kept: YearRun[] = [];
    for (const build of [(y: YearRun) => leveeHome(y, h, 3), (y: YearRun) => leveeHome(y, h, 6), (y: YearRun) => drainHome(y, h)]) {
      const trial = cloneYear(year);
      build(trial);
      if (trial.game.earth.used === year.game.earth.used) continue; // nothing was allowed
      if (!rollout(trial, until).game.homes.find((o) => o.id === h.id)!.loss) kept.push(trial);
    }
    kept.sort((a, b) => a.game.earth.used - b.game.earth.used);
    let won: { y: YearRun; ahead: YearRun } | null = null;
    for (const trial of kept.slice(0, 2)) {
      const played = rollout(trial);
      if (compareScores(played.game.result!, ahead.game.result!) < 0) { won = { y: trial, ahead: played }; break; }
    }
    if (!won) { hopeless.add(h.id); continue; }
    // Take the winning copy's ground, earth and record as the real year's.
    year.sim.terrain.set(won.y.sim.terrain);
    year.sim.terrainChanged?.({ x0: 0, y0: 0, w: N, h: N });
    year.game.earth = won.y.game.earth;
    year.record.actions = won.y.record.actions;
    ahead = won.ahead;
  }
}

/** Plays one bot through a whole year and returns its score. */
export function playBot(seed: number, strategy: string): Score & { fields: number } {
  const bot = STRATEGIES[strategy];
  const year = createYear(seed);
  while (year.game.mode !== "over") {
    if (year.game.mode === "planning") { bot.plan(year); act(year, { type: "start" }); }
    advanceYear(year, bot.sandbags ? 24 : 480);
    if (bot.sandbags) sandbagWet(year);
  }
  const { homesSaved, harvest, earthUsed } = year.game.result!;
  return { homesSaved, harvest, earthUsed, fields: year.game.farms.length };
}
