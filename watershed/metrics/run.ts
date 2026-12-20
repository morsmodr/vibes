// Watershed metrics: six numbers that say whether the game is good, each checked against a
// target, compared with the last run and appended to metrics/history.jsonl.
//
//   Performance  frame interval p95 while playing; sim time per step
//   Accuracy     water neither created nor lost; same seed gives the same result; dam-break front speed
//   Experience   untended fields neither all live nor all die, so the player's choices matter;
//                no fixed bot strategy wins the year on every seed
//
//   npm run metrics            all seven (about 3 minutes)
//   npm run metrics -- --quick the four that run in seconds

import { execSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WaterSim } from "../src/sim.ts";
import { generateTerrain } from "../src/terrain.ts";
import { DT } from "../src/game.ts";
import { act, advanceYear, createYear } from "../src/year.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { compareScores } from "../src/daily.ts";
import { playBot, STRATEGIES } from "./bots.ts";
import { CHROME, GPU_ARGS } from "./chrome.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HISTORY = join(ROOT, "metrics", "history.jsonl");
const VISIBLE = 0.35; // water depth that reads as water on screen

interface Metric {
  key: string;
  group: "performance" | "accuracy" | "experience";
  label: string;
  value: number;
  unit: string;
  target: [number, number]; // inclusive range
  better: "lower" | "higher" | "closer"; // for the trend arrow; "closer" means closer to the target
}

const results: Metric[] = [];
let loadAtStart = 0; // one-minute load average; timing is unreliable on a busy machine
const record = (m: Metric) => {
  results.push(m);
  process.stderr.write(`  ${m.label}: ${fmt(m.value)} ${m.unit}\n`);
};
const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toPrecision(3));
const SEEDS = [1, 2, 3, 5, 8, 13, 42, 777];

// --- Performance ---

function simStepMs(n: number) {
  const sim = new WaterSim(n, generateTerrain(n, 42));
  sim.rain = 0.004;
  for (let s = 0; s < 300; s++) sim.step(DT); // warm the JIT and fill the map
  let best = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let s = 0; s < 300; s++) sim.step(DT);
    best = Math.min(best, (performance.now() - t0) / 300);
  }
  return best;
}

function performanceMetrics() {
  // 240 steps per second must fit in a fraction of one core: 1 ms per step is a quarter.
  record({ key: "sim_ms_256", group: "performance", label: "Sim step at 256² (Node, best of 5)", value: simStepMs(256), unit: "ms", target: [0, 1.0], better: "lower" });
}

// --- Accuracy ---

/** A basin with a high rim so no water can leave: interior from seeded terrain, rim at 60. */
function basin(n: number) {
  const h = generateTerrain(n, 7);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      h[i] = Math.min(x, y, n - 1 - x, n - 1 - y) < 4 ? 60 : h[i] * 0.5;
    }
  return h;
}

function accuracyMetrics() {
  const n = 256;

  // Conservation: springs pour into a closed basin. Every drop added should still be there.
  // (Rain would also land on the rim and run off the map, so it is left out.)
  {
    const sim = new WaterSim(n, basin(n));
    sim.evaporation = 0;
    const rate = 40;
    sim.springs = [[64, 64], [192, 80], [96, 180], [170, 170]].map(([x, y]) => ({ index: y * n + x, rate }));
    const steps = 4800;
    for (let s = 0; s < steps; s++) sim.step(DT);
    const added = rate * sim.springs.length * DT * steps;
    record({ key: "mass_drift_pct", group: "accuracy", label: "Water created (+) or lost (−) in a closed basin, 20 min of sim time", value: ((sim.volume() - added) / added) * 100, unit: "%", target: [-0.1, 0.1], better: "closer" });
  }

  // Dam break: release a unit-deep reservoir onto a flat, dry bed. Sample the centre
  // row before drainage from the open edges reaches the wave.
  {
    const sim = new WaterSim(n, new Float32Array(n * n));
    sim.evaporation = 0;
    const dam = n / 2, depth = 1;
    for (let y = 0; y < n; y++) sim.depth.fill(depth, y * n, y * n + dam);

    const steps = Math.round(8 / DT);
    for (let s = 0; s < steps; s++) sim.step(DT);
    const row = (n / 2) * n;
    const downstream = sim.depth.subarray(row + dam, row + n);
    // Count to the far edge of the last cell at least 1% deep, ignoring numerical traces.
    const distance = downstream.findLastIndex((h) => h >= 0.01 * depth) + 1;
    const ritterSpeed = 2 * Math.sqrt(9.81 * depth);
    record({ key: "dam_break_speed_ratio", group: "accuracy", label: "Dam-break front speed", value: distance / (steps * DT * ritterSpeed), unit: "× Ritter", target: [0.5, 1.05], better: "higher" });
  }

  // Determinism: the same seed and inputs give bit-identical water. Replays and forecast training need it.
  {
    const hash = () => {
      const y = createYear(42);
      act(y, { type: "start" });
      advanceYear(y, 1200);
      let h = 2166136261;
      const bytes = new Uint8Array(y.sim.depth.buffer);
      for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
      return h >>> 0;
    };
    record({ key: "deterministic", group: "accuracy", label: "Same seed gives identical water (1 = yes)", value: hash() === hash() ? 1 : 0, unit: "", target: [1, 1], better: "higher" });
  }
}

