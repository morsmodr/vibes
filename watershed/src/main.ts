import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FromWorker, Stats, ToWorker } from "./sim.worker";
import { MAX_HEIGHT } from "./terrain";

const params = new URLSearchParams(location.search);
const N = Number(params.get("n")) || 256;
const SEED = Number(params.get("seed")) || Math.floor(Math.random() * 1e6);

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const hud = document.querySelector<HTMLDivElement>("#hud")!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const SKY = new THREE.Color("#cfe3ea");
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, N * 0.9, N * 2.6);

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

function terrainMesh(n: number, h: Float32Array) {
  const g = gridGeometry(n);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < n * n; i++) pos.setY(i, h[i]);
  const colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const t = h[i] / MAX_HEIGHT;
      const dx = h[y * n + Math.min(n - 1, x + 1)] - h[y * n + Math.max(0, x - 1)];
      const dz = h[Math.min(n - 1, y + 1) * n + x] - h[Math.max(0, y - 1) * n + x];
      const slope = Math.hypot(dx, dz) / 2;
      if (t > 0.78) c.copy(palette.snow);
      else if (slope > 1.1) c.copy(palette.rock);
      else if (t < 0.04) c.copy(palette.sand);
      else c.copy(t < 0.3 ? palette.grass : palette.forest).lerp(palette.rock, Math.max(0, (t - 0.5) * 1.5));
      c.toArray(colors, i * 3);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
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

// --- Worker wiring ---

const worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

let depthData: Float32Array | null = null;
let depthTex: THREE.DataTexture | null = null;
let stats: Stats | null = null;
let raining = true;

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data;
  if (msg.type === "terrain") {
    scene.add(terrainMesh(msg.n, msg.terrain), skirtMesh(msg.n, msg.terrain));
    depthData = new Float32Array(msg.n * msg.n);
    depthTex = floatTexture(msg.n, depthData);
    scene.add(waterMesh(msg.n, floatTexture(msg.n, msg.terrain), depthTex));
  } else if (msg.type === "water") {
    if (depthData && depthTex) {
      depthData.set(new Float32Array(msg.buffer));
      depthTex.needsUpdate = true;
    }
    send({ type: "buffer", buffer: msg.buffer }, [msg.buffer]);
  } else if (msg.type === "stats") {
    stats = msg.stats;
  }
};
send({ type: "init", n: N, seed: SEED });

// --- HUD ---

hud.innerHTML = `
  <div class="row"><button id="rain" aria-pressed="true">Rain</button><button id="new">New map</button></div>
  <div id="readout"></div>`;
const rainButton = hud.querySelector<HTMLButtonElement>("#rain")!;
rainButton.onclick = () => {
  raining = !raining;
  rainButton.setAttribute("aria-pressed", String(raining));
  send({ type: "rain", on: raining });
};
hud.querySelector<HTMLButtonElement>("#new")!.onclick = () => {
  params.set("seed", String(Math.floor(Math.random() * 1e6)));
  location.search = params.toString();
};
const readout = hud.querySelector<HTMLDivElement>("#readout")!;

// --- Frame loop ---

let frames = 0, fps = 0, fpsStart = performance.now();
const timing = { frameMs: 0 }; // exposed for headless measurement
(window as unknown as { watershed: object }).watershed = { timing, get stats() { return stats; }, get fps() { return fps; } };

renderer.setAnimationLoop(() => {
  const t0 = performance.now();
  controls.update();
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
