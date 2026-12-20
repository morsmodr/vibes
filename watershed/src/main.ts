import "./style.css";
import type { Action, YearState } from "./contract.ts";
import { width, at } from "./reach/domain.ts";
import { reachFrame } from "./reach/frame.ts";
import { integrated, key as SEED, practice as PRACTICE } from "./view/place.ts";
import { STEPS_PER_SECOND } from "./game.ts";
import { STEPS_PER_RUN_SECOND, type YearRecord } from "./year.ts";
import * as THREE from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import { simulation } from "./view/startup.ts";
import type { Stats, ToWorker } from "./sim.worker.ts";
import type { Comparison, UntouchedLoss } from "./comparison.worker.ts";
import { MAX_HEIGHT, type Rect } from "./terrain.ts";
import { rainAt, SEASON_SECONDS, type Phase } from "./weather.ts";
import { MAX_RAIN } from "./hud/year.ts";
import { createPlanting } from "./hud/planting.ts";
import { MAX_FARMS } from "./farms.ts";
import { challengeAt, recordResult, type Result } from "./daily.ts";
import { createStage, SIZE } from "./view/stage.ts";
import { createLand, floatTexture, type Land } from "./view/studyLand.ts";
import { waterFrame } from "./view/current.ts";
import { createWater, currentTexture, type DepthAt } from "./view/water.ts";
import { createBirds } from "./view/birds.ts";
import { createMarkers, type Markers } from "./view/markers.ts";
import { DETAIL_RADIUS, type Ground } from "./hud/earthwork.ts";
import { createHomeGuides } from "./hud/guides.ts";
import { BRUSH_RATE, createPrice } from "./hud/price.ts";
import type { Traces } from "./hud/runoff.ts";
import { createHomeFocus } from "./hud/focus.ts";
import { createEdgeLights } from "./hud/edges.ts";
import { createHomeMap } from "./hud/homes.ts";
import { createHud, type Tool } from "./hud/hud.ts";

// Every valley runs the same way on every device, so the same seed and the same moves give the
// same result: the water runs in a worker at 256² on the CPU, and the GPU only draws. The plain
// address opens today's valley, seeded by the UTC date. ?seed= opens a practice valley.
// ?cpu draws with WebGL2, as on a device without WebGPU. ?debug shows timings.
const params = new URLSearchParams(location.search);
const challenge = challengeAt(Date.now());
const preferGPU = !params.has("cpu") && !!navigator.gpu;
const N = challenge.n;
const CELL = SIZE / N; // world units per cell

const valley = document.getElementById("valley")!;
const canvas = document.querySelector<HTMLCanvasElement>("#view")!;

const { scene, camera, controls, setRain, render, renderer, frameHomes } = await createStage(canvas, preferGPU);
// Three requests the adapter and falls back to WebGL2 if unavailable.
const WEBGPU = "isWebGPUBackend" in renderer.backend;

// --- World state: a copy of the worker's ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // for picking
let depthData: Float32Array | null = null;
let traces: Traces = {};
let land: Land | null = null;
let birds: ReturnType<typeof createBirds> | undefined;
let markers: Markers | null = null;
let phases: Phase[] = [];
let stats: Stats | null = null;
let game: YearState | null = null;
let result: Result | undefined;
let comparison: Comparison | undefined;
const rescued = new Map<number, UntouchedLoss>();
// Original and pre-season heights. Later work must not explain an earlier rescue.
const groundHistory: Float32Array[] = [];
let revealRescues = false;
let baseline: Worker | undefined;
let record: YearRecord | undefined;
let gameReceived = 0;
let edits = 0; // terrain patches shown, for headless checks

