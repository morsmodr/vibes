import "./style.css";
import { liveDetail } from "./view/liveDetail.ts";
import { contacts } from "./view/high-water/contact.ts";
import { createLand } from "./view/filmLand.ts";
import { action, change, forecast, outlook, valid, type Start, type Plan } from "./reach/plan.ts";
import type { State } from "./reach/season.ts";
import { historyFor, save } from "./reach/history.ts";
import { buildDam } from "./view/dam.ts";
import { createTargets } from "./hud/targets.ts";
import { riverHud } from "./hud/river.ts";
import type { PainterlyPipeline } from "./engine/painterly.ts";
import { width, at, STEPS_PER_SECOND, STEPS_PER_RUN_SECOND } from "./reach/constants.ts";
import { reachFrame } from "./reach/frame.ts";
import { landmarks, loadValleyMatch, integrated, key as SEED } from "./view/place.ts";
import * as THREE from "three/webgpu";
import { ivec2, textureLoad, uniform } from "three/tsl";
import { wetTiles } from "./view/wetTiles.ts";
import { simulation } from "./view/startup.ts";
import type { FromWorker, Stats, ToWorker } from "./sim.worker.ts";
import type { Comparison, UntouchedLoss } from "./comparison.worker.ts";
import { type Rect } from "./terrain.ts";
import { rainAt, SEASON_SECONDS, type Phase } from "./weather.ts";
import { MAX_RAIN } from "./hud/year.ts";
import { type Quality } from "./view/quality.ts";
import { createStage, SIZE } from "./view/stage.ts";
import { assetsFullReady } from "./view/assetsReady.ts";
import { startLandTiles } from "./view/terrainDetail.ts";
import { viewShiftPx } from "./view/framing.ts";
import { floatTexture, type Land } from "./view/studyLand.ts";
import { createWater, currentTexture } from "./view/water.ts";
import { adoptRivers } from "./view/threads.ts";
import { createMarkers, type Markers } from "./view/markers.ts";
import { createHomeFocus } from "./hud/focus.ts";
import { flushCacheTouches } from "./engine/valleyCache.ts";

// Every valley runs the same way on every device, so the same seed and the same moves give the
// same result: the water runs in a worker at 256² on the CPU, and the GPU only draws. The plain
// address opens today's valley, seeded by the UTC date. ?seed= opens a practice valley.
// ?cpu draws with WebGL2, as on a device without WebGPU. ?debug shows timings.
if (typeof window !== "undefined") window.dispatchEvent(new Event("watershed-main"));
const params = new URLSearchParams(location.search);
const preferGPU = !params.has("cpu") && !!navigator.gpu;
const N = 256;
const CELL = SIZE / N; // world units per cell

const valley = document.getElementById("valley")!;
const canvas = document.querySelector<HTMLCanvasElement>("#view")!;

const [
  { scene, camera, controls, setRain, render, renderer, frameHomes, resolutionScale, setQuality, fullTexturesApplied },
  loadedMatch,
] = await Promise.all([createStage(canvas, preferGPU), loadValleyMatch()]);
const match = loadedMatch!;
const { level } = match;
// Three requests the adapter and falls back to WebGL2 if unavailable.
const WEBGPU = "isWebGPUBackend" in renderer.backend;
document.documentElement.dataset.backend = WEBGPU ? "webgpu" : "webgl2";
let cinematic = scene.userData.quality.full;
const detail = WEBGPU ? liveDetail(scene, width) : undefined;
const wavesOn = uniform(0);

// --- World state: a copy of the worker's ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // for picking
let depthData: Float32Array | null = null;
let land: Land | null = null;
let birds: ((dt: number) => void) | undefined;
let birdsLoading = false;
let birdsLandedAt = 0;
let markers: Markers | null = null;
let phases: Phase[] = [];
let stats: Stats | null = null;
let game: State | null = null;
let record: Start | undefined;
let comparison: Comparison | null | undefined;
const rescued = new Map<number, UntouchedLoss>();
let baseline: Worker | undefined;
let starting = false,
  interactive = false,
  failed = false;
let plan: Plan = { site: null, raised: [] };
let dams: ReturnType<typeof buildDam>[] = [];
let buildingDams = false;
let damsDone = false;
let markersDone = false;
let pendingGame: State | null = null;
scene.userData.awaitSites = true;
const markSitesPlaced = () => {
  if (damsDone && markersDone) scene.userData.sitesPlaced = true;
};
let gameReceived = 0;
let edits = 0; // terrain patches shown, for headless checks

