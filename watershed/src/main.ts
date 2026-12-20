import * as THREE from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import type { FromWorker, GameState, Stats, ToWorker } from "./sim.worker.ts";
import { MAX_HEIGHT, type Rect } from "./terrain.ts";
import { phaseAt, RUN_SECONDS, SEASON_SECONDS, SEASONS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS, MAX_FARMS, type Farm } from "./farms.ts";
import { advance, brushAt, createWorld, placeFarm, STEPS_PER_SECOND, type World } from "./game.ts";
import { GpuWater } from "./gpu/water.ts";
import { createStage, SIZE } from "./view/stage.ts";
import { createLand, floatTexture, type Land } from "./view/land.ts";
import { createWater, type DepthAt } from "./view/water.ts";

// With WebGPU the water runs on the GPU at 512² and the rules on this thread; without it, a
// worker runs everything at 256² on the CPU. ?cpu forces the fallback; ?n= sets the grid.
const params = new URLSearchParams(location.search);
const GPU = !params.has("cpu") && !!(await navigator.gpu?.requestAdapter().catch(() => null));
const N = Number(params.get("n")) || (GPU ? 512 : 256);
const SEED = Number(params.get("seed")) || Math.floor(Math.random() * 1e6);
const CELL = SIZE / N; // world units per cell

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const hud = document.querySelector<HTMLDivElement>("#hud")!;

const { renderer, scene, camera, controls, setRain, render } = await createStage(canvas, GPU);

// --- World state: the GPU path's own world, or a copy of the worker's ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // for picking
let land: Land | null = null;
let phases: Phase[] = [];
let stats: Stats | null = null;
let game: GameState | null = null;
let gameReceived = 0;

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
  land.patch(rect);
  for (const f of farmViews) f.group.position.y = terrain[f.y * N + f.x];
}

// --- Farms ---

const FIELD_COLORS = {
  healthy: new THREE.Color("#6f9a3a"),
  dry: new THREE.Color("#d2b24c"),
  dead: new THREE.Color("#6e5f4f"),
};
const fieldGeo = new THREE.CylinderGeometry(FARM_RADIUS, FARM_RADIUS + 0.6, 1, 12).translate(0, -0.3, 0);
const houseGeo = new THREE.BoxGeometry(2, 1.8, 2).translate(0, 1.1, 0);
const roofGeo = new THREE.ConeGeometry(1.8, 1.4, 4).rotateY(Math.PI / 4).translate(0, 2.7, 0);
const houseMat = new THREE.MeshStandardMaterial({ color: "#efe6d6", flatShading: true, roughness: 0.9 });
const roofMat = new THREE.MeshStandardMaterial({ color: "#a4553d", flatShading: true, roughness: 0.9 });

interface FarmView { x: number; y: number; group: THREE.Group; field: THREE.MeshStandardMaterial }
const farmViews: FarmView[] = [];

function addFarmView(f: Farm) {
  const field = new THREE.MeshStandardMaterial({ color: FIELD_COLORS.dry.clone(), flatShading: true, roughness: 1 });
  const group = new THREE.Group();
  const meshes = [new THREE.Mesh(fieldGeo, field), new THREE.Mesh(houseGeo, houseMat), new THREE.Mesh(roofGeo, roofMat)];
  for (const m of meshes) { m.castShadow = m.receiveShadow = true; group.add(m); }
  meshes[1].position.set(FARM_RADIUS * 0.45, 0, -FARM_RADIUS * 0.3);
  meshes[2].position.copy(meshes[1].position);
  group.position.set((f.x - half) * CELL, terrain![f.y * N + f.x], (f.y - half) * CELL);
  group.scale.setScalar(0.01);
  scene.add(group);
  farmViews.push({ x: f.x, y: f.y, group, field });
}

const targetColor = new THREE.Color();
function updateFarmViews(dt: number) {
  if (!game) return;
  const ease = 1 - Math.exp(-dt * 4);
  game.farms.forEach((f, i) => {
    const v = farmViews[i];
    if (f.state === "dead") targetColor.copy(FIELD_COLORS.dead);
    else targetColor.copy(FIELD_COLORS.dry).lerp(FIELD_COLORS.healthy, f.health);
    v.field.color.lerp(targetColor, ease);
    const s = v.group.scale.x;
    v.group.scale.setScalar(s + (1 - s) * (1 - Math.exp(-dt * 8))); // grows in when placed
  });
}

// --- Tools ---

type Tool = "look" | "raise" | "lower" | "farm";
let tool: Tool = "raise";
const BRUSH_RADIUS = 6;
const BRUSH_RATE = 14; // height units per second at the brush centre

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointer = { x: 0, y: 0, inside: false, down: false };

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

// A ring that hugs the ground under the pointer.
const CURSOR_POINTS = 48;
const cursorGeo = new THREE.BufferGeometry();
cursorGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((CURSOR_POINTS + 1) * 3), 3)); // closed: last point repeats the first
const cursorMat = new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85, depthTest: false });
const cursor = new THREE.Line(cursorGeo, cursorMat);
cursor.renderOrder = 10;
cursor.visible = false;
scene.add(cursor);
const CURSOR_COLORS: Record<Tool, string> = { look: "#ffffff", raise: "#fff4d6", lower: "#3b2f26", farm: "#e9f5c8" };