/** Intersect the live surface when available, otherwise the regular grid. */
function heightAt(x: number, y: number) {
  const hit = land?.sampleHeight?.(x, y);
  if (hit !== undefined) return hit;
  const h = terrain!;
  const x0 = Math.max(0, Math.min(N - 2, Math.floor(x))), y0 = Math.max(0, Math.min(N - 2, Math.floor(y)));
  const fx = Math.min(1, Math.max(0, x - x0)), fy = Math.min(1, Math.max(0, y - y0));
  const a = h[y0 * N + x0], b = h[y0 * N + x0 + 1], c = h[(y0 + 1) * N + x0], d = h[(y0 + 1) * N + x0 + 1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** Shows terrain cells that changed in rect (terrain already holds the new heights). */
function applyPatch(rect: Rect) {
  if (!terrain || !land) return;
  edits++;
  planting.terrainChanged();
  land.patch(rect);
  markers?.reseat(rect);
}

// --- Tools ---

let tool: Tool = "dig";
const BRUSH_RADIUS = 6;
const TAP_SLOP = 10; // pixels a tap may wander before becoming a drag
// Allow the second finger of a pinch to arrive even on a slow renderer.
// A deliberate drag starts earlier than a stationary press.
const TOUCH_DRAG_MS = 90, TOUCH_HOLD_MS = 230;

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointer = { x: 0, y: 0, inside: false, down: false, touch: false, since: 0, startX: 0, startY: 0, dragged: false, onRoof: false };
const pressed = new Set<number>(); // pointers on the canvas: a second finger turns the view, so the tool lets go
let tap: { x: number; y: number } | null = null; // where a press began, while it can still plant a field

/** The cell (fractional) under the pointer: march the view ray over the heightfield, then refine by bisection. */
function pick(): { x: number; y: number } | null {
  if (!terrain || !pointer.inside) return null;
  ndc.set((pointer.x / innerWidth) * 2 - 1, -(pointer.y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, homeMap.open ? homeMap.camera : camera);
  const { origin: o, direction: d } = raycaster.ray;
  const cellAt = (t: number) => ({ x: (o.x + d.x * t) / CELL + half, y: (o.z + d.z * t) / CELL + half });
  const above = (t: number) => {
    const { x, y } = cellAt(t);
    return o.y + d.y * t - heightAt(x, y);
  };
  const top = MAX_HEIGHT * 1.25;
  let t = d.y < 0 && o.y > top ? (top - o.y) / d.y : 0;
  const far = camera.far, step = 0.5;
  for (; t < far; t += step) {
    const { x, y } = cellAt(t);
    if (x < 0 || y < 0 || x > N - 1 || y > N - 1) {
      if (d.y >= 0 || o.y + d.y * t < 0) return null;
      continue;
    }
    if (above(t) <= 0) {
      let lo = t - step, hi = t;
      for (let k = 0; k < 8; k++) { const mid = (lo + hi) / 2; if (above(mid) > 0) lo = mid; else hi = mid; }
      return cellAt(hi);
    }
  }
  return null;
}

const root = document.querySelector<HTMLDivElement>("#hud")!;
let interactive = false;
let hintedSandbags = false;
let starting = false;
const canEdit = () => interactive && !starting && !homeMap.open && game?.mode === "planning";
function cancelTool() {
  pointer.down = false;
  pointer.inside = false;
  tap = null;
}
addEventListener("blur", () => { pressed.clear(); cancelTool(); });
function bindBrush(surface: HTMLElement) {
  surface.addEventListener("lostpointercapture", (e) => {
    if (pressed.delete(e.pointerId)) cancelTool();
  });

  surface.addEventListener("contextmenu", (e) => e.preventDefault());
  surface.addEventListener("pointermove", (e) => {
    Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true, touch: e.pointerType === "touch" });
    if (pointer.down && Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY) > TAP_SLOP) pointer.dragged = true;
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP) tap = null;
  });
  surface.addEventListener("pointerleave", () => { pointer.inside = false; });
  surface.addEventListener("pointerdown", (e) => {
    if (surface === valley ? !canEdit() : !homeMap.brush) return;
    pressed.add(e.pointerId);
    Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true, touch: e.pointerType === "touch" });
    pointer.down = false;
    pointer.since = performance.now();
    pointer.startX = e.clientX;
    pointer.startY = e.clientY;
    pointer.dragged = false;
    pointer.onRoof = surface === valley && edgeLights.pressingRoof;
    tap = null;
    if (e.button !== 0 || pressed.size > 1) return;
    surface.setPointerCapture(e.pointerId);
    if (surface === valley && tool === "plant") {
      if (!pointer.onRoof && game && game.farms.length < MAX_FARMS) tap = { x: e.clientX, y: e.clientY };
    } else pointer.down = true;
  });
  surface.addEventListener("pointerup", release);
  surface.addEventListener("pointercancel", release);
}
function release(e: PointerEvent) {
  pressed.delete(e.pointerId);
  pointer.down = false;
  const hit = tap && e.type === "pointerup" && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= TAP_SLOP
    ? pick() : null;
  if (hit && canEdit()) planting.pin(hit);
  tap = null;
  if (e.pointerType === "touch") pointer.inside = false; // a finger does not hover
}

