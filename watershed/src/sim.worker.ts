// Runs the game off the main thread in real time. Streams depth and current (one
// buffer in flight, so a slow renderer never queues frames), sends back only the terrain cells
// an edit changed, and reports timing.
//
import { withSurveyKernel } from "./sim.ts";
import { outfalls, type Outlet } from "./reach/outfalls.ts";
import { loadKernels } from "./reach/kernel.ts";
import { couple, type PlayableWater } from "./reach/year.ts";
import type { Survey } from "./reach/survey.ts";
import { reachFrame, packReach } from "./reach/frame.ts";
import { recordRunoff, type Traces } from "./hud/runoff.ts";
import type { Proposal } from "./planting.ts";
import { RULE_STEPS } from "./tuning.ts";
import { withTerrainSnapshot, type Rect } from "./terrain.ts";
import type { Phase } from "./weather.ts";
import { STEPS_PER_SECOND } from "./game.ts";
import { act, advanceYear, createYear, quote, type YearRecord, type YearRun } from "./year.ts";
import type { Action, YearState } from "./contract.ts";

export type ToWorker =
  | { type: "init"; seed: number }
  | { type: "buffer"; buffer: ArrayBuffer }
  | { type: "quote"; id: number; strokes: Action[] }
  | { type: "action"; action: Action };

export interface Stats {
  packMs: number; // snapshot preparation, separate from the solver
  msPerStep: number; // mean over the last window
  msPerStepP95: number; // 95th percentile of per-tick averages
  stepsPerSecond: number; // achieved, not target
  volume: number;
  wasm: boolean;
  worldMs: number; // terrain generation and warm-up
}

export type FromWorker =
  | { type: "ground"; heights: Float32Array }
  | { type: "terrain"; n: number; terrain: Float32Array; phases: Phase[]; mesh: Survey; outer: Float32Array; outlets: Outlet[] }
  | { type: "patch"; rect: Rect; data: Float32Array }
  | { type: "water"; buffer: ArrayBuffer; step: number; target: number; sent: number }
  | { type: "game"; game: YearState; record?: YearRecord }
  | { type: "quoted"; id: number; cost: number | string; left: number; field?: Proposal }
  | { type: "runoff"; traces: Traces }
  | { type: "notice"; text: string }
  | { type: "stats"; stats: Stats };

const MAX_STEPS_PER_TICK = 16;
const STATS_INTERVAL_MS = 500;
const GAME_INTERVAL_MS = 100;

const runoff = recordRunoff();
let world: YearRun | null = null;
let spare: ReturnType<typeof reachFrame> | null = null;
let coupled: PlayableWater;
let stepsDone = 0;
let startTime = 0;
let windowSteps = 0;
let windowMs = 0;
let windowStart = 0;
let gameSent = 0;
let worldMs = 0, accelerated = false;
let tickAverages: number[] = [];

const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function sendPatch(w: YearRun, rect: Rect) {
  const { n, terrain } = w.sim;
  const data = new Float32Array(rect.w * rect.h);
  for (let r = 0; r < rect.h; r++) {
    const from = (rect.y0 + r) * n + rect.x0;
    data.set(terrain.subarray(from, from + rect.w), r * rect.w);
  }
  post({ type: "patch", rect, data }, [data.buffer]);
}

// A boundary may arrive while the renderer still owns the buffer.
let pack: ((target: Uint8Array) => void) | undefined;
let snapshots = 0, packingMs = 0;
let dirty = false, lastFrame = 0;
function flush() {
  if (!dirty || !world || !spare) return;
  // During catch-up several batches can finish inside one display frame.
  // Spend that time solving instead of packing superseded river textures.
  // Always publish a season boundary, even on a late buffer return.
  const now = performance.now();
  const deadline = startTime + stepsDone * 1000 / STEPS_PER_SECOND;
  if (world.game.mode === "playing" && now - deadline > 1000 / 30 && now - lastFrame < 1000 / 60) return;
  lastFrame = now;
  spare.depth.set(world.sim.depth);
  if (pack) pack(spare.packed);
  else packReach(coupled.reach.sim, spare.depth.buffer);
  packingMs += performance.now() - now;
  snapshots++;
  const { buffer } = spare.depth;
  const sent = performance.timeOrigin + performance.now();
  const target = startTime ? performance.timeOrigin + deadline : sent;
  post({ type: "water", buffer, step: world.played, target, sent }, [buffer]);
  spare = null;
  dirty = false;
}

function publish(record?: YearRecord) {
  if (world) post({ type: "game", game: world.game, record });
  gameSent = performance.now();
}

