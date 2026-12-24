// Runs the game off the main thread in real time. Streams depth and current (one
// buffer in flight, so a slow renderer never queues frames), sends back only the terrain cells
// an edit changed, and reports timing.
//
import { surveyRim, type RimSignals } from "./view/basinRim.ts";
import { computeLandRange, rangeNoise } from "./view/horizon.ts";
import { landscapeOf } from "./view/landscape.ts";
import { findPlungeFeet, type PlungeFoot } from "./view/plungeFeet.ts";
import { computeRidgeLight, sunAngleFor, type RidgeLightData } from "./view/ridgeLight.ts";
import { leaving, type Rivers } from "./view/threads.ts";
import type { Detail } from "./view/flowDetail.ts";
import { width } from "./reach/domain.ts";
import type { Body } from "./view/high-water/wake.ts";
import FineWorker from "./view/fine.worker.ts?worker&inline";
import type { FineWorkerRequest, FineWorkerResponse } from "./view/fine.worker.ts";
import { applyGeologyRange, findActiveGeologyMidpoint, smooth1024, type GeologySliceResult } from "./view/surveyMesh.ts";
import { createTerrainKernel, loadTerrainModule } from "./reach/terrainKernel.ts";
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
import type { Outlet } from "./reach/outfalls.ts";
import { loadKernels } from "./reach/kernel.ts";
import type { PlayableWater } from "./reach/year.ts";
import { finishSurvey, prepareSurveyBase, type PreparedSurveyBase, type Survey } from "./reach/survey.ts";
import { headwaters } from "./reach/headwaters.ts";
import { reachFrame, packReach } from "./reach/frame.ts";
import { isValidCachedTiles, tileTransferables, type Tiles } from "./engine/tilesCache.ts";
import { isValidScenePrepCache, scenePrepTransferables, type ScenePrepCache } from "./engine/scenePrepCache.ts";
import { flushCacheTouches, readCache, writeCache } from "./engine/valleyCache.ts";

import { RULE_STEPS } from "./tuning.ts";
import { withTerrainKernel, withTerrainSnapshot, type Rect } from "./terrain.ts";
import type { Phase } from "./weather.ts";
import { STEPS_PER_SECOND } from "./game.ts";

export type ToWorker =
  | { type: "init"; key: number; match?: Match; precompiledWasm?: boolean }
  | { type: "wasm"; which: "pipes" | "terrain"; mod?: WebAssembly.Module }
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
      type: "survey";
      n: number;
      position: Float32Array;
      normal: Float32Array;
      indices: Uint32Array;
      tileRowOffsets?: Uint32Array;
      tilesMiss?: boolean;
    }
  | {
      type: "terrain";
      rim?: RimSignals;
      n: number;
      terrain: Float32Array;
      phases: Phase[];
      mesh: Survey;
      outer: Float32Array;
      outlets: Outlet[];
      rivers?: Rivers;
      plungeFeet?: PlungeFoot[];
      landRange?: [number, number];
      penumbra?: RidgeLightData;
      cachedTiles?: Tiles | null;
      tilesPending?: boolean;
      cachedScenePrep?: ScenePrepCache | null;
      cached?: boolean;
    }
  | { type: "tiles"; cachedTiles: Tiles | null }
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

// Persistent FineWorker session: runs 1024² terrain.wasm + smooth(3,7) while sim.worker
// runs warmYear(256) + prepareSurveyBase + smooth(1), splits geology+incision 2-way,
// and computes Basin surveyRim concurrently with Catchment.warm().
interface FineSession {
  fineP: Promise<Float32Array | undefined>;
  smooth2P: Promise<{ mass: Float32Array; region: Float32Array } | undefined>;
  runGeologyHalf(
    key: number,
    start: number,
    end: number,
    local: Float32Array,
    prepared: PreparedSurveyBase,
  ): Promise<GeologySliceResult | undefined>;
  runRim(terrain: Float32Array, n: number, key: number): Promise<RimSignals | undefined>;
  close(): void;
}

