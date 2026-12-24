import { photographic } from "../../src/view/scene.ts";
import { HemisphereLight, DirectionalLight, NeutralToneMapping } from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import { createWorld } from "../../src/game.ts";
import { packCurrent } from "../../src/view/current.ts";

import { createStage, SIZE } from "../../src/view/stage.ts";
import { createLand, floatTexture } from "../../src/view/filmLand.ts";
import { buildRangesGeometryGen } from "../../src/view/ranges.build.ts";

import { createWater, currentTexture, type DepthAt } from "../../src/view/water.ts";
import { clearing, clock, storm } from "../../src/view/atmosphere.ts";
import { key, basin } from "../../src/view/place.ts";
import { smooth, start } from "../../src/view/film-live/timing.ts";

export type Valley = Awaited<ReturnType<typeof openValley>>;
const status = (value: string) => document.body.dataset.status = value;
// Mood and composition studies only. Start from a new warm catchment
// with no YearRun, RuleAction, threats, crops, houses or worker history.
async function openValley() {
  status("Growing the landscape");
  const {sim}=createWorld(256,key);
  const terrain=sim.terrain.slice();
  const current=new Uint8Array(sim.depth.length*2);
  packCurrent(sim,current);
  const contacts=Float32Array.from(sim.depth, d=>+(d>.008));
  const gpu = !location.search.includes("cpu") && !!(await navigator.gpu?.requestAdapter().catch(() => null));
  const canvas = document.querySelector("canvas")!;
  const { renderer, scene, controls, camera, setRain } = await createStage(canvas, gpu);
  controls.dispose();
  const sun = scene.children.find((child): child is DirectionalLight => child instanceof DirectionalLight)!;
  if (photographic) {
    const fill = scene.children.find(child => child instanceof HemisphereLight);
    if (fill instanceof HemisphereLight) {
      fill.color.setRGB(.65, .79, 1);
      fill.intensity = .94;
    }
    sun.color.setRGB(1, .78, .49);
    sun.intensity = 3.95;
  }
  const keyIntensity = sun.intensity;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.09;
  camera.near = .28;
  // Own the orbit, including during startup and after a viewport change.
  delete scene.userData.frameValley;
  function fit() {
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(1520000 / (innerWidth * innerHeight)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
  }
  addEventListener("resize", fit);
  fit();
  const n = Math.sqrt(terrain.length), cell = SIZE / n;
  const heights = terrain.slice(), depth = sim.depth.slice();
  const tex = floatTexture(n, depth), flow = currentTexture(n);
  scene.userData.buildRangesSync = buildRangesGeometryGen;
  const land = createLand(scene, n, cell, heights);
  const sample: DepthAt = (x, y) => textureLoad(tex, ivec2(x, y)).r;
  flow.data.set(current);
  flow.map.needsUpdate=true;
  scene.add(createWater(n, cell, land.texture, sample, flow.map));
  status("Shaping terrain and trees");
  while (scene.userData.firstWater) {
    scene.userData.firstWater();
    await new Promise(requestAnimationFrame);
  }
  scene.userData.clearSites?.();
  const first = start(basin);
  let last = -Infinity;
  function draw(t: number, present = true) {
    const dt = last === -Infinity ? 30 : Math.max(0,t-last);
    last=t;
    camera.position.set(32,95,185);
    camera.lookAt(0,20,-43);
    camera.fov=40;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // Drive the existing light and cloud uniforms from the playhead.
    // The water clock stays at warm-up. Only the sky and wave phases change.
    const overcast = basin
      ? .53*smooth((t-21.3)/3) * (1-smooth((t-24.55)/4.6))
      : .84*smooth((t-4.6)/2.8) * (1-smooth((t-10.1)/3.3));
    renderer.toneMappingExposure = 1.09 + (basin ? .43 : .19)*overcast;
    storm.value = overcast;
    setRain(overcast**2, dt);
    clearing.value = basin
      ? .67*smooth((t-25.7)/4.3) * (1-smooth((t-32.5)/3.5))
      : .68*smooth((t-10.85)/2.8) * (1-smooth((t-14)/4));
    sun.intensity = keyIntensity * (1-.56*overcast+.18*clearing.value);
    // Let small surface ripples move more slowly than the weather story.
    clock.value = basin ? 16 + .79*(t-32) : 16 + .79*(t-14);
    if (present) renderer.render(scene,camera);
    return { title:"Landscape light study", time:0 };
  }
  draw(first);
  status("Ready");
  return { draw, scene, camera, renderer, heights, depth, flow, sun, first, canvas,
    contacts,naturalRelief:terrain,moisture:land.moisture, source:"natural-warmup/1" as const };
}
declare global {
  interface Window { scenery?: Valley }
}
openValley().then(v => window.scenery = v).catch(error => {
  status("Error · " + String(error));
  console.error(error);
});