/** Intersect the live surface when available, otherwise the regular grid. */
function heightAt(x: number, y: number) {
  const hit = land?.sampleHeight?.(x, y);
  if (hit !== undefined) return hit;
  const h = terrain!;
  const x0 = Math.max(0, Math.min(N - 2, Math.floor(x))),
    y0 = Math.max(0, Math.min(N - 2, Math.floor(y)));
  const fx = Math.min(1, Math.max(0, x - x0)),
    fy = Math.min(1, Math.max(0, y - y0));
  const a = h[y0 * N + x0],
    b = h[y0 * N + x0 + 1],
    c = h[(y0 + 1) * N + x0],
    d = h[(y0 + 1) * N + x0 + 1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** Shows terrain cells that changed in rect (terrain already holds the new heights). */
// Grading a pre-existing plot must refresh the refined terrain too. Pace one
// farm per animation frame while the stage warms up behind the preview.
let graded = false;
const scheduleFrame = (fn: () => void) => (document.hidden ? setTimeout(fn, 0) : requestAnimationFrame(fn));
const waitFrame = () => new Promise<void>((resolve) => scheduleFrame(resolve));

async function gradeFarmsAsync() {
  if (graded || !terrain || !land || failed) return;
  graded = true;
  let lastFrameAt = performance.now();
  let sliceStart = lastFrameAt;
  let budget = 7;
  for (let i = 0; i < level.farms.length; i++) {
    if (failed) return;
    const f = level.farms[i];
    // Heights were already graded in sim.worker; use clearFarm to skip redundant height/penumbra sweeps.
    applyFarmClear({ x0: f.x - 6, y0: f.y - 6, w: 13, h: 13 }, i < level.farms.length - 1);
    if (i + 1 < level.farms.length && performance.now() - sliceStart >= budget) {
      await waitFrame();
      const now = performance.now();
      budget = now - lastFrameAt > 26 ? 5 : 7;
      lastFrameAt = sliceStart = now;
    }
  }
}
function gradeFarms() {
  if (graded || !terrain || !land || failed) return;
  graded = true;
  for (let i = 0; i < level.farms.length; i++) {
    const f = level.farms[i];
    applyFarmClear({ x0: f.x - 6, y0: f.y - 6, w: 13, h: 13 }, i < level.farms.length - 1);
  }
}
scene.userData.beforeFirstFrame = async () => {
  while (!failed && dams.length < level.sites.length && terrain && depthData) {
    await waitFrame();
  }
  if (failed) return;
  // Ensure background tile workers have snapshotted the pre-grading survey buffers
  // before gradeFarmsAsync mutates survey.position / normal in place.
  await scene.userData.tilesSnapshotReady;
  if (failed) return;
  await gradeFarmsAsync();
};

function applyFarmClear(rect: Rect, deferGlobal = false) {
  if (!terrain || !land) return;
  edits++;
  land.clearFarm(rect, deferGlobal);
  markers?.reseat(rect);
}

function applyPatch(rect: Rect, deferGlobal = false) {
  if (!terrain || !land) return;
  edits++;
  land.patch(rect, deferGlobal);
  markers?.reseat(rect);
}

const root = document.querySelector<HTMLElement>("#hud")!;
const focus = createHomeFocus(camera, controls);
controls.connect(valley);
controls.enablePan = true;
controls.screenSpacePanning = false;
controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
let retry = false;
try {
  retry = !!historyFor(match, localStorage);
} catch {
  /* private browsing */
}
function switchGraphics(next: Quality, saved: boolean) {
  if (!WEBGPU) return;
  const applied = setQuality(next);
  cinematic = applied.full;
  const liveRun = game?.mode === "playing" || starting;
  if (cinematic) {
    if (game && plan.raised[0] !== undefined) detail?.sync(plan.raised[0]);
    if (liveRun && plan.site !== null) {
      send({ type: "detail", contacts: contacts(scene, plan.site) });
    }
  } else {
    detail?.reset();
    if (liveRun) send({ type: "detail", contacts: null });
  }
  wavesOn.value = cinematic && detail?.active() ? 1 : 0;
  try {
    const url = new URL(location.href);
    if (saved) url.searchParams.delete("quality");
    else url.searchParams.set("quality", applied.mode);
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  } catch { /* ignore restricted history contexts */ }
  hud.qualityNotice(applied.mode, saved);
}
const hud = riverHud(root, match, retry, begin, (x, y) => {
  focus.aim(y * N + x, new THREE.Vector3(x - half, heightAt(x, y) + 1, y - half), "roof");
}, switchGraphics, () => (scene.userData.quality?.mode ?? "performance") as Quality);
const targets = createTargets(
  valley,
  camera,
  level,
  (kind, id) => {
    if (!game || !interactive || game.mode !== "planning" || starting) return;
    if (kind === "field") {
      const risk = forecast(level, plan).fields[id];
      const cause = [risk.dry && "drought", risk.flood && "flooding"].filter(Boolean).join(" or ");
      hud.notice(
        ["No trouble forecast", "At risk from " + cause, "Likely lost to " + cause][outlook(level, plan, kind, id)],
      );
      return;
    }
    const next = change(level, plan, kind, id);
    if (next === plan) {
      hud.notice(["Should stay dry", "Might flood", "Likely to flood"][outlook(level, plan, "home", id)] + " · To raise it, lower another home");
      return;
    }
    plan = next;
    hud.plan(plan);
    targets.refresh(plan, game);
    if (kind === "home") {
      const raised = plan.raised.includes(id);
      const state = outlook(level, plan, kind, id);
      hud.notice(
        raised ? "Raised 1 m · " + ["Should stay dry", "A long flood could still reach it"][state]
          : "Back on the ground · " + ["Should stay dry", "Might flood", "Likely to flood"][state],
      );
    }
  },
  (c) => heightAt(c.x, c.y),
  (id) => markers!.roof(id),
  (x, y) => {
    if (!game || !markers || failed) return;
    const id = markers.homeAt(x, y, true, focus.current);
    if (id === undefined) return;
    const h = game.homes[id];
    focus.aim(id, markers.roof(id), "roof");
    hud.notice(
      h.loss?.reason ??
        (h.raised ? "Raised home" : "Home") + " · " + (h.sandbag ? "Sandbags in place" : "Doorway intact"),
    );
  },
  (id) => {
    const h = level.homes[id];
    hud.notice(
      "Past mark " +
        Number((h.mark * 0.075).toFixed(3)) +
        (h.mark === 6 ? "+" : "") +
        " m · " +
        h.above +
        " m above river" +
        (h.standing ? " · Wet " + h.standing * 3 + "+ s" : ""),
    );
  },
);
function begin() {
  const a = action(match, plan);
  if (!interactive || starting || game?.mode !== "planning" || !valid(match, a)) return;
  starting = true;
  hud.plan(plan, true);
  send({ type: "commit", action: a, contacts: cinematic && detail ? contacts(scene, a.site!) : undefined });
}
function fail() {
  if (failed) return;
  failed = true;
  delete scene.userData.deferGround;
  scene.userData.sitesPlaced = true;
  scene.userData.surveyReady = true;
  interactive = false;
  document.getElementById("targets")?.remove();
  simulation().worker.terminate();
  baseline?.terminate();
  document.getElementById("dawn")?.remove();
  root.inert = false;
  root.innerHTML = '<button class="go" id="retry">Valley interrupted · Reload</button>';
  document.getElementById("retry")!.onclick = () => location.reload();
  renderer.setAnimationLoop(null);
}
function compareValley() {
  try {
    const worker = new Worker(new URL("./comparison.worker.ts", import.meta.url), { type: "module" });
    baseline = worker;
    const deadline = window.setTimeout(() => done(null), 120000);
    function done(answer: Comparison | null) {
      clearTimeout(deadline);
      if (worker !== baseline || failed) return;
      worker.terminate();
      baseline = undefined;
      comparison = answer;
      if (answer && game)
        for (const loss of answer.losses) {
          const h = game.homes.find((h) => h.x === loss.x && h.y === loss.y);
          if (h) rescued.set(h.id, loss);
        }
      if (game?.result) hud.finish(game, answer);
    }
    worker.onmessage = ({ data }: MessageEvent<Comparison | null>) =>
      done(data?.challenge === match.id ? data : null);
    worker.onerror = worker.onmessageerror = () => done(null);
    worker.postMessage(match);
  } catch {
    baseline?.terminate();
    baseline = undefined;
    comparison = null;
  }
}
function showGame(g: State) {
  if (game && (game.ended || g.time < game.time || (game.mode === "playing" && g.mode === "planning"))) return;
  if (!game && markers) {
    markers.update(g, 0);
    const sites = markers;
    frameHomes([
      ...g.homes.map((h) => sites.roof(h.id)),
      ...landmarks(terrain!).map((p) => new THREE.Vector3(p.x, p.y, p.z)),
    ]);
    hud.plan(plan);
    targets.refresh(plan, g);
  }
  if (g.mode === "playing" && game?.mode === "planning") {
    targets.refresh(plan, g);
    if (document.hidden) send({ type: "pause", hidden: true });
    compareValley();
  }
  if (game && g.sandbags < game.sandbags) {
    const home = g.homes.find((h) => h.sandbag && !game!.homes[h.id].sandbag);
    if (home) hud.notice(`Sandbags laid at a threatened home · ${g.sandbags || "None"} left`);
  }
  game = g;
  gameReceived = performance.now();
  if (g.result && record) {
    for (const h of g.homes) if (h.loss) rescued.delete(h.id);
    try {
      save(match, localStorage, { score: g.result, record });
    } catch {
      /* session only */
    }
    hud.finish(g, comparison);
  }
}

/** A worker runs the whole game on the CPU and streams depth and current together. */
function workerSim() {
  const { worker, listen } = simulation();
  const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);
  let original: Float32Array | undefined;
  let lastYield = 0;
  const current = currentTexture(width);
  const river = reachFrame();
  let updateWater: (frame: ReturnType<typeof reachFrame>) => void;
  function grid(source: Float32Array) {
    return new THREE.DataTexture(source, width, width, THREE.RedFormat, THREE.FloatType);
  }
  const depth = grid(river.river),
    bed = grid(river.bed);
  let depthTex: THREE.DataTexture | null = null;
  // Split heavy terrain/water/marker construction across 3 rAF frames without reordering messages.
  const queue: FromWorker[] = [];
  let busy = false;
  let resolvePreloadedTiles: ((tiles: import("./view/terrainDetail.build.ts").Tiles | null) => void) | undefined;
  let arrivedTiles: { value: import("./view/terrainDetail.build.ts").Tiles | null } | undefined;
  const deliverTiles = (tiles: import("./view/terrainDetail.build.ts").Tiles | null) => {
    if (resolvePreloadedTiles) {
      resolvePreloadedTiles(tiles);
      resolvePreloadedTiles = undefined;
    } else if (!scene.userData.earlyLandTilesP) {
      arrivedTiles = { value: tiles };
    }
  };
  function handleMessage(msg: FromWorker) {
    if (failed) return;
    if (msg.type === "failed") {
      deliverTiles(null);
      return fail();
    }
    if (msg.type === "survey") {
      if (scene.userData.allocation && !scene.userData.earlyLandTilesP) {
        arrivedTiles = undefined;
        scene.userData.earlyLandTilesP = startLandTiles(
          {
            position: msg.position,
            normal: msg.normal,
            indices: msg.indices,
            tileRowOffsets: msg.tileRowOffsets,
          },
          msg.n,
          SEED,
          undefined,
          msg.tilesMiss ? null : undefined,
          true,
        );
      }
      return;
    }
    if (msg.type === "tiles") {
      deliverTiles(msg.cachedTiles);
      return;
    }
    if (msg.type === "water" && msg.step < timing.step) {
      send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
      return;
    }
    if (msg.type === "ground") {
      original = msg.heights;
    } else if (msg.type === "terrain") {
      const { n, mesh, outer, outlets, rivers, plungeFeet, landRange, penumbra, cachedTiles, tilesPending, cachedScenePrep, cached } = msg;
      depthData = new Float32Array(n * n);
      const tex = (depthTex = floatTexture(n, depthData));
      terrain = msg.terrain;
      if (rivers) adoptRivers(outlets, outer, rivers);
      scene.userData.surveyFromCache = !!cached;
      scene.userData.preloadedPenumbra = penumbra;
      if (!scene.userData.earlyLandTilesP) {
        if (arrivedTiles) {
          scene.userData.preloadedTiles = arrivedTiles.value;
        } else if (tilesPending) {
          scene.userData.preloadedTiles = new Promise<import("./view/terrainDetail.build.ts").Tiles | null>((resolve) => {
            resolvePreloadedTiles = resolve;
          });
        } else {
          scene.userData.preloadedTiles = cachedTiles;
        }
      }
      arrivedTiles = undefined;
      scene.userData.preloadedScenePrep = cachedScenePrep;
      scene.userData.landRange = landRange;

      // Both backends need the coupled depth at the bank and on the
      // outer apron. The smaller marker grid stops before the outlets.
      // Defer dry() until after createWater() runs on the next frame so they never collide.
      scene.userData.deferGround = true;
      land = createLand(scene, n, CELL, terrain, mesh, outer, original, outlets, depth);
      original = undefined;
      phases = msg.phases;
      hud.setYear(phases);

      busy = true;
      scheduleFrame(() => {
        if (failed) return;
        const t0 = performance.now();
        const water = createWater(
          width,
          CELL,
          bed,
          (x, y) => textureLoad(depth, ivec2(x, y)).r,
          current.map,
          0,
          outlets, detail?.waves, detail?.churn, wavesOn, plungeFeet,
        );
        const attachWater = () => {
          if (failed) return;
          const t1 = performance.now();
          const updateTiles = wetTiles(water.geometry, width);
          updateWater = (frame) => {
            updateTiles(frame.tiles);
            water.updateOutlets?.(frame.river);
          };
          scene.add(water);
          // Kick off dry() + ranges.worker on the NEXT frame so createWater() never collides with dry().
          delete scene.userData.deferGround;
          land!.prepareGround();
          const finishSetup = () => {
            if (failed) return;
            const t2 = performance.now();
            markers = createMarkers(scene, camera, n, CELL, heightAt, (x, y) => textureLoad(tex, ivec2(x, y)).r);
            busy = false;
            const drain = () => {
              if (failed || busy || !queue.length) return;
              const s0 = performance.now();
              while (!failed && !busy && queue.length) {
                handleMessage(queue.shift()!);
                if (performance.now() - s0 >= 5) break;
              }
              if (!busy && queue.length) scheduleFrame(drain);
            };
            if (queue.length) {
              if (performance.now() - t2 < 4) drain();
              else scheduleFrame(drain);
            }
          };
          if (performance.now() - t1 < 2.5) finishSetup();
          else scheduleFrame(finishSetup);
        };
        if (performance.now() - t0 < 6) attachWater();
        else scheduleFrame(attachWater);
      });
      return;
    } else if (msg.type === "patch") {
      const { rect, data } = msg;
      // Closing or removing the gate changes the bed without deleting water.
      // Preserve the thin-sheet correction already in the display bed.
      for (let r = 0; r < rect.h; r++) {
        const start = (rect.y0 + r) * N + rect.x0;
        const row = data.subarray(r * rect.w, (r + 1) * rect.w);
        const target = at(rect.x0, rect.y0 + r);
        for (let x = 0; x < rect.w; x++) {
          river.bed[target + x] = row[x] + (depthData![start + x] - river.river[target + x]);
        }
        terrain!.set(row, start);
      }
      bed.needsUpdate = true;
      applyPatch(rect);
    } else if (msg.type === "water") {
      if (depthData && depthTex) {
        const now = performance.timeOrigin + performance.now();
        timing.step = msg.step;
        timing.target = msg.target;
        timing.samples++;
        timing.computeLag = msg.sent - msg.target;
        timing.lagMs = now - msg.target;
        if (baseline && timing.computeLag > 1000 / 30 && now - lastYield > 80) {
          baseline.postMessage("yield");
          lastYield = now;
        }
        const frame = reachFrame(msg.buffer);
        updateWater(frame);
        if (cinematic) detail?.update(msg.detail, frame.river);
        river.river.set(frame.river);
        river.bed.set(frame.bed);
        depth.needsUpdate = bed.needsUpdate = true;
        depthData.set(frame.depth);
        if (!dams.length && !buildingDams) {
          buildingDams = true;
          if (!level.sites.length) {
            damsDone = true;
            markSitesPlaced();
          } else {
            let i = 0;
            const nextDam = () => {
              if (failed || !terrain || !depthData) return;
              const d0 = performance.now();
              while (i < level.sites.length) {
                dams.push(buildDam(scene, level.sites[i++], terrain, depthData, current.data));
                if (i < level.sites.length && performance.now() - d0 >= 5) {
                  scheduleFrame(nextDam);
                  return;
                }
              }
              if (i >= level.sites.length) {
                damsDone = true;
                markSitesPlaced();
              }
            };
            scheduleFrame(nextDam);
          }
        }
        current.data.set(frame.current);
        current.map.needsUpdate = true;
        depthTex.needsUpdate = true;
      }
      send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
    } else if (msg.type === "game") {
      if (msg.record && !valid(match, msg.record)) return fail();
      if (msg.record && !record) record = msg.record;
      if (!game && markers) {
        const first = !pendingGame;
        pendingGame = msg.game;
        if (first) {
          let lastMarkerAt = 0;
          const stepMarkers = () => {
            if (failed || !pendingGame || !markers) return;
            // Wait for dry() to finish its paced surveySampler build so addHome -> heightAt
            // never triggers a synchronous 857k-triangle spatial-index build on slow CPUs.
            if (!scene.userData.surveyReady) {
              scheduleFrame(stepMarkers);
              return;
            }
            const now = performance.now();
            const budget = lastMarkerAt && now - lastMarkerAt > 26 ? 5 : 7;
            lastMarkerAt = now;
            const until = now + budget;
            while (markers.prepareOne(pendingGame)) {
              if (performance.now() >= until) {
                scheduleFrame(stepMarkers);
                return;
              }
            }
            const ready = pendingGame;
            pendingGame = null;
            showGame(ready);
            markersDone = true;
            markSitesPlaced();
          };
          scheduleFrame(stepMarkers);
        }
      } else {
        showGame(msg.game);
      }
    } else if (msg.type === "notice") {
      if (game?.mode === "planning") {
        starting = false;
        hud.plan(plan);
        hud.notice(msg.text);
      }
    } else if (msg.type === "stats") {
      stats = msg.stats;
    }
  }
  listen((msg) => {
    if (msg.type === "survey") {
      handleMessage(msg);
      return;
    }
    if (msg.type === "tiles") {
      deliverTiles(msg.cachedTiles);
      return;
    }
    if (busy || queue.length) {
      queue.push(msg);
      return;
    }
    handleMessage(msg);
  });
  return send;
}

// Keep the play area above the cloud bank at every aspect ratio, and the
// numbered losses above the result once the year ends.
const recap = document.getElementById("recap")!;
let recapHeight = 0, lift = 0;
new ResizeObserver(() => (recapHeight = recap.offsetHeight)).observe(recap);
function frameView() {
  camera.setViewOffset(
    innerWidth,
    innerHeight,
    0,
    viewShiftPx(innerHeight) + lift,
    innerWidth,
    innerHeight,
  );
}
addEventListener("resize", frameView);
frameView();
const send = workerSim();
let persistScheduled = false;
const scheduleSurveyPersist = () => {
  if (persistScheduled) return;
  persistScheduled = true;
  // Persist cached survey inside sim.worker only after arrival flight completes
  // (during idle planning mode) so it never competes with cold load or flight.
  setTimeout(() => {
    if (!failed) {
      send({ type: "persist" });
      scene.userData.persistScenePrep?.();
      scene.userData.persistRanges?.();
    }
  }, 1500);
  // Register the content-hashed asset Service Worker after landing so Visit 1 pays 0 ms
  // while repeat mobile visits bypass GitHub Pages' 10-minute Cache-Control expiry.
  if (
    !import.meta.env.DEV &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    location.protocol !== "file:"
  ) {
    setTimeout(() => {
      if (failed) return;
      const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
      const swUrl = new URL(`${base}sw.js`, location.href);
      const sendWarm = (worker: ServiceWorker | null | undefined) => {
        if (failed || !worker) return;
        const origin = location.origin;
        const urls = new Set<string>([new URL(`${base}`, location.href).href]);
        for (const entry of performance.getEntriesByType("resource")) {
          if (entry.name.startsWith(origin) && (/\/assets\//.test(entry.name) || /\/levels\/\d+\.json$/.test(entry.name))) {
            urls.add(entry.name);
          }
        }
        worker.postMessage({ type: "warm", urls: [...urls] });
      };
      // Also re-warm whenever an updated Service Worker takes control after a new deploy.
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        () => void assetsFullReady.then(() => sendWarm(navigator.serviceWorker.controller)),
        { once: true },
      );
      void navigator.serviceWorker
        .register(swUrl)
        .then(() => Promise.all([navigator.serviceWorker.ready, assetsFullReady]))
        .then(([reg]) => sendWarm(reg.active))
        .catch(() => {});
    }, 1000);
  }
};
if (document.documentElement.dataset.landed === "true") scheduleSurveyPersist();
else window.addEventListener("watershed-landed", scheduleSurveyPersist, { once: true });
document.addEventListener("visibilitychange", () => send({ type: "pause", hidden: document.hidden }));
canvas.addEventListener("webglcontextlost", fail);
const context = renderer.getContext() as GPUCanvasContext | WebGL2RenderingContext;
if ("getConfiguration" in context) void context.getConfiguration()?.device.lost.then(fail);
window.addEventListener("pagehide", (e) => {
  if (e.persisted) return;
  baseline?.terminate();
  simulation().worker.terminate();
  renderer.setAnimationLoop(null);
  controls.dispose();
  const disposedMaterials = new Set<THREE.Material>();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
      o.geometry.dispose();
      if (o.userData.lodGeometry instanceof THREE.BufferGeometry) o.userData.lodGeometry.dispose();
      if (o.userData.lodMaterial instanceof THREE.Material && !disposedMaterials.has(o.userData.lodMaterial)) {
        disposedMaterials.add(o.userData.lodMaterial);
        o.userData.lodMaterial.dispose();
      }
      for (const m of [o.material].flat()) {
        if (!disposedMaterials.has(m)) {
          disposedMaterials.add(m);
          m.dispose();
        }
      }
    }
  });
  scene.userData.disposeStage?.();
  scene.userData.disposeRanges?.();
  scene.userData.allocation?.dispose?.();
  scene.userData.disposePainterly?.();
  scene.userData.disposeSky?.();
  window.removeEventListener("keydown", onStudioKey);
  studioHandle?.dispose();
  renderer.dispose();
});

