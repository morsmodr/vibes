// Runs the game off the main thread in real time. Streams depth and current (one
// buffer in flight, so a slow renderer never queues frames), sends back only the terrain cells
// an edit changed, and reports timing.
//
import { surveyRim, type RimSignals } from "./view/basinRim.ts";
import { rangeNoise } from "./view/horizon.ts";
import { landscapeOf } from "./view/landscape.ts";
import { surface, interval, type Detail } from "./view/flowDetail.ts";
import { width } from "./reach/domain.ts";
import type { Body } from "./view/high-water/wake.ts";
import FineWorker from "./view/fine.worker.ts?worker&inline";
import type { Match } from "./reach/plan.ts";
import {
  advance,
  prepare,
  restoreRun,
  section,
  snapshotRun,
  start,
  warmYear,
  type Run,
  type SpringSnapshot,
  type State,
} from "./reach/season.ts";
import type { Start } from "./reach/plan.ts";
import { outfalls, type Outlet } from "./reach/outfalls.ts";
import { loadKernels } from "./reach/kernel.ts";
import type { PlayableWater } from "./reach/year.ts";
import { prepareSurveyBase, type Survey } from "./reach/survey.ts";
import { headwaters } from "./reach/headwaters.ts";
import { reachFrame, packReach } from "./reach/frame.ts";
import { readCache, writeCache } from "./engine/valleyCache.ts";

import { RULE_STEPS } from "./tuning.ts";
import { withTerrainSnapshot, type Rect } from "./terrain.ts";
import type { Phase } from "./weather.ts";
import { STEPS_PER_SECOND } from "./game.ts";

export type ToWorker =
  | { type: "init"; key: number; match?: Match }
  | { type: "match"; match: Match }
  | { type: "buffer"; buffer: ArrayBuffer }
  | { type: "commit"; action: Start; contacts?: Body[] }
  | { type: "detail"; contacts: Body[] | null }
  | { type: "pause"; hidden: boolean }
  | { type: "persist" };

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
  | {
      type: "terrain";
      rim?: RimSignals;
      n: number;
      terrain: Float32Array;
      phases: Phase[];
      mesh: Survey;
      outer: Float32Array;
      outlets: Outlet[];
    }
  | { type: "patch"; rect: Rect; data: Float32Array }
  | { type: "water"; detail?: Detail; buffer: ArrayBuffer; step: number; target: number; sent: number }
  | { type: "game"; game: State; record?: Start }
  | { type: "failed" }
  | { type: "notice"; text: string }
  | { type: "stats"; stats: Stats };

const MAX_STEPS_PER_TICK = 16;
const STATS_INTERVAL_MS = 500;
const GAME_INTERVAL_MS = 100;

let pausedAt = 0,
  initialized = false;
let world: Run | null = null;
let spare: ReturnType<typeof reachFrame> | null = null;
let coupled: PlayableWater;
let stepsDone = 0;
let startTime = 0;
let windowSteps = 0;
let windowMs = 0;
let windowStart = 0;
let gameSent = 0;
let worldMs = 0,
  accelerated = false;
let tickAverages: number[] = [];

