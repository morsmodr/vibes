import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FromWorker, GameState, Stats, ToWorker } from "./sim.worker.ts";
import type { Rect } from "./sim.ts";
import { MAX_HEIGHT } from "./terrain.ts";
import { phaseAt, RUN_SECONDS, SEASON_SECONDS, SEASONS, WEATHER, type Phase } from "./weather.ts";
import { FARM_RADIUS, MAX_FARMS, type Farm } from "./farms.ts";

const params = new URLSearchParams(location.search);
const N = Number(params.get("n")) || 256;
const SEED = Number(params.get("seed")) || Math.floor(Math.random() * 1e6);

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const hud = document.querySelector<HTMLDivElement>("#hud")!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const CLEAR_SKY = new THREE.Color("#cfe3ea");
const STORM_SKY = new THREE.Color("#8e9ca3");
const SKY = CLEAR_SKY.clone(); // one colour shared by background, fog and water, darkened by rain
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, N * 0.9, N * 2.6);
scene.fog.color = SKY; // Fog copies its colour; share it instead

const camera = new THREE.PerspectiveCamera(45, 1, 1, N * 6);
camera.position.set(N * 0.55, N * 0.62, N * 0.95);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, MAX_HEIGHT * 0.2, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.45;
controls.minDistance = N * 0.15;
controls.maxDistance = N * 2.2;

const SUN_DIR = new THREE.Vector3(-0.6, 0.75, -0.35).normalize();
scene.add(new THREE.HemisphereLight("#e8f1f5", "#5b4a3a", 1.1));
const sun = new THREE.DirectionalLight("#fff1dc", 2.2);
sun.position.copy(SUN_DIR).multiplyScalar(N);
sun.castShadow = true;
const SUN_INTENSITY = sun.intensity;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -N * 0.6, right: N * 0.6, top: N * 0.6, bottom: -N * 0.6, far: N * 3 });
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

/** An n×n vertex grid in the XZ plane, centred, one world unit per cell; vertex i = row * n + col. */
function gridGeometry(n: number) {
  const g = new THREE.PlaneGeometry(n - 1, n - 1, n - 1, n - 1);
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
  const slope = Math.hypot(dx, dz) / 2;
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
      const ax = (a % n) - half, az = Math.floor(a / n) - half;
      const bx = (b % n) - half, bz = Math.floor(b / n) - half;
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

// The water surface is displaced on the GPU from a depth texture the worker streams in,
// so the main thread only copies one float per cell each frame.
function waterMesh(n: number, terrainTex: THREE.DataTexture, depthTex: THREE.DataTexture) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      terrain: { value: terrainTex },
      depth: { value: depthTex },
      n: { value: n },
      sunDir: { value: SUN_DIR },
      fogColor: { value: SKY },
      fogNear: { value: (scene.fog as THREE.Fog).near },
      fogFar: { value: (scene.fog as THREE.Fog).far },
    },
    vertexShader: /* glsl */ `
      uniform sampler2D terrain;
      uniform sampler2D depth;
      uniform int n;
      varying float vDepth;
      varying vec3 vNormal;
      varying vec3 vWorld;
      float surface(ivec2 c) {
        c = clamp(c, ivec2(0), ivec2(n - 1));
        return texelFetch(terrain, c, 0).r + texelFetch(depth, c, 0).r;
      }
      void main() {
        ivec2 c = ivec2(round(uv.x * float(n - 1)), round((1.0 - uv.y) * float(n - 1)));
        float d = texelFetch(depth, c, 0).r;
        float h = surface(c);
        vDepth = d;
        vNormal = normalize(vec3(
          surface(c - ivec2(1, 0)) - surface(c + ivec2(1, 0)),
          2.0,
          surface(c - ivec2(0, 1)) - surface(c + ivec2(0, 1))));
        vec3 p = vec3(position.x, d > 0.06 ? h : h - 0.3, position.z);
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 sunDir;
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying float vDepth;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        // Thin rain films stay invisible; water fades in as it gathers into channels.
        float film = smoothstep(0.06, 0.35, vDepth);
        if (film <= 0.0) discard;
        vec3 nrm = normalize(vNormal);
        vec3 view = normalize(cameraPosition - vWorld);
        float shallow = clamp(vDepth / 2.5, 0.0, 1.0);
        vec3 color = mix(vec3(0.45, 0.78, 0.80), vec3(0.10, 0.36, 0.55), shallow);
        float diffuse = 0.55 + 0.45 * max(dot(nrm, sunDir), 0.0);
        float spec = pow(max(dot(nrm, normalize(sunDir + view)), 0.0), 80.0);
        float fresnel = pow(1.0 - max(dot(nrm, view), 0.0), 4.0);
        color = color * diffuse + vec3(1.0, 0.96, 0.88) * spec * 0.6 + vec3(0.85, 0.93, 0.96) * fresnel * 0.15;
        float alpha = mix(0.55, 0.92, shallow) * film;
        float fog = smoothstep(fogNear, fogFar, length(cameraPosition - vWorld));
        gl_FragColor = vec4(mix(color, fogColor, fog), alpha);
      }
    `,
  });
  return new THREE.Mesh(gridGeometry(n), material);
}