// The left button and one finger use the tool. The right button and two fingers turn the view.
// Orbit gestures can start over the lights as well as on the canvas.
controls.connect(valley);
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };

function setTool(t: Tool) {
  cancelTool();
  tool = t;
  guides.choose(t);
}

// --- Wiring: both paths feed the same views ---

function showWorld(n: number, h: Float32Array, p: Phase[], depthAt: DepthAt, current: THREE.DataTexture) {
  if (!land || !terrain) {
    terrain = h;
    land = createLand(scene, n, CELL, terrain);
  } else {
    // Warm-up leaves the ground untouched. Always retain the final worker
    // values for picking and edits if initialization ever changes them.
    if (h.some((height, i) => height !== terrain![i])) {
      terrain.set(h);
      land.refreshGround();
    }
  }
  groundHistory.push(h.slice());
  if (!integrated) scene.add(createWater(n, CELL, land.texture, depthAt, current));
  markers = createMarkers(scene, camera, n, CELL, heightAt, depthAt);
  phases = p;
  hud.setYear(p);
}

// The simulation result belongs to the replay. Only the finished score we
// display, share and save includes the independently played valley.
function finish(g: YearState) {
  if (!g.result) return;
  result = { ...g.result };
  if (comparison) {
    result.leftAlone = comparison.homesSaved;
    // A different home can flood in its place, even when the total is tied.
    for (const loss of comparison.losses) {
      const home = g.homes.find(h => !h.loss && h.x === loss.x && h.y === loss.y);
      if (home) rescued.set(home.id, loss);
    }
    revealRescues = rescued.size > 0;
    homeMap.markRescues(rescued);
  }
  if (!baseline) saveResult();
  hud.finish(g, result, [...rescued.values()]);
}

function saveResult() {
  if (PRACTICE || !result) return;
  // A tied score won't replace the day's first record. Wait for the comparison
  // before writing unless the player leaves or the worker failed.
  try { recordResult(localStorage, result); } catch { /* session only */ }
}

function compareValley() {
  if (baseline || comparison || (integrated && !groundHistory[0])) return;
  try {
    const worker = new Worker(new URL("./comparison.worker.ts", import.meta.url), { type: "module" });
    baseline = worker;
    function done(answer?: Comparison) {
      if (worker !== baseline) return;
      worker.terminate();
      baseline = undefined;
      comparison = answer;
      if (game?.result) finish(game);
    }
    worker.onmessage = (e: MessageEvent<Comparison>) => done(e.data);
    worker.onerror = () => done();
    worker.postMessage(integrated ? { seed: SEED, bed: groundHistory[0] } : SEED);
  } catch {
    baseline?.terminate();
    baseline = undefined;
  }
}

function showGame(g: YearState) {
  if (integrated && g.season === 1 && g.mode === "planning") compareValley();
  if (game?.mode !== g.mode) {
    if (g.mode === "playing" && terrain) {
      timing.target = performance.timeOrigin + performance.now();
      timing.lagMs = timing.computeLag = 0;
      groundHistory[g.season + 1] = terrain.slice();
    }
    cancelTool();
    edgeLights.clear();
    pressed.clear();
    starting = false;
  }
  if (g.result && !game?.result) finish(g);
  if (!game && markers) {
    // Lay out the first forecast and load the typefaces behind the descent.
    hud.update(g.time, g);
    const sites = markers;
    sites.update(g, 0);
    frameHomes(g.homes.map(h => sites.roof(h.id)));
  }
  if (game && g.farms.length > game.farms.length) {
    planting.planted(g.farms[g.farms.length - 1]);
    // Removing the button must not open a new quote under a resting mouse.
    pointer.inside = false;
  }
  game = g;
  if (homeMap.open) homeMap.update(g);
  gameReceived = performance.now();
}

