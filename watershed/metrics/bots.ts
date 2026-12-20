// Simple fixed strategies that play a whole year, for the bot scorecard in run.ts. Each plans
// once, before spring, then lets all three seasons play. If one of them wins on every seed, the
// game has a dominant layout and fails "Challenging" in BRIEF.md.

import { act, advanceYear, createYear, type YearRun } from "../src/year.ts";
import { nearestWater } from "../src/houses.ts";
import type { Score } from "../src/daily.ts";

const N = 256;
const REACH = 60; // how far to measure distance from water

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
  const { terrain, depth } = year.sim;
  const { surface } = nearestWater(N, terrain, depth, REACH);
  const exposure = (h: { x: number; y: number }) => terrain[h.y * N + h.x] - surface[h.y * N + h.x];
  for (const h of [...year.game.homes].sort((a, b) => exposure(a) - exposure(b))) {
    const uphill = upslope(terrain, h.x, h.y, 12);
    for (let round = 0; round < 6; round++) for (let k = -4; k <= 4; k++) {
      const a = uphill + (k / 4) * (Math.PI * 0.45);
      if ("problem" in act(year, { type: "fill", x: h.x + Math.cos(a) * 8, y: h.y + Math.sin(a) * 8, radius: 4, amount: 0.5 })) {
        if (year.game.earth.limit - year.game.earth.used < 50) return;
      }
    }
  }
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
  const { terrain, depth } = year.sim;
  const { surface } = nearestWater(N, terrain, depth, REACH);
  const exposure = (h: { x: number; y: number }) => terrain[h.y * N + h.x] - surface[h.y * N + h.x];
  for (const h of [...year.game.homes].sort((a, b) => exposure(a) - exposure(b))) {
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
      if (year.game.earth.limit - year.game.earth.used < 50) return;
    }
  }
}

export const STRATEGIES: Record<string, (year: YearRun) => void> = {
  "Do nothing": () => {},
  "Fields by the river": byRiver,
  "Fields in between": (year) =>
    plantInOrder(year, sites(year).filter((s) => s.distance >= 9 && s.distance <= 16).sort((a, b) => b.fertility - a.fertility || a.distance - b.distance)),
  "Fields high and dry": (year) => plantInOrder(year, sites(year).sort((a, b) => b.distance - a.distance || b.above - a.above)),
  "Fields by the river, levees by homes": (year) => { byRiver(year); leveeHomes(year); },
  "Fields in between, drains by homes": (year) => { STRATEGIES["Fields in between"](year); drainHomes(year); },
  "Sandbags only": () => {},
  "Fields by the river, levees and sandbags": (year) => { byRiver(year); leveeHomes(year); },
};

/** Strategies that also sandbag, mid-season, each home that has stood in water for half a second. */
const SANDBAGGERS = new Set(["Sandbags only", "Fields by the river, levees and sandbags"]);
const SANDBAG_AFTER = 0.5; // run seconds wet: about when a watching player sees a home in trouble

/** Plays one strategy through a whole year and returns its score. */
export function playBot(seed: number, strategy: string): Score & { fields: number } {
  const year = createYear(seed);
  STRATEGIES[strategy](year);
  const reacts = SANDBAGGERS.has(strategy);
  while (year.game.mode !== "over") {
    if (year.game.mode === "planning") act(year, { type: "start" });
    advanceYear(year, reacts ? 24 : 480);
    if (reacts) for (const h of year.game.homes) if (!h.loss && !h.sandbag && h.wet >= SANDBAG_AFTER) act(year, { type: "sandbag", home: h.id });
  }
  const { homesSaved, harvest, earthUsed } = year.game.result!;
  return { homesSaved, harvest, earthUsed, fields: year.game.farms.length };
}
