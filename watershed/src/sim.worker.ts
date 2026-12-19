// Runs the game off the main thread in real time. Streams water depth to the renderer (one
// buffer in flight, so a slow renderer never queues frames), sends back only the terrain cells
// an edit changed, and reports timing.
//
// The simulation is used only through WaterSim's fields and methods, so it can be swapped
// for another model without touching the renderer.

import { MAX_HEIGHT } from "./terrain.ts";
import type { Rect } from "./sim.ts";
import type { Phase } from "./weather.ts";
import { advance, createWorld, placeFarm, STEPS_PER_SECOND, type GameState, type World } from "./game.ts";

export type { GameState };

export type ToWorker =
  | { type: "init"; n: number; seed: number }
  | { type: "buffer"; buffer: ArrayBuffer }
  | { type: "brush"; x: number; y: number; radius: number; amount: number }
  | { type: "farm"; x: number; y: number };

export interface Stats {
  msPerStep: number; // mean over the last window
  msPerStepP95: number; // 95th percentile of per-tick averages
  stepsPerSecond: number; // achieved, not target
  volume: number;
  worldMs: number; // terrain generation and warm-up
}

export type FromWorker =
  | { type: "terrain"; n: number; terrain: Float32Array; phases: Phase[] }
  | { type: "patch"; rect: Rect; data: Float32Array }
  | { type: "water"; buffer: ArrayBuffer }
  | { type: "game"; game: GameState }
  | { type: "notice"; text: string }
  | { type: "stats"; stats: Stats };

const MAX_STEPS_PER_TICK = 16;
const STATS_INTERVAL_MS = 500;
const GAME_INTERVAL_MS = 100;

let world: World | null = null;
let spare: Float32Array<ArrayBuffer> | null = null;
let stepsDone = 0;
let startTime = 0;
let windowSteps = 0;
let windowMs = 0;
let windowStart = 0;
let gameSent = 0;
let worldMs = 0;
let tickAverages: number[] = [];

const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function sendPatch(w: World, rect: Rect) {
  const { n, terrain } = w.sim;
  const data = new Float32Array(rect.w * rect.h);
  for (let r = 0; r < rect.h; r++) {
    const from = (rect.y0 + r) * n + rect.x0;
    data.set(terrain.subarray(from, from + rect.w), r * rect.w);
  }
  post({ type: "patch", rect, data }, [data.buffer]);
}

function tick() {
  if (!world) return;
  const now = performance.now();
  const due = Math.floor(((now - startTime) / 1000) * STEPS_PER_SECOND) - stepsDone;
  const count = Math.min(due, MAX_STEPS_PER_TICK);
  if (count > 0) {
    // Time the batch, not single steps: worker timers are coarsened to ~0.1 ms.
    const t0 = performance.now();
    advance(world, count);
    const ms = performance.now() - t0;
    stepsDone += due; // drop steps we could not afford rather than spiralling
    windowSteps += count;
    windowMs += ms;
    tickAverages.push(ms / count);
  }

  if (spare) {
    spare.set(world.sim.depth);
    post({ type: "water", buffer: spare.buffer }, [spare.buffer]);
    spare = null;
  }

  if (now - gameSent >= GAME_INTERVAL_MS) {
    post({ type: "game", game: world.game });
    gameSent = now;
  }

  if (now - windowStart >= STATS_INTERVAL_MS && windowSteps > 0) {
    const sorted = tickAverages.sort((a, b) => a - b);
    post({
      type: "stats",
      stats: {
        msPerStep: windowMs / windowSteps,
        msPerStepP95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        stepsPerSecond: (windowSteps * 1000) / (now - windowStart),
        volume: world.sim.volume(),
        worldMs,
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
    const t0 = performance.now();
    world = createWorld(msg.n, msg.seed);
    worldMs = performance.now() - t0;
    spare = new Float32Array(msg.n * msg.n);
    post({ type: "terrain", n: msg.n, terrain: world.sim.terrain.slice(), phases: world.phases });
    startTime = windowStart = performance.now();
    tick();
  } else if (msg.type === "buffer") {
    spare = new Float32Array(msg.buffer);
  } else if (msg.type === "brush" && world) {
    sendPatch(world, world.sim.brush(msg.x, msg.y, msg.radius, msg.amount, MAX_HEIGHT * 1.2));
  } else if (msg.type === "farm" && world) {
    const result = placeFarm(world, msg.x, msg.y);
    if ("problem" in result) {
      post({ type: "notice", text: result.problem });
      return;
    }
    sendPatch(world, result.rect);
    post({ type: "game", game: world.game });
  }
};