/** A worker runs the whole game on the CPU and streams depth and current together. */
function workerSim() {
  const { worker, listen } = simulation();
  const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);
  let original: Float32Array | undefined;
  const current = currentTexture(integrated ? width : N);
  const river = integrated ? reachFrame() : undefined;
  function grid(source: Float32Array) {
    return new THREE.DataTexture(source, width, width, THREE.RedFormat, THREE.FloatType);
  }
  const depth = river && grid(river.river), bed = river && grid(river.bed);
  let depthTex: THREE.DataTexture | null = null;
  listen(msg => {
    if (msg.type === "ground") {
      if (integrated) { original = msg.heights; return; }
      terrain = msg.heights;
      land = createLand(scene, N, CELL, terrain);
      land.prepareGround();
    } else if (msg.type === "terrain") {
      depthData = new Float32Array(msg.n * msg.n);
      depthTex = floatTexture(msg.n, depthData);
      if (river && depth && bed && msg.mesh) {
        terrain = msg.terrain;
        land = createLand(scene, N, CELL, terrain, msg.mesh, msg.outer, original);
        original = undefined;
        land.prepareGround();
        scene.add(createWater(width, CELL, bed, (x, y) => textureLoad(depth, ivec2(x, y)).r, current.map, 0));
      }
      const tex = depthTex;
      showWorld(msg.n, msg.terrain, msg.phases, (x, y) => textureLoad(tex, ivec2(x, y)).r, current.map);
    } else if (msg.type === "patch") {
      const { rect, data } = msg;
      // A planning stroke changes ground, never depth or velocity.
      // Preserve the thin-sheet correction already in the display bed.
      for (let r = 0; r < rect.h; r++) {
        const start = (rect.y0 + r) * N + rect.x0;
        const row = data.subarray(r * rect.w, (r + 1) * rect.w);
        if (river) {
          const target = at(rect.x0, rect.y0 + r);
          for (let x = 0; x < rect.w; x++) {
            river.bed[target + x] = row[x] + (depthData![start + x] - river.river[target + x]);
          }
        }
        terrain!.set(row, start);
      }
      if (bed) bed.needsUpdate = true;
      applyPatch(rect);
    } else if (msg.type === "water") {
      if (depthData && depthTex) {
        const now = performance.timeOrigin + performance.now();
        timing.step = msg.step;
        timing.target = msg.target;
        timing.samples++;
        timing.computeLag = msg.sent - msg.target;
        timing.lagMs = now - msg.target;
        const full = integrated ? reachFrame(msg.buffer) : undefined;
        const frame = full ?? waterFrame(depthData.length, msg.buffer);
        if (river && depth && bed && full) {
          river.river.set(full.river);
          river.bed.set(full.bed);
          depth.needsUpdate = bed.needsUpdate = true;
        }
        depthData.set(frame.depth);
        current.data.set(frame.current);
        current.map.needsUpdate = true;
        depthTex.needsUpdate = true;
      }
      send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
    } else if (msg.type === "game") {
      if (msg.record) record = msg.record;
      showGame(msg.game);
    } else if (msg.type === "notice") {
      planting.rejected();
      if (homeMap.open) homeMap.notice(msg.text);
      else hud.notice(msg.text);
    } else if (msg.type === "runoff") {
      traces = msg.traces;
    } else if (msg.type === "quoted") {
      if (msg.id < 0) planting.quoted(msg);
      else price.quoted(msg);
    } else if (msg.type === "stats") {
      stats = msg.stats;
    }
  });
  return send;
}

// --- The screen ---

