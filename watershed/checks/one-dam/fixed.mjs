import { test } from "node:test";
import assert from "node:assert/strict";
import { challengeAt } from "../../src/daily.ts";
import { comparison, historyFor, levels, resolve, save, share } from "../../src/reach/calendar.ts";
import { action, change, centre, compare, index, point, tally, valid } from "../../src/reach/plan.ts";
import { advance, control, exposure, prepare, protect, replay, start } from "../../src/reach/season.ts";
import { at, Catchment } from "../../src/reach/domain.ts";
import { updateFarms } from "../../src/farms.ts";
import { waterOnHome } from "../../src/houses.ts";
import { difference, kernels, swings } from "./generate.mjs";

const m = resolve(20270103, false),
  { level } = m;
const first = level.sites[0],
  second = level.sites[1];
const a = action(m, { site: first.id, raised: [1, 0] });
const blank = { site: null, raised: [] };
test("UTC assignment, practice isolation and demo fallback", () => {
  assert.equal(m.daily.year, 15);
  assert.equal(level.seed, 42);
  const midnight = Date.UTC(2027, 0, 4);
  assert.deepEqual(resolve(challengeAt(midnight - 1).seed, false), m);
  assert.equal(resolve(challengeAt(midnight).seed, false).daily.year, 16);
  assert.equal(resolve(20270103, true).daily, null);
  assert(!valid(resolve(42, true), a));
  assert.match(share(m, { homesSaved: 4, harvest: 1 }), /^Watershed, Year 15/);
  assert(levels.some((l) => l.sites.length === 3));
  assert.equal(new Set(levels.map((l) => l.seed)).size, levels.length);
  for (const l of levels) {
    assert.equal(l.homes.length, 5);
    assert.equal(l.farms.length, 5);
    assert.equal(l.allowance, l.homes.filter((h) => h.mark >= 4).length >= 2 ? 2 : 1);
    assert([2, 3].includes(l.sites.length));
    for (const [i, s] of l.sites.entries()) {
      assert.equal(s.fields.length, 5);
      for (const b of l.sites.slice(i + 1)) {
        assert.notEqual(s.field, b.field);
        assert(Math.hypot(centre(s).x - centre(b).x, centre(s).y - centre(b).y) >= 24);
      }
    }
  }
});
test("the grown calendar keeps past days and repeats nothing until every valley has had one", () => {
  const seed = (year) => resolve(challengeAt(Date.UTC(2026, 11, 19 + year)).seed, false).level.seed;
  // Valleys already played before the calendar grew.
  assert.deepEqual([1, 2, 3, 4, 5].map(seed), [20261220, 20270102, 20280101, 20280102, 20280106]);
  const cycle = Array.from({ length: levels.length + 1 }, (_, i) => 6 + i).filter((year) => year !== 15).map(seed);
  assert.equal(new Set(cycle).size, levels.length);
  assert.deepEqual(cycle.slice(0, levels.length - 24), levels.slice(24).map((l) => l.seed));
  // Among the new valleys, Basin turns up at least every fourth day.
  const kinds = levels.slice(24).map((l) => (l.seed >= 2 ** 32 ? "b" : "a")).join("");
  assert(kinds.includes("b") && !kinds.includes("aaaa"));
});
test("the tally shows every home and field once, worst first", () => {
  const level = levels.find((l) => l.seed === 5126274832), site = level.sites[0].id;
  const lost = "likely lost", risk = "at risk", fine = "no trouble forecast";
  assert.deepEqual(tally(level, { site, raised: [] }), { homes: [lost, risk, risk, risk, fine], fields: [lost, risk, risk, fine, fine] });
  const [id] = level.sites[0].houses;
  assert.deepEqual(tally(level, { site, raised: [id] }).homes, [risk, risk, risk, "raised", fine]);
});
test("undo, replace, cap, bad IDs, versions and missing site", () => {
  let p = change(level, blank, "home", 0);
  p = change(level, p, "site", first.id);
  p = change(level, p, "site", second.id);
  assert.equal(p.site, second.id);
  p = change(level, p, "site", second.id);
  assert.deepEqual(change(level, p, "home", 0), blank);
  assert(valid(m, a));
  assert(valid(m, { ...a, raised: [] }));
  for (const wrong of [
    null,
    { ...a, plan: 0 },
    { ...a, solver: "legacy" },
    { ...a, challenge: "yesterday" },
    { ...a, site: null },
    { ...a, site: 42 },
    ...[[-1], [5], [0, 1, 2], [0, 0], null, ["1"]].map((raised) => ({ ...a, raised })),
  ])
    assert(!valid(m, wrong));
  assert.equal(change(level, a, "home", 2), a);
});
test("exact ties, unrounded grain, first history and honest comparisons", () => {
  const s = { homesSaved: 4, harvest: 800 },
    t = { ...s, harvest: 800.0001 },
    u = { homesSaved: 5, harvest: 0 };
  assert.equal(compare(s, { ...s }), 0);
  assert(compare(t, s) < 0 && compare(u, t) < 0);
  assert.equal(difference(s, t), 0);
  assert.equal(difference(u, s), 1);
  assert.equal(difference(s, u), -1);
  assert.equal(swings([0, 95, 94], [0, 100, 100]), 1);
  assert.match(comparison(s, u), /fewer/);
  assert.match(comparison(s, s), /same grain/);
  assert.match(comparison(s, null), /unavailable/);
  const db = new Map([["watershed:daily:v1:2027-01-03", "legacy"]]);
  const store = { getItem: (k) => db.get(k) ?? "{", setItem: (k, v) => db.set(k, v) };
  assert.equal(historyFor(m, store), null);
  for (const score of [s, t, u, s]) save(m, store, { record: a, score });
  const saved = historyFor(m, store);
  assert.deepEqual(saved.first.score, s);
  assert.deepEqual(saved.best.score, u);
  assert.equal(db.size, 2);
  save(
    m,
    {
      getItem() {
        throw Error();
      },
      setItem() {
        assert.fail();
      },
    },
    { record: a, score: s },
  );
  assert.equal(historyFor(m, undefined), null);
});
function home(id, raised = false) {
  return { id, light: 0, wet: 0, loss: null, raised };
}
test("3×3 measurement, exact threshold, recovery, simultaneous and raised losses", () => {
  assert.equal(waterOnHome({ x: 1, y: 1 }, 3, Float32Array.of(0, 0, 0, 0, 9, 0, 0, 0, 0)), 1);
  for (const h of [home(0), home(1, true)]) {
    const depth = 0.3 + Number(h.raised);
    for (let t = 0; t < 35; t++) assert(!exposure(h, depth, false));
    for (let t = 0; t < 36; t++) assert(!exposure(h, depth - 1e-6, false));
    assert.equal(h.wet, 0);
    for (let t = 0; t < 35; t++) assert(!exposure(h, depth, false));
    assert(exposure(h, depth, false));
  }
});
test("five simultaneous losses are counted once, including lifted homes", () => {
  const game = {
    mode: "playing",
    time: 0,
    season: 0,
    farms: [],
    losses: [],
    sandbags: 3,
    homes: [0, 1, 2, 3, 4].map((id) => ({ ...home(id, id < 2), x: 10 * id + 2, y: 3 })),
  };
  const sim = { depth: new Float32Array(65536).fill(2), step() {} };
  const run = { game, sim, played: 0, phases: [{ kind: "storm", start: 0, end: 300 }] };
  advance(run, 143);
  assert.equal(game.losses.length, 0);
  advance(run, 1);
  assert.deepEqual(
    game.losses.map((h) => h.atSec),
    [3, 3, 3, 3, 3],
  );
  advance(run, 13);
  assert.equal(game.losses.length, 5);
});
test("bright window every 15 ticks, stable order, three bags and season reset", () => {
  const g = { homes: [0, 1, 2, 3, 4].map((id) => home(id)), sandbags: 3 };
  for (let tick = 1; tick <= 60; tick++) {
    for (const h of g.homes) exposure(h, 0.31, false);
    protect(g, tick);
    if (tick === 14) assert.equal(g.sandbags, 3);
    if (tick === 15) assert.equal(g.homes[0].sandbag, 0.15);
  }
  assert.equal(g.sandbags, 0);
  assert(g.homes.slice(0, 3).every((h) => h.sandbag === 0.15));
  g.sandbags = 3;
  protect(g, 1200);
  assert.equal(g.sandbags, 3);
  exposure(g.homes[4], 0.8, true);
  assert.equal(g.homes[4].light, 0);
});
test("drought, damp recovery, inundation and no grain from dead fields", () => {
  const sim = { n: 256, terrain: new Float32Array(65536), depth: new Float32Array(65536) };
  for (const depth of [0, 1]) {
    const fields = Array.from({ length: 5 }, () => ({ x: 15, y: 15, health: 0.6, state: "damp" }));
    sim.depth.fill(0);
    updateFarms(sim, fields, 1, 2.5);
    const health = fields[0].health;
    const earned = updateFarms(sim, fields, 1, 0);
    assert(earned > 0 && fields[0].health > health);
    sim.depth.fill(depth);
    updateFarms(sim, fields, 20, 2.5);
    assert(fields.every((f) => f.state === "dead" && f.cause === (depth ? "drowned" : "withered")));
    assert.equal(earned + updateFarms(sim, fields, 50, 0), earned);
  }
});
test("no flow and extreme rain conserve mass including outlets", () => {
  const r = new Catchment(42, undefined, kernels().live);
  r.sim.springs = [];
  r.sim.evaporation = 0;
  r.sim.depth.fill(0);
  r.initial = 0;
  r.run(60);
  assert.equal(r.sim.volume(), 0);
  r.sim.rain = 0.14;
  r.run(400);
  const b = r.balance();
  assert(b.release > 0 && Math.abs(b.residual) < b.input * 1e-5);
  assert(r.sim.depth.every((d) => Number.isFinite(d) && d >= 0));
});
test("coupled fixture, previews, duplicate commitment and autumn restoration", () => {
  const { run } = prepare(m, kernels()),
    { sim } = run;
  const depth = sim.depth.slice(),
    before = sim.reach.balance();
  for (let i = 0; i < 20; i++) change(level, blank, "site", first.id);
  advance(run, 50);
  assert(!start(run, { ...a, site: -1 }));
  assert.equal(run.played, 0);
  assert.deepEqual(sim.terrain, run.bed);
  assert(start(run, a));
  assert(!start(run, a));
  assert.deepEqual(sim.depth, depth);
  assert.deepEqual(sim.reach.balance(), before);
  advance(run, 9599);
  assert.equal(run.game.season, 1);
  for (let i = 0; i < first.length; i++) {
    const p = point(first, i);
    assert.equal(sim.reach.sim.terrain[at(p.x, p.y)], Math.fround(first.crest));
    assert.equal(sim.terrain[index(p)], Math.fround(first.crest));
  }
  advance(run, 6);
  assert.deepEqual(sim.terrain, run.bed);
  assert.equal(run.game.season, 2);
  advance(run, Infinity);
  assert.equal(run.played, 14400);
  assert.deepEqual(run.game.result, { homesSaved: 4, harvest: 531.3247902305812 });
  assert(Math.abs(sim.reach.balance().residual) < 1);
  if (process.env.FULL) {
    const r = replay(m, a, kernels(), 1013);
    assert.deepEqual(r.game, run.game);
    assert.deepEqual(r.sim.depth, sim.depth);
    const { run: c } = prepare(m, kernels());
    assert.deepEqual(c.sim.terrain, run.bed);
    assert.deepEqual(c.phases, run.phases);
    assert.deepEqual(c.sim.depth, depth);
    assert.equal(c.game.sandbags, 3);
    assert(c.game.homes.every((h) => !h.raised));
    control(c);
    advance(c, Infinity);
    assert.deepEqual(c.bed, c.sim.terrain);
    assert.deepEqual(c.game.result, { homesSaved: 1, harvest: 369.84017581263487 });
  }
});
