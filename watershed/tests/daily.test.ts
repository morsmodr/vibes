import assert from "node:assert/strict";
import test from "node:test";
import { challengeAt, compareScores, formatResult, recordResult, type Result } from "../src/daily.ts";

const first: Result = {
  day: "2027-01-03", homesSaved: 4, harvest: 847.125, earthUsed: 92, seasons: ["🟢", "🟡", "🔴"],
};
const better = { ...first, homesSaved: 5, harvest: 100 };

function storage(data = new Map<string, string>()) {
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

test("the UTC boundary selects a new scored CPU world regardless of local offset", () => {
  const midnight = Date.parse("2027-01-03T00:00:00Z");
  const today = { day: first.day, seed: 20270103, n: 256, backend: "cpu" };
  assert.deepEqual(challengeAt(midnight - 1), { ...today, day: "2027-01-02", seed: 20270102 });
  assert.deepEqual(challengeAt(midnight), today);
  assert.deepEqual(challengeAt(Date.parse("2027-01-02T16:00:00-08:00")), today);
  assert.deepEqual(challengeAt(Date.parse("2027-01-04T05:29:59+05:30")), today);
  assert.equal(challengeAt(0).seed, 19700101);
});

test("homes outrank harvest, then exact harvest outranks earth saved", () => {
  const cheaper = { ...first, earthUsed: 91 };
  const richer = { ...first, harvest: first.harvest + 0.001, earthUsed: 150 };
  assert.deepEqual([first, better, cheaper, richer].sort(compareScores), [better, richer, cheaper, first]);
  assert.equal(compareScores(first, { ...first }), 0);
});

test("first and best survive reloads, ties, retries and a run ending after midnight", () => {
  const data = new Map<string, string>();
  const save = (result: Result) => recordResult(storage(data), result);
  assert.deepEqual(save(first), { first, best: first });
  const tomorrow = { ...first, day: "2027-01-04" };
  assert.deepEqual(save(tomorrow), { first: tomorrow, best: tomorrow });
  assert.deepEqual(save(better), { first, best: better });
  assert.deepEqual(save({ ...better, seasons: ["A", "B", "C"] }), { first, best: better });
  assert.deepEqual(save(first), { first, best: better });
  assert.deepEqual(save(tomorrow), { first: tomorrow, best: tomorrow });
  assert.equal(data.size, 2);
});

test("corrupt, invalid or wrong-day records cannot win", () => {
  for (const raw of ["{", "null", JSON.stringify({ first, best: { ...better, seasons: [] } }),
    JSON.stringify({ first, best: { ...better, homesSaved: 6 } }),
    JSON.stringify({ first: { ...better, day: "2027-01-02" }, best: better })]) {
    const store = { ...storage(), getItem: () => raw };
    assert.deepEqual(recordResult(store, first), { first, best: first });
  }
});

test("a read failure never overwrites storage, a write failure still returns the score", () => {
  const fail = () => { throw new Error("storage unavailable"); };
  let writes = 0;
  const unreadable = { getItem: fail, setItem: () => { writes++; } };
  assert.deepEqual(recordResult(unreadable, first), { first, best: first });
  assert.equal(writes, 0);
  const store = storage();
  recordResult(store, first);
  assert.deepEqual(recordResult({ ...store, setItem: fail }, better), { first, best: better });
});

test("share text shows only the day, scores and three season symbols", () => {
  assert.equal(formatResult(first),
    "Watershed · 2027-01-03\n🏡 4/5 homes · 🌾 847.13 harvest · ⛏️ 92 earth moved\n🟢 🟡 🔴");
});
