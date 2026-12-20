import * as THREE from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import type { FromWorker, GameState, Stats, ToWorker } from "./sim.worker.ts";
import { MAX_HEIGHT, type Rect } from "./terrain.ts";
import { phaseAt, RUN_SECONDS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS } from "./farms.ts";
import { challengeAt } from "./daily.ts";
import { createStage, SIZE } from "./view/stage.ts";
import { createLand, floatTexture, type Land } from "./view/land.ts";
import { createWater, type DepthAt } from "./view/water.ts";
import { createMarkers, type Markers } from "./view/markers.ts";
import { createHud, type Tool } from "./hud/hud.ts";

// Every valley runs the same way on every device, so the same seed and the same moves give the
// same result: the water runs in a worker at 256² on the CPU, and the GPU only draws. The plain
// address opens today's valley, seeded by the UTC date. ?seed= opens a practice valley.
// ?cpu draws with WebGL2, as on a device without WebGPU. ?debug shows timings.
const params = new URLSearchParams(location.search);
const challenge = challengeAt(Date.now());
const PRACTICE = params.has("seed");
const SEED = PRACTICE ? Number(params.get("seed")) || Math.floor(Math.random() * 1e6) : challenge.seed;
const WEBGPU = !params.has("cpu") && !!(await navigator.gpu?.requestAdapter().catch(() => null));
const N = challenge.n;
const CELL = SIZE / N; // world units per cell

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;

const { scene, camera, controls, setRain, render, renderer } = await createStage(canvas, WEBGPU);

// --- World state: a copy of the worker's ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // for picking
let land: Land | null = null;
let markers: Markers | null = null;
let phases: Phase[] = [];
let stats: Stats | null = null;
let game: GameState | null = null;
let gameReceived = 0;
let edits = 0; // terrain patches shown, for headless checks

/** Ground height at a fractional cell, bilinear. */
function heightAt(x: number, y: number) {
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
  land.patch(rect);
  markers?.reseat();
}

// --- Tools ---

let tool: Tool = "dig";
const BRUSH_RADIUS = 6;
const BRUSH_RATE = 14; // height units per second at the brush centre
const TAP_SLOP = 10; // pixels a press may wander and still plant a field
const TOUCH_HOLD_MS = 90; // a finger digs only after this long alone, so the first finger of a pinch leaves no dent

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointer = { x: 0, y: 0, inside: false, down: false, touch: false, since: 0 };
const pressed = new Set<number>(); // pointers on the canvas: a second finger turns the view, so the tool lets go
let tap: { x: number; y: number } | null = null; // where a press began, while it can still plant a field

/** The cell (fractional) under the pointer: march the view ray over the heightfield, then refine by bisection. */
function pick(): { x: number; y: number } | null {
  if (!terrain || !pointer.inside) return null;
  ndc.set((pointer.x / innerWidth) * 2 - 1, -(pointer.y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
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

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointermove", (e) => {
  Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true });
  if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP) tap = null;
});
canvas.addEventListener("pointerleave", () => { pointer.inside = false; });
canvas.addEventListener("pointerdown", (e) => {
  pressed.add(e.pointerId);
  Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true });
  pointer.down = false;
  pointer.touch = e.pointerType === "touch";
  pointer.since = performance.now();
  tap = null;
  if (e.button !== 0 || pressed.size > 1) return;
  canvas.setPointerCapture(e.pointerId);
  if (tool === "plant") tap = { x: e.clientX, y: e.clientY };
  else pointer.down = true;
});
function release(e: PointerEvent) {
  pressed.delete(e.pointerId);
  pointer.down = false;
  const hit = tap && e.type === "pointerup" ? pick() : null;
  if (hit) sim.farm(hit.x, hit.y);
  tap = null;
  if (e.pointerType === "touch") pointer.inside = false; // a finger does not hover
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);

// The left button and one finger use the tool. The right button and two fingers turn the view.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };

function setTool(t: Tool) {
  tool = t;
  hud.setTool(t);
}

// --- Wiring: both paths feed the same views ---

