// GPU water spike: does the pipe model on WebGPU compute match the CPU version, how fast is
// it at 256², 512² and 1024², what does reading water back to the CPU cost, and does
// rendering straight from the simulation buffers hold 60 fps? Results land in window.bench.

import * as THREE from "three/webgpu";
import { positionLocal, uniform, vec3, vertexIndex, mix, smoothstep } from "three/tsl";
import { WaterSim } from "../sim.ts";
import { carveRivers, generateTerrain, MAX_HEIGHT } from "../terrain.ts";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { WaterSimGPU } from "./water.ts";

const out = document.querySelector<HTMLDivElement>("#out")!;
const log: string[] = ["GPU water test: measuring for about 10 seconds…"];
const say = (line: string) => { log.push(line); out.textContent = log.join("\n"); };
out.textContent = log[0];
const results: Record<string, unknown> = {};
(window as any).bench = { results, done: false };

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, trackTimestamp: true });
await renderer.init();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
const backend = (renderer.backend as any).isWebGPUBackend ? "WebGPU" : "WebGL fallback";
if (backend !== "WebGPU") say("This browser has no WebGPU, so the numbers below are not meaningful.");
results.backend = backend;

function world(n: number, seed = 42) {
  const terrain = generateTerrain(n, seed);
  const { springs, water } = carveRivers(terrain, n, seed);
  return { terrain, springs: springs.map((index) => ({ index, rate: 6 * (256 / n) ** 2 })), water };
}

const DT = 0.05;

// --- 1. Does the GPU match the CPU? Same start, same 1200 steps of rain. ---
{
  const n = 256, steps = 1200;
  const w = world(n);
  const cpu = new WaterSim(n, w.terrain.slice());
  cpu.depth.set(w.water);
  cpu.springs = w.springs;
  cpu.rain = 0.004;
  const gpu = new WaterSimGPU(n, w.terrain, w.water);
  gpu.setSprings(w.springs);
  gpu.rain.value = 0.004;
  for (let s = 0; s < steps; s++) cpu.step(DT);
  for (let k = 0; k < steps / 100; k++) await renderer.computeAsync(gpu.steps(100, DT));
  const g = await gpu.readDepth(renderer);
  let vc = 0, vg = 0, maxDiff = 0, sumDiff = 0;
  for (let i = 0; i < n * n; i++) {
    vc += cpu.depth[i];
    vg += g[i];
    const diff = Math.abs(cpu.depth[i] - g[i]);
    maxDiff = Math.max(maxDiff, diff);
    sumDiff += diff;
  }
  results.match = { volumeCpu: vc, volumeGpu: vg, volumeDiffPct: ((vg - vc) / vc) * 100, maxDepthDiff: maxDiff, meanDepthDiff: sumDiff / (n * n) };
  say(`Same result as the CPU version: total water differs by ${Math.abs(((vg - vc) / vc) * 100).toFixed(5)}% after ${steps} steps`);
}

// --- 2. Speed: GPU time per step from timestamp queries, and wall time including dispatch. ---
const speed: Record<number, unknown> = {};
for (const n of [256, 512, 1024]) {
  const w = world(n);
  const gpu = new WaterSimGPU(n, w.terrain, w.water);
  gpu.setSprings(w.springs);
  gpu.rain.value = 0.004;
  const K = 600;
  for (let k = 0; k < 3; k++) await renderer.computeAsync(gpu.steps(100, DT)); // warm up
  await gpu.readDepth(renderer, 0, 1);
  await renderer.resolveTimestampsAsync(THREE.TimestampQuery.COMPUTE);
  let bestGpu = Infinity, bestWall = Infinity;
  for (let trial = 0; trial < 3; trial++) {
    const t0 = performance.now();
    await renderer.computeAsync(gpu.steps(K, DT));
    await gpu.readDepth(renderer, 0, 1); // wait for the GPU to finish
    const wall = (performance.now() - t0) / K;
    const gpuMs = ((await renderer.resolveTimestampsAsync(THREE.TimestampQuery.COMPUTE)) ?? NaN) / K;
    bestGpu = Math.min(bestGpu, gpuMs);
    bestWall = Math.min(bestWall, wall);
  }
  // Readback: the whole map, and a 16-row band (what farms would need).
  let full = Infinity, band = Infinity;
  for (let r = 0; r < 5; r++) {
    let t0 = performance.now();
    await gpu.readDepth(renderer);
    full = Math.min(full, performance.now() - t0);
    t0 = performance.now();
    await gpu.readDepth(renderer, n >> 1, 16);
    band = Math.min(band, performance.now() - t0);
  }
  speed[n] = { gpuMsPerStep: bestGpu, wallMsPerStep: bestWall, maxStepsPerSecondWall: 1000 / bestWall, readbackFullMs: full, readbackBandMs: band };
  say(`${n}×${n}: ${bestWall.toFixed(3)} ms per step, so the game's 240 steps/s uses ${((bestWall * 240) / 10).toFixed(1)}% of the GPU · reading water back: ${full.toFixed(1)} ms`);
}
results.speed = speed;