// A timer nesting clamp can add 4 ms even when a batch is overdue.
// Use a task for catch-up without starving input and returned buffers.
const resume = new MessageChannel();
resume.port1.onmessage = tick;
function tick() {
  if (!world) return;
  const rule = Math.floor(stepsDone / RULE_STEPS);
  const now = performance.now();
  const due = Math.floor(((now - startTime) / 1000) * STEPS_PER_SECOND) - stepsDone;
  const count = Math.min(due, MAX_STEPS_PER_TICK);
  if (count > 0) {
    // Time the batch, not single steps: worker timers are coarsened to ~0.1 ms.
    const t0 = performance.now();
    const before = world.played;
    // Sample at rule ticks, independent of wall-clock batching. Always stop
    // at the planning boundary, even if the worker has more steps due.
    for (let left = count; left > 0 && world.game.mode === "playing";) {
      const steps = Math.min(left, RULE_STEPS - world.played % RULE_STEPS);
      advanceYear(world, steps);
      left -= steps;
      if (world.played % RULE_STEPS === 0) runoff.sample(world);
    }
    const ms = performance.now() - t0;
    const advanced = world.played - before;
    // Carry outstanding work across bounded batches in the coupled game.
    stepsDone += advanced;
    windowSteps += advanced;
    windowMs += ms;
    tickAverages.push(ms / advanced);
  }

  // Publish at the original rule cadence, including the end of a season.
  // A late tick may cross several boundaries. Only the newest one matters.
  if (Math.floor(stepsDone / RULE_STEPS) > rule) dirty = true;
  flush();
  if (world.game.mode !== "playing") {
    post({ type: "runoff", traces: runoff.traces() });
    // Copy the accepted actions only at season boundaries, including year-end.
    publish(world.record);
    return;
  }
  if (now - gameSent >= GAME_INTERVAL_MS) publish();

  if (now - windowStart >= STATS_INTERVAL_MS && windowSteps > 0) {
    const sorted = tickAverages.sort((a, b) => a - b);
    post({
      type: "stats",
      stats: {
        packMs: packingMs / Math.max(1, snapshots),
        msPerStep: windowMs / windowSteps,
        msPerStepP95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        stepsPerSecond: (windowSteps * 1000) / (now - windowStart),
        volume: world.sim.volume(),
        wasm: accelerated, worldMs,
      },
    });
    snapshots = packingMs = 0;
    windowSteps = 0;
    windowMs = 0;
    windowStart = now;
    tickAverages = [];
  }
  // Solve the first half of the next frame as soon as those steps are
  // due. Leave only two steps plus packing on the delivery deadline.
  // An absolute target keeps timer rounding from moving that deadline.
  const half = RULE_STEPS / 2;
  const nextStep = (Math.floor(stepsDone / half) + 1) * half;
  const next = startTime + nextStep * 1000 / STEPS_PER_SECOND;
  const wait = Math.ceil(next - performance.now());
  if (wait <= 0) resume.port2.postMessage(0);
  else setTimeout(tick, wait);
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "init") {
    const t0 = performance.now();
    const kernels = await loadKernels();
    world = withTerrainSnapshot(heights => {
      post({ type: "ground", heights }, [heights.buffer]);
    }, () => withSurveyKernel(kernels?.survey, () => createYear(msg.seed)));
    const kernel = kernels?.live;
    const { sim, mesh } = couple(world, undefined, kernel);
    if (!mesh) throw new Error("Missing playable survey");
    pack = kernel?.pack;
    accelerated = !!kernel;
    coupled = sim;
    const outer = coupled.reach.sim.terrain.slice();
    worldMs = performance.now() - t0;
    const { n, terrain } = world.sim;
    spare = reachFrame();
    post({ type: "terrain", n, terrain: terrain.slice(), phases: world.phases, mesh, outer, outlets: outfalls(coupled.reach) }, Object.values(mesh).map(a => a.buffer));
    dirty = true;
    flush();
    publish();
  } else if (msg.type === "buffer" && world) {
    spare = reachFrame(msg.buffer);
    flush();
  } else if (msg.type === "quote" && world) {
    const { limit, used } = world.game.earth;
    const left = limit - used;
    if (msg.strokes.length === 1 && msg.strokes[0].type === "plant") {
      const q = quote(world, msg.strokes[0]);
      post({ type: "quoted", id: msg.id, cost: "problem" in q ? q.problem : q.cost, left, field: q.field });
      return;
    }
    let cost = 0;
    for (const action of msg.strokes) {
      const part = quote(world, action);
      if ("problem" in part || cost + part.cost > left) {
        const reason = "problem" in part ? part.problem : "Not enough earth left";
        post({ type: "quoted", id: msg.id, cost: reason, left });
        return;
      }
      cost += part.cost;
    }
    post({ type: "quoted", id: msg.id, cost, left });
  } else if (msg.type === "action" && world) {
    const result = act(world, msg.action);
    if ("problem" in result) {
      post({ type: "notice", text: result.problem });
      publish();
      return;
    }
    if (result.rect) sendPatch(world, result.rect);
    publish();
    if (msg.action.type === "start") {
      runoff.start();
      // No elapsed planning time belongs to this season.
      startTime = windowStart = performance.now();
      snapshots = packingMs = 0;
      stepsDone = windowSteps = windowMs = 0;
      tickAverages = [];
      tick();
    }
  }
};
