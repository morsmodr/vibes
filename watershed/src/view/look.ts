// Post-warmup snapshot with optional manual water steps in the drainage study.
import type { WaterSim } from "../sim.ts";
import "../style.css";
import { basin, key, requested } from "./place.ts";
import { ivec2, textureLoad } from "three/tsl";
import { createWorld } from "../game.ts";
import { createStage, SIZE } from "./stage.ts";
import { createLand, floatTexture } from "./studyLand.ts";
import { buildRangesGeometryGen } from "./ranges.build.ts";
import { packCurrent } from "./current.ts";
import { createWater, currentTexture } from "./water.ts";

const params = new URLSearchParams(location.search);
const seed = key;
const rain = Math.min(1, Math.max(0, Number(params.get("rain")) || 0));
const gpu = !params.has("cpu") && !!(await navigator.gpu?.requestAdapter().catch(() => null));
const { renderer, scene, camera, controls, setRain, render } = await createStage(document.querySelector("canvas")!, gpu);
const { sim } = createWorld(256, seed);
const { n, terrain, depth } = sim;
scene.userData.buildRangesSync = buildRangesGeometryGen;
const { texture } = createLand(scene, n, SIZE / n, terrain);
const leftBank = basin && requested === 42;
if (leftBank && params.has("cliff")) await (await import("./cliff.ts")).cliff(scene, terrain);
const water = floatTexture(n, depth);
const current = currentTexture(n);
packCurrent(sim, current.data);
const river = createWater(n, SIZE / n, texture, (x, y) => textureLoad(water, ivec2(x, y)).r, current.map);
scene.add(river);

function frame() {
  // Use the planning HUD's responsive inset without drawing the controls.
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank"));
  camera.setViewOffset(innerWidth, innerHeight, 0, bank / 2, innerWidth, innerHeight);
}
addEventListener("resize", frame);
frame();
setRain(rain, 10); // settle immediately for comparisons
const still = params.has("still");
// The initial render seats the camera over the river. Apply the two
// repeatable inspection angles only after that pivot has settled.
let inspection = still ? params.get("shot") : null;
let orbitBank = false;
const study = params.get("structure");
const experiment = study && /^[ABCDE]$/.test(study) && !params.has("cliff") ? await import("./structure.ts") : null;
const drain = experiment && params.has("drain") ? await import("./outlets.ts") : null;
const hydrology = drain ? await import("./inundation.ts") : null;
let surface: ReturnType<NonNullable<typeof experiment>["structure"]> | undefined;
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  controls.update();
  setRain(rain, still ? 0 : Math.min(0.1, (now - last) / 1000));
  last = now;
  // Use the regular first frame to place vegetation, water and shadows.
  // The planning camera tracks the valley floor, so release its height
  // constraint for an orbit about the cliff instead of the river.
  if (!orbitBank && leftBank && inspection === "bank") {
    if (!render()) return;
    camera.position.set(-12, 10, 12);
    camera.fov = 43;
    controls.target.set(-44, 22, -25);
    controls.minDistance = 15;
    controls.maxPolarAngle = 1.92;
    controls.update();
    orbitBank = true;
  }
  if (experiment && study) {
    if (!surface) {
      if (!render()) return;
      surface = experiment.structure(scene, terrain, depth);
      scene.userData.surface = surface;
      if (drain) {
        const continuation = drain.outlets(scene, sim as WaterSim, river);
        continuation.show(true);
        scene.userData.continuation = continuation;
        const advance = hydrology!.sequence(scene, sim as WaterSim, water, current, texture);
        scene.userData.advance = advance;
        // Step a repeatable hydrograph in the look study only. All clock
        // changes happen outside gameplay, without mutating a replay.
        const phases = ["flow", "flood", "recession", "fill", "dig"] as const;
        let stage = 0;
        window.addEventListener("keydown", event => {
          if (event.repeat || event.key.toLowerCase() !== "h" || stage === phases.length) return;
          const phase = phases[stage];
          advance(phase, [600, 480, 900, 240, 240][stage], true);
          document.title = "Watershed / " + phase;
          stage++;
        });
      }
    }
    renderer.render(surface(study, params.has("clay")), camera);
  } else if (orbitBank) {
    camera.clearViewOffset();
    renderer.render(scene, camera);
  } else render();
  if (inspection === "close" || inspection === "aerial") {
    if (inspection === "close") camera.position.setFromSphericalCoords(39, 1.12, 3.8);
    else camera.position.setFromSphericalCoords(164, 0.5, 0);
    camera.position.add(controls.target);
    inspection = null;
    return;
  }
  document.documentElement.dataset.ready ??= "true";
});