// --- 3. Render straight from the simulation buffers at 1024², 4 steps per frame (240/s). ---
{
  const n = Number(new URLSearchParams(location.search).get("n")) || 1024;
  const w = world(n);
  const gpu = new WaterSimGPU(n, w.terrain, w.water);
  gpu.setSprings(w.springs);
  gpu.rain.value = 0.004;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#cfe3ea");
  const scale = 256 / n; // keep the world the same size as the 256² game
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 1, 2000);
  camera.position.set(140, 160, 245);
  camera.lookAt(0, 10, 0);
  scene.add(new THREE.HemisphereLight("#e8f1f5", "#5b4a3a", 1.2));
  const sun = new THREE.DirectionalLight("#fff1dc", 2.2);
  sun.position.set(-150, 190, -90);
  scene.add(sun);

  const grid = () => {
    const g = new THREE.PlaneGeometry((n - 1) * scale, (n - 1) * scale, n - 1, n - 1);
    g.rotateX(-Math.PI / 2);
    return g;
  };
  const heightScale = uniform(scale ** 0.25); // terrain at bigger n is the same shape, a bit taller per cell
  const ground = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, flatShading: true });
  const h = gpu.terrain.element(vertexIndex);
  ground.positionNode = positionLocal.add(vec3(0, h.mul(heightScale), 0));
  ground.colorNode = mix(vec3(0.56, 0.68, 0.36), vec3(0.55, 0.52, 0.47), smoothstep(MAX_HEIGHT * 0.3, MAX_HEIGHT * 0.7, h));
  scene.add(new THREE.Mesh(grid(), ground));
  const water = new THREE.MeshStandardNodeMaterial({ roughness: 0.2, transparent: true });
  const d = gpu.depth.element(vertexIndex);
  water.positionNode = positionLocal.add(vec3(0, h.add(d).mul(heightScale).sub(select0(d)), 0));
  water.colorNode = mix(vec3(0.45, 0.78, 0.8), vec3(0.1, 0.36, 0.55), smoothstep(0, 2.5, d));
  water.opacityNode = smoothstep(0.06, 0.35, d).mul(0.85);
  scene.add(new THREE.Mesh(grid(), water));

  function select0(depth: any) { return smoothstep(0.06, 0.0, depth).mul(0.3); } // hide dry film under the ground

  // Each frame: 4 steps and a render, then wait for the GPU so the time is the real cost.
  // (rAF timing in headless Chrome doesn't wait on the GPU, so it can't measure this.)
  const frames: number[] = [];
  for (let f = 0; f < 330; f++) {
    const t0 = performance.now();
    renderer.compute(gpu.steps(4, DT));
    renderer.render(scene, camera);
    await gpu.readDepth(renderer, 0, 1);
    frames.push(performance.now() - t0);
  }
  const sorted = frames.slice(30).sort((a, b) => a - b);
  results.render = { n, frameMsP50: sorted[sorted.length >> 1], frameMsP95: sorted[Math.floor(sorted.length * 0.95)] };
  say(`A full frame at ${n}×${n} (simulate and draw): ${sorted[sorted.length >> 1].toFixed(1)} ms of the 16.7 ms a 60 fps frame allows`);

  // Then keep it running so the water visibly flows.
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 10, 0);
  controls.enableDamping = true;
  addEventListener("resize", () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  const rain = document.createElement("button");
  rain.textContent = "Rain: on";
  rain.onclick = () => {
    gpu.rain.value = gpu.rain.value ? 0 : 0.004;
    rain.textContent = `Rain: ${gpu.rain.value ? "on" : "off"}`;
  };
  document.body.append(rain);
  const header = `GPU water test: a ${n}×${n} map (16× the game's), simulated and drawn entirely on the GPU.`;
  let liveFrames = 0, fpsStart = performance.now(), fps = 0;
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.compute(gpu.steps(4, DT));
    renderer.render(scene, camera);
    liveFrames++;
    const now = performance.now();
    if (now - fpsStart > 500) {
      fps = (liveFrames * 1000) / (now - fpsStart);
      liveFrames = 0;
      fpsStart = now;
      out.textContent = [header, `Live now: ${Math.round(fps)} fps at 240 simulation steps per second · drag to orbit, scroll to zoom`, "", "Measured on this machine:", ...log.slice(1)].join("\n");
    }
  });
}
(window as any).bench.done = true;