const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function sendPatch(w: Run, rect: Rect) {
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
let detail: Detail | undefined;
let sampleDetail: ((run: Run) => void) | undefined;
let snapshots = 0,
  packingMs = 0;
let dirty = false,
  lastFrame = 0;
function flush() {
  if (!dirty || !world || !spare) return;
  // During catch-up several batches can finish inside one display frame.
  // Spend that time solving instead of packing superseded river textures.
  // Always publish a season boundary, even on a late buffer return.
  const now = performance.now();
  const deadline = startTime + (stepsDone * 1000) / STEPS_PER_SECOND;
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
  post({ type: "water", buffer, step: world.played, target, sent, detail }, [buffer]);
  detail = undefined;
  spare = null;
  dirty = false;
}

function publish(record?: Start) {
  if (world) post({ type: "game", game: world.game, record });
  gameSent = performance.now();
}

// A timer nesting clamp can add 4 ms even when a batch is overdue.
// Use a task for catch-up without starving input and returned buffers.
const resume = new MessageChannel();
let generation = 0;
let scheduled: ReturnType<typeof setTimeout> | undefined;
resume.port1.onmessage = (e) => {
  if (e.data === generation) tick();
};
function tick() {
  if (!world || pausedAt || world.game.mode !== "playing") return;
  const rule = Math.floor(stepsDone / RULE_STEPS);
  const now = performance.now();
  const due = Math.floor(((now - startTime) / 1000) * STEPS_PER_SECOND) - stepsDone;
  const count = Math.min(due, MAX_STEPS_PER_TICK);
  if (count > 0) {
    // Time the batch, not single steps: worker timers are coarsened to ~0.1 ms.
    const t0 = performance.now();
    const before = world.played;
    const season = world.game.season;
    advance(world, count, sampleDetail);
    if (season !== world.game.season) {
      if (world.game.season === 2) sendPatch(world, section(world.site!));
      publish();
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
    // The sole accepted start is the entire replay record.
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
        wasm: accelerated,
        worldMs,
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
  const next = startTime + (nextStep * 1000) / STEPS_PER_SECOND;
  const wait = Math.ceil(next - performance.now());
  if (wait <= 0) resume.port2.postMessage(generation);
  else scheduled = setTimeout(tick, wait);
}

// Build the fine survey while the rules warm the initial 256² valley.
// Embedded browsers may disallow nested workers. In that case survey()
// generates the same field inline, just as it does for a replay.
function prepareRelief(seed: number): Promise<Float32Array | undefined> {
  if (typeof Worker === "undefined" || navigator.hardwareConcurrency <= 2) return Promise.resolve(undefined);
  return new Promise(resolve => {
    let worker: Worker | undefined;
    const finish = (fine?: Float32Array) => {
      worker?.terminate();
      resolve(fine);
    };
    // Bundle this small worker with its parent to avoid another network round trip.
    try {
      worker = new FineWorker();
      worker.onmessage = ({ data }: MessageEvent<Float32Array>) => finish(data);
      worker.onmessageerror = () => finish();
      worker.onerror = event => {
        event.preventDefault();
        finish();
      };
      worker.postMessage(seed);
    } catch {
      finish();
    }
  });
}

function configureDetail(contacts: Body[] | null) {
  if (!contacts || !world?.site) {
    sampleDetail = undefined;
    detail = undefined;
    return;
  }
  const view = reachFrame();
  const sample = surface(width, world.record?.seed ?? world.match.level.seed, contacts, world.site);
  sampleDetail = (run) => {
    if (run.played % interval) return;
    view.depth.set(run.sim.depth);
    if (pack) pack(view.packed);
    else packReach(coupled.reach.sim, view.depth.buffer);
    detail = sample(view, run.played);
  };
}

type CachedSurvey = {
  mesh: Survey;
  rim?: RimSignals;
  ground?: Float32Array;
  spring?: SpringSnapshot;
};
let pendingPersist: { cacheKey: string; snapshot: CachedSurvey } | null = null;
let persistRequested = false;

const VALID_CROPS = new Set(["rye", "hay", "vines", "maize", "chile", "alfalfa"]);

function isValidSpringSnapshot(s: SpringSnapshot | undefined, ground: Float32Array | undefined): s is SpringSnapshot {
  if (!s || !(ground instanceof Float32Array) || ground.length !== 256 * 256) return false;
  const c = s.catchment;
  const cells = width * width;
  if (
    !c ||
    !(c.terrain instanceof Float32Array) ||
    c.terrain.length !== cells ||
    !(c.depth instanceof Float32Array) ||
    c.depth.length !== cells ||
    !(c.fluxL instanceof Float32Array) ||
    c.fluxL.length !== (width + 2) * (width + 2) ||
    !(c.fluxR instanceof Float32Array) ||
    c.fluxR.length !== (width + 2) * (width + 2) ||
    !(c.fluxT instanceof Float32Array) ||
    c.fluxT.length !== (width + 2) * (width + 2) ||
    !(c.fluxB instanceof Float32Array) ||
    c.fluxB.length !== (width + 2) * (width + 2) ||
    !(c.out instanceof Float64Array) ||
    c.out.length !== 4 ||
    !c.out.every(Number.isFinite) ||
    !Number.isFinite(c.evaporationLoss) ||
    !Number.isFinite(c.input) ||
    !Number.isFinite(c.initial) ||
    !Array.isArray(c.springs) ||
    c.springs.length === 0 ||
    !c.springs.every((sp) => sp && Number.isInteger(sp.index) && sp.index >= 0 && sp.index < cells && Number.isFinite(sp.rate)) ||
    !Array.isArray(c.lips) ||
    !c.lips.every(
      (lip) =>
        lip &&
        Number.isInteger(lip.index) &&
        lip.index >= 0 &&
        lip.index < cells &&
        Number.isFinite(lip.crest) &&
        (lip.side === 0 || lip.side === 1 || lip.side === 2 || lip.side === 3),
    ) ||
    !Array.isArray(s.homes) ||
    s.homes.length !== 5 ||
    !s.homes.every(
      (h) =>
        h &&
        Number.isInteger(h.id) &&
        Number.isInteger(h.x) &&
        Number.isInteger(h.y) &&
        typeof h.name === "string",
    ) ||
    !Array.isArray(s.farms) ||
    s.farms.length !== 5 ||
    !s.farms.every(
      (f, i) =>
        f &&
        f.id === i &&
        f.cause === undefined &&
        Number.isInteger(f.x) &&
        Number.isInteger(f.y) &&
        Number.isFinite(f.health) &&
        (f.state === "damp" || f.state === "dry") &&
        (f.fertility === undefined || Number.isFinite(f.fertility)) &&
        (f.plot === undefined || (typeof f.plot.crop === "string" && VALID_CROPS.has(f.plot.crop) && Number.isFinite(f.plot.angle))),
    )
  ) return false;
  return true;
}

function isValidCachedSurvey(v: CachedSurvey | null, basin: boolean): v is CachedSurvey {
  const m = v?.mesh;
  if (!m) return false;
  if (
    !(m.position instanceof Float32Array) ||
    !(m.normal instanceof Float32Array) ||
    !(m.uv instanceof Float32Array) ||
    !(m.exposure instanceof Float32Array) ||
    !(m.shoulder instanceof Float32Array) ||
    !(m.indices instanceof Uint32Array) ||
    !(m.rows instanceof Uint32Array) ||
    m.rows.length !== 257 ||
    m.position.length < 256 * 256 * 3 ||
    m.position.length % 3 !== 0
  ) return false;
  const verts = m.position.length / 3;
  if (
    m.normal.length !== m.position.length ||
    m.uv.length !== verts * 2 ||
    m.exposure.length !== verts ||
    m.shoulder.length !== verts ||
    m.indices.length === 0 ||
    m.indices.length % 3 !== 0
  ) return false;
  if (basin) {
    if (!Array.isArray(v.rim) || v.rim.length !== 3) return false;
    if (
      !(v.rim[0] instanceof Float32Array) ||
      !(v.rim[1] instanceof Float32Array) ||
      !(v.rim[2] instanceof Float32Array) ||
      v.rim[0].length !== 512 ||
      v.rim[1].length !== 512 ||
      v.rim[2].length !== 512
    ) return false;
  }
  return true;
}

function cloneSurveyForCache(mesh: Survey, rim: RimSignals | undefined, ground: Float32Array, spring: SpringSnapshot): CachedSurvey {
  return {
    mesh: {
      rows: mesh.rows.slice(),
      indices: mesh.indices.slice(),
      position: mesh.position.slice(),
      uv: mesh.uv.slice(),
      normal: mesh.normal.slice(),
      exposure: mesh.exposure.slice(),
      shoulder: mesh.shoulder.slice(),
    },
    rim: rim ? [rim[0].slice(), rim[1].slice(), rim[2].slice()] : undefined,
    ground: ground.slice(),
    spring,
  };
}

let resolveMatch: ((m: Match) => void) | undefined;
const matchReady = new Promise<Match>((resolve) => {
  resolveMatch = resolve;
});

async function receive(e: MessageEvent<ToWorker>) {
  const msg = e.data;
  if (msg.type === "match") {
    resolveMatch?.(msg.match);
    return;
  }
  if (msg.type === "init") {
    if (initialized) return;
    initialized = true;
    const t0 = performance.now();
    if (msg.match) resolveMatch?.(msg.match);
    const key = msg.match?.level.seed ?? msg.key;
    const isBasin = landscapeOf(key) === "basin";
    const cacheKey = `survey:${key}`;
    // Start WASM kernel fetch/compile in parallel with the IndexedDB read; on a cache
    // miss, spawn FineWorker immediately without waiting for loadKernels() to finish.
    const kernelsP = loadKernels();
    const cachedRaw = await readCache<CachedSurvey>(cacheKey);
    const cached = isValidCachedSurvey(cachedRaw, isBasin) ? cachedRaw : null;
    const hasSpring = !!(cached && isValidSpringSnapshot(cached.spring, cached.ground));

    let run: Run;
    let sim: PlayableWater;
    let mesh: Survey;
    let groundCopy: Float32Array | undefined;
    let kernels: Awaited<typeof kernelsP>;
    let restoredFromCache = false;

    if (cached && hasSpring) {
      // Repeat-visit fast path: emit preview relief immediately from cached ground and
      // restore bit-exact post-warmup WASM state without running 1,200 warmup steps.
      const groundBuf = cached.ground!.slice();
      post({ type: "ground", heights: groundBuf }, [groundBuf.buffer]);
      const [loadedKernels, m] = await Promise.all([kernelsP, msg.match ? Promise.resolve(msg.match) : matchReady]);
      kernels = loadedKernels;
      const homesMatch =
        m.level.seed === key &&
        m.level.homes.length === 5 &&
        cached.spring!.homes.every((h, i) => h.id === m.level.homes[i]?.id && h.x === m.level.homes[i]?.x && h.y === m.level.homes[i]?.y);
      const farmsMatch =
        m.level.farms.length === 5 &&
        cached.spring!.farms.every((f, i) => f.x === m.level.farms[i]?.x && f.y === m.level.farms[i]?.y);
      if (homesMatch && farmsMatch) {
        ({ run, sim } = restoreRun(m, cached.spring!, kernels?.live));
        mesh = cached.mesh;
        restoredFromCache = true;
      } else {
        const year = warmYear(key, kernels);
        groundCopy = cached.ground!.slice();
        ({ run, sim, mesh } = prepare(m, kernels, { year, mesh: cached.mesh }));
      }
    } else {
      const fine = cached ? Promise.resolve(undefined) : prepareRelief(key);
      kernels = await kernelsP;
      const year = withTerrainSnapshot(
        (heights) => {
          groundCopy = heights.slice();
          post({ type: "ground", heights }, [heights.buffer]);
        },
        () => warmYear(key, kernels),
      );
      // Overlap Survey Part 1 (headwaters + grid + relief + dryArea + refineRaw) with
      // FineWorker while sim.worker would otherwise sit idle waiting on generateTerrain(1024).
      const preparedSurvey = cached
        ? undefined
        : (() => {
            const src = headwaters(year);
            return prepareSurveyBase(key, src.bed, src.mask, year.game.homes);
          })();
      const m = msg.match ?? (await matchReady);
      ({ run, sim, mesh } = prepare(m, kernels, {
        year,
        fine: await fine,
        mesh: cached?.mesh,
        preparedSurvey,
      }));
    }

    world = run;
    const kernel = kernels?.live;
    pack = kernel?.pack;
    accelerated = !!kernel;
    coupled = sim;
    const outer = coupled.reach.sim.terrain.slice();
    const { n, terrain } = world.sim;
    const rim = isBasin ? (cached?.rim ?? surveyRim(terrain, n, 1, rangeNoise(key))) : undefined;
    pendingPersist =
      restoredFromCache
        ? null
        : {
            cacheKey,
            snapshot: cloneSurveyForCache(mesh, rim, groundCopy ?? terrain, snapshotRun(world)),
          };
    if (persistRequested && pendingPersist) {
      const job = pendingPersist;
      pendingPersist = null;
      void writeCache(job.cacheKey, job.snapshot);
    }
    worldMs = performance.now() - t0;
    spare = reachFrame();
    post(
      {
        type: "terrain",
        rim,
        n,
        terrain: terrain.slice(),
        phases: world.phases,
        mesh,
        outer,
        outlets: outfalls(coupled.reach),
      },
      Object.values(mesh).map((a) => a.buffer),
    );
    dirty = true;
    flush();
    publish();
  } else if (msg.type === "persist") {
    persistRequested = true;
    const job = pendingPersist;
    pendingPersist = null;
    if (job) void writeCache(job.cacheKey, job.snapshot);
  } else if (msg.type === "buffer" && world) {
    spare = reachFrame(msg.buffer);
    flush();
  } else if (msg.type === "commit" && world) {
    if (!start(world, msg.action)) {
      post({ type: "notice", text: "Choose a valid crossing and foundations." });
      return;
    }
    configureDetail(msg.contacts ?? null);
    sendPatch(world, section(world.site!));
    publish(world.record);
    startTime = windowStart = performance.now();
    tick();
  } else if (msg.type === "detail" && world?.game.mode === "playing") {
    configureDetail(msg.contacts);
  } else if (msg.type === "pause" && world?.game.mode === "playing") {
    if (msg.hidden && !pausedAt) {
      generation++;
      clearTimeout(scheduled);
      pausedAt = performance.now();
    } else if (!msg.hidden && pausedAt) {
      startTime += performance.now() - pausedAt;
      windowStart += performance.now() - pausedAt;
      pausedAt = 0;
      tick();
    }
  }
}
self.onmessage = (e: MessageEvent<ToWorker>) => void receive(e).catch(() => post({ type: "failed" }));