function updateCursor(hit: { x: number; y: number } | null) {
  cursor.visible = !!hit && tool !== "look";
  if (!cursor.visible || !hit) return;
  const r = (tool === "farm" ? FARM_RADIUS + 1 : BRUSH_RADIUS) / CELL;
  const pos = cursorGeo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k <= CURSOR_POINTS; k++) {
    const a = (k / CURSOR_POINTS) * Math.PI * 2;
    const x = hit.x + Math.cos(a) * r, y = hit.y + Math.sin(a) * r;
    pos.setXYZ(k, (x - half) * CELL, heightAt(x, y) + 0.4, (y - half) * CELL);
  }
  pos.needsUpdate = true;
  cursorMat.color.set(CURSOR_COLORS[tool]);
}

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointermove", (e) => Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true }));
canvas.addEventListener("pointerleave", () => { pointer.inside = false; });
canvas.addEventListener("pointerdown", (e) => {
  Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true });
  if (e.button !== 0 || tool === "look") return;
  canvas.setPointerCapture(e.pointerId);
  if (tool === "farm") {
    const hit = pick();
    if (hit) sim.farm(hit.x, hit.y);
  } else pointer.down = true;
});
canvas.addEventListener("pointerup", () => { pointer.down = false; });

function setTool(t: Tool) {
  tool = t;
  // Left drag uses the tool; right drag always orbits.
  controls.mouseButtons = { LEFT: t === "look" ? THREE.MOUSE.ROTATE : (null as unknown as THREE.MOUSE), MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === t));
}

// --- Wiring: both paths feed the same views ---

function showWorld(n: number, h: Float32Array, p: Phase[], depthAt: DepthAt) {
  terrain = h;
  land = createLand(scene, n, CELL, terrain);
  scene.add(createWater(n, CELL, land.texture, depthAt));
  phases = p;
  drawForecast();
}

function showGame(g: GameState) {
  game = g;
  gameReceived = performance.now();
  while (farmViews.length < game.farms.length) addFarmView(game.farms[farmViews.length]);
  updateScore();
}

interface Sim {
  brush(x: number, y: number, amount: number): void;
  farm(x: number, y: number): void;
  tick(now: number): void;
}

/** WebGPU: the rules run here and the water on the GPU, paced to real time like the worker. */
function gpuSim(): Sim {
  const t0 = performance.now();
  const world: World = createWorld(N, SEED, (n, t, d) => new GpuWater(renderer, n, t, d));
  const water = world.sim as GpuWater;
  const worldMs = performance.now() - t0;
  showWorld(N, water.terrain, world.phases, (x, y) => water.depthBuffer.element(y.mul(N).add(x)));
  showGame(world.game);
  const start = performance.now();
  let stepsDone = 0, syncing = false, synced = 0, windowStart = start, windowSteps = 0;
  return {
    brush(x, y, amount) { applyPatch(brushAt(world, x, y, BRUSH_RADIUS, amount)); },
    farm(x, y) {
      const result = placeFarm(world, x, y);
      if ("problem" in result) return showNotice(result.problem);
      applyPatch(result.rect);
      showGame(world.game);
    },
    tick(now) {
      const due = Math.floor(((now - start) / 1000) * STEPS_PER_SECOND) - stepsDone;
      const count = Math.min(due, 16);
      if (count > 0) advance(world, count);
      stepsDone += due; // drop steps we could not afford rather than spiralling
      windowSteps += Math.max(0, count);
      // Farms read a copy of the depth; refresh it ten times a second (about 1 ms at 512²).
      if (!syncing && now - synced > 100) {
        syncing = true;
        water.sync().then(() => { syncing = false; synced = performance.now(); });
      }
      if (now - gameReceived > 100) showGame(world.game);
      if (now - windowStart >= 500) {
        stats = { msPerStep: NaN, msPerStepP95: NaN, stepsPerSecond: (windowSteps * 1000) / (now - windowStart), volume: water.volume(), worldMs };
        windowStart = now;
        windowSteps = 0;
      }
    },
  };
}

/** Fallback: a worker runs the whole game on the CPU and streams depth into a texture. */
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
      showNotice(msg.text);
    } else if (msg.type === "stats") {
      stats = msg.stats;
    }
  };
  send({ type: "init", n: N, seed: SEED });
  return {
    brush(x, y, amount) { send({ type: "brush", x, y, radius: BRUSH_RADIUS, amount }); },
    farm(x, y) { send({ type: "farm", x, y }); },
    tick() {},
  };
}

// --- HUD ---

hud.innerHTML = `
  <div class="row">
    <button data-tool="look" title="Look around (1)">Look</button>
    <button data-tool="raise" title="Raise ground (2)">Raise</button>
    <button data-tool="lower" title="Lower ground (3)">Lower</button>
    <button data-tool="farm" title="Place a farm (4)">Farm <span id="farms-left">${MAX_FARMS}</span></button>
  </div>
  <div id="readout"></div>`;
