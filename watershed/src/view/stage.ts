import { bearing, pitch, warmth } from "./light.ts";
import { descent, firstPaint } from "./flyover.ts";
import { basin } from "./place.ts";
// The stage: renderer, camera, light and sky. Everything the view draws goes into its scene.

import * as THREE from "three/webgpu";
import { atmosphere, clearing, clock, storm } from "./atmosphere.ts";
import { uniform } from "three/tsl";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MAX_HEIGHT } from "../terrain.ts";

export const SIZE = 256; // world units across the map, whatever the grid

const CLEAR_SKY = new THREE.Color(basin ? "#ffdba6" : "#97c5e8")
  .lerp(new THREE.Color(basin ? "#ffa274" : "#ffdbb2"), warmth * 0.71);
const STORM_SKY = new THREE.Color(basin ? "#827f87" : "#627c94");
const SUN_DIR = new THREE.Vector3(bearing, pitch, -1).normalize();

/** Direction to the sun, for materials that light themselves. */
export const sunDir = uniform(SUN_DIR);

export async function createStage(canvas: HTMLCanvasElement, gpu: boolean) {
  firstPaint();
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: !gpu });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const sky = CLEAR_SKY.clone();
  const scene = new THREE.Scene();
  atmosphere(scene, sky);
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  const camera = new THREE.PerspectiveCamera(54, 1, 1, SIZE * 11);
  camera.position.set(SIZE * 0.55, SIZE * 0.62, SIZE * 0.95);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, MAX_HEIGHT * 0.2, 0);
  // Keep the orbit pivot on the playable catchment. At close range look
  // straight at its floor, and lift the camera if a ridge rises behind it.
  let floor = 0;
  let fly: (() => void) | undefined;
  let groundAt: ((x: number, z: number) => number) | undefined;
  scene.userData.frameValley = (x: number, z: number, sample: (x: number, z: number) => number) => {
    groundAt = sample;
    floor = sample(x, z);
    controls.target.set(x, 29, z);
    camera.position.set(x + 10, 68, z + 156);
    fly = descent(t => {
      // The overhead catchment opens towards the pass. Ease the last
      // few degrees of tilt as the horizon enters the frame.
      const arc = Math.sin(Math.PI * t);
      controls.target.set(x * t, 12 + 17 * t, z * t);
      camera.position.set((x + 10) * t - 49 * arc, 68 + 245 * (1 - t) ** 2,
        18 + (138 + z) * t + 35 * arc);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
      if (t === 1) fly = undefined;
    });
    controls.update();
  };
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.maxPolarAngle = 1.36;
  controls.minDistance = SIZE * 0.15;
  controls.maxDistance = SIZE * 1.65;

  scene.add(new THREE.HemisphereLight(basin ? "#ffe3c5" : "#d6e9ff", "#5b654c", 1.1));
  const sun = new THREE.DirectionalLight(basin ? "#ffe1aa" : "#ffeabe", 3.45);
  sun.position.copy(SUN_DIR).multiplyScalar(SIZE);
  sun.castShadow = true;
  const sunIntensity = sun.intensity;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SIZE * 0.6, right: SIZE * 0.6, top: SIZE * 0.6, bottom: -SIZE * 0.6, far: SIZE * 3 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  // The sun changes intensity but never direction. Keep the shadow map
  // until a caster appears, disappears, moves or is reshaped by the brush.
  sun.shadow.autoUpdate = false;
  const casters = new Map<THREE.Object3D, THREE.Matrix4>();
  scene.onBeforeRender = () => {
    let count = 0;
    scene.traverseVisible(object => {
      if (!object.castShadow) return;
      count++;
      const saved = casters.get(object);
      if (saved?.equals(object.matrixWorld)) return;
      casters.set(object, (saved ?? new THREE.Matrix4()).copy(object.matrixWorld));
      sun.shadow.needsUpdate = true;
    });
    if (count !== casters.size) {
      casters.clear();
      sun.shadow.needsUpdate = true;
    }
  };
  scene.userData.invalidateShadows = () => { sun.shadow.needsUpdate = true; };

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();

  let lingeringCloud = 0;
  return {
    renderer,
    scene,
    camera,
    controls,
    /** Eases the sky and the sun toward the weather. rain is 0 when dry and 1 in a storm. */
    setRain(rain: number, dt: number) {
      scene.userData.soak?.(dt);
      const cover = Math.sqrt(THREE.MathUtils.clamp(rain, 0, 1));
      if (!still.matches && dt < 1) clock.value += dt;
      storm.value += (cover - storm.value) * (1 - Math.exp(-dt * 1.8));
      // The thin cover clears first. The difference between the two time
      // scales gives a brief burst of direct light only as the storm ends.
      lingeringCloud = Math.max(cover, THREE.MathUtils.lerp(lingeringCloud, cover, 1 - Math.exp(-dt * 0.55)));
      clearing.value = Math.max(0, lingeringCloud - storm.value) * 2;
      sky.copy(CLEAR_SKY).lerp(STORM_SKY, storm.value);
      sun.intensity = sunIntensity * (1 - 0.63 * storm.value + 0.23 * clearing.value);
    },
    render() {
      scene.userData.firstWater?.();
      scene.userData.clearSites?.();
      if (groundAt) {
        const d = camera.position.distanceTo(controls.target);
        const y = THREE.MathUtils.lerp(floor, 29, THREE.MathUtils.smoothstep(d, 40, 145));
        camera.position.y += y - controls.target.y;
        controls.target.y = y;
        const minY = groundAt(camera.position.x, camera.position.z) + 7;
        camera.position.y = Math.max(minY, camera.position.y);
        camera.lookAt(controls.target);
      }
      if (!scene.userData.firstWater) fly?.();
      renderer.render(scene, camera);
    },
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;