function startFineSession(seed: number, wasm?: WebAssembly.Module): FineSession | null {
  if (typeof Worker === "undefined" || navigator.hardwareConcurrency <= 2) return null;
  let worker: Worker | undefined;
  let failed = false;
  let resolveFine!: (v: Float32Array | undefined) => void;
  let resolveSmooth2!: (v: { mass: Float32Array; region: Float32Array } | undefined) => void;
  let resolveGeology: ((v: GeologySliceResult | undefined) => void) | undefined;
  let resolveRim: ((v: RimSignals | undefined) => void) | undefined;

  const fineP = new Promise<Float32Array | undefined>((r) => { resolveFine = r; });
  const smooth2P = new Promise<{ mass: Float32Array; region: Float32Array } | undefined>((r) => { resolveSmooth2 = r; });

  const abort = () => {
    if (failed) return;
    failed = true;
    worker?.terminate();
    worker = undefined;
    resolveFine(undefined);
    resolveSmooth2(undefined);
    resolveGeology?.(undefined);
    resolveRim?.(undefined);
    resolveGeology = resolveRim = undefined;
  };

  try {
    worker = new FineWorker();
    worker.onmessage = ({ data }: MessageEvent<FineWorkerResponse>) => {
      if (data.type === "fine") resolveFine(data.fine);
      else if (data.type === "smooth2") resolveSmooth2({ mass: data.mass, region: data.region });
      else if (data.type === "geologyDone") {
        resolveGeology?.(data.result);
        resolveGeology = undefined;
      } else if (data.type === "rimDone") {
        resolveRim?.(data.rim);
        resolveRim = undefined;
      }
    };
    worker.onmessageerror = abort;
    worker.onerror = (event) => {
      event.preventDefault();
      abort();
    };
    worker.postMessage({ type: "start", seed, wasm } satisfies FineWorkerRequest);
  } catch {
    abort();
    return null;
  }

  return {
    fineP,
    smooth2P,
    runGeologyHalf(key, start, end, local, prepared) {
      if (failed || !worker) return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveGeology = resolve;
        try {
          const { refined, mask } = prepared;
          const posSlice = refined.position.slice(start * 3, end * 3);
          const uvSlice = refined.uv.slice(start * 2, end * 2);
          const expSlice = refined.exposure.slice(start, end);
          const shlSlice = refined.shoulder.slice(start, end);
          const localCopy = local.slice();
          const maskCopy = mask.slice();
          worker!.postMessage(
            {
              type: "geology",
              key,
              start,
              end,
              local: localCopy,
              position: posSlice,
              uv: uvSlice,
              exposure: expSlice,
              shoulder: shlSlice,
              mask: maskCopy,
            } satisfies FineWorkerRequest,
            [posSlice.buffer, uvSlice.buffer, expSlice.buffer, shlSlice.buffer, localCopy.buffer, maskCopy.buffer],
          );
        } catch {
          abort();
        }
      });
    },
    runRim(terrain, n, key) {
      if (failed || !worker) return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveRim = resolve;
        try {
          const copy = terrain.slice();
          worker!.postMessage({ type: "rim", terrain: copy, n, key } satisfies FineWorkerRequest, [copy.buffer]);
        } catch {
          abort();
        }
      });
    },
    close() {
      abort();
    },
  };
}

let detailGen = 0;
function configureDetail(contacts: Body[] | null) {
  const gen = ++detailGen;
  if (!contacts || !world?.site) {
    sampleDetail = undefined;
    detail = undefined;
    return;
  }
  const site = world.site;
  const seed = world.record?.seed ?? world.match.level.seed;
  // Load riverWaves + wakeField lazily on Play in Cinematic so cold-load sim.worker skips ~3 KB gz.
  void import("./view/flowDetail.ts").then(({ surface, interval }) => {
    if (gen !== detailGen || !world) return;
    const view = reachFrame();
    const sample = surface(width, seed, contacts, site);
    sampleDetail = (run) => {
      if (run.played % interval) return;
      view.depth.set(run.sim.depth);
      if (pack) pack(view.packed);
      else packReach(coupled.reach.sim, view.depth.buffer);
      detail = sample(view, run.played);
    };
  });
}