document.body.insertAdjacentHTML("beforeend", `
  <div id="forecast"><div id="phase"></div><div id="bar"><div id="segments"></div><div id="playhead"></div></div><div id="seasons"></div></div>
  <div id="score"></div>
  <div id="notice" role="status"></div>
  <div id="end" hidden><p id="end-text"></p><div class="row"><button id="again">Play again</button><button id="new">New map</button></div></div>`);
const toolButtons = [...hud.querySelectorAll<HTMLButtonElement>("[data-tool]")];
for (const b of toolButtons) b.onclick = () => setTool(b.dataset.tool as Tool);
addEventListener("keydown", (e: KeyboardEvent) => {
  const t = (["look", "raise", "lower", "farm"] as Tool[])[Number(e.key) - 1];
  if (t) setTool(t);
});
setTool(tool);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const readout = $<HTMLDivElement>("readout");
$<HTMLButtonElement>("again").onclick = () => location.reload();
$<HTMLButtonElement>("new").onclick = () => {
  params.set("seed", String(Math.floor(Math.random() * 1e6)));
  location.search = params.toString();
};

function drawForecast() {
  $("segments").innerHTML = phases
    .map((p) => `<div class="seg ${p.kind}" style="left:${(p.start / RUN_SECONDS) * 100}%;width:${((p.end - p.start) / RUN_SECONDS) * 100}%" title="${WEATHER[p.kind].label}"></div>`)
    .join("");
  $("seasons").innerHTML = SEASONS.map((s) => `<span style="width:${(SEASON_SECONDS / RUN_SECONDS) * 100}%">${s}</span>`).join("");
}

function updateForecast(time: number) {
  if (!phases.length) return;
  $("playhead").style.transform = `translateX(${(time / RUN_SECONDS) * $("bar").clientWidth}px)`;
  const i = phaseAt(phases, time);
  const next = phases[i + 1];
  const label = WEATHER[phases[i].kind].label;
  $("phase").textContent = game?.ended
    ? "Run over"
    : next ? `${label} · ${WEATHER[next.kind].label} in ${Math.ceil(next.start - time)} s` : `${label} · ends in ${Math.ceil(RUN_SECONDS - time)} s`;
}

function updateScore() {
  if (!game) return;
  const alive = game.farms.filter((f) => f.state !== "dead").length;
  $("farms-left").textContent = String(MAX_FARMS - game.farms.length);
  $("score").textContent = `Harvest ${Math.floor(game.harvest)}` + (game.farms.length ? ` · ${alive} of ${game.farms.length} farms alive` : "");
  const end = $("end");
  if (game.ended && end.hidden) {
    $("end-text").textContent = `The year is over. Harvest ${Math.floor(game.harvest)}, with ${alive} of ${game.farms.length} farms still standing. Seed ${SEED}.`;
    end.hidden = false;
  }
}

let noticeTimer = 0;
function showNotice(text: string) {
  const el = $("notice");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => el.classList.remove("show"), 1800);
}

// --- Frame loop ---

const sim: Sim = GPU ? gpuSim() : workerSim(); // after the HUD exists, since the GPU path shows its world at once

let frames = 0, fps = 0, fpsStart = performance.now(), last = performance.now();
const timing = { frameMs: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = {
  timing,
  get stats() { return stats; },
  get fps() { return fps; },
  get game() { return game; },
  get phases() { return phases; },
  backend: GPU ? "webgpu" : "cpu",
  n: N,
};

renderer.setAnimationLoop(() => {
  const t0 = performance.now();
  const dt = Math.min(0.1, (t0 - last) / 1000);
  last = t0;
  controls.update();
  sim.tick(t0);

  const hit = pick();
  updateCursor(hit);
  if (pointer.down && hit && (tool === "raise" || tool === "lower")) {
    const amount = (tool === "raise" ? 1 : -1) * BRUSH_RATE * dt;
    sim.brush(hit.x, hit.y, amount);
  }

  if (game) {
    // Extrapolate between the worker's updates so the playhead glides.
    const time = game.ended ? game.time : Math.min(RUN_SECONDS, game.time + Math.min(0.2, (t0 - gameReceived) / 1000));
    updateForecast(time);
    const rain = WEATHER[game.ended ? "calm" : phases[phaseAt(phases, time)].kind].rain / WEATHER.storm.rain;
    setRain(rain, dt);
  }
  updateFarmViews(dt);

  render();
  timing.frameMs = performance.now() - t0;
  frames++;
  const now = performance.now();
  if (now - fpsStart >= 500) {
    fps = (frames * 1000) / (now - fpsStart);
    frames = 0;
    fpsStart = now;
    const where = GPU ? "GPU" : `CPU ${stats ? stats.msPerStep.toFixed(2) : "…"} ms/step`;
    readout.textContent = stats
      ? `${N}×${N} · seed ${SEED} · ${where} · ${Math.round(stats.stepsPerSecond)} steps/s · ${Math.round(fps)} fps`
      : `${N}×${N} · seed ${SEED} · generating terrain…`;
  }
});
