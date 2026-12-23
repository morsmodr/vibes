import { configure, nativeRatio, type Quality } from "./quality.ts";
import { attachReturnLight, daylight } from "./sunbreak.ts";
import { assetsReady } from "./assetsReady.ts";
import { compileShadows, compileOutput, pacePipelines, waitForDraw } from "./warmup.ts";
import { bearing, pitch, warmth } from "./light.ts";
import { fallingRain } from "./rain.ts";
import { landing } from "./landing.ts";
import { passTitle } from "./title.ts";
import { course } from "./approach.ts";
import { descent, firstPaint, matchEye } from "./flyover.ts";
import { frameBudget } from "./resolution.ts";
import { allocation } from "./allocate.ts";
import { allocationView } from "./allocationView.ts";
import { basin, study, integrated } from "./place.ts";
// The stage: renderer, camera, light and sky. Everything the view draws goes into its scene.

import * as THREE from "three/webgpu";
import { advanceAtmosphere, atmosphere, clearing, storm } from "./atmosphere.ts";
import { BasicShadowFilter, Fn, PCFShadowFilter, uniform } from "three/tsl";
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
  // The last texture load resumes module evaluation. Let the browser
  // present a frame before Three creates either graphics context.
  const tasks = (globalThis as { scheduler?: { yield?(): Promise<void> } }).scheduler;
  const yieldTask = () => tasks?.yield?.() ?? new Promise<void>(resolve => setTimeout(resolve, 0));
  if (!study) await yieldTask();
  // ?gpu-time records GPU time per frame at a fixed resolution, for checks.
  const timed = new URLSearchParams(location.search).has("gpu-time");
  // ?allocation shows what the GPU chose to draw.
  const shown = new URLSearchParams(location.search).has("allocation");
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: !integrated, forceWebGL: !gpu, trackTimestamp: timed || shown });
  if (!study && !gpu) await yieldTask();
  await renderer.init();
  const fallback = !("isWebGPUBackend" in renderer.backend);
  if (!study && fallback) await yieldTask();
  let quality = configure(!fallback);
  const palette = quality.gameplay && quality.photographic;
  let budget = integrated && !timed && quality.adaptive ? frameBudget(renderer, quality.limit, fallback) : undefined;
  let useAdaptive = !!budget;
  if (!useAdaptive) renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const sky = CLEAR_SKY.clone();
  const scene = new THREE.Scene();
  scene.userData.quality = quality;
  atmosphere(scene, sky);
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  const camera = new THREE.PerspectiveCamera(54, 1, 1, SIZE * 11);
  camera.position.set(SIZE * 0.55, SIZE * 0.62, SIZE * 0.95);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, MAX_HEIGHT * 0.2, 0);
  // Keep the orbit pivot on the playable catchment. At close range look
  // straight at its floor, and lift the camera if a ridge rises behind it.
  let roofs: THREE.Vector3[] = [];
  let fly: (() => void) | undefined;
  let refit: (() => void) | undefined;
  let groundAt: ((x: number, z: number) => number) | undefined;
  scene.userData.frameValley = (x: number, z: number, sample: (x: number, z: number) => number) => {
    groundAt = sample;
    const river = new THREE.Vector3(x, 29, z);
    function fit() {
      const end = landing(camera, river, roofs, sample);
      controls.target.copy(end.target);
      camera.position.copy(end.eye);
      controls.maxDistance = Math.max(SIZE * 1.65, end.eye.distanceTo(end.target) + 1);
      return end;
    }
    let end = fit();
    let width = innerWidth, height = innerHeight;
    refit = () => {
      if (width === innerWidth && height === innerHeight) return;
      // Reframe an untouched arrival on rotation. Respect a player's orbit.
      if (!fly && camera.position.distanceToSquared(end.eye) > .01) {
        refit = undefined;
        return;
      }
      width = innerWidth;
      height = innerHeight;
      end = fit();
    };
    const remaining = (tilt: number, distance: number) => {
      const dx = end.eye.x - end.target.x, dz = end.eye.z - end.target.z;
      const pitch = Math.atan2(end.eye.y - end.target.y, Math.hypot(dx, dz));
      // Allow time to close the distance even on steep landings.
      const zoom = Math.abs(Math.log(distance / end.eye.distanceTo(end.target)));
      // Ease the last push over the foreground even when the skyline
      // has already reached its final angle. Input stays independent.
      return Math.hypot(tilt - pitch, .49 * zoom, .39);
    };
    const takeOrbit = () => {
      // Move only the pivot along the current sightline and keep it inside
      // the playable catchment so the next frame never snaps laterally.
      const delta = camera.position.y - controls.target.y;
      if (delta > 0) controls.target.lerp(camera.position, (29 - controls.target.y) / delta);
      controls.target.x = THREE.MathUtils.clamp(controls.target.x, -(SIZE - 1) / 2, (SIZE - 1) / 2);
      controls.target.z = THREE.MathUtils.clamp(controls.target.z, -(SIZE - 1) / 2, (SIZE - 1) / 2);
      sun.intensity = weatherLight;
      sun.shadow.intensity = 1;
      fly = refit = undefined;
      controls.update();
    };
    fly = descent(() => course(end.eye, end.target), remaining, takeOrbit, (t, eye, flight) => {
      controls.target.set(THREE.MathUtils.lerp(eye.cx, end.target.x, t), THREE.MathUtils.lerp(eye.cy, end.target.y, t),
        THREE.MathUtils.lerp(eye.cz, end.target.z, t));
      const dx = end.eye.x - end.target.x, dz = end.eye.z - end.target.z;
      const angle = Math.atan2(dx, dz);
      // Pull out of a dive along an arc. Interpolating horizontal and
      // vertical distances independently backed away on the last part.
      const above = eye.y - eye.cy;
      const far = Math.hypot(eye.x, eye.z), near = Math.hypot(dx, dz);
      const tilt = THREE.MathUtils.lerp(Math.atan2(above, far), Math.atan2(end.eye.y - 29, near), t);
      // Equal changes in log distance give equal apparent magnification.
      const from = Math.hypot(above, far), to = Math.hypot(end.eye.y - 29, near);
      const distance = from * (to / from) ** t;
      const radius = Math.cos(tilt) * distance;
      camera.position.set(controls.target.x + Math.sin(angle) * radius,
        controls.target.y + Math.sin(tilt) * distance, controls.target.z + Math.cos(angle) * radius);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
      if (flight) passTitle(camera, end.eye, flight.start, flight.duration);
      const { x: cx, y: cy, z: cz } = controls.target;
      // Keep full geometry from first input. As the survey dissolves,
      // resolve the sunlit faces first and the shadows on the ground last.
      sun.shadow.intensity = .69 + .31 * THREE.MathUtils.smoothstep(t, .06, .83);
      sun.intensity = weatherLight * (.78 + .22 * THREE.MathUtils.smoothstep(t, .02, .65));
      matchEye({ x: camera.position.x - cx, y: camera.position.y, z: camera.position.z - cz, cx, cy, cz });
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
  let weatherLight = sunIntensity;
  sun.shadow.mapSize.set(quality.shadows, quality.shadows);
  if (palette) {
    renderer.toneMapping = THREE.NeutralToneMapping;
    const fill = scene.children.find((o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight)!;
    fill.color.setRGB(.65,.79,1);
    fill.intensity = .94;
  }
  Object.assign(sun.shadow.camera, { left: -SIZE * 0.6, right: SIZE * 0.6, top: SIZE * 0.6, bottom: -SIZE * 0.6, far: SIZE * 3 });
  sun.shadow.bias = -0.0005;
  if (quality.cull) {
    // Use 1-tap HW PCF on high-overdraw alpha-tested foliage and tiny pebbles while keeping
    // full 5-tap Vogel PCF on terrain, buildings, and large rock surfaces.
    type ShadowFilterInput = {
      depthTexture: THREE.DepthTexture;
      shadowCoord: THREE.Node<"vec3">;
      shadow: THREE.LightShadow;
      depthLayer: THREE.Node<"int">;
    };
    const basicFilter = BasicShadowFilter as unknown as (inputs: ShadowFilterInput) => THREE.Node<"float">;
    const pcfFilter = PCFShadowFilter as unknown as (inputs: ShadowFilterInput) => THREE.Node<"float">;
    (sun.shadow as unknown as { filterNode?: unknown }).filterNode = Fn(
      ({ depthTexture, shadowCoord, shadow, depthLayer }: ShadowFilterInput, builder: THREE.NodeBuilder) => {
        const inputs = { depthTexture, shadowCoord, shadow, depthLayer };
        if ((builder.material as THREE.Material | null)?.userData?.fastShadow) return basicFilter(inputs);
        return pcfFilter(inputs);
      },
    );
  }
  scene.add(sun);
  // Add the secondary Valley return directional light upfront on live gameplay so early
  // shader pre-warming compiles with the exact final scene light count (no recompiles).
  if (palette && !study) attachReturnLight(scene);
  // WebGPU decides on the GPU what each frame draws. WebGL2 draws everything.
  // Cinematic uses lossless frustum culling and sub-pixel land LOD while preserving all visible instances.
  const allocated = quality.cull ? allocation(renderer, scene, quality.full) : undefined;
  scene.userData.allocation = allocated;
  if (allocated && shown) allocationView(renderer, allocated);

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

  let ratioPending = false;
  function updateRatio() {
    ratioPending = false;
    const w = innerWidth, h = innerHeight;
    if (useAdaptive) budget?.resize();
    else if (quality.gameplay) renderer.setPixelRatio(nativeRatio(w,h,devicePixelRatio,quality.limit,
      (renderer.backend as {device?:GPUDevice}).device?.limits.maxTextureDimension2D ?? 8192));
    else renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  }
  function resize() {
    updateRatio();
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function setQuality(next: Quality) {
    if (fallback || quality.mode === next) return quality;
    quality = configure(true, next);
    scene.userData.quality = quality;
    useAdaptive = integrated && !timed && quality.adaptive;
    if (useAdaptive) {
      if (!budget) budget = frameBudget(renderer, quality.limit, false);
      else budget.reset();
    }
    // A mode change keeps the viewport and projection. Three already
    // resizes when the pixel ratio changes. Calling setSize again also
    // clears unchanged canvases between the input event and the next draw.
    ratioPending = true;
    if (sun.shadow.mapSize.x !== quality.shadows || sun.shadow.mapSize.y !== quality.shadows) {
      sun.shadow.mapSize.set(quality.shadows, quality.shadows);
      sun.shadow.needsUpdate = true;
    }
    allocated?.setLossless(quality.full);
    return quality;
  }
  addEventListener("resize", resize);
  resize();

  if (!quality.gameplay) await assetsReady;

  let startup: "idle" | "warming" | "ready" = quality.gameplay ? "idle" : "ready";
  // Start compiling the output transform before the worker delivers the grid.
  const output = quality.gameplay ? compileOutput(renderer).catch(() => undefined) : undefined;
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      if (typeof document !== "undefined" && document.hidden) setTimeout(resolve, 0);
      else requestAnimationFrame(() => resolve());
    });
  async function prepare() {
    startup = "warming";
    // Keep the browser from waiting on an unfinished swap chain while
    // it composites the clouds. Pace final scene prep, compiles, and
    // offscreen bakes across animation frames so the preview stays at 60 fps.
    canvas.style.visibility = "hidden";
    try {
      await scene.userData.beforeFirstFrame?.();
      await Promise.all([scene.userData.landDetailReady, scene.userData.rangesReady]);
      scene.userData.clearSites?.();
      allocated?.scan();
      if (!study) await nextFrame();
      if (output) await output;
      // Ensure every valley surface map and procedural tile is decoded before compilation & bakes.
      await assetsReady;
      performance.mark("watershed-compiling");
      if (!study) {
        // Compile unique-material meshes sequentially with a 6ms frame budget so
        // JS node-graph construction stays under 16.7ms without overlapping compileAsync state.
        const seenKeys = new Set<string>();
        const targets: THREE.Object3D[] = [];
        scene.traverseVisible((obj) => {
          if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Sprite || obj instanceof THREE.Line)) return;
          if (!obj.layers.test(camera.layers)) return;
          if (obj instanceof THREE.Mesh && !obj.geometry?.attributes?.position) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const fresh = mats.some((m) => m && !seenKeys.has(`${m.id}:${obj.receiveShadow ? 1 : 0}`));
          if (fresh) {
            for (const m of mats) if (m) seenKeys.add(`${m.id}:${obj.receiveShadow ? 1 : 0}`);
            targets.push(obj);
          }
        });
        let sliceStart = performance.now();
        let lastFrameAt = sliceStart;
        let slowCpu = false;
        const yieldCompileFrame = async () => {
          await nextFrame();
          const now = performance.now();
          slowCpu = now - lastFrameAt > 22;
          lastFrameAt = sliceStart = now;
        };
        for (const obj of targets) {
          // Give heavy terrain & water shaders a fresh frame start so slow CPUs never stack compiles.
          const heavy = obj.name === "" || obj.name === "Land RVT" || obj.name === "Ranges RVT";
          if (heavy && performance.now() - sliceStart >= (slowCpu ? 1.5 : 4)) {
            await yieldCompileFrame();
          }
          await renderer.compileAsync(obj, camera, scene);
          if (performance.now() - sliceStart >= (slowCpu ? 3.5 : 6.5)) {
            await yieldCompileFrame();
          }
        }
        // Final scene pass picks up sky background / fog nodes with object pipelines already cached.
        await renderer.compileAsync(scene, camera);
      } else {
        await renderer.compileAsync(scene, camera);
      }
      if (!study) await nextFrame();
      performance.mark("watershed-shadows");
      await compileShadows(renderer, scene, sun);
      if (!study) await nextFrame();
      await scene.userData.compileTerrainBakes?.(renderer);
      performance.mark("watershed-compiled");
      if (!study) await nextFrame();
      else await yieldTask();
      const context = renderer.getContext() as GPUCanvasContext | WebGL2RenderingContext;
      performance.mark("watershed-submitting");
      // On WebGL2, always pace first-draw program specialization across animation frames
      // so neither cached nor cold draws lock the compositor during preview descent.
      if ("fenceSync" in context) {
        try {
          await pacePipelines(renderer, scene, camera, context);
          performance.mark("watershed-paced");
        } catch (error) {
          console.warn("WebGL warm-up unavailable, drawing directly", error);
        }
        if (!study) await nextFrame();
        const previous = renderer.getRenderObjectFunction();
        const seen = new Set<THREE.Material>();
        renderer.setRenderObjectFunction((...args) => {
          renderer.renderObject(...args);
          const material = args[4];
          if (!seen.has(material)) {
            context.flush();
            seen.add(material);
          }
        });
        try { renderer.render(scene, camera); }
        finally { renderer.setRenderObjectFunction(previous); }
      } else {
        scene.userData.updateSky?.(renderer, camera, quality.full);
        if (!study) await nextFrame();
        // Warm up Ranges RVT (1 layer/rAF) and Land SVT (Tier-0 + 1 Tier-1 tile) FIRST so
        // heavy terrain geometry buffers upload across separate frames before the shadow draw.
        delete scene.userData.svtWarmStep;
        if (allocated) {
          await allocated.warmBakes(camera, !!scene.userData.fullDetail, study ? yieldTask : nextFrame);
        }
        // Hidden warmup draw creates indirect buffers and renders the cached 4096² shadow map.
        renderer.render(scene, camera);
        performance.mark("watershed-warm-render");
        if (!study) await nextFrame();
        // Warm up GPU compute culling & LOD passes (1 slice/rAF) before Visible Frame 0.
        if (allocated) {
          await allocated.warmCompute(camera, !!scene.userData.fullDetail, study ? yieldTask : nextFrame);
        }
        performance.mark("watershed-warm-compute");
      }
      performance.mark("watershed-submitted");
      if ("getConfiguration" in context) {
        await context.getConfiguration()?.device.queue.onSubmittedWorkDone();
      } else if ("fenceSync" in context) {
        await waitForDraw(context);
      }
    } catch (error) {
      console.warn("Falling back to first-frame compilation", error);
    } finally {
      if (output) void output.then(dispose => dispose?.());
      performance.mark("watershed-live");
      canvas.style.visibility = "";
      startup = "ready";
    }
  }
  let showers: ReturnType<typeof fallingRain> | undefined;
  let lingeringCloud = 0;
  let settledFrames = 0;
  return {
    renderer,
    scene,
    camera,
    controls,
    setQuality,
    resolutionScale: () => (useAdaptive ? budget?.scale() ?? 1 : 1),
    frameHomes(points: THREE.Vector3[]) { roofs = points; },
    /** Eases the sky and the sun toward the weather. rain is 0 when dry and 1 in a storm. */
    setRain(rain: number, dt: number) {
      scene.userData.soak?.(dt);
      const cover = Math.sqrt(THREE.MathUtils.clamp(rain, 0, 1));
      storm.value += (cover - storm.value) * (1 - Math.exp(-dt * 1.8));
      if (!still.matches && dt < 1) advanceAtmosphere(dt);
      if (!showers && !still.matches && (study || document.documentElement.dataset.landed === "true")) {
        showers = fallingRain(scene, camera, renderer);
      }
      showers?.(dt, still.matches);
      // The thin cover clears first. The difference between the two time
      // scales gives a brief burst of direct light only as the storm ends.
      lingeringCloud = Math.max(cover, THREE.MathUtils.lerp(lingeringCloud, cover, 1 - Math.exp(-dt * 0.55)));
      clearing.value = Math.max(0, lingeringCloud - storm.value) * 2;
      sky.copy(CLEAR_SKY).lerp(STORM_SKY, storm.value);
      weatherLight = sunIntensity * (1 - 0.63 * storm.value + 0.23 * clearing.value);
      sun.intensity = weatherLight;
      if (palette) {
        daylight(renderer, sun, scene.userData.returnLight, storm.value, clearing.value);
        // Keep descent exposure ramp synced to exact photographic daylight (no +16.2% landing flash).
        weatherLight = sun.intensity;
      }
    },
    render() {
      scene.userData.firstWater?.();
      if (scene.userData.firstWater) return;
      scene.userData.clearSites?.();
      allocated?.scan();
      refit?.();
      if (groundAt) {
        const d = camera.position.distanceTo(controls.target);
        const y = THREE.MathUtils.lerp(groundAt(controls.target.x,controls.target.z), 29, THREE.MathUtils.smoothstep(d, 40, 145));
        camera.position.y += y - controls.target.y;
        controls.target.y = y;
        const minY = groundAt(camera.position.x, camera.position.z) + 7;
        camera.position.y = Math.max(minY, camera.position.y);
        camera.lookAt(controls.target);
      }
      // Kick off pipeline compilation once, with the real homes and trees
      // in place. Do not submit a queue of frames behind the first draw.
      if (startup === "warming") return;
      if (startup === "idle" && fly) return void prepare();
      fly?.();
      // The overlap is temporary. Wait 15 settled frames after landing before
      // sampling adaptive resolution so landing transition never triggers a downscale.
      if (ratioPending) updateRatio();
      if (!fly && useAdaptive) {
        if (++settledFrames > 15) budget?.sample(performance.now());
      }
      allocated?.frame(camera, scene.userData.fullDetail);
      renderer.render(scene, camera);
      if (timed || shown) void renderer.resolveTimestampsAsync("render");
      return true;
    },
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;