function showWorld(n: number, h: Float32Array, p: Phase[], depthAt: DepthAt) {
  terrain = h;
  land = createLand(scene, n, CELL, terrain);
  scene.add(createWater(n, CELL, land.texture, depthAt));
  markers = createMarkers(scene, camera, n, CELL, heightAt);
  phases = p;
  hud.setYear(p);
}

function showGame(g: GameState) {
  game = g;
  gameReceived = performance.now();
}

interface Sim {
  brush(x: number, y: number, amount: number): void;
  farm(x: number, y: number): void;
}

/** A worker runs the whole game on the CPU and streams depth into a texture. */
function workerSim(): Sim {
  const worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
  const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);
  let depthData: Float32Array | null = null;
  let depthTex: THREE.DataTexture | null = null;
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === "terrain") {
      depthData = new Float32Array(msg.n * msg.n);
      depthTex = floatTexture(msg.n, depthData);
      const tex = depthTex;
      showWorld(msg.n, msg.terrain, msg.phases, (x, y) => textureLoad(tex, ivec2(x, y)).r);
    } else if (msg.type === "patch") {
      const { rect, data } = msg;
      for (let r = 0; r < rect.h; r++) terrain!.set(data.subarray(r * rect.w, (r + 1) * rect.w), (rect.y0 + r) * N + rect.x0);
      applyPatch(rect);
    } else if (msg.type === "water") {
      if (depthData && depthTex) {
        depthData.set(new Float32Array(msg.buffer));
        depthTex.needsUpdate = true;
      }
      send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
    } else if (msg.type === "game") {
      showGame(msg.game);
    } else if (msg.type === "notice") {
      hud.notice(msg.text);
    } else if (msg.type === "stats") {
      stats = msg.stats;
    }
  };
  send({ type: "init", n: N, seed: SEED });
  return {
    brush(x, y, amount) { send({ type: "brush", x, y, radius: BRUSH_RADIUS, amount }); },
    farm(x, y) { send({ type: "farm", x, y }); },
  };
}

// --- The screen ---

const day = new Date(`${challenge.day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const hud = createHud(document.querySelector<HTMLDivElement>("#hud")!, {
  title: PRACTICE ? `Practice valley ${SEED}` : day,
  practice: PRACTICE,
  debug: params.has("debug"),
  onTool: setTool,
});
setTool(tool);

// The cloud bank covers the bottom of the canvas, so centre the view in what is left above it.
const bank = hud.bankHeight();
function frameView() {
  camera.setViewOffset(innerWidth, innerHeight, 0, bank / 2, innerWidth, innerHeight);
}
addEventListener("resize", frameView); // after the stage's own listener, which resets the projection
frameView();

// --- Frame loop ---

const sim: Sim = workerSim();

let frames = 0, fps = 0, fpsStart = performance.now(), last = performance.now();
const timing = { frameMs: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = {
  timing,
  get stats() { return stats; },
  get fps() { return fps; },
  get game() { return game; },
  get phases() { return phases; },
  backend: "cpu", // where the water runs
  renderer: WEBGPU ? "webgpu" : "webgl2",
  get edits() { return edits; },
  get view() { return { azimuth: controls.getAzimuthalAngle(), polar: controls.getPolarAngle(), distance: controls.getDistance() }; },
  seed: SEED,
  n: N,
};

renderer.setAnimationLoop(() => {
  const t0 = performance.now();
  const dt = Math.min(0.1, (t0 - last) / 1000);
  last = t0;
  controls.update();

  const hit = pick();
  markers?.ring(hit, (tool === "plant" ? FARM_RADIUS + 1 : BRUSH_RADIUS) / CELL);
  if (pointer.down && hit && (!pointer.touch || t0 - pointer.since > TOUCH_HOLD_MS)) sim.brush(hit.x, hit.y, (tool === "fill" ? 1 : -1) * BRUSH_RATE * dt);

  if (game) {
    // Extrapolate between the worker's updates so the playhead glides.
    const time = game.ended ? game.time : Math.min(RUN_SECONDS, game.time + Math.min(0.2, (t0 - gameReceived) / 1000));
    hud.update(time, game);
    const rain = WEATHER[game.ended ? "calm" : phases[phaseAt(phases, time)].kind].rain / WEATHER.storm.rain;
    setRain(rain, dt);
    markers?.update(game.farms, dt);
  }

  render();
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