// --- Experience ---

/** One untended year: fields at set distances from water, then nobody touches anything. */
function untendedRun(seed: number) {
  const n = 256;
  const year = createYear(seed);
  const { sim } = year;
  const distWater = (x: number, y: number) => {
    let best = 99;
    for (let yy = Math.max(0, y - 24); yy <= Math.min(n - 1, y + 24); yy++)
      for (let xx = Math.max(0, x - 24); xx <= Math.min(n - 1, x + 24); xx++)
        if (sim.depth[yy * n + xx] > VISIBLE) best = Math.min(best, Math.hypot(xx - x, yy - y));
    return best;
  };
  let r = seed;
  const rand = () => (r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 4294967296;
  for (const want of [4, 6, 8, 14, 22]) {
    for (let tries = 0; tries < 20000; tries++) {
      const x = Math.floor(10 + rand() * (n - 20)), y = Math.floor(n * 0.4 + rand() * n * 0.55);
      if (Math.abs(distWater(x, y) - want) <= 1 && "rect" in act(year, { type: "plant", x, y })) break;
    }
  }
  while (year.game.mode !== "over") {
    if (year.game.mode === "planning") act(year, { type: "start" });
    advanceYear(year, 480);
  }
  const g = year.game;
  return { placed: g.farms.length, alive: g.farms.filter((f) => f.state !== "dead").length, harvest: g.harvest, homesLost: g.homes.filter((h) => h.loss).length };
}

async function untendedMetrics() {
  // One child process per seed, in parallel; each plays a whole year (about 10 s in Node).
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(
    SEEDS.map(
      (seed) =>
        new Promise<ReturnType<typeof untendedRun>>((resolve, reject) => {
          const child = spawn(process.execPath, [...process.execArgv, self, "--untended", String(seed)], { stdio: ["ignore", "pipe", "inherit"] });
          let out = "";
          child.stdout.on("data", (d) => (out += d));
          child.on("exit", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`untended run ${seed} failed`))));
        }),
    ),
  );
  const placed = runs.reduce((a, r) => a + r.placed, 0), alive = runs.reduce((a, r) => a + r.alive, 0);
  // Neither safe nor hopeless without the player: a proxy for "choices change the outcome".
  record({ key: "untended_fields_pct", group: "experience", label: "Untended fields alive at the end of the year (8 seeds)", value: (alive / placed) * 100, unit: "%", target: [20, 60], better: "closer" });
}

/** Every bot strategy through one year on one seed. */
function botRun(seed: number) {
  return Object.fromEntries(Object.keys(STRATEGIES).map((name) => [name, playBot(seed, name)]));
}

// Today's valleys and practice are the alpine landscape; three practice keys are the sandstone basin.
const BOT_SEEDS = [1, 2, 3, 5, 42, 777, 20261220, ...[42, 777, 5].map((s) => landscapeSeed(s, "basin"))];