let hudShown = false;
// Clean gallery-print framing (`H` key or `?print`) & lazy-loaded Studio drawer (`P` key or `?tune`).
// Performance / WebGL2 / mobile pay 0 KB for painterlyStudio.ts unless `P` or `?tune` is used.
let printMode = params.has("print");
function applyPrintMode() {
  document.documentElement.classList.toggle("print-mode", printMode);
  root.inert = printMode || !hudShown;
  targets.layer.inert = printMode;
}
applyPrintMode();

let studioHandle: { toggle(): Promise<void>; dispose(): void } | undefined;
let studioLoading: Promise<{ toggle(): Promise<void>; dispose(): void } | undefined> | undefined;
async function togglePainterlyStudio() {
  if (!WEBGPU) {
    hud.notice("Cinematic Art Print requires WebGPU");
    return;
  }
  if (!cinematic) switchGraphics("cinematic", false);
  const ensure = scene.userData.ensurePainterlyAsync as (() => Promise<PainterlyPipeline | undefined>) | undefined;
  const ensurePipeline = async () => {
    if (!cinematic) switchGraphics("cinematic", false);
    return ensure ? await ensure() : (scene.userData.painterly as PainterlyPipeline | undefined);
  };
  if (!studioHandle) {
    studioLoading ??= import("./hud/painterlyStudio.ts")
      .then(({ createPainterlyStudio }) => {
        studioHandle = createPainterlyStudio(
          ensurePipeline,
          () => scene.userData.painterly as PainterlyPipeline | undefined,
        );
        return studioHandle;
      })
      .catch(() => undefined);
    await studioLoading;
  }
  await studioHandle?.toggle();
}