// --- World state mirrored from the worker ---

const half = (N - 1) / 2;
let terrain: Float32Array | null = null; // main-thread copy, for picking and recolouring
let terrainGeo: THREE.BufferGeometry | null = null;
let terrainTex: THREE.DataTexture | null = null;
let skirt: THREE.Mesh | null = null;
let depthData: Float32Array | null = null;
let depthTex: THREE.DataTexture | null = null;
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

function applyPatch(rect: Rect, data: Float32Array) {
  if (!terrain || !terrainGeo || !terrainTex) return;
  const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
  const col = terrainGeo.attributes.color as THREE.BufferAttribute;
  for (let r = 0; r < rect.h; r++) {
    for (let x = 0; x < rect.w; x++) {
      const i = (rect.y0 + r) * N + rect.x0 + x;
      terrain[i] = data[r * rect.w + x];
      pos.setY(i, terrain[i]);
    }
  }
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
  group.position.set(f.x - half, terrain![f.y * N + f.x], f.y - half);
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

/** The cell under the pointer: march the view ray over the heightfield, then refine by bisection. */
function pick(): { x: number; y: number } | null {
  if (!terrain || !pointer.inside) return null;
  ndc.set((pointer.x / innerWidth) * 2 - 1, -(pointer.y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const { origin: o, direction: d } = raycaster.ray;
  const above = (t: number) => {
    const x = o.x + d.x * t + half, y = o.z + d.z * t + half;
    return o.y + d.y * t - heightAt(x, y);
  };
  const top = MAX_HEIGHT * 1.25;
  let t = d.y < 0 && o.y > top ? (top - o.y) / d.y : 0;
  const far = camera.far, step = 0.5;
  for (; t < far; t += step) {
    const x = o.x + d.x * t + half, y = o.z + d.z * t + half;
    if (x < 0 || y < 0 || x > N - 1 || y > N - 1) {
      if (d.y >= 0 || o.y + d.y * t < 0) return null;
      continue;
    }
    if (above(t) <= 0) {
      let lo = t - step, hi = t;
      for (let k = 0; k < 8; k++) { const mid = (lo + hi) / 2; if (above(mid) > 0) lo = mid; else hi = mid; }
      return { x: o.x + d.x * hi + half, y: o.z + d.z * hi + half };
    }
  }
  return null;
}

// A ring that hugs the ground under the pointer.
const CURSOR_POINTS = 48;
const cursorGeo = new THREE.BufferGeometry();
cursorGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(CURSOR_POINTS * 3), 3));
const cursorMat = new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85, depthTest: false });
const cursor = new THREE.LineLoop(cursorGeo, cursorMat);
cursor.renderOrder = 10;
cursor.visible = false;
scene.add(cursor);
const CURSOR_COLORS: Record<Tool, string> = { look: "#ffffff", raise: "#fff4d6", lower: "#3b2f26", farm: "#e9f5c8" };