async function scorecardMetrics() {
  // One child process per seed; each plays every strategy through a whole year (about a minute).
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(
    BOT_SEEDS.map(
      (seed) =>
        new Promise<ReturnType<typeof botRun>>((resolve, reject) => {
          const child = spawn(process.execPath, [...process.execArgv, self, "--bots", String(seed)], { stdio: ["ignore", "pipe", "inherit"] });
          let out = "";
          child.stdout.on("data", (d) => (out += d));
          child.on("exit", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`bot run ${seed} failed`))));
        }),
    ),
  );
  // A strategy wins a seed if nothing scores better (ties all win), in the game's own order.
  const names = Object.keys(STRATEGIES);
  const wins = Object.fromEntries(names.map((n) => [n, 0]));
  const lines = runs.map((run, k) => {
    const best = names.reduce((a, b) => (compareScores(run[b], run[a]) < 0 ? b : a));
    const winners = names.filter((n) => compareScores(run[n], run[best]) === 0);
    for (const n of winners) wins[n]++;
    return `  ${String(BOT_SEEDS[k]).padEnd(11)}` + names.map((n) => `${run[n].homesSaved} ${run[n].harvest.toFixed(0).padStart(4)} ${run[n].earthUsed.toFixed(0).padStart(4)}${winners.includes(n) ? "*" : " "}`.padEnd(18)).join("");
  });
  scorecard = [`Bot scorecard: homes saved, harvest, earth moved; * wins the seed`, ...names.map((n, k) => `  ${String.fromCharCode(65 + k)}  ${n} (${wins[n]} of ${runs.length})`), `  ${"seed".padEnd(11)}${names.map((_, k) => String.fromCharCode(65 + k).padEnd(18)).join("")}`, ...lines].join("\n");
  // Sandbags rescue homes, but planning still matters more.
  const homes = (n: string) => runs.reduce((sum, run) => sum + run[n].homesSaved, 0);
  record({ key: "sandbag_rescue", group: "experience", label: `Homes sandbags alone save over doing nothing (${runs.length} seeds)`, value: homes("Sandbags only") - homes("Do nothing"), unit: "", target: [3, 1000], better: "higher" });
  record({ key: "levees_over_sandbags", group: "experience", label: `Homes uphill levees save over sandbags alone (${runs.length} seeds)`, value: homes("Fields by the river, levees by homes") - homes("Sandbags only"), unit: "", target: [0, 1000], better: "higher" });

  // Challenging: no single fixed layout wins on every seed. Wins are counted among the fixed
  // plans only, since a player who replans each season should be able to win everywhere.
  const layouts = names.filter((n) => STRATEGIES[n].kind === "fixed");
  const layoutWins = Object.fromEntries(layouts.map((n) => [n, 0]));
  for (const run of runs) {
    const best = layouts.reduce((a, b) => (compareScores(run[b], run[a]) < 0 ? b : a));
    for (const n of layouts) if (compareScores(run[n], run[best]) === 0) layoutWins[n]++;
  }
  const top = Math.max(...Object.values(layoutWins));
  record({ key: "bot_top_wins_pct", group: "experience", label: `Seeds won by the best fixed plan (${layouts.length} plans, ${runs.length} seeds)`, value: (top / runs.length) * 100, unit: "%", target: [0, 99], better: "lower" });

  // Skill pays: replanning beats the careful plan, and the careful plan beats careless earthworks.
  const careful = "Fields by the river, levees and sandbags";
  const dumbest = Math.max(...names.filter((n) => STRATEGIES[n].kind === "dumb").map(homes));
  record({ key: "search_over_careful", group: "experience", label: `Homes the searching bot saves over the careful plan (${runs.length} seeds)`, value: homes("Searching") - homes(careful), unit: "", target: [1, 1000], better: "higher" });
  record({ key: "careful_over_dumb", group: "experience", label: `Homes the careful plan saves over the best careless one (${runs.length} seeds)`, value: homes(careful) - dumbest, unit: "", target: [1, 1000], better: "higher" });
}

let scorecard = "";

// --- Browser: a production build in headless Chrome on the real GPU ---