type CachedSurvey = {
  mesh: Survey;
  rim?: RimSignals;
  ground?: Float32Array;
  spring?: SpringSnapshot;
  landRange?: [number, number];
  outlets?: Outlet[];
  rivers?: Rivers;
  plungeFeet?: PlungeFoot[];
  penumbra?: RidgeLightData;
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

function cloneSurveyForCache(
  mesh: Survey,
  rim: RimSignals | undefined,
  ground: Float32Array,
  spring: SpringSnapshot,
  landRange: [number, number],
  outlets: Outlet[],
  rivers: Rivers,
  plungeFeet: PlungeFoot[],
  penumbra: RidgeLightData,
): CachedSurvey {
  return {
    mesh: {
      rows: mesh.rows.slice(),
      indices: mesh.indices.slice(),
      position: mesh.position.slice(),
      uv: mesh.uv.slice(),
      normal: mesh.normal.slice(),
      exposure: mesh.exposure.slice(),
      shoulder: mesh.shoulder.slice(),
      boundingSphere: [...mesh.boundingSphere],
      tileRowOffsets: mesh.tileRowOffsets?.slice(),
    },
    rim: rim ? [rim[0].slice(), rim[1].slice(), rim[2].slice()] : undefined,
    ground: ground.slice(),
    spring,
    landRange: [landRange[0], landRange[1]],
    outlets: outlets.map((o) => ({
      ...o,
      controls: [...o.controls],
      mouths: o.mouths.map((m) => ({ ...m })),
    })),
    rivers: {
      threads: rivers.threads.map((t) => ({ ...t, path: t.path.slice() })),
      depth: rivers.depth?.slice(),
      lift: rivers.lift?.slice(),
      mouths: rivers.mouths.map((ms) => ms.map((m) => ({ ...m }))),
    },
    plungeFeet: plungeFeet.map((p) => ({ ...p })),
    penumbra: {
      light: penumbra.light.slice(),
      lo: penumbra.lo.slice(),
      hi: penumbra.hi.slice(),
    },
  };
}

function isValidCachedExtras(v: CachedSurvey | null, n: number): v is CachedSurvey & Required<Pick<CachedSurvey, "landRange" | "outlets" | "rivers" | "plungeFeet" | "penumbra">> {
  if (!v) return false;
  const cells = n * n;
  return (
    Array.isArray(v.landRange) &&
    v.landRange.length === 2 &&
    Number.isFinite(v.landRange[0]) &&
    Number.isFinite(v.landRange[1]) &&
    Array.isArray(v.outlets) &&
    !!v.rivers &&
    Array.isArray(v.rivers.threads) &&
    v.rivers.threads.every((t) => t && t.path instanceof Float32Array) &&
    Array.isArray(v.rivers.mouths) &&
    (v.rivers.depth === undefined || v.rivers.depth instanceof Float32Array) &&
    (v.rivers.lift === undefined || v.rivers.lift instanceof Float32Array) &&
    Array.isArray(v.plungeFeet) &&
    !!v.penumbra &&
    v.penumbra.light instanceof Uint8Array &&
    v.penumbra.light.length === cells * 4 &&
    v.penumbra.lo instanceof Float32Array &&
    v.penumbra.lo.length === cells &&
    v.penumbra.hi instanceof Float32Array &&
    v.penumbra.hi.length === cells
  );
}

let resolveMatch: ((m: Match) => void) | undefined;
const matchReady = new Promise<Match>((resolve) => {
  resolveMatch = resolve;
});
let resolvePipesWasm: ((m?: WebAssembly.Module) => void) | undefined;
const pipesWasmReady = new Promise<WebAssembly.Module | undefined>((resolve) => {
  resolvePipesWasm = resolve;
});
let resolveTerrainWasm: ((m?: WebAssembly.Module) => void) | undefined;
const terrainWasmReady = new Promise<WebAssembly.Module | undefined>((resolve) => {
  resolveTerrainWasm = resolve;
});
const withWasmFallback = (p: Promise<WebAssembly.Module | undefined>, timeoutMs = 4000) =>
  Promise.race([
    p,
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs)),
  ]);

