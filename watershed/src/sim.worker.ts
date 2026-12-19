// Runs the simulation off the main thread at a fixed rate, streams water depth to the
// renderer (one buffer in flight, so a slow renderer never queues frames) and reports timing.

import { generateTerrain } from "./terrain";
import { WaterSim } from "./sim";

export type ToWorker =
  | { type: "init"; n: number; seed: number }
  | { type: "buffer"; buffer: ArrayBuffer }
  | { type: "rain"; on: boolean };

export interface Stats {
  msPerStep: number; // mean over the last window
  msPerStepP95: number; // 95th percentile of per-tick averages
  stepsPerSecond: number; // achieved, not target
  volume: number;
}

export type FromWorker =
  | { type: "terrain"; n: number; terrain: Float32Array }
  | { type: "water"; buffer: ArrayBuffer }
  | { type: "stats"; stats: Stats };

const DT = 0.05; // sim seconds per step
const STEPS_PER_SECOND = 240;
const MAX_STEPS_PER_TICK = 16;
const RAIN_RATE = 0.004;
const STATS_INTERVAL_MS = 500;

let sim: WaterSim | null = null;
let spare: Float32Array<ArrayBuffer> | null = null;
let stepsDone = 0;
let startTime = 0;
let windowSteps = 0;
let windowMs = 0;
let windowStart = 0;
let tickAverages: number[] = [];

const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function seededRandom(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function placeSprings(w: WaterSim, seed: number) {
  const rand = seededRandom(seed * 7919 + 1);
  const n = w.n;
  for (let k = 0; k < 3; k++) {
    let best = 0, bestH = -Infinity;
    for (let c = 0; c < 40; c++) {
      const x = Math.floor(n * (0.15 + 0.7 * rand()));
      const y = Math.floor(n * (0.1 + 0.35 * rand()));
      const i = y * n + x;
      if (w.terrain[i] > bestH) { bestH = w.terrain[i]; best = i; }
    }
    w.springs.push({ index: best, rate: 2 * (256 / n) ** 2 });
  }
}

function tick() {
  if (!sim) return;
  const now = performance.now();
  const due = Math.floor(((now - startTime) / 1000) * STEPS_PER_SECOND) - stepsDone;
  const count = Math.min(due, MAX_STEPS_PER_TICK);
  if (count > 0) {
    // Time the batch, not single steps: worker timers are coarsened to ~0.1 ms.
    const t0 = performance.now();
    for (let s = 0; s < count; s++) sim.step(DT);
    const ms = performance.now() - t0;
    stepsDone += due; // drop steps we could not afford rather than spiralling
    windowSteps += count;
    windowMs += ms;
    tickAverages.push(ms / count);
  }

  if (spare) {
    spare.set(sim.depth);
    post({ type: "water", buffer: spare.buffer }, [spare.buffer]);
    spare = null;
  }

  if (now - windowStart >= STATS_INTERVAL_MS && windowSteps > 0) {
    const sorted = tickAverages.sort((a, b) => a - b);
    post({
      type: "stats",
      stats: {
        msPerStep: windowMs / windowSteps,
        msPerStepP95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        stepsPerSecond: (windowSteps * 1000) / (now - windowStart),
        volume: sim.volume(),
      },
    });
    windowSteps = 0;
    windowMs = 0;
    windowStart = now;
    tickAverages = [];
  }
  setTimeout(tick, 1000 / 60);
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "init") {
    const terrain = generateTerrain(msg.n, msg.seed);
    sim = new WaterSim(msg.n, terrain);
    sim.rain = RAIN_RATE;
    placeSprings(sim, msg.seed);
    spare = new Float32Array(msg.n * msg.n);
    post({ type: "terrain", n: msg.n, terrain: terrain.slice() });
    startTime = windowStart = performance.now();
    tick();
  } else if (msg.type === "buffer") {
    spare = new Float32Array(msg.buffer);
  } else if (msg.type === "rain" && sim) {
    sim.rain = msg.on ? RAIN_RATE : 0;
  }
};