async function browserMetrics() {
  const { build, preview } = await import("vite");
  await build({ root: ROOT, logLevel: "error" });
  const server = await preview({ root: ROOT, logLevel: "error", preview: { port: 0, host: "127.0.0.1" } });
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const url = `${server.resolvedUrls!.local[0]}?seed=42`;
    await page.goto(url);
    await page.waitForFunction(() => (window as any).watershed?.game);
    await page.waitForTimeout(3000);
    // Brush for 5 s while recording every frame interval.
    await page.evaluate(() => {
      const w = window as any;
      w.frameLog = [];
      let last = performance.now();
      const loop = (t: number) => { w.frameLog.push(t - last); last = t; if (w.frameLog.length < 100000) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
    await page.keyboard.press("2");
    await page.mouse.move(500, 450);
    await page.mouse.down();
    for (let k = 0; k < 100; k++) {
      await page.mouse.move(500 + (k % 50) * 6, 450 + Math.sin(k / 6) * 40);
      await page.waitForTimeout(50);
    }
    await page.mouse.up();
    const frames: number[] = await page.evaluate(() => (window as any).frameLog.slice(5));
    const sorted = [...frames].sort((a, b) => a - b);
    // Headless Chrome caps at 60 fps and doesn't wait on the GPU, so this measures main-thread
    // cost; GPU cost needs its own measurement when the simulation moves to the GPU.
    record({ key: "frame_p95_ms", group: "performance", label: "Frame interval p95 while brushing (headless Chrome, 60 fps = 16.7)", value: sorted[Math.floor(sorted.length * 0.95)], unit: "ms", target: [0, 18], better: "lower" });
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- Report ---

function lastRun(): Record<string, number> | null {
  if (!existsSync(HISTORY)) return null;
  const lines = readFileSync(HISTORY, "utf8").trim().split("\n").filter(Boolean);
  return lines.length ? JSON.parse(lines[lines.length - 1]).values : null;
}

function report(previous: Record<string, number> | null, quick: boolean) {
  const git = (cmd: string) => { try { return execSync(cmd, { cwd: ROOT }).toString().trim(); } catch { return ""; } };
  const entry = {
    date: new Date().toISOString(),
    commit: git("git rev-parse --short HEAD"),
    dirty: git("git status --porcelain -- .") !== "",
    machine: `${cpus()[0].model}, ${cpus().length} cores, Node ${process.version}`,
    load: Number(loadAtStart.toFixed(1)),
    quick,
    values: Object.fromEntries(results.map((m) => [m.key, Number(m.value.toPrecision(4))])),
  };
  appendFileSync(HISTORY, JSON.stringify(entry) + "\n");

  let failed = 0;
  for (const group of ["performance", "accuracy", "experience"] as const) {
    const metrics = results.filter((r) => r.group === group);
    if (metrics.length) console.log(`\n${group.toUpperCase()}`);
    for (const m of metrics) {
      const ok = m.value >= m.target[0] && m.value <= m.target[1];
      if (!ok) failed++;
      const target = m.target[0] === m.target[1] ? `${m.target[0]}` : m.target[1] === Infinity ? `≥ ${m.target[0]}` : m.target[0] === 0 ? `≤ ${m.target[1]}` : `${m.target[0]}–${m.target[1]}`;
      let trend = "";
      const before = previous?.[m.key];
      if (before !== undefined && before !== entry.values[m.key]) {
        const miss = (v: number) => Math.max(0, m.target[0] - v, v - m.target[1]); // distance outside the target
        const improved = m.better === "lower" ? m.value < before : m.better === "higher" ? m.value > before : miss(m.value) < miss(before);
        trend = `  (${improved ? "better" : "worse"} than ${fmt(before)})`;
      }
      console.log(`  ${ok ? "PASS" : "MISS"}  ${m.label}: ${fmt(m.value)} ${m.unit}  [target ${target}]${trend}`);
    }
  }
  if (scorecard) console.log(`\n${scorecard}`);
  console.log(`\n${results.length - failed} of ${results.length} on target. Logged to metrics/history.jsonl.`);
  if (loadAtStart > cpus().length / 2)
    console.log(`Load average was ${loadAtStart.toFixed(1)} at the start, so the timing numbers are less reliable. Rerun on a quieter machine before comparing them.`);
}

// --- Main ---

const args = process.argv.slice(2);
if (args[0] === "--untended") {
  process.stdout.write(JSON.stringify(untendedRun(Number(args[1]))));
} else if (args[0] === "--bots") {
  process.stdout.write(JSON.stringify(botRun(Number(args[1]))));
} else {
  const quick = args.includes("--quick");
  loadAtStart = loadavg()[0];
  const previous = lastRun();
  process.stderr.write("Performance\n");
  performanceMetrics();
  process.stderr.write("Accuracy\n");
  accuracyMetrics();
  if (!quick) {
    process.stderr.write("Experience\n");
    await untendedMetrics();
    await scorecardMetrics();
    process.stderr.write("Browser\n");
    await browserMetrics();
  }
  report(previous, quick);
}
