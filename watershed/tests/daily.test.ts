import assert from "node:assert/strict";
import test from "node:test";
import { challengeAt, challengeOfSeed, compareScores, formatResult, homesVsLeftAlone, recordResult, type Result } from "../src/daily.ts";

const first: Result = {
  day: "2027-01-03", year: 15, seed: 20270103, homesSaved: 4, harvest: 847.125, earthUsed: 92, seasons: ["🟢", "🟡", "🔴"],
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
  const today = { day: first.day, year: 15, seed: 20270103, n: 256, backend: "cpu" };
  assert.deepEqual(challengeAt(midnight - 1), { ...today, day: "2027-01-02", year: 14, seed: 20270102 });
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
    JSON.stringify({ first: { ...first, year: undefined }, best: better }),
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

test("Year 1 is 20 December 2026 UTC, and a daily seed knows its year", () => {
  assert.equal(challengeAt(Date.parse("2026-12-20T00:00:00Z")).year, 1);
  assert.equal(challengeAt(Date.parse("2026-12-19T23:59:59Z")).year, 0);
  assert.equal(challengeAt(Date.parse("2026-12-21T12:00:00Z")).year, 2);
  assert.equal(challengeAt(Date.parse("2027-12-20T00:00:00Z")).year, 366);
  assert.deepEqual(challengeOfSeed(20270103), challengeAt(Date.parse("2027-01-03T00:00:00Z")));
  for (const practice of [42, 777, 5, 20261219, 20261232, 20270229, 2.5]) assert.equal(challengeOfSeed(practice), null, `${practice}`);
});

test("share text shows only the year, scores and three season symbols", () => {
  assert.equal(formatResult(first),
    "Watershed, Year 15\n🏡 4/5 homes · 🌾 847.13 harvest · ⛏️ 92 earth moved\n🟢 🟡 🔴");
  assert.equal(formatResult({ ...first, day: "practice", year: 0, seed: 42 }).split("\n")[0], "Watershed, practice valley 42");
});

test("once known, the share text compares homes with the valley left alone", () => {
  assert.equal(formatResult({ ...first, leftAlone: 2 }).split("\n")[1], "🏡 4/5 homes (2 more than left alone) · 🌾 847.13 harvest · ⛏️ 92 earth moved");
  assert.equal(homesVsLeftAlone(3, 4), "1 fewer than left alone");
  assert.equal(homesVsLeftAlone(4, 4), "as many as left alone");
  const s = storage();
  recordResult(s, { ...first, leftAlone: 7 });
  assert.equal(recordResult(s, first).first.leftAlone, undefined, "an impossible left-alone count is not kept");
});
