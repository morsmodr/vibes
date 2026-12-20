// The stage: renderer, camera, light and sky. Everything the view draws goes into its scene.

import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MAX_HEIGHT } from "../terrain.ts";

export const SIZE = 256; // world units across the map, whatever the grid

const CLEAR_SKY = new THREE.Color("#cfe3ea");
const STORM_SKY = new THREE.Color("#8e9ca3");
const SUN_DIR = new THREE.Vector3(-0.6, 0.75, -0.35).normalize();

/** Direction to the sun, for materials that light themselves. */
export const sunDir = uniform(SUN_DIR);

export async function createStage(canvas: HTMLCanvasElement, gpu: boolean) {
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: !gpu });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const sky = CLEAR_SKY.clone(); // one colour shared by background, fog and water, darkened by rain
  const scene = new THREE.Scene();
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, SIZE * 0.9, SIZE * 2.6);
  scene.fog.color = sky; // Fog copies its colour; share it instead

  const camera = new THREE.PerspectiveCamera(54, 1, 1, SIZE * 6);
  camera.position.set(SIZE * 0.55, SIZE * 0.62, SIZE * 0.95);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, MAX_HEIGHT * 0.2, 0);
  scene.userData.frameValley = (x: number, z: number) => {
    controls.target.set(x, 29, z);
    camera.position.set(x + 10, 68, z + 156);
    controls.update();
  };
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.45;
  controls.minDistance = SIZE * 0.15;
  controls.maxDistance = SIZE * 2.2;

  scene.add(new THREE.HemisphereLight("#e8f1f5", "#5b4a3a", 1.1));
  const sun = new THREE.DirectionalLight("#fff1dc", 2.2);
  sun.position.copy(SUN_DIR).multiplyScalar(SIZE);
  sun.castShadow = true;
  const sunIntensity = sun.intensity;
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

  const target = new THREE.Color();
  return {
    renderer,
    scene,
    camera,
    controls,
    /** Eases the sky and the sun toward the weather. rain is 0 when dry and 1 in a storm. */
    setRain(rain: number, dt: number) {
      const ease = 1 - Math.exp(-dt * 1.5);
      sky.lerp(target.copy(CLEAR_SKY).lerp(STORM_SKY, Math.sqrt(rain)), ease);
      sun.intensity += (sunIntensity * (1 - 0.55 * Math.sqrt(rain)) - sun.intensity) * ease;
    },
    render() {
      renderer.render(scene, camera);
    },
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;