function onStudioKey(e: KeyboardEvent) {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector("dialog[open]")) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName;
  const isStudioRange =
    tag === "INPUT" &&
    (target as HTMLInputElement).type === "range" &&
    !!target?.closest("#painterly-studio");
  if (
    target?.isContentEditable ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (tag === "INPUT" && !(isStudioRange && (e.key === "p" || e.key === "P")))
  ) {
    return;
  }
  if (e.key === "h" || e.key === "H") {
    printMode = !printMode;
    applyPrintMode();
  } else if (e.key === "p" || e.key === "P") {
    void togglePainterlyStudio();
  }
}
window.addEventListener("keydown", onStudioKey);
if (params.has("tune")) {
  requestAnimationFrame(() => void togglePainterlyStudio());
}
let frames = 0,
  fps = 0,
  fpsStart = performance.now(),
  last = performance.now();
const timing = { frameMs: 0, target: 0, lagMs: 0, drawAgeMs: 0, computeLag: 0, step: 0, samples: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = {
  timing,
  get quality() { return scene.userData.quality; },
  get stats() {
    return stats;
  },
  integrated,
  get fps() {
    return fps;
  },
  /** GPU time of the last resolved frame in ms, with ?gpu-time. */
  get gpuMs() {
    return renderer.info.render.timestamp;
  },
  /** Compute pass GPU time in ms, with ?gpu-time. */
  get computeMs() {
    return renderer.info.compute.timestamp;
  },
  /** Live Cinematic painterly pipeline settings & controls. */
  get painterly() {
    return scene.userData.painterly as PainterlyPipeline | undefined;
  },
  /** The live scene, with ?gpu-time, for cost checks. */
  get stage() {
    return params.has("gpu-time") ? { scene, camera, controls, renderer } : undefined;
  },
  get game() {
    return interactive ? game : null;
  },
  get result() {
    return game?.result;
  },
  get comparison() {
    return comparison;
  },
  get plan() {
    return plan;
  },
  match,
  get record() {
    return record;
  },
  get phases() {
    return phases;
  },
  backend: "cpu", // where the water runs
  renderer: WEBGPU ? "webgpu" : "webgl2",
  get fullTexturesApplied() {
    return fullTexturesApplied();
  },
  fullTexturesReady: assetsFullReady,
  get edits() {
    return edits;
  },
  get view() {
    return {
      azimuth: controls.getAzimuthalAngle(),
      polar: controls.getPolarAngle(),
      distance: controls.getDistance(),
    };
  },
  seed: SEED,
  n: N,
};

function revealHud() {
  if (hudShown) return;
  hudShown = true;
  root.classList.add("arriving");
  root.inert = printMode;
  targets.layer.classList.add("shown");
  targets.layer.inert = printMode;
}
window.addEventListener("watershed-clear", () => {
  if (interactive) revealHud();
});
window.addEventListener(
  "watershed-landed",
  () => {
    setTimeout(() => {
      void flushCacheTouches();
    }, 2000);
  },
  { once: true },
);

renderer.setAnimationLoop(() => {
  // Keep the age of the snapshot rendered this frame. A worker message
  // between frames can overwrite the delivery time before a probe sees it.
  if (game?.mode === "playing" && timing.step)
    timing.drawAgeMs = timing.lagMs = performance.timeOrigin + performance.now() - timing.target;
  const t0 = performance.now();
  const dt = Math.min(0.1, (t0 - last) / 1000);
  last = t0;
  if (interactive && document.documentElement.dataset.landed === "true") {
    focus.update(dt);
    controls.target.x = THREE.MathUtils.clamp(controls.target.x, -half, half);
    controls.target.z = THREE.MathUtils.clamp(controls.target.z, -half, half);
  }
  const above = recapHeight * 0.45;
  if (Math.abs(above - lift) > 0.1) {
    lift = matchMedia("(prefers-reduced-motion: reduce)").matches ? above : THREE.MathUtils.damp(lift, above, 4, dt);
    frameView();
  }
  let overflow = false;
  if (game)
    dams.forEach((dam, i) => {
      const overtopped = dam.update(level.sites[i].id === plan.site, game!.mode === "planning", timing.step, dt, cinematic);
      overflow ||= overtopped;
    });
  if (game && interactive) {
    // Once the camera looks down, shaded ground replaces the sky behind the HUD.
    root.classList.toggle("near", controls.getDistance() < 145 || controls.getPolarAngle() < 1.1);
    // Extrapolate between the worker's updates so the playhead glides.
    const elapsed = Math.min(0.15, (t0 - gameReceived) / 1000);
    const time =
      game.mode === "playing"
        ? Math.min(
            (game.season + 1) * SEASON_SECONDS,
            game.time + (elapsed * STEPS_PER_SECOND) / STEPS_PER_RUN_SECOND,
          )
        : game.time;
    hud.update(time, game, overflow);
    const rain = game.ended ? 0 : rainAt(phases, time) / MAX_RAIN;
    setRain(rain, dt);
    if (document.documentElement.dataset.landed === "true") {
      if (!birds && !birdsLoading) {
        if (!birdsLandedAt) birdsLandedAt = performance.now();
        // Stagger dynamic birds chunk + async feather shader compile 300 ms after landing.
        if (performance.now() - birdsLandedAt >= 300) {
          birdsLoading = true;
          void import("./view/birds.ts")
            .then(({ createBirds }) => {
              if (!failed) {
                birds = createBirds(
                  scene,
                  camera,
                  controls.target,
                  (x, z) => heightAt(x / CELL + half, z / CELL + half),
                  renderer,
                );
              }
            })
            .catch(() => {});
        }
      }
      birds?.(dt);
    }
  } else if (game) {
    // Prime the wet banks and carry ripples and moving shadows through
    // the flight. The worker and the planning tools still wait for input.
    setRain(0, dt);
  }
  if (game) markers?.update(game, dt, rescued, plan.raised);
  if (game && cinematic) detail?.sync(plan.raised[0]);
  wavesOn.value = cinematic && detail?.active() ? 1 : 0;
  if (game && render() && !interactive) {
    gradeFarms();
    interactive = true;
    if (game.mode === "planning") targets.project(dt);
    else markers?.projectSigns(targets.layer);
    targets.enable();
    if (document.documentElement.dataset.landed === "true") revealHud();
    performance.mark("watershed-input");
  } else if (interactive && game?.mode === "planning") {
    targets.project(dt);
  } else if (interactive) {
    markers?.projectSigns(targets.layer);
  }
  timing.frameMs = performance.now() - t0;
  frames++;
  const now = performance.now();
  if (now - fpsStart >= 500) {
    fps = (frames * 1000) / (now - fpsStart);
    frames = 0;
    fpsStart = now;
    if (params.has("debug")) {
      const modeLabel = cinematic ? "Cinematic" : "Performance";
      const pct = Math.round(resolutionScale() * 100);
      const resLabel = `${canvas.width}×${canvas.height}` + (cinematic ? "" : ` (${pct}%)`);
      const simLabel = stats
        ? `${stats.msPerStep.toFixed(2)} ms/step, ${Math.round(stats.stepsPerSecond)} steps/s, `
        : "";
      hud.debug(
        interactive || stats
          ? `${N}×${N}, seed ${SEED}, ${simLabel}${Math.round(fps)} fps, ${WEBGPU ? "WebGPU" : "WebGL2"} · ${modeLabel} ${resLabel}`
          : `${N}×${N}, seed ${SEED}, generating terrain`,
      );
    }
  }
});
