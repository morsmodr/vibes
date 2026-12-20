import assert from "node:assert/strict";
import test from "node:test";
import { placeHomes, soakHome, waterOnHome, type Home } from "../src/houses.ts";
import { createWorld } from "../src/game.ts";
import { act, advanceYear, createYear } from "../src/year.ts";
import { HOME } from "../src/tuning.ts";

const n = 32;
const home = (): Home => ({ id: 0, x: 10, y: 10, name: "riverside", wet: 0, loss: null });
const flood = (depth: number) => new Float32Array(n * n).fill(depth);

test("a home on dry ground stays dry, and zero time changes nothing", () => {
  const h = home();
  for (let k = 0; k < 100; k++) assert.equal(soakHome(h, n, flood(0), 1), false);
  assert.equal(h.wet, 0);
  assert.equal(soakHome(h, n, flood(5), 0), false);
  assert.equal(h.wet, 0);
});

test("a brief splash is survivable and dries away", () => {
  const h = home();
  assert.equal(soakHome(h, n, flood(HOME.floodDepth + 0.1), HOME.floodSeconds * 0.6), false);
  soakHome(h, n, flood(0), HOME.floodSeconds * 0.6);
  assert.equal(h.wet, 0);
  assert.equal(soakHome(h, n, flood(HOME.floodDepth + 0.1), HOME.floodSeconds * 0.6), false, "drying reset it");
});

test("sustained flooding loses the home whether it comes in one tick or many", () => {
  const once = home(), many = home();
  assert.equal(soakHome(once, n, flood(1), HOME.floodSeconds), true);
  let lostAt = -1;
  for (let k = 1; k <= 40 && lostAt < 0; k++) if (soakHome(many, n, flood(1), HOME.floodSeconds / 20)) lostAt = k;
  assert.equal(lostAt, 20);
  many.loss = { atSec: 1, reason: "x" };
  assert.equal(soakHome(many, n, flood(1), 10), false, "a lost home is not lost again");
  assert.equal(waterOnHome(many, n, flood(0.5)), 0.5);
});

test("five homes, the same for everyone, on dry level ground a flood can reach", () => {
  for (const seed of [42, 777, 5]) {
    const world = createWorld(256, seed);
    const { terrain, depth } = world.sim;
    const homes = placeHomes(seed, 256, terrain, depth);
    assert.deepEqual(placeHomes(seed, 256, terrain, depth), homes, "placement depends only on the seed");
    assert.equal(homes.length, 5);
    assert.deepEqual(homes.map((h) => h.id), [0, 1, 2, 3, 4]);
    assert.equal(new Set(homes.map((h) => h.name)).size, 5, `names tell homes apart: ${homes.map((h) => h.name)}`);
    for (const h of homes) {
      assert.ok(waterOnHome(h, 256, depth) < HOME.dryDepth, "starts dry");
      for (const o of homes) if (o !== h) assert.ok(Math.hypot(o.x - h.x, o.y - h.y) >= HOME.spacing, "spaced apart");
      // Some water within reach that stands no more than maxHeight below the home.
      let reachable = false;
      for (let y = h.y - HOME.maxDistance; y <= h.y + HOME.maxDistance; y++) for (let x = h.x - HOME.maxDistance; x <= h.x + HOME.maxDistance; x++) {
        const i = y * 256 + x;
        if (depth[i] >= 0.3 && terrain[h.y * 256 + h.x] - (terrain[i] + depth[i]) <= HOME.maxHeight) reachable = true;
      }
      assert.ok(reachable, `home ${h.id} on seed ${seed} is out of a flood's reach`);
    }
  }
});

test("every loss in a year has one sentence naming what the player saw", () => {
  const year = createYear(5);
  assert.ok("problem" in act(year, { type: "plant", x: year.game.homes[0].x + 3, y: year.game.homes[0].y }), "no field on a home");
  while (year.game.mode !== "over") {
    if (year.game.mode === "planning") act(year, { type: "start" });
    advanceYear(year, 480);
  }
  const lost = year.game.homes.filter((h) => h.loss);
  assert.ok(lost.length > 0, "seed 5 loses a home when nobody acts");
  assert.equal(year.game.losses.filter((l) => l.kind === "home").length, lost.length, "each home is lost once");
  for (const l of year.game.losses) {
    assert.match(l.reason, /^The [a-z ]+ (home flooded|field drowned|field withered)[^.]* (spring|summer|autumn|beside it)[a-z ]*\.$/);
  }
  const times = year.game.losses.map((l) => l.atSec);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});
