import * as THREE from "three/webgpu";
import { clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, max, mix, normalize, positionLocal, positionWorld, pow, select, smoothstep, textureLoad, uniform, varying, vec3, vec4, vertexIndex } from "three/tsl";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FromWorker, GameState, Stats, ToWorker } from "./sim.worker.ts";
import { MAX_HEIGHT, type Rect } from "./terrain.ts";
import { phaseAt, RUN_SECONDS, SEASON_SECONDS, SEASONS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS, MAX_FARMS, type Farm } from "./farms.ts";
import { advance, brushAt, createWorld, placeFarm, STEPS_PER_SECOND, type World } from "./game.ts";
import { GpuWater } from "./gpu/water.ts";

// With WebGPU the water runs on the GPU at 512² and the rules on this thread; without it, a
// worker runs everything at 256² on the CPU. ?cpu forces the fallback; ?n= sets the grid.
const params = new URLSearchParams(location.search);
const GPU = !params.has("cpu") && !!(await navigator.gpu?.requestAdapter().catch(() => null));
const N = Number(params.get("n")) || (GPU ? 512 : 256);
const SEED = Number(params.get("seed")) || Math.floor(Math.random() * 1e6);
const SIZE = 256; // world units across the map, whatever the grid
const CELL = SIZE / N; // world units per cell

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const hud = document.querySelector<HTMLDivElement>("#hud")!;

const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: !GPU });
await renderer.init();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const CLEAR_SKY = new THREE.Color("#cfe3ea");
const STORM_SKY = new THREE.Color("#8e9ca3");
const SKY = CLEAR_SKY.clone(); // one colour shared by background, fog and water, darkened by rain
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, SIZE * 0.9, SIZE * 2.6);
scene.fog.color = SKY; // Fog copies its colour; share it instead

const camera = new THREE.PerspectiveCamera(45, 1, 1, SIZE * 6);
camera.position.set(SIZE * 0.55, SIZE * 0.62, SIZE * 0.95);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, MAX_HEIGHT * 0.2, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.45;
controls.minDistance = SIZE * 0.15;
controls.maxDistance = SIZE * 2.2;

const SUN_DIR = new THREE.Vector3(-0.6, 0.75, -0.35).normalize();
scene.add(new THREE.HemisphereLight("#e8f1f5", "#5b4a3a", 1.1));
const sun = new THREE.DirectionalLight("#fff1dc", 2.2);
sun.position.copy(SUN_DIR).multiplyScalar(SIZE);
sun.castShadow = true;
const SUN_INTENSITY = sun.intensity;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -SIZE * 0.6, right: SIZE * 0.6, top: SIZE * 0.6, bottom: -SIZE * 0.6, far: SIZE * 3 });
sun.shadow.bias = -0.0005;
scene.add(sun);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

