// Frozen series begins after the last study date (October 23, 2027).
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { challengeAt } from "../../src/daily.ts";
import { landscapeOf, landscapeSeed } from "../../src/view/landscape.ts";
import { version } from "../../src/reach/plan.ts";
import { generate } from "./generate.mjs";

const date = (i) => challengeAt(Date.UTC(2028, 0, 1 + i)).seed;
const folder = ".local/" + version.plan + "-survey/";
const file = (seed) => folder + seed + ".json";
const load = (seed) => JSON.parse(readFileSync(file(seed)));
const development = [
  20270103,
  42,
  777,
  5,
  ...[42, 777, 5, 9, 15, 23, 64, 91].map((n) => landscapeSeed(n, "basin")),
  ...Array.from({ length: 15 }, (_, i) => challengeAt(Date.UTC(2026, 11, 20 + i)).seed),
];
function tally(rows, key) {
  return [1, 0, -1].map((v) => rows.filter((r) => r[key] === v).length);
}
function report(rows) {
  const accepted = rows.filter((r) => r.level),
    first = accepted.slice(0, 20);
  console.log({
    dates: rows.length,
    coverage: accepted.length,
    winsCloseLosses: tally(first, "win"),
    dam: tally(first, "dam"),
    house: tally(first, "house"),
    withoutBags: tally(first, "noBagWin"),
  });
  return accepted;
}
async function collect(seeds) {
  const queue = [...new Set(seeds.filter((s) => !existsSync(file(s))))];
  await Promise.all(
    Array.from(
      { length: Math.min(queue.length, Number(process.env.JOBS || 4)) },
      () =>
        new Promise((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url));
          worker.on("error", reject);
          function next() {
            if (queue.length) worker.postMessage(queue.shift());
            else worker.terminate().then(resolve);
          }
          worker.on("message", (msg) => {
            console.log(msg);
            next();
          });
          next();
        }),
    ),
  );
  return seeds.map(load);
}
if (!isMainThread) {
  parentPort.on("message", (seed) => {
    const t = Date.now();
    const row = generate(seed);
    writeFileSync(file(seed) + ".tmp", JSON.stringify(row));
    renameSync(file(seed) + ".tmp", file(seed));
    parentPort.postMessage([seed, row.reject ?? "accepted", Math.round((Date.now() - t) / 1000)]);
  });
} else {
  mkdirSync(folder, { recursive: true });
  if (process.argv.includes("--pool")) report(await collect([...new Set(development)]));
  else if (process.argv.includes("--publish")) {
    // Add every surveyed valley to the end of the calendar. Published ones keep their place, since
    // days are assigned by position. Leave out valleys whose clues lead to a worse plan than ignoring them.
    const path = "src/reach/levels.json";
    const { version: made, levels } = JSON.parse(readFileSync(path));
    if (JSON.stringify(made) !== JSON.stringify(version)) throw Error("Survey the published valleys again first");
    const have = new Set(levels.map((l) => l.seed));
    const added = readdirSync(folder)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(folder + f)))
      .filter((r) => r.level?.alone && r.win >= 0 && !have.has(r.seed))
      .sort((a, b) => a.seed - b.seed)
      .map((r) => r.level);
    // Spread each landscape evenly through the days.
    const place = ["alpine", "basin"].flatMap((name) => {
      const all = added.filter((l) => landscapeOf(l.seed) === name);
      return all.map((level, i) => ({ level, at: (i + 0.5) / all.length }));
    });
    levels.push(...place.sort((a, b) => a.at - b.at || a.level.seed - b.level.seed).map((p) => p.level));
    writeFileSync(path, JSON.stringify({ version, levels }) + "\n");
    console.log("Published", levels.length, "valleys,", added.length, "new");
  } else {
    const rows = await collect(Array.from({ length: 100 }, (_, i) => date(i)));
    const first = report(rows);
    while (rows.filter((r) => r.level).length < 20) rows.push(...(await collect([date(rows.length)])));
    if (first.length < 20) report(rows);
    const evidence = rows.map(({ level, ...r }) => ({
      ...r,
      allowance: level?.allowance,
      sites: level?.sites.length,
    }));
    writeFileSync(".local/holdout.json", JSON.stringify(evidence, null, 2) + "\n");
  }
}
