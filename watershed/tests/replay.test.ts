import assert from "node:assert/strict";
import test from "node:test";
import { act, advanceYear, createYear, replayYear, type YearRecord } from "../src/year.ts";
import { seededRandom } from "../src/random.ts";

const hash = (a: Float32Array) => {
  let h = 2166136261;
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return h >>> 0;
};

test("a recorded year replays to the identical result", () => {
  const year = createYear(20261220);
  const rand = seededRandom(9);
  // A player: a few fields and strokes before each season, the water run in uneven batches.
  while (year.game.mode !== "over") {
    if (year.game.mode === "planning") {
      for (let k = 0; k < 40; k++) {
        const x = 20 + rand() * 216, y = 100 + rand() * 140;
        if (rand() < 0.15) act(year, { type: "plant", x, y });
        else act(year, { type: rand() < 0.5 ? "dig" : "fill", x, y, radius: 6, amount: rand() * 0.5 });
      }
      act(year, { type: "start" });
    }
    advanceYear(year, 1 + Math.floor(rand() * 40));
  }
  const record: YearRecord = JSON.parse(JSON.stringify(year.record));
  assert.equal(record.actions.filter((a) => a.action.type === "start").length, 3);
  assert.ok(record.actions.length > 30);

  const again = replayYear(record);
  assert.deepEqual(again.game, year.game);
  assert.equal(hash(again.sim.depth), hash(year.sim.depth));
  assert.equal(hash(again.sim.terrain), hash(year.sim.terrain));
  assert.equal(again.game.result!.year, 1, "20 December 2026 is Year 1");
  assert.equal(again.game.result!.day, "2026-12-20");
});

test("a record that doesn't fit the year is refused, not replayed differently", () => {
  assert.throws(() => replayYear({ seed: 42, actions: [{ step: 100, action: { type: "start" } }] }), /step/);
  assert.throws(() => replayYear({ seed: 42, actions: [{ step: 0, action: { type: "plant", x: 1, y: 1 } }] }), /refused/);
});