/** An n×n vertex grid in the XZ plane, centred, CELL world units apart; vertex i = row * n + col. */
function gridGeometry(n: number) {
  const g = new THREE.PlaneGeometry((n - 1) * CELL, (n - 1) * CELL, n - 1, n - 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

// Low-poly palette, picked by height with steep slopes turning to rock.
const palette = {
  sand: new THREE.Color("#d8c79a"),
  grass: new THREE.Color("#8fae5d"),
  forest: new THREE.Color("#5f8a4a"),
  rock: new THREE.Color("#8d8578"),
  snow: new THREE.Color("#f1f0ea"),
};

function cellColor(n: number, h: Float32Array, x: number, y: number, c: THREE.Color) {
  const i = y * n + x;
  const t = h[i] / MAX_HEIGHT;
  const dx = h[y * n + Math.min(n - 1, x + 1)] - h[y * n + Math.max(0, x - 1)];
  const dz = h[Math.min(n - 1, y + 1) * n + x] - h[Math.max(0, y - 1) * n + x];
  const slope = Math.hypot(dx, dz) / (2 * CELL);
  if (t > 0.78) c.copy(palette.snow);
  else if (slope > 1.1) c.copy(palette.rock);
  else if (t < 0.04) c.copy(palette.sand);
  else c.copy(t < 0.3 ? palette.grass : palette.forest).lerp(palette.rock, Math.max(0, (t - 0.5) * 1.5));
}

function terrainMesh(n: number, h: Float32Array) {
  const g = gridGeometry(n);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < n * n; i++) pos.setY(i, h[i]);
  const colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      cellColor(n, h, x, y, c);
      c.toArray(colors, (y * n + x) * 3);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals(); // flat shading derives normals per face, so edits need no recompute
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

/** Earthen walls around the map edge, from the ground down to a flat base, so it reads as a diorama. */
function skirtMesh(n: number, h: Float32Array) {
  const half = (n - 1) / 2, base = -6;
  const edges: number[][] = [[], [], [], []]; // cell indices along each side, walked clockwise
  for (let i = 0; i < n; i++) {
    edges[0].push(i);
    edges[1].push(i * n + n - 1);
    edges[2].push((n - 1) * n + (n - 1 - i));
    edges[3].push((n - 1 - i) * n);
  }
  const pos: number[] = [];
  for (const edge of edges) {
    for (let j = 0; j < edge.length - 1; j++) {
      const [a, b] = [edge[j], edge[j + 1]];
      const ax = ((a % n) - half) * CELL, az = (Math.floor(a / n) - half) * CELL;
      const bx = ((b % n) - half) * CELL, bz = (Math.floor(b / n) - half) * CELL;
      pos.push(ax, h[a], az, ax, base, az, bx, h[b], bz, bx, h[b], bz, ax, base, az, bx, base, bz);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#7a6450", roughness: 1, side: THREE.DoubleSide }));
}

function floatTexture(n: number, data: Float32Array) {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

type IntNode = THREE.Node<"int">;
type DepthAt = (x: IntNode, y: IntNode) => THREE.Node<"float">;
const sunDir = uniform(SUN_DIR);

// The water surface is displaced in the vertex shader from the terrain texture and the depth,
// which is a GPU buffer on the WebGPU path and a texture the worker streams in on the fallback.
// Fog comes from scene.fog.
function waterMesh(n: number, terrainTex: THREE.DataTexture, depthAt: DepthAt) {
  const last = int(n - 1);
  const clampI = clamp as unknown as (v: IntNode, lo: IntNode, hi: IntNode) => IntNode; // the typings only allow floats
  const clampXY = (x: IntNode, y: IntNode) => [clampI(x, int(0), last), clampI(y, int(0), last)] as const;
  const surface = (x: IntNode, y: IntNode) => {
    const [cx, cy] = clampXY(x, y);
    return textureLoad(terrainTex, ivec2(cx, cy)).r.add(depthAt(cx, cy));
  };
  const i = int(vertexIndex);
  const x = i.mod(int(n)), y = i.div(int(n));
  const d = depthAt(x, y);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  material.positionNode = vec3(positionLocal.x, select(d.greaterThan(0.06), surface(x, y), surface(x, y).sub(0.3)), positionLocal.z);
  const vDepth = varying(d);
  const vNormal = varying(
    normalize(vec3(surface(x.sub(1), y).sub(surface(x.add(1), y)), float(2 * CELL), surface(x, y.sub(1)).sub(surface(x, y.add(1))))),
  );
  material.colorNode = Fn(() => {
    // Thin rain films stay invisible; water fades in as it gathers into channels.
    const film = smoothstep(0.06, 0.35, vDepth);
    If(film.lessThanEqual(0), () => { Discard(); });
    const nrm = normalize(vNormal);
    const view = normalize(cameraPosition.sub(positionWorld));
    const shallow = clamp(vDepth.div(2.5), 0, 1);
    const base = mix(vec3(0.45, 0.78, 0.8), vec3(0.1, 0.36, 0.55), shallow);
    const diffuse = float(0.55).add(max(dot(nrm, sunDir), 0).mul(0.45));
    const spec = pow(max(dot(nrm, normalize(sunDir.add(view))), 0), 80);
    const fresnel = pow(float(1).sub(max(dot(nrm, view), 0)), 4);
    const color = base.mul(diffuse).add(vec3(1, 0.96, 0.88).mul(spec.mul(0.6))).add(vec3(0.85, 0.93, 0.96).mul(fresnel.mul(0.15)));
    return vec4(color, mix(0.55, 0.92, shallow).mul(film));
  })();
  return new THREE.Mesh(gridGeometry(n), material);
}

// --- World state: the GPU path's own world, or a copy of the worker's ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // for picking and recolouring
let terrainGeo: THREE.BufferGeometry | null = null;
let terrainTex: THREE.DataTexture | null = null;
let skirt: THREE.Mesh | null = null;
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
  if (!terrain || !terrainGeo || !terrainTex) return;
  const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
  const col = terrainGeo.attributes.color as THREE.BufferAttribute;
  for (let y = rect.y0; y < rect.y0 + rect.h; y++)
    for (let x = rect.x0; x < rect.x0 + rect.w; x++) pos.setY(y * N + x, terrain[y * N + x]);
  // Slope colours depend on neighbours, so recolour one cell beyond the edit.
  const y0 = Math.max(0, rect.y0 - 1), y1 = Math.min(N - 1, rect.y0 + rect.h);
  const x0 = Math.max(0, rect.x0 - 1), x1 = Math.min(N - 1, rect.x0 + rect.w);
  const c = new THREE.Color();
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      cellColor(N, terrain, x, y, c);
      col.setXYZ(y * N + x, c.r, c.g, c.b);
    }
  }
  // Upload only the rows that changed.
  pos.addUpdateRange(y0 * N * 3, (y1 - y0 + 1) * N * 3);
  col.addUpdateRange(y0 * N * 3, (y1 - y0 + 1) * N * 3);
  pos.needsUpdate = col.needsUpdate = true;
  terrainTex.needsUpdate = true;
  if (rect.x0 === 0 || rect.y0 === 0 || rect.x0 + rect.w === N || rect.y0 + rect.h === N) {
    scene.remove(skirt!);
    skirt!.geometry.dispose();
    skirt = skirtMesh(N, terrain);
    scene.add(skirt);
  }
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
  const mesh = terrainMesh(n, terrain);
  terrainGeo = mesh.geometry;
  skirt = skirtMesh(n, terrain);
  terrainTex = floatTexture(n, terrain); // shares the array, so edits reach the water shader
  scene.add(mesh, skirt, waterMesh(n, terrainTex, depthAt));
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
    const ease = 1 - Math.exp(-dt * 1.5);
    SKY.lerp(targetColor.copy(CLEAR_SKY).lerp(STORM_SKY, Math.sqrt(rain)), ease);
    sun.intensity += (SUN_INTENSITY * (1 - 0.55 * Math.sqrt(rain)) - sun.intensity) * ease;
  }
  updateFarmViews(dt);

  renderer.render(scene, camera);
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
