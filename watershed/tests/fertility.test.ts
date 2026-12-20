import assert from "node:assert/strict";
import test from "node:test";
import { fertilityMap, farmYield } from "../src/fertility.ts";
import { createWorld } from "../src/game.ts";
import { FARM_RADIUS, placementProblem } from "../src/farms.ts";

test("equally healthy farms benefit from low banks more than cliffs or distant sites", () => {
  const n = 16;
  const ground = new Float32Array(n * n).fill(1);
  const depth = new Float32Array(n * n);
  ground[0] = 0;
  depth[0] = 1;
  ground[n] = 3;
  const map = fertilityMap(n, ground, depth);
  const base = 0.8 * 0.25;
  assert.ok(farmYield(base, map, n, 1, 0) > farmYield(base, map, n, 5, 0));
  assert.equal(farmYield(base, map, n, 5, 0), base * 1.25);
  assert.equal(farmYield(base, map, n, 0, 1), base);
  assert.equal(farmYield(base, map, n, 10, 0), base);
  assert.equal(farmYield(0, map, n, 1, 0), 0);
});

test("shallow traces give no bonus and nearby water sources cannot stack", () => {
  const n = 7;
  const ground = new Float32Array(n * n);
  const depth = new Float32Array(n * n).fill(0.01);
  assert.ok(fertilityMap(n, ground, depth).every((m) => m === 1));
  depth.fill(1);
  const centre = 3 * n + 3;
  depth[centre] = 0;
  ground[centre] = 1;
  const map = fertilityMap(n, ground, depth);
  assert.equal(map[centre], Math.fround(1.45));
  assert.ok(map.every((m) => m >= 1 && m <= 1.5));
});

test("later earthworks and changes in water cannot rewrite the original map", () => {
  const n = 12;
  const ground = new Float32Array(n * n);
  const depth = new Float32Array(n * n);
  depth[3] = 0.5;
  const map = fertilityMap(n, ground, depth);
  const original = map.slice();
  assert.deepEqual(map, fertilityMap(n, ground, depth));
  assert.deepEqual(ground, new Float32Array(n * n));
  assert.equal(depth[3], 0.5);
  ground[4] -= 2;
  ground[5] += 3;
  ground.fill(1, 6, 12);
  depth.fill(0);
  depth[100] = 1;
  assert.notDeepEqual(fertilityMap(n, ground, depth), original);
  assert.deepEqual(map, original);
});

test("malformed grids and off-map centres cannot read an adjacent row", () => {
  const map = new Float32Array(4);
  assert.throws(() => fertilityMap(3, map, map), RangeError);
  assert.throws(() => farmYield(1, map, 2, 2, 0), RangeError);
  assert.throws(() => farmYield(1, map, 2, 0.5, 1), RangeError);
});

// Compare initial earning potential only. Survival and earth costs still matter over a year.
test("compare the best legal farm sites across three scored worlds", (t) => {
  const n = 256;
  const bestSites = new Set<number>();
  for (const seed of [42, 777, 5]) {
    const { sim } = createWorld(n, seed);
    const map = fertilityMap(n, sim.terrain, sim.depth);
    const best = { wetCentre: 0, bank: 0, setback: 0, inland: 0 };
    let top = -1;
    for (let i = 0; i < map.length; i++) {
      const x = i % n, y = Math.floor(i / n);
      if (placementProblem(sim, [], x, y)) continue;
      const group = sim.depth[i] >= 0.3 ? "wetCentre"
        : waterWithin(sim.depth, n, x, y, FARM_RADIUS) ? "bank"
        : waterWithin(sim.depth, n, x, y, 10) ? "setback" : "inland";
      best[group] = Math.max(best[group], map[i]);
      if (top === -1 || map[i] > map[top]) top = i;
    }
    assert.equal(best.inland, 1);
    assert.equal(best.wetCentre, 0);
    assert.equal(best.bank, 0, "no field may cover visible water");
    assert.ok(best.setback > best.inland, "fertile dry banks remain playable");
    bestSites.add(top);
    t.diagnostic(`Seed ${seed}: best at (${top % n}, ${Math.floor(top / n)}), multipliers ${JSON.stringify(best)}`);
  }
  assert.equal(bestSites.size, 3);
});

function waterWithin(depth: Float32Array, n: number, x: number, y: number, r: number): boolean {
  for (let yy = Math.max(0, y - r); yy <= Math.min(n - 1, y + r); yy++) {
    for (let xx = Math.max(0, x - r); xx <= Math.min(n - 1, x + r); xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r && depth[yy * n + xx] >= 0.3) return true;
    }
  }
  return false;
}

test("a field's harvest is multiplied by the fertility of the ground it was planted on", async () => {
  const { updateFarms } = await import("../src/farms.ts");
  const { WaterSim } = await import("../src/sim.ts");
  const sim = new WaterSim(256, new Float32Array(256 * 256));
  const plain = { x: 60, y: 60, health: 0.5, state: "dry" as const };
  const rich = { x: 160, y: 160, health: 0.5, state: "dry" as const, fertility: 1.5 };
  const one = updateFarms(sim, [{ ...plain }], 1, 0);
  assert.ok(one > 0);
  assert.ok(Math.abs(updateFarms(sim, [{ ...rich }], 1, 0) - one * 1.5) < 1e-12);
  assert.ok(Math.abs(updateFarms(sim, [{ ...plain }, { ...rich }], 1, 0) - one * 2.5) < 1e-12);
});

test("the year takes each field's fertility from the ground as the year began", async () => {
  const { act, createYear } = await import("../src/year.ts");
  const year = createYear(42);
  const start = year.fertility.slice();
  const sites: [number, number][] = [];
  for (let x = 20; x < 236 && sites.length < 5; x += 9) for (let y = 110; y < 236 && sites.length < 5; y += 9) {
    if ("rect" in act(year, { type: "plant", x, y })) sites.push([x, y]);
  }
  assert.equal(sites.length, 5);
  assert.deepEqual(year.fertility, start, "levelling ground does not move the fertile floodplain");
  year.game.farms.forEach((f, k) => assert.equal(f.fertility, start[sites[k][1] * 256 + sites[k][0]]));
  assert.ok(Math.max(...year.fertility) > 1.3, "some ground is fertile");
});
