import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { kernel } from "../../src/reach/kernel.ts";
import { advance, barrier, exposure, makeRun, protect, start, surveyYear } from "../../src/reach/season.ts";
import { action, centre, compare, index, match } from "../../src/reach/plan.ts";
import { crossings, riverFields } from "../../src/reach/siting.ts";
import { waterOnHome } from "../../src/houses.ts";
const wasm = new WebAssembly.Module(readFileSync(new URL("../../src/reach/pipes.wasm", import.meta.url)));
export const kernels = () => ({ live: kernel(wasm), survey: kernel(wasm, true) });
const blank = () => Array(5).fill(0);
const band = (v, low, high) => (v >= high ? 2 : v >= low ? 1 : 0);
const homeDepth = (h, sim) => waterOnHome(h, 256, sim.depth);

// Clone every mutable physical array, including face flux, once. Restore
// before each trial and construct a fresh game (no shared crop damage).
function trials(m, year, sim, live) {
  const arrays = [sim.depth, sim.terrain, sim.reach.out, ...Object.values(live).filter(ArrayBuffer.isView)];
  const saved = arrays.map((a) => a.slice());
  const input = sim.reach.input,
    loss = sim.reach.sim.evaporationLoss;
  return () => {
    arrays.forEach((a, i) => a.set(saved[i]));
    sim.reach.input = input;
    sim.reach.sim.evaporationLoss = loss;
    return makeRun(m, year, sim);
  };
}
function shower({ sim, match: { level } }) {
  const peak = blank(),
    spell = blank(),
    duration = blank();
  sim.evaporation = 0;
  for (let t = 0; t < 360; t++) {
    sim.rain = t < 240 ? 0.0084 : 0;
    sim.step(0.05, 4);
    for (const h of level.homes) {
      const i = h.id,
        d = homeDepth(h, sim);
      peak[i] = Math.max(peak[i], d);
      spell[i] = d >= 0.3 ? spell[i] + 1 : 0;
      duration[i] = Math.max(duration[i], spell[i]);
    }
  }
  for (const h of level.homes) {
    h.mark = Math.min(6, Math.floor(peak[h.id] / 0.075));
    h.standing = Math.floor(duration[h.id] / 36);
  }
  level.allowance = level.homes.filter((h) => h.mark >= 4).length >= 2 ? 2 : 1;
}
// Survey the valley with one dam, or with none.
function preview(run, site) {
  const { sim, game } = run;
  const discs = game.farms.map((f) => {
    const inside = [],
      reach = [];
    for (let y = -10; y <= 10; y++)
      for (let x = -10; x <= 10; x++) {
        const i = index(f) + y * 256 + x;
        if (x * x + y * y <= 25) inside.push(i);
        if (x * x + y * y <= 100) reach.push(i);
      }
    return { inside, reach };
  });
  const before = sim.depth.slice();
  if (site) barrier(run, site, true);
  const dry = blank(),
    flood = blank(),
    high = blank(),
    cur = blank(),
    standing = blank(),
    spell = blank();
  for (const [stage, [seconds, rain, evap]] of [
    [12, 0, 0.0004],
    [32, 0, 0.002],
    [14, 0.014, 0],
    [16, 0, 0.0004],
  ].entries()) {
    sim.rain = rain;
    sim.evaporation = evap;
    for (let j = 0; j < seconds * 12; j++) {
      sim.step(0.05, 4);
      const depth = sim.depth;
      for (const [i, { inside, reach }] of discs.entries()) {
        cur[i] = stage === 1 && !reach.some((z) => depth[z] >= 0.3) ? cur[i] + 1 : 0;
        dry[i] = Math.max(dry[i], cur[i]);
        standing[i] = inside.reduce((a, z) => a + depth[z], 0) / inside.length >= 0.6 ? standing[i] + 1 : 0;
        flood[i] = Math.max(flood[i], standing[i]);
      }
      for (const h of game.homes) {
        const i = h.id;
        spell[i] = homeDepth(h, sim) >= 0.45 ? spell[i] + 1 : 0;
        high[i] = Math.max(high[i], spell[i]);
      }
    }
    if (stage === 1 && site) {
      const c = centre(site);
      for (let i = 0; i < before.length; i++) {
        const x = (i % 256) - c.x,
          y = (i >> 8) - c.y;
        if (Math.hypot(x, y) > 24 || ((i % 256) + (i >> 8)) % 3) continue;
        const along = site.direction * (site.dy ? x : y);
        if (along < 0 && sim.depth[i] > 0.28 && sim.depth[i] > before[i] + 0.12) site.pool.push(i);
        if (along > 0 && before[i] >= 0.3 && sim.depth[i] < 0.24) site.exposed.push(i);
      }
    }
  }
  return {
    fields: discs.map((_, i) => ({ dry: band(dry[i], 48, 192), flood: band(flood[i], 36, 144) })),
    houses: game.homes.filter((h) => high[h.id] >= 36).map((h) => h.id),
  };
}
export function difference(a, b) {
  return (
    Math.sign(a.homesSaved - b.homesSaved) ||
    Number(a.harvest > b.harvest * 1.05) - Number(b.harvest > a.harvest * 1.05)
  );
}
export const swings = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 0.05 * Math.max(v, b[i])).length;
function evaluate(run, site) {
  const { match: m, game: g } = run;
  const trace = [];
  assert(start(run, action(m, { site: site.id, raised: [] })));
  advance(run, Infinity, () => trace.push(g.homes.map((h) => homeDepth(h, run.sim))));
  assert(Math.abs(run.sim.reach.balance().residual) < 1);
  // Foundations and bags never change flow. Sweep every subset over the
  // same depth history, using the live exposure and allocation functions.
  function score(mask, bags = 3) {
    const raised = g.homes.filter((h) => (mask >> h.id) & 1).map((h) => h.id);
    const state = {
      homes: g.homes.map((h) => ({ id: h.id, wet: 0, light: 0, raised: raised.includes(h.id) })),
      sandbags: bags,
    };
    for (const [t, depth] of trace.entries()) {
      for (const h of state.homes) if (exposure(h, depth[h.id], (t + 1) % 1200 === 0)) h.loss = true;
      protect(state, t + 1);
    }
    return { raised, homesSaved: state.homes.filter((h) => !h.loss).length, harvest: g.harvest };
  }
  const plans = Array.from({ length: 32 }, (_, mask) => mask).filter(
    (mask) => mask.toString(2).split("1").length <= m.level.allowance + 1,
  );
  const scores = plans.map((mask) => score(mask));
  assert.equal(scores[0].homesSaved, g.result.homesSaved);
  const full = scores.filter((s) => s.raised.length === m.level.allowance);
  return {
    site,
    grain: g.farms.map((f) => f.grain),
    varies: new Set(full.map((s) => s.homesSaved)).size > 1,
    scores,
    best: [...scores].sort(compare)[0],
    noBags: plans.map((mask) => score(mask, 0)),
  };
}
function bots(level, choices) {
  const low = [...level.homes].sort((a, b) => a.above - b.above || a.id - b.id);
  const priority = [...low].sort((a, b) => b.mark - a.mark || b.standing - a.standing);
  const risk = (s) => s.fields.reduce((a, f) => a + f.dry + f.flood, 0);
  const first = choices[0],
    clue = [...choices].sort(
      ({ site: a }, { site: b }) => a.houses.length - b.houses.length || risk(a) - risk(b),
    )[0];
  const get = (choice, order, bags = true) =>
    (bags ? choice.scores : choice.noBags).find(
      (s) =>
        s.raised.length === level.allowance &&
        order.slice(0, level.allowance).every((h) => s.raised.includes(h.id)),
    );
  const a = get(first, low),
    b = get(clue, priority);
  return {
    simple: a,
    clue: b,
    site: clue.site.id,
    win: difference(b, a),
    dam: difference(b, get(first, priority)),
    house: difference(b, get(clue, low)),
    noBagWin: difference(get(clue, priority, false), get(first, low, false)),
    best: choices.map((c) => c.best).sort(compare)[0],
    fields: choices.map((c) => c.grain),
  };
}
export function generate(seed) {
  const k = kernels();
  const { year, sim } = surveyYear(seed, k);
  const { surface } = riverFields(year);
  const farms = year.game.farms.map(({ x, y }) => ({ x, y }));
  const homes = year.game.homes.map(({ id, x, y }) => ({
    id,
    x,
    y,
    above: +(sim.terrain[y * 256 + x] - surface[y * 256 + x]).toFixed(2),
  }));
  if (farms.length !== 5 || homes.length !== 5) return { seed, reject: "settlement" };
  const sites = crossings(year, sim);
  if (sites.length < 2) return { seed, reject: "crossings", count: sites.length };
  const level = { seed, farms, homes, sites };
  const fresh = trials(match(level, null), year, sim, k.live);
  shower(fresh());
  const rows = sites.map((s) => evaluate(fresh(), s));
  const pairs = [];
  for (const [i, a] of rows.entries())
    for (const b of rows.slice(i + 1)) {
      if (a.varies && b.varies && difference(a.best, b.best) && swings(a.grain, b.grain) >= 2) pairs.push([a, b]);
    }
  if (!pairs.length) return { seed, reject: "effects", count: sites.length };
  const choices = pairs.length === 3 ? rows : pairs[0];
  level.sites = choices.map((c) => c.site);
  for (const site of level.sites) Object.assign(site, preview(fresh(), site));
  level.alone = preview(fresh());
  return { seed, level, ...bots(level, choices) };
}
