import assert from "node:assert/strict";
import test from "node:test";
import { act, advanceYear, createYear, leftAlone, quote, type YearRun } from "../src/year.ts";
import { BANK_HEIGHT, SEASON_STEPS } from "../src/tuning.ts";

const hash = (a: Float32Array) => {
  let h = 2166136261;
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return h >>> 0;
};

/** Plays the season in batches of the given size and returns how many calls it took. */
function playSeason(year: YearRun, batch: number) {
  let calls = 0;
  while (year.game.mode === "playing") { advanceYear(year, batch); calls++; }
  return calls;
}

test("a year is three seasons, each planned with the water still and then played", () => {
  const year = createYear(42);
  const g = year.game;
  assert.equal(g.mode, "planning");
  assert.equal(g.season, 0);
  assert.equal(g.time, 0);

  // Thinking takes no water steps, however long it lasts.
  const still = hash(year.sim.depth);
  advanceYear(year, 5000);
  assert.equal(hash(year.sim.depth), still);
  assert.equal(year.played, 0);

  assert.ok("rect" in act(year, { type: "dig", x: 128, y: 200, radius: 6, amount: 1 }));
  assert.equal(g.result, null);
  assert.deepEqual(act(year, { type: "start" }), { rect: null });
  assert.equal(g.mode, "playing");
  assert.ok("problem" in act(year, { type: "start" }));
  assert.ok("problem" in act(year, { type: "fill", x: 128, y: 200, radius: 6, amount: 1 }));
  assert.ok("problem" in act(year, { type: "plant", x: 128, y: 200 }));

  for (const season of [0, 1, 2]) {
    if (season > 0) {
      assert.equal(g.mode, "planning");
      assert.equal(g.season, season);
      const before = hash(year.sim.depth);
      advanceYear(year, 100);
      assert.equal(hash(year.sim.depth), before, "the water waits for the player");
      act(year, { type: "start" });
    }
    playSeason(year, 997); // a batch that doesn't divide the season, to check the season ends exactly
    assert.equal(year.played, (season + 1) * SEASON_STEPS);
    assert.equal(g.time, (season + 1) * 100);
  }
  assert.equal(g.mode, "over");
  assert.equal(g.ended, true);
  const r = g.result!;
  assert.deepEqual({ day: r.day, year: r.year, seed: r.seed }, { day: "practice", year: 0, seed: 42 });
  assert.equal(r.homesSaved, g.homes.filter((h) => !h.loss).length);
  assert.equal(r.harvest, g.harvest);
  assert.equal(r.earthUsed, g.earth.used);
  assert.ok(r.earthUsed > 0);
  for (let s = 0; s < 3; s++) {
    const lost = g.losses.filter((l) => l.atSec > s * 100 && l.atSec <= (s + 1) * 100);
    assert.equal(r.seasons[s], lost.some((l) => l.kind === "home") ? "🔴" : lost.length ? "🟡" : "🟢");
  }
  assert.ok("problem" in act(year, { type: "start" }));
  assert.ok("problem" in act(year, { type: "dig", x: 100, y: 100, radius: 6, amount: 1 }));
});

test("actions outside the valley or with a broken brush are refused", () => {
  const year = createYear(5);
  assert.ok("problem" in act(year, { type: "dig", x: -40, y: 10, radius: 6, amount: 1 }));
  assert.ok("problem" in act(year, { type: "fill", x: 10, y: Number.NaN, radius: 6, amount: 1 }));
  assert.ok("problem" in act(year, { type: "fill", x: 10, y: 10, radius: 0, amount: 1 }));
  assert.ok("problem" in act(year, { type: "fill", x: 10, y: 10, radius: 6, amount: Infinity }));
});

test("the batch sizes the caller uses do not change the season", () => {
  const a = createYear(777), b = createYear(777);
  for (const year of [a, b]) {
    let planted = 0;
    for (let x = 30; x < 230 && planted < 3; x += 7) for (let y = 120; y < 230 && planted < 3; y += 9) if ("rect" in act(year, { type: "plant", x, y })) planted++;
    assert.equal(planted, 3);
    act(year, { type: "start" });
  }
  playSeason(a, 16);
  playSeason(b, 1013);
  assert.equal(hash(a.sim.depth), hash(b.sim.depth));
  assert.deepEqual(a.game, b.game);
});

test("earth can be moved beside a home but never under it", () => {
  const year = createYear(42);
  const h = year.game.homes[0];
  const ground = year.sim.terrain.slice();
  assert.deepEqual(act(year, { type: "fill", x: h.x + 3, y: h.y, radius: 6, amount: 1 }), { problem: "Too close to a home" });
  assert.deepEqual(year.sim.terrain, ground);
  assert.ok("rect" in act(year, { type: "fill", x: h.x + 8, y: h.y, radius: 6, amount: 1 }));
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const i = (h.y + dy) * 256 + h.x + dx;
    assert.equal(year.sim.terrain[i], ground[i], "the home's own ground did not move");
  }
});

test("holding Fill in one place builds a bank of limited height, not a spire", () => {
  const year = createYear(42);
  const h = year.game.homes[0];
  const x = h.x + 10, y = h.y, ground = year.sim.terrain.slice();
  let accepted = 0;
  for (let k = 0; k < 60; k++) if ("rect" in act(year, { type: "fill", x, y, radius: 3, amount: 0.5 })) accepted++;
  assert.ok(accepted > 20, "the strokes were accepted");
  let top = 0;
  for (let i = 0; i < ground.length; i++) top = Math.max(top, year.sim.terrain[i] - ground[i]);
  assert.ok(Math.abs(top - BANK_HEIGHT) < 1e-4, `raised ${top}, the cap is ${BANK_HEIGHT}`);
});

test("a quote names the earth an action would cost and changes nothing", () => {
  const year = createYear(42);
  const h = year.game.homes[0];
  const stroke = { type: "fill" as const, x: h.x + 10, y: h.y, radius: 5, amount: 1 };
  const ground = year.sim.terrain.slice(), records = year.record.actions.length;
  const q = quote(year, stroke);
  assert.ok("cost" in q && q.cost > 0);
  assert.deepEqual(year.sim.terrain, ground);
  assert.equal(year.game.earth.used, 0);
  assert.equal(year.record.actions.length, records);
  act(year, stroke);
  assert.ok(Math.abs(year.game.earth.used - q.cost) < 1e-9, "act charges what the quote said");
  assert.deepEqual(quote(year, { ...stroke, x: h.x + 2 }), { problem: "Too close to a home" });
});

test("the valley left alone loses the homes the river reaches, each with a sentence", () => {
  const alone = leftAlone(42);
  assert.equal(alone.homesSaved + alone.losses.length, 5);
  assert.ok(alone.losses.length > 0 && alone.losses.length < 5, "seed 42 left alone keeps some homes and loses some");
  for (const l of alone.losses) assert.match(l.reason, /^The .+ home flooded/);
});
