import assert from "node:assert/strict";
import test from "node:test";
import { act, createYear, quote, replayYear } from "../src/year.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { placeHomes } from "../src/houses.ts";

test("a narrow channel blocks the field but can irrigate it from the grading margin", () => {
  const year = createYear(42);
  const { terrain, depth } = year.sim;
  const action = { type: "plant", x: 128, y: 128 } as const;
  const i = 128 * 256 + 128;
  year.game.homes = [];
  terrain.fill(4);
  depth.fill(0);
  terrain[i+1] = 4.4;
  depth[i+5] = .3;
  const blocked = quote(year, action);
  assert.ok("problem" in blocked && /Water/.test(blocked.problem));
  assert.deepEqual(act(year, action), blocked);
  depth[i+5] = 0;
  depth[i+6] = .35;
  terrain[i+6] = 3;
  terrain[i+5] = 4.15;
  year.phases = [{ kind: "storm", start: 0, end: 12 }, { kind: "drought", start: 12, end: 100 }];
  const before = terrain.slice();
  const q = quote(year, action);
  assert.ok("cost" in q && q.cost > 0 && q.field?.watered);
  assert.match(q.field.outlook, /drought/i);
  assert.match(q.field.outlook, /flood/i);
  assert.deepEqual(terrain, before);
  year.game.earth.limit = q.cost / 2;
  assert.ok("problem" in act(year, action));
  assert.deepEqual(terrain, before);
  year.game.earth.limit = q.cost;
  assert.ok("rect" in act(year, action));
  assert.equal(year.game.earth.used, q.cost);
  assert.equal(terrain[i+5], before[i+5]);
  assert.equal(terrain[i+6], before[i+6]);
  assert.equal(depth[i+6], Math.fround(.35));
  assert.deepEqual(year.game.farms[0].plot, q.field.plot);
  assert.equal(year.game.farms[0].fertility, year.fertility[i]);
  assert.ok("problem" in quote(year, action));
});

test("a cliff cannot support a farm or the fallback homes", () => {
  const year = createYear(5);
  const { n, depth, terrain } = year.sim;
  depth.fill(0);
  year.game.homes = [];
  for (let i = 0; i < terrain.length; i++) terrain[i] = (i % n) * .55;
  assert.ok("problem" in quote(year, { type: "plant", x: 100, y: 150 }));
  assert.equal(placeHomes(5, n, terrain, depth).length, 0);
  terrain.fill(0);
  terrain[150*n + 103] = 1.4;
  assert.ok("problem" in quote(year, { type: "plant", x: 100, y: 150 }));
});

for (const landscape of ["alpine", "basin"]) test(landscape + " fits five affordable fields with all three crops and replays the same grades", () => {
  const year = createYear(landscapeSeed(42, landscape));
  const sites = landscape === "alpine" ? [[100,181],[106,142],[118,217],[97,154],[76,169]]
    : [[91,157],[85,130],[118,124],[88,187],[85,211]];
  for (const [x, y] of sites) {
    const action = { type: "plant", x, y } as const;
    const q = quote(year, action);
    assert.ok("cost" in q && q.field?.watered);
    assert.ok("rect" in act(year, action));
  }
  assert.equal(new Set(year.game.farms.map(f => f.plot?.crop)).size, 3);
  assert.ok(year.game.earth.used < year.game.earth.limit);
  const again = replayYear(year.record);
  assert.deepEqual(again.game, year.game);
  assert.deepEqual(again.sim.terrain, year.sim.terrain);
});