function updateCursor(hit: { x: number; y: number } | null) {
  cursor.visible = !!hit && tool !== "look";
  if (!cursor.visible || !hit) return;
  const r = tool === "farm" ? FARM_RADIUS + 1 : BRUSH_RADIUS;
  const pos = cursorGeo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < CURSOR_POINTS; k++) {
    const a = (k / CURSOR_POINTS) * Math.PI * 2;
    const x = hit.x + Math.cos(a) * r, y = hit.y + Math.sin(a) * r;
    pos.setXYZ(k, x - half, heightAt(x, y) + 0.4, y - half);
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
    if (hit) send({ type: "farm", x: hit.x, y: hit.y });
  } else pointer.down = true;
});
canvas.addEventListener("pointerup", () => { pointer.down = false; });

function setTool(t: Tool) {
  tool = t;
  // Left drag uses the tool; right drag always orbits.
  controls.mouseButtons = { LEFT: t === "look" ? THREE.MOUSE.ROTATE : (null as unknown as THREE.MOUSE), MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === t));
}

// --- Worker wiring ---

const worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data;
  if (msg.type === "terrain") {
    terrain = msg.terrain;
    const mesh = terrainMesh(msg.n, terrain);
    terrainGeo = mesh.geometry;
    skirt = skirtMesh(msg.n, terrain);
    scene.add(mesh, skirt);
    depthData = new Float32Array(msg.n * msg.n);
    depthTex = floatTexture(msg.n, depthData);
    terrainTex = floatTexture(msg.n, terrain); // shares the array, so patches reach the water shader
    scene.add(waterMesh(msg.n, terrainTex, depthTex));
    phases = msg.phases;
    drawForecast();
  } else if (msg.type === "patch") {
    applyPatch(msg.rect, msg.data);
  } else if (msg.type === "water") {
    if (depthData && depthTex) {
      depthData.set(new Float32Array(msg.buffer));
      depthTex.needsUpdate = true;
    }
    send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
  } else if (msg.type === "game") {
    game = msg.game;
    gameReceived = performance.now();
    while (farmViews.length < game.farms.length) addFarmView(game.farms[farmViews.length]);
    updateScore();
  } else if (msg.type === "notice") {
    showNotice(msg.text);
  } else if (msg.type === "stats") {
    stats = msg.stats;
  }
};
send({ type: "init", n: N, seed: SEED });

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

let frames = 0, fps = 0, fpsStart = performance.now(), last = performance.now();
const timing = { frameMs: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = {
  timing,
  get stats() { return stats; },
  get fps() { return fps; },
  get game() { return game; },
  get phases() { return phases; },
};

renderer.setAnimationLoop(() => {
  const t0 = performance.now();
  const dt = Math.min(0.1, (t0 - last) / 1000);
  last = t0;
  controls.update();

  const hit = pick();
  updateCursor(hit);
  if (pointer.down && hit && (tool === "raise" || tool === "lower")) {
    const amount = (tool === "raise" ? 1 : -1) * BRUSH_RATE * dt;
    send({ type: "brush", x: hit.x, y: hit.y, radius: BRUSH_RADIUS, amount });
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
    readout.textContent = stats
      ? `${N}×${N} · seed ${SEED} · sim ${stats.msPerStep.toFixed(2)} ms/step (p95 ${stats.msPerStepP95.toFixed(2)}) · ${Math.round(stats.stepsPerSecond)} steps/s · ${Math.round(fps)} fps`
      : `${N}×${N} · seed ${SEED} · generating terrain…`;
  }
});