async function receive(e: MessageEvent<ToWorker>) {
  const msg = e.data;
  if (msg.type === "wasm") {
    if (msg.which === "pipes") resolvePipesWasm?.(msg.mod);
    else resolveTerrainWasm?.(msg.mod);
    return;
  }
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
    // Reuse precompiled WebAssembly.Modules independently from index.html's preload cache
    // (eliminates duplicate Slow 4G downloads without serializing repeat pipes behind terrain.wasm).
    const kernelsP = msg.precompiledWasm
      ? withWasmFallback(pipesWasmReady).then((pipesMod) => loadKernels(pipesMod))
      : loadKernels();
    const terrainModP = msg.precompiledWasm
      ? withWasmFallback(terrainWasmReady).then((terrainMod) => terrainMod ?? loadTerrainModule())
      : loadTerrainModule();
    let tilesDone = false;
    let resolvedTiles: Tiles | null = null;
    const cachedTilesP = readCache<Tiles>(`tiles:${key}:256`, 600).then((raw) => {
      tilesDone = true;
      resolvedTiles = isValidCachedTiles(raw) ? raw : null;
      return resolvedTiles;
    });
    const cachedScenePrepP = readCache<ScenePrepCache>(`scene:${key}:balanced`, 600);
    const cachedRaw = await readCache<CachedSurvey>(cacheKey, 600);
    const cached = isValidCachedSurvey(cachedRaw, isBasin) ? cachedRaw : null;
    const hasSpring = !!(cached && isValidSpringSnapshot(cached.spring, cached.ground));

    let run: Run;
    let sim: PlayableWater;
    let mesh: Survey;
    let rim: RimSignals | undefined;
    let groundCopy: Float32Array | undefined;
    let kernels: Awaited<typeof kernelsP>;
    let terrainKernel: ReturnType<typeof createTerrainKernel> | undefined;
    let restoredFromCache = false;
    let fineSession: FineSession | null = null;

    try {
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
          rim = cached.rim;
          restoredFromCache = true;
        } else {
          const terrainMod = await terrainModP;
          terrainKernel = terrainMod ? createTerrainKernel(terrainMod) : undefined;
          const year = withTerrainKernel(terrainKernel, () => warmYear(key, kernels));
          groundCopy = cached.ground!.slice();
          ({ run, sim, mesh } = prepare(m, kernels, { year, mesh: cached.mesh }));
          rim = cached.rim;
        }
      } else {
        const [loadedKernels, terrainMod] = await Promise.all([kernelsP, terrainModP]);
        kernels = loadedKernels;
        terrainKernel = terrainMod ? createTerrainKernel(terrainMod) : undefined;
        fineSession = cached ? null : startFineSession(key, terrainMod);
        const year = withTerrainKernel(terrainKernel, () =>
          withTerrainSnapshot(
            (heights) => {
              groundCopy = heights.slice();
              post({ type: "ground", heights }, [heights.buffer]);
            },
            () => warmYear(key, kernels),
          ),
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
        let builtMesh = cached?.mesh;
        if (cached?.rim) rim = cached.rim;
        if (!builtMesh && preparedSurvey) {
          const fine = await fineSession?.fineP;
          if (fine && fineSession) {
            // Compute local = smooth(1) via 0-ULP WASM SIMD on sim.worker while FineWorker computes mass(3) + region(7).
            const local = terrainKernel?.smooth1024(fine, 1) ?? smooth1024(fine, 1);
            const count = preparedSurvey.refined.position.length / 3;
            const mid = findActiveGeologyMidpoint(preparedSurvey.refined.uv, preparedSurvey.mask);
            // Launch FineWorker on [mid..count) immediately, then run [0..mid) on sim.worker IN PARALLEL!
            const secondHalfP = fineSession.runGeologyHalf(key, mid, count, local, preparedSurvey);
            const smooth2 = await fineSession.smooth2P;
            if (smooth2) {
              const fields = { local, mass: smooth2.mass, region: smooth2.region };
              const mix = new Float32Array(count);
              const cut = new Float32Array(count);
              applyGeologyRange(key, 0, mid, preparedSurvey.refined, preparedSurvey.mask, fine, fields, mix, cut);
              const secondHalf = await secondHalfP;
              if (!secondHalf) {
                applyGeologyRange(key, mid, count, preparedSurvey.refined, preparedSurvey.mask, fine, fields, mix, cut);
              }
              builtMesh = finishSurvey(preparedSurvey, fine, { fields, preEvaluated: { mix, cut, secondHalf }, kernel: terrainKernel });
            } else {
              builtMesh = withTerrainKernel(terrainKernel, () => finishSurvey(preparedSurvey, fine, { kernel: terrainKernel }));
            }
          } else {
            builtMesh = withTerrainKernel(terrainKernel, () => finishSurvey(preparedSurvey, fine, { kernel: terrainKernel }));
          }
        }
        if (!cached && builtMesh) {
          // Launch land-tile simplification ~180 ms early while Catchment.warm() + mouths + rim run.
          const posCopy = builtMesh.position.slice();
          const normCopy = builtMesh.normal.slice();
          const idxCopy = builtMesh.indices.slice();
          const offCopy = builtMesh.tileRowOffsets?.slice();
          const earlyXfer: Transferable[] = [posCopy.buffer, normCopy.buffer, idxCopy.buffer];
          if (offCopy) earlyXfer.push(offCopy.buffer);
          post(
            {
              type: "survey",
              n: 256,
              position: posCopy,
              normal: normCopy,
              indices: idxCopy,
              tileRowOffsets: offCopy,
              tilesMiss: tilesDone && !resolvedTiles,
            },
            earlyXfer,
          );
        }
        ({ run, sim, mesh } = prepare(m, kernels, {
          year,
          mesh: builtMesh,
        }));
      }

      world = run;
      const kernel = kernels?.live;
      pack = kernel?.pack;
      accelerated = !!kernel;
      coupled = sim;
      const outer = coupled.reach.sim.terrain.slice();
      const { n, terrain } = world.sim;
      // On Basin, overlap exact post-grading surveyRim (~45 ms) on FineWorker with
      // pack + outfalls + surveyMouths + settleMouths + findPlungeFeet + computeLandRange + cache clone!
      const rimP =
        isBasin && !rim && fineSession
          ? fineSession.runRim(terrain, n, key)
          : undefined;

      spare = reachFrame();
      if (pack) pack(spare.packed);
      else packReach(coupled.reach.sim, spare.depth.buffer);
      // Restore cached rivers/outlets/plungeFeet/landRange/penumbra on repeat visits (0 ms!),
      // and on cold visits reuse the 0-ULP landRange captured during terrain.wasm relief_raw(256).
      const hasExtras = restoredFromCache && isValidCachedExtras(cached, n);
      let outlets: Outlet[];
      let rivers: Rivers;
      let plungeFeet: PlungeFoot[];
      let landRange: [number, number];
      let penumbra: RidgeLightData;
      if (hasExtras) {
        outlets = cached.outlets;
        rivers = cached.rivers;
        plungeFeet = cached.plungeFeet;
        landRange = cached.landRange;
        penumbra = cached.penumbra;
      } else {
        ({ outlets, rivers } = leaving(coupled.reach, spare.river.slice()));
        plungeFeet = findPlungeFeet(width, outer, spare.river);
        landRange = terrainKernel?.lastLandRange(key) ?? computeLandRange(key);
        const sunAngle = sunAngleFor(key, isBasin);
        penumbra = computeRidgeLight(n, 1, terrain, sunAngle.bearing, sunAngle.pitch);
      }
      if (isBasin && !rim) {
        rim = (await rimP) ?? surveyRim(terrain, n, 1, rangeNoise(key));
      }
      pendingPersist =
        restoredFromCache
          ? null
          : {
              cacheKey,
              snapshot: cloneSurveyForCache(
                mesh,
                rim,
                groundCopy ?? terrain,
                snapshotRun(world),
                landRange,
                outlets,
                rivers,
                plungeFeet,
                penumbra,
              ),
            };
      if (persistRequested && pendingPersist) {
        const job = pendingPersist;
        pendingPersist = null;
        void writeCache(job.cacheKey, job.snapshot);
      }
      worldMs = performance.now() - t0;
      const rawCachedScenePrep = await cachedScenePrepP;
      const cachedTiles = tilesDone ? resolvedTiles : undefined;
      const tilesPending = !tilesDone;
      const cachedScenePrep = isValidScenePrepCache(rawCachedScenePrep) ? rawCachedScenePrep : null;
      const terrainCopy = terrain.slice();
      const transfers: Transferable[] = [
        mesh.rows.buffer,
        mesh.indices.buffer,
        mesh.position.buffer,
        mesh.uv.buffer,
        mesh.normal.buffer,
        mesh.exposure.buffer,
        mesh.shoulder.buffer,
        terrainCopy.buffer,
        outer.buffer,
        penumbra.light.buffer,
        penumbra.lo.buffer,
        penumbra.hi.buffer,
      ];
      if (mesh.tileRowOffsets) transfers.push(mesh.tileRowOffsets.buffer);
      if (rivers?.lift) transfers.push(rivers.lift.buffer);
      if (rivers?.depth) transfers.push(rivers.depth.buffer);
      if (rivers) for (const t of rivers.threads) transfers.push(t.path.buffer);
      if (cachedTiles) transfers.push(...tileTransferables(cachedTiles));
      if (cachedScenePrep) transfers.push(...scenePrepTransferables(cachedScenePrep));
      post(
        {
          type: "terrain",
          rim,
          n,
          terrain: terrainCopy,
          phases: world.phases,
          mesh,
          outer,
          outlets,
          rivers,
          plungeFeet,
          landRange,
          penumbra,
          cachedTiles,
          tilesPending,
          cachedScenePrep,
          cached: restoredFromCache,
        },
        transfers,
      );
      if (tilesPending) {
        void cachedTilesP.then((tiles) => {
          post({ type: "tiles", cachedTiles: tiles }, tiles ? tileTransferables(tiles) : []);
        });
      }
      dirty = true;
      flush();
      publish();
    } finally {
      fineSession?.close();
    }
  } else if (msg.type === "persist") {
    persistRequested = true;
    const job = pendingPersist;
    pendingPersist = null;
    // Flush deferred LRU meta touches BEFORE writeCache eviction runs so active hits aren't evicted.
    void flushCacheTouches().finally(() => {
      if (job) void writeCache(job.cacheKey, job.snapshot);
    });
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
self.onmessageerror = () => {
  resolvePipesWasm?.(undefined);
  resolveTerrainWasm?.(undefined);
};
self.onmessage = (e: MessageEvent<ToWorker>) => void receive(e).catch(() => post({ type: "failed" }));