const day = new Date(`${challenge.day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const hud = createHud(root, {
  day: `Year ${challenge.year} · ${day}`,
  practice: PRACTICE,
  onChoose: cancelTool,
  hasProgress: () => game?.mode === "planning" && (edits > 0 || game.season > 0),
  debug: params.has("debug"),
  onTool: setTool,
  canEdit,
  onHomes: () => inspectHomes(),
  onStart() {
    if (!canEdit()) return;
    starting = true;
    cancelTool();
    act({ type: "start" });
  },
});
const focus = createHomeFocus(camera, controls);
valley.addEventListener("pointerdown", focus.cancel);
function inspectHomes(id?: number) {
  if (!game || !markers || pressed.size || (!canEdit() && !game.ended)) return;
  cancelTool();
  focus.cancel();
  homeMap.show(game, traces, markers.roof, id);
}
function homeAt(x: number, y: number, touch: boolean) {
  if (!interactive || homeMap.open) return;
  return markers?.homeAt(x, y, touch, focus.current, game?.ended ? rescued : undefined);
}
const edgeLights = createEdgeLights(valley, camera, TAP_SLOP, {
  homeAt,
  aim(id, source) {
    if (!markers || homeMap.open) return;
    if (game?.ended) {
      if (source === "roof" && rescued.has(id)) inspectHomes(id);
      return;
    }
    cancelTool();
    if (game?.mode === "playing") {
      act({ type: "sandbag", home: id });
      // Stay wide for the next rescue. An edge tap still reveals its target.
      if (source === "roof") return;
    }
    focus.aim(id, markers.roof(id), source);
  },
});
const ground: Ground = {
  n: N,
  height: heightAt,
  depth: (x, y) => depthData![y * N + x],
};
const homeMap = createHomeMap(root, camera, ground, cancelTool, groundHistory);
const guides = createHomeGuides(root, camera, ground, hud);
bindBrush(valley);
bindBrush(homeMap.area);
setTool(tool);

// Keep the playable valley centred as the toolbar changes height.

function frameView() {
  camera.setViewOffset(innerWidth, innerHeight, 0, hud.bankHeight() / 2, innerWidth, innerHeight);
}
addEventListener("resize", frameView); // after the stage's own listener, which resets the projection
frameView();
const bank = document.getElementById("bank")!;
new ResizeObserver(frameView).observe(bank);
// The controls arrive with the first interactive frame.
function revealHud() {
  if (game) root.classList.add("arriving");
}
window.addEventListener("watershed-settling", revealHud, { once: true });

// --- Frame loop ---

const send = workerSim();
const price = createPrice(send);
const planting = createPlanting(root, camera, half, heightAt, send, canEdit, field => markers?.prepareField(field));
const act = (action: Action) => send({ type: "action", action });
compareValley();
window.addEventListener("pagehide", e => {
  if (!baseline) return;
  baseline.terminate();
  baseline = undefined;
  if (!e.persisted) saveResult();
});
window.addEventListener("pageshow", e => { if (e.persisted) compareValley(); });

let frames = 0, fps = 0, fpsStart = performance.now(), last = performance.now();
const timing = { frameMs: 0, target: 0, lagMs: 0, computeLag: 0, step: 0, samples: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = {
  timing,
  get stats() { return stats; },
  integrated,
  get fps() { return fps; },
  get game() { return interactive ? game : null; },
  get result() { return result; },
  get record() { return record; },
  get phases() { return phases; },
  backend: "cpu", // where the water runs
  renderer: WEBGPU ? "webgpu" : "webgl2",
  get edits() { return edits; },
  get view() { return { azimuth: controls.getAzimuthalAngle(), polar: controls.getPolarAngle(), distance: controls.getDistance() }; },
  seed: SEED,
  n: N,
};

renderer.setAnimationLoop(() => {
  if (game?.mode === "playing" && timing.step) timing.lagMs = performance.timeOrigin + performance.now() - timing.target;
  const t0 = performance.now();
  const dt = Math.min(0.1, (t0 - last) / 1000);
  last = t0;
  if (!homeMap.open) focus.update(dt);

  const selected = canEdit() && !focus.moving ? focus.current : undefined;
  const valleyTool = guides.select(selected, game, traces, tool);
  const brush = homeMap.brush ?? valleyTool;
  const radius = homeMap.open || guides.detail ? DETAIL_RADIUS : BRUSH_RADIUS;
  // Reserve a tap on any roof. A deliberate drag still paints in planning.
  const overRoof = pointer.inside && !pointer.down && homeAt(pointer.x, pointer.y, false) !== undefined;
  const cursor = overRoof ? "pointer" : "";
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  const editing = (canEdit() || homeMap.brush) && !(pointer.down && pointer.onRoof && !pointer.dragged);
  const hit = editing && !overRoof && (brush !== "plant" || (game?.farms.length ?? 0) < MAX_FARMS) ? pick() : null;
  // Include the real brush material in the initial scene compile.
  // The zero-radius line is degenerate and never covers a pixel.
  if (integrated && !interactive) markers?.ring({ x: half, y: half }, 0);
  else markers?.ring(brush === "plant" ? null : hit, radius / CELL);
  const delay = pointer.dragged ? TOUCH_DRAG_MS : TOUCH_HOLD_MS;
  if (pointer.down && hit && brush !== "plant" && (!pointer.touch || t0 - pointer.since > delay)) {
    act({ type: brush, ...hit, radius, amount: BRUSH_RATE * dt });
  }

  if (game && interactive) {
    // Once the camera looks down, shaded ground replaces the sky behind the HUD.
    root.classList.toggle("near", controls.getDistance() < 145 || controls.getPolarAngle() < 1.1);
    // Extrapolate between the worker's updates so the playhead glides.
    const elapsed = Math.min(0.15, (t0 - gameReceived) / 1000);
    const time = game.mode === "playing"
      ? Math.min((game.season + 1) * SEASON_SECONDS, game.time + elapsed * STEPS_PER_SECOND / STEPS_PER_RUN_SECOND)
      : game.time;
    hud.update(time, game);
    const rain = game.ended ? 0 : rainAt(phases, time) / MAX_RAIN;
    setRain(rain, dt);
    if (!homeMap.open && document.documentElement.dataset.landed === "true") {
      birds ??= createBirds(scene, camera, controls.target,
        (x, z) => heightAt(x / CELL + half, z / CELL + half));
      birds(dt);
    }
  } else if (game) {
    // Prime the wet banks and carry ripples and moving shadows through
    // the flight. The worker and the planning tools still wait for input.
    setRain(0, dt);
  }
  // Seat the houses for the first live frame.
  if (game) markers?.update(game, dt, rescued);
  // Wait for the recap to finish rising before checking the space above it.
  if (revealRescues && markers && !homeMap.open && !bank.getAnimations().length) {
    revealRescues = false;
    frameView();
    const sites = markers;
    focus.reveal([...rescued.keys()].map(id => sites.roof(id)), innerHeight - hud.bankHeight(),
      (x, z) => heightAt(x / CELL + half, z / CELL + half));
  }

  if (homeMap.open) renderer.render(scene, homeMap.camera);
  else if (game && render() && !interactive) {
    // The first live frame is playable. The camera can finish on its own.
    interactive = true;
    revealHud();
    root.inert = false;
    performance.mark("watershed-input");
  }
  // Project with the final camera for this frame, including the orbit and zoom.
  planting.update(canEdit() && brush === "plant", pointer.touch || (pressed.size && !tap) ? null : hit, dt);
  guides.paint(edits);
  price.update(homeMap.open ? homeMap : guides, brush, edits, pointer.down);
  if (game?.mode === "playing" && markers) {
    const sites = markers;
    edgeLights.update(game, sites);
    if (!hintedSandbags && game.season === 0 && game.sandbags &&
        game.homes.some(h => !h.sandbag && sites.warning(h.id) >= .14)) {
      hintedSandbags = true;
      hud.notice("Tap a home to sandbag it");
    }
  }
  timing.frameMs = performance.now() - t0;
  frames++;
  const now = performance.now();
  if (now - fpsStart >= 500) {
    fps = (frames * 1000) / (now - fpsStart);
    frames = 0;
    fpsStart = now;
    hud.debug(stats ? `${N}×${N}, seed ${SEED}, ${stats.msPerStep.toFixed(2)} ms/step, ${Math.round(stats.stepsPerSecond)} steps/s, ${Math.round(fps)} fps, ${WEBGPU ? "WebGPU" : "WebGL2"}` : `${N}×${N}, seed ${SEED}, generating terrain`);
  }
});
