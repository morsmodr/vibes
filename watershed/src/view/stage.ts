import { configure, nativeRatio, requested, type Quality } from "./quality.ts";
import { daylight, returnLight, surfaceRecipe } from "./sunbreak.ts";
import { assetsReady, assetTextures } from "./assetsReady.ts";
import type { AssetTextureEntry } from "./strata.ts";
import { compileShadows, compileOutput, pacePipelines, waitForDraw } from "./warmup.ts";
import { bearing, pitch, warmth } from "./light.ts";
import { fallingRain } from "./rain.ts";
import { landing } from "./landing.ts";
import { passTitle } from "./title.ts";
import { course, eyeAt } from "./approach.ts";
import { descent, firstPaint, matchEye, previewElapsed } from "./flyover.ts";
import { frameBudget } from "./resolution.ts";
import { allocation, SHADOW_LAYER } from "./allocate.ts";
import { allocationView } from "./allocationView.ts";
import type { PainterlyPipeline } from "../engine/painterly.ts";
import { basin, study, integrated } from "./place.ts";
// The stage: renderer, camera, light and sky. Everything the view draws goes into its scene.

import * as THREE from "three/webgpu";
import { advanceAtmosphere, atmosphere, clearing, storm } from "./atmosphere.ts";
import { BasicShadowFilter, Fn, mix, PCFShadowFilter, smoothstep, uniform } from "three/tsl";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MAX_HEIGHT } from "../reach/constants.ts";

export const SIZE = 256; // world units across the map, whatever the grid

const CLEAR_SKY = new THREE.Color(basin ? "#ffdba6" : "#97c5e8")
  .lerp(new THREE.Color(basin ? "#ffa274" : "#ffdbb2"), warmth * 0.71);
const STORM_SKY = new THREE.Color(basin ? "#827f87" : "#627c94");
const SUN_DIR = new THREE.Vector3(bearing, pitch, -1).normalize();

/** Direction to the sun, for materials that light themselves. */
export const sunDir = uniform(SUN_DIR);

export async function createStage(canvas: HTMLCanvasElement, gpu: boolean) {
  firstPaint();
  const urlParams = new URLSearchParams(location.search);
  // Zero-waterfall lazy code-splitting: download painterly.ts in parallel with renderer.init()
  // ONLY when Cinematic or ?tune is active (0 KB cold-load JS for Performance, WebGL2 & mobile!).
  let painterlyModPromise: Promise<typeof import("../engine/painterly.ts")> | undefined;
  const loadPainterlyMod = () => (painterlyModPromise ??= import("../engine/painterly.ts"));
  if (gpu && !study && (requested === "cinematic" || urlParams.has("tune"))) {
    void loadPainterlyMod();
  }
  // The last texture load resumes module evaluation. Let the browser
  // present a frame before Three creates either graphics context.
  const tasks = (globalThis as { scheduler?: { yield?(): Promise<void> } }).scheduler;
  const yieldTask = () => tasks?.yield?.() ?? new Promise<void>(resolve => setTimeout(resolve, 0));
  if (!study) await yieldTask();
  // ?gpu-time records GPU time per frame at a fixed resolution, for checks.
  const timed = urlParams.has("gpu-time");
  // ?allocation shows what the GPU chose to draw.
  const shown = urlParams.has("allocation");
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
  if (!study) await yieldTask();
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
  let poseReveal: (() => void) | undefined;
  let orbitEase = 0;
  let shadowIntensity = 1;
  let sunFactor = 1;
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
      // Ease remaining descent sun/shadow ramp over ~180 ms instead of snapping in 1 frame.
      orbitEase = 1;
      fly = refit = undefined;
      controls.update();
    };
    const applyDescentPose = (t: number, eye: ReturnType<typeof eyeAt>) => {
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
    };
    poseReveal = () => {
      const elapsed = previewElapsed();
      if (elapsed === null) return;
      applyDescentPose(0, eyeAt(elapsed, course(end.eye, end.target)));
    };
    fly = descent(() => course(end.eye, end.target), remaining, takeOrbit, (t, eye, flight) => {
      applyDescentPose(t, eye);
      if (flight) passTitle(camera, end.eye, flight.start, flight.duration);
      const { x: cx, y: cy, z: cz } = controls.target;
      // Keep full geometry from first input. As the survey dissolves,
      // resolve the sunlit faces first and the shadows on the ground last.
      shadowIntensity = .69 + .31 * THREE.MathUtils.smoothstep(t, .06, .83);
      sunFactor = .78 + .22 * THREE.MathUtils.smoothstep(t, .02, .65);
      sun.shadow.intensity = shadowIntensity;
      sun.intensity = weatherLight * sunFactor;
      matchEye({ x: camera.position.x - cx, y: camera.position.y, z: camera.position.z - cz, cx, cy, cz });
      if (t === 1) {
        shadowIntensity = 1;
        sunFactor = 1;
        fly = undefined;
      }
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
    fill.intensity = .94 * (1 + surfaceRecipe.fill * .65);
    returnLight(scene, fill);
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
        const lit = (builder.material as THREE.Material | null)?.userData?.fastShadow ? basicFilter(inputs) : pcfFilter(inputs);
        // The map ends in a straight line around the valley. Let it run out there.
        // Only the land outside lies that far, so nothing else pays for it.
        if (!builder.geometry?.userData.horizon) return lit;
        const off = shadowCoord.xy.sub(0.5).abs().toVar();
        return mix(lit, 1, smoothstep(0.482, 0.5, off.x.max(off.y)));
      },
    );
  }
  scene.add(sun);
  // Enable SHADOW_LAYER on both WebGPU and WebGL2 so opaque casters can share 0-tap shadow meshes.
  sun.shadow.camera.layers.enable(SHADOW_LAYER);
  // WebGPU decides on the GPU what each frame draws. WebGL2 draws everything.
  // Cinematic uses lossless frustum culling, sub-pixel land LOD, and the WebGPU compute painterly pipeline.
  const allocated = quality.cull ? allocation(renderer, scene, quality.full) : undefined;
  scene.userData.allocation = allocated;
  if (allocated && shown) allocationView(renderer, allocated);

  let painterly: PainterlyPipeline | undefined;
  let painterlyInitPromise: Promise<PainterlyPipeline | undefined> | undefined;
  const drawSizeVec = new THREE.Vector2();
  function ensurePainterlyAsync(): Promise<PainterlyPipeline | undefined> {
    if (fallback || study || !quality.gameplay || stageDisposed) return Promise.resolve(undefined);
    if (painterly) return Promise.resolve(painterly);
    painterlyInitPromise ??= loadPainterlyMod().then(({ createPainterlyPipeline }) => {
      if (stageDisposed) return undefined;
      if (!painterly) {
        renderer.getDrawingBufferSize(drawSizeVec);
        const splitVal = Number(urlParams.get("split") ?? "0");
        painterly = createPainterlyPipeline(
          Math.max(2, drawSizeVec.x || innerWidth),
          Math.max(2, drawSizeVec.y || innerHeight),
          {
            enabled: urlParams.get("painterly") !== "0",
            split: Number.isFinite(splitVal) ? Math.min(1, Math.max(0, splitVal)) : 0,
          },
        );
        scene.userData.painterly = painterly;
        scene.userData.disposePainterly = () => {
          painterly?.dispose();
          painterly = undefined;
          painterlyInitPromise = undefined;
        };
      }
      return painterly;
    });
    return painterlyInitPromise;
  }
  scene.userData.ensurePainterlyAsync = ensurePainterlyAsync;

  // The sun changes intensity but never direction. Keep the shadow map
  // until a caster appears, disappears, moves or is reshaped by the brush.
  sun.shadow.autoUpdate = false;
  const casters = new Map<THREE.Object3D, THREE.Matrix4>();
  const activeCasters = new Set<THREE.Object3D>();
  let compilingShadowSkip = false;
  scene.onBeforeRender = () => {
    // Never mutate shadow casters or trigger shadow rebuilds while precompiling hidden meshes!
    if (compilingShadowSkip || (renderer as unknown as { _precompilationState?: unknown })._precompilationState) return;
    activeCasters.clear();
    scene.traverseVisible(object => {
      if (!object.castShadow) return;
      activeCasters.add(object);
      const saved = casters.get(object);
      if (saved?.equals(object.matrixWorld)) return;
      casters.set(object, (saved ?? new THREE.Matrix4()).copy(object.matrixWorld));
      sun.shadow.needsUpdate = true;
    });
    if (activeCasters.size !== casters.size) {
      for (const object of casters.keys()) {
        if (!activeCasters.has(object)) casters.delete(object);
      }
      sun.shadow.needsUpdate = true;
    }
  };
  scene.userData.invalidateShadows = () => { sun.shadow.needsUpdate = true; };

  let ratioPending = false;
  let compiledCanvas = false;
  let compiledHdr = false;
  let painterlyCompiled = false;
  let activeRenderMode: Quality = quality.mode;
  let pendingQuality: Quality | undefined;
  let switchGen = 0;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  let compileChain: Promise<void> = Promise.resolve();
  function enqueueWarm<T>(task: () => Promise<T>): Promise<T> {
    const next = compileChain.then(task, task);
    compileChain = next.then(() => undefined, () => undefined);
    return next;
  }

  function collectSceneTargets() {
    const lights: THREE.Light[] = [];
    const seenKeys = new Set<string>();
    const lightTargets: THREE.Object3D[] = [];
    const heavyTargets: THREE.Object3D[] = [];
    let shadowProbe: THREE.Object3D | undefined;
    // Traverse ALL scene objects (including initially hidden gameplay meshes like dam stoplogs,
    // flood hints, foam, raised plinths, sandbag walls, and signs) so first interaction never
    // triggers a synchronous 110-190 ms pipeline compilation stall.
    scene.traverse((obj) => {
      if (obj instanceof THREE.Light) {
        if (obj.visible) lights.push(obj);
        return;
      }
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Sprite || obj instanceof THREE.Line)) return;
      if (!obj.layers.test(camera.layers)) return;
      if (obj instanceof THREE.Mesh && !obj.geometry?.attributes?.position) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const instKey = obj instanceof THREE.InstancedMesh ? (obj.instanceColor ? 2 : 1) : 0;
      const fresh = mats.some((m) => m && !seenKeys.has(`${m.id}:${obj.receiveShadow ? 1 : 0}:${instKey}`));
      if (!fresh) return;
      for (const m of mats) if (m) seenKeys.add(`${m.id}:${obj.receiveShadow ? 1 : 0}:${instKey}`);
      const isHeavy =
        obj.name === "Land RVT" ||
        obj.name === "Ranges RVT" ||
        obj.name === "Ranges RVT Far" ||
        (obj instanceof THREE.Mesh &&
          (obj.geometry.hasAttribute("shoulder") ||
            !!obj.geometry.userData?.horizon ||
            obj.geometry.attributes.position.count >= 50000));
      if (isHeavy) heavyTargets.push(obj);
      else {
        lightTargets.push(obj);
        if (obj.visible && obj.receiveShadow && (!shadowProbe || (shadowProbe.frustumCulled && !obj.frustumCulled))) {
          shadowProbe = obj;
        }
      }
    });
    return { lights, lightTargets, heavyTargets, shadowProbe };
  }

  async function compileObjectLive(obj: THREE.Object3D, target: THREE.RenderTarget | null) {
    if (stageDisposed) return;
    const prevCulled = obj.frustumCulled;
    const prevVisible = obj.visible;
    const prevCount = obj instanceof THREE.InstancedMesh ? obj.count : -1;
    const prevTarget = renderer.getRenderTarget();
    compilingShadowSkip = true;
    obj.frustumCulled = false;
    obj.visible = true;
    if (obj instanceof THREE.InstancedMesh && obj.count === 0 && obj.instanceMatrix.count > 0) {
      obj.count = 1;
    }
    renderer.setRenderTarget(target);
    try {
      await renderer.compileAsync(obj, camera, scene);
    } finally {
      renderer.setRenderTarget(prevTarget);
      if (obj instanceof THREE.InstancedMesh && prevCount >= 0) obj.count = prevCount;
      obj.visible = prevVisible;
      obj.frustumCulled = prevCulled;
      compilingShadowSkip = false;
    }
  }

  // Strictly serialized, race-free live per-object async pipeline warmer for Performance <-> Cinematic:
  // Three r187 tracks a single `_precompilationState` per renderer, so every compileAsync must be
  // awaited sequentially (never Promise.all) and queued through `compileChain` across rapid toggles.
  async function warmSceneForTargetLive(target: THREE.RenderTarget | null, gen: number) {
    const { lightTargets, heavyTargets } = collectSceneTargets();
    const targets = [...lightTargets, ...heavyTargets];
    let sliceStart = performance.now();
    for (let i = 0; i < targets.length; i++) {
      if (stageDisposed || gen !== switchGen) return;
      await compileObjectLive(targets[i], target);
      if (stageDisposed || gen !== switchGen) return;
      const isHeavy = i >= lightTargets.length;
      if (isHeavy || performance.now() - sliceStart >= 3.5) {
        await nextFrame();
        if (stageDisposed || gen !== switchGen) return;
        sliceStart = performance.now();
      }
    }
  }

  // Serialized async shader warmer for late-spawning dynamic objects (rain, birds) so they compile
  // against the active render target (HDR in Cinematic, bgra8unorm in Performance) without
  // racing live mode switches.
  scene.userData.warmObject = (obj: THREE.Object3D) =>
    enqueueWarm(async () => {
      if (stageDisposed) return;
      const p = activeRenderMode === "cinematic" ? await ensurePainterlyAsync() : painterly;
      if (stageDisposed) return;
      const target = activeRenderMode === "cinematic" ? p?.sceneTarget ?? null : null;
      await compileObjectLive(obj, target);
      if (stageDisposed) return;
      if (compiledHdr && compiledCanvas && p) {
        const other = target ? null : p.sceneTarget;
        if (other !== target) {
          await nextFrame();
          if (stageDisposed) return;
          await compileObjectLive(obj, other);
        }
      }
    });

  function applyLiveMode(targetQuality: Quality) {
    if (stageDisposed) return;
    activeRenderMode = targetQuality;
    const isFull = targetQuality === "cinematic";
    if (releaseTimer !== undefined) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
    }
    if (!isFull && painterly) {
      // Reclaim 65-89 MB of idle painterly HDR/storage VRAM 2 s after switching to Performance,
      // while keeping compiled compute/render pipelines hot if the user toggles back.
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined;
        if (!stageDisposed && activeRenderMode === "performance") {
          painterly?.releaseBuffers();
        }
      }, 2000);
    }
    useAdaptive = integrated && !timed && quality.adaptive;
    if (useAdaptive) {
      if (!budget) budget = frameBudget(renderer, quality.limit, false);
      else budget.reset();
    }
    ratioPending = true;
    allocated?.setLossless(isFull);
  }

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
  function setQuality(next: Quality, forceTransition = false) {
    if (fallback || (!forceTransition && quality.mode === next)) return quality;
    quality = configure(true, next);
    scene.userData.quality = quality;
    const gen = ++switchGen;

    // Never resize an already-allocated WebGPU ShadowDepthTexture live: Three r187's ShadowNode
    // disposes the underlying GPUTexture without refreshing cached material bind groups, which
    // causes continuous GPUValidationError spam and a 150 ms stall.
    if (!sun.shadow.map && (sun.shadow.mapSize.x !== quality.shadows || sun.shadow.mapSize.y !== quality.shadows)) {
      sun.shadow.mapSize.set(quality.shadows, quality.shadows);
      sun.shadow.needsUpdate = true;
    }

    // If prepare() is mid-flight, defer the render-mode transition until startup === "ready"
    // so Stage 1/2 compiledKeys & render targets never mix bgra8unorm and HDR formats!
    if (startup === "warming") {
      pendingQuality = next;
      if (quality.full) void ensurePainterlyAsync();
      return quality;
    }

    if (startup === "idle") {
      const nextFmt = quality.full ? "hdr" : "canvas";
      if (compiledKeysFormat !== nextFmt) {
        compiledKeys.clear();
        compiledKeysFormat = nextFmt;
      }
      if (quality.full) void ensurePainterlyAsync();
      applyLiveMode(next);
      return quality;
    }

    if (quality.full) {
      if (compiledHdr && painterlyCompiled && painterly) {
        applyLiveMode("cinematic");
      } else {
        // Warm compute kernels + HDR scene pipelines across animation frames so the live
        // Performance -> Cinematic promotion never drops or freezes a single frame.
        enqueueWarm(async () => {
          if (stageDisposed || gen !== switchGen) return;
          const p = await ensurePainterlyAsync();
          if (stageDisposed || !p || gen !== switchGen) return;
          await nextFrame();
          if (stageDisposed || gen !== switchGen) return;
          renderer.getDrawingBufferSize(drawSizeVec);
          if (drawSizeVec.x >= 2 && drawSizeVec.y >= 2) {
            p.setSize(drawSizeVec.x, drawSizeVec.y, Math.max(1, renderer.getPixelRatio()));
          }
          if (!painterlyCompiled) {
            await p.compileAsync(renderer, nextFrame, () => stageDisposed || gen !== switchGen);
            if (stageDisposed || gen !== switchGen) return;
            painterlyCompiled = true;
          }
          if (!compiledHdr) {
            await warmSceneForTargetLive(p.sceneTarget, gen);
            if (stageDisposed || gen !== switchGen) return;
            compiledHdr = true;
          }
          if (!stageDisposed && gen === switchGen) applyLiveMode("cinematic");
        });
      }
    } else {
      if (compiledCanvas) {
        applyLiveMode("performance");
      } else {
        // Warm bgra8unorm canvas scene pipelines across animation frames before dropping
        // the painterly pipeline so Cinematic -> Performance never stalls for 150 ms.
        enqueueWarm(async () => {
          if (stageDisposed || gen !== switchGen) return;
          await nextFrame();
          if (stageDisposed || gen !== switchGen) return;
          await warmSceneForTargetLive(null, gen);
          if (stageDisposed || gen !== switchGen) return;
          compiledCanvas = true;
          if (!stageDisposed && gen === switchGen) applyLiveMode("performance");
        });
      }
    }
    return quality;
  }
  addEventListener("resize", resize);
  resize();

  if (!quality.gameplay) await assetsReady;

  let startup: "idle" | "warming" | "ready" = quality.gameplay ? "idle" : "ready";
  let stageDisposed = false;
  let longTaskObserver: PerformanceObserver | undefined;
  if (quality.full) void ensurePainterlyAsync();
  scene.userData.disposeStage = () => {
    stageDisposed = true;
    longTaskObserver?.disconnect();
    longTaskObserver = undefined;
    removeEventListener("resize", resize);
    if (releaseTimer !== undefined) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
    }
    outputDispose?.();
    outputDispose = undefined;
    for (const entry of assetTextures) entry.disposePending();
  };
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      if (typeof document !== "undefined" && document.hidden) setTimeout(resolve, 0);
      else requestAnimationFrame(() => resolve());
    });

  const COMPILE_LAYER = 30;
  const compiledKeys = new Set<string>();
  let compiledKeysFormat: "canvas" | "hdr" = quality.full ? "hdr" : "canvas";
  const EARLY_SKIP_NAMES = new Set(["Standing trees", "Scrub", "Loose stone", "Interior detail", "Land RVT", "Ranges RVT", "Ranges RVT Far", "Land shadow"]);
  let slowCpu = false;
  let slowFrameStreak = 0;
  let skyCompiled = false;
  let gpuQueue: Promise<void> = Promise.resolve();
  let outputDispose: (() => void) | undefined;

  let longTaskCount = 0;
  if (quality.gameplay && !study && typeof PerformanceObserver !== "undefined") {
    try {
      longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= 70 || ++longTaskCount >= 2) {
            slowCpu = true;
            break;
          }
        }
      });
      longTaskObserver.observe({ type: "longtask" });
    } catch {
      /* PerformanceObserver longtask unsupported */
    }
  }

  const isRenderable = (obj: THREE.Object3D): obj is THREE.Mesh | THREE.Sprite | THREE.Line =>
    (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite || obj instanceof THREE.Line) &&
    obj.layers.test(camera.layers) &&
    (!(obj instanceof THREE.Mesh) || !!obj.geometry?.attributes?.position);

  const isHeavyTarget = (obj: THREE.Object3D) =>
    obj.name === "Land RVT" ||
    obj.name === "Ranges RVT" ||
    obj.name === "Ranges RVT Far" ||
    (obj instanceof THREE.Mesh &&
      (obj.geometry.hasAttribute("shoulder") ||
        !!obj.geometry.userData?.horizon ||
        obj.geometry.attributes.position.count >= 50000));

  // Only skip meshes whose geometry/material will be transformed by allocated.scanAsync()
  // or whose RVT/shadow children are not yet attached. Land & Ranges already carry final
  // inlined surfaceRecipe materials and can compile immediately during Stage 1 overlap.
  const isTerrainOrDeferred = (obj: THREE.Object3D) => EARLY_SKIP_NAMES.has(obj.name);

  const materialKeysFor = (obj: THREE.Mesh | THREE.Sprite | THREE.Line) => {
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const instKey = obj instanceof THREE.InstancedMesh ? (obj.instanceColor ? 2 : 1) : 0;
    const keys: string[] = [];
    for (const m of mats) if (m) keys.push(`${m.id}:${obj.receiveShadow ? 1 : 0}:${instKey}`);
    return keys;
  };

  const compileSubset = async (objs: (THREE.Mesh | THREE.Sprite | THREE.Line)[], useHdr = activeRenderMode === "cinematic"): Promise<number> => {
    if (!objs.length || stageDisposed) return 0;
    const activePainterly = useHdr ? await ensurePainterlyAsync() : undefined;
    if (stageDisposed) return 0;
    const syncStart = performance.now();
    camera.updateMatrixWorld();
    const activeLights: THREE.Light[] = [];
    scene.traverseVisible((o) => {
      if (o instanceof THREE.Light) activeLights.push(o);
    });
    const prevCamMask = camera.layers.mask;
    const prevCulled = objs.map((o) => o.frustumCulled);
    const prevCounts = objs.map((o) => (o instanceof THREE.InstancedMesh ? o.count : -1));
    const hiddenRevealed: THREE.Object3D[] = [];
    compilingShadowSkip = true;
    for (const l of activeLights) l.layers.enable(COMPILE_LAYER);
    for (const o of objs) {
      o.layers.enable(COMPILE_LAYER);
      o.frustumCulled = false;
      if (o instanceof THREE.InstancedMesh && o.count === 0 && o.instanceMatrix.count > 0) {
        o.count = 1;
      }
      for (let cur: THREE.Object3D | null = o; cur && cur !== scene; cur = cur.parent) {
        if (!cur.visible) {
          cur.visible = true;
          hiddenRevealed.push(cur);
        }
      }
    }
    camera.layers.set(COMPILE_LAYER);
    if (activePainterly) {
      renderer.getDrawingBufferSize(drawSizeVec);
      if (drawSizeVec.x >= 2 && drawSizeVec.y >= 2) activePainterly.setSize(drawSizeVec.x, drawSizeVec.y, Math.max(1, renderer.getPixelRatio()));
      renderer.setRenderTarget(activePainterly.sceneTarget);
    }
    let syncMs = 0;
    try {
      // Measure only synchronous main-thread TSL build work before the first await,
      // NOT async GPU driver compilation wall time (which caused false slowCpu positives on 1x!).
      const pending = renderer.compileAsync(scene, camera);
      syncMs = performance.now() - syncStart;
      await pending;
      if ((useHdr ? "hdr" : "canvas") === compiledKeysFormat) {
        for (const o of objs) for (const k of materialKeysFor(o)) compiledKeys.add(k);
      }
    } finally {
      if (activePainterly) renderer.setRenderTarget(null);
      camera.layers.mask = prevCamMask;
      for (let i = 0; i < objs.length; i++) {
        objs[i].layers.disable(COMPILE_LAYER);
        objs[i].frustumCulled = prevCulled[i];
        if (objs[i] instanceof THREE.InstancedMesh && prevCounts[i] >= 0) {
          (objs[i] as THREE.InstancedMesh).count = prevCounts[i];
        }
      }
      for (const h of hiddenRevealed) h.visible = false;
      for (const l of activeLights) l.layers.disable(COMPILE_LAYER);
      compilingShadowSkip = false;
    }
    return syncMs;
  };

  // Pre-upload decoded surface maps individually (1/rAF) through gpuQueue so
  // copyExternalImageToTexture + mipmap generation never stacks onto shader compiles.
  const uploadedTextures = new WeakSet<THREE.Texture>();
  const readyEntries: AssetTextureEntry[] = [];
  let drainingTextures = false;
  const drainOneTexture = () => {
    if (stageDisposed || drainingTextures || startup !== "idle" || !readyEntries.length) return;
    // Pause background JPEG initTexture while studyLand/firstWater is saturating the rAF budget.
    if (scene.userData.firstWater) return;
    drainingTextures = true;
    gpuQueue = gpuQueue
      .then(() => {
        if (stageDisposed || startup !== "idle" || !readyEntries.length || scene.userData.firstWater) return;
        const entry = readyEntries.shift()!;
        if (entry.hasPendingFull() && assetTextures.every((e) => e.isFullApplied() || e.hasPendingFull())) {
          entry.applyFull();
          uploadedTextures.delete(entry.texture);
        }
        const tex = entry.texture;
        if (tex.image && !uploadedTextures.has(tex)) {
          uploadedTextures.add(tex);
          renderer.initTexture(tex);
        }
      })
      .catch(() => {})
      .finally(() => {
        drainingTextures = false;
        if (!stageDisposed && startup === "idle" && readyEntries.length && !scene.userData.firstWater) {
          void nextFrame().then(drainOneTexture);
        }
      });
  };
  if (quality.gameplay && !study) {
    for (const entry of assetTextures) {
      void entry.ready.then(() => {
        if (stageDisposed || uploadedTextures.has(entry.texture)) return;
        readyEntries.push(entry);
        if (startup === "idle") void nextFrame().then(drainOneTexture);
      });
    }
  }

  // Stage 0: While sim.worker generates the valley, compile the output pass (Performance only),
  // cached SkyDome LUT bake quad, Painterly compute/finalQuad stages (Cinematic), and Sky dome mesh.
  if (quality.gameplay && !study) {
    gpuQueue = gpuQueue
      .then(async () => {
        if (activeRenderMode !== "cinematic") {
          await nextFrame();
          if (stageDisposed) return;
          const t0 = performance.now();
          const outP = compileOutput(renderer);
          if (performance.now() - t0 >= 10) slowCpu = true;
          outputDispose = await outP;
          if (stageDisposed || startup !== "idle") return;
        }
        if (scene.userData.compileSky) {
          await nextFrame();
          if (stageDisposed || startup !== "idle") return;
          const t1 = performance.now();
          const skyP = scene.userData.compileSky(renderer);
          if (performance.now() - t1 >= 10) slowCpu = true;
          await skyP;
          skyCompiled = true;
        }
        // In Cinematic mode, precompile the 5 painterly compute shaders + finalQuad during
        // Stage 0 BEFORE checking firstWater (compute shaders never touch scene layers!) so
        // Stage 0 finishes while sim.worker builds terrain off-thread (0 ms added wall time!).
        if (!stageDisposed && startup === "idle" && activeRenderMode === "cinematic" && !painterlyCompiled) {
          const activePainterly = await ensurePainterlyAsync();
          if (activePainterly && !stageDisposed && startup === "idle") {
            await nextFrame();
            if (stageDisposed || startup !== "idle") return;
            await activePainterly.compileAsync(renderer, nextFrame, () => stageDisposed || startup !== "idle", slowCpu);
            if (!stageDisposed && startup === "idle") painterlyCompiled = true;
          }
        }
        if (stageDisposed || startup !== "idle" || scene.userData.firstWater) return;
        const skyDome = scene.userData.skyDome as THREE.Mesh | undefined;
        if (skyDome && isRenderable(skyDome) && materialKeysFor(skyDome).some((k) => !compiledKeys.has(k))) {
          await nextFrame();
          if (stageDisposed || startup !== "idle" || scene.userData.firstWater) return;
          const syncMs = await compileSubset([skyDome]);
          if (syncMs >= 10) slowCpu = true;
        }
      })
      .catch(() => {});
  } else if (quality.gameplay) {
    gpuQueue = gpuQueue
      .then(async () => {
        await nextFrame();
        if (stageDisposed) return;
        outputDispose = await compileOutput(renderer);
      })
      .catch(() => {});
  }

  async function prepare() {
    startup = "warming";
    const prepareHdr = activeRenderMode === "cinematic";
    // Keep the browser from waiting on an unfinished swap chain while
    // it composites the clouds. Pace final scene prep, compiles, and
    // offscreen bakes across animation frames so the preview stays at 60 fps.
    canvas.style.visibility = "hidden";
    try {
      await scene.userData.beforeFirstFrame?.();
      if (stageDisposed) return;
      // Finish any in-flight Stage 0 compile or texture upload cleanly before touching layers.
      await gpuQueue;
      if (stageDisposed) return;
      let lastFrameAt = performance.now();
      let sliceSyncMs = 0;
      const yieldCompileFrame = async () => {
        const before = performance.now();
        await nextFrame();
        const now = performance.now();
        if (now - before > 26 && now - lastFrameAt > 26) {
          if (++slowFrameStreak >= 2) slowCpu = true;
        } else {
          slowFrameStreak = 0;
        }
        lastFrameAt = now;
        sliceSyncMs = 0;
      };
      const yieldIfNeeded = async (budget = 7) => {
        if (study) return;
        if (slowCpu || sliceSyncMs >= budget) {
          await yieldCompileFrame();
        }
      };

      // Stage 1: While land tiles (workers) and ranges.worker build off-thread, compile
      // already-final non-terrain, non-culled objects (Water, Mist, Homes, Crops, Smoke, Dams)
      // with zero main-thread contention against createMarkers / studyLand / gradeFarms.
      const workersReady = Promise.all([scene.userData.landDetailReady, scene.userData.rangesReady]);
      let workersDone = false;
      void workersReady.then(
        () => { workersDone = true; },
        () => { workersDone = true; },
      );
      if (!study && !workersDone) {
        await yieldCompileFrame();
        const earlyPending = new Set(compiledKeys);
        const earlyLight: (THREE.Mesh | THREE.Sprite | THREE.Line)[] = [];
        const earlyHeavy: (THREE.Mesh | THREE.Sprite | THREE.Line)[] = [];
        scene.traverse((obj) => {
          if (!isRenderable(obj) || isTerrainOrDeferred(obj)) return;
          const keys = materialKeysFor(obj);
          if (!keys.some((k) => !earlyPending.has(k))) return;
          for (const k of keys) earlyPending.add(k);
          if (isHeavyTarget(obj)) earlyHeavy.push(obj);
          else earlyLight.push(obj);
        });
        let earlyBatch = slowCpu ? 1 : 4;
        for (let i = 0; i < earlyLight.length && !workersDone && !stageDisposed; ) {
          await yieldIfNeeded(7);
          if (workersDone || stageDisposed) break;
          const count = Math.min(earlyBatch, earlyLight.length - i);
          const syncMs = await compileSubset(earlyLight.slice(i, i + count), prepareHdr);
          sliceSyncMs += syncMs;
          i += count;
          if (syncMs >= 10) {
            slowCpu = true;
            earlyBatch = 1;
          } else if (!slowCpu && earlyBatch < 6) {
            earlyBatch = 6;
          }
        }
        for (const obj of earlyHeavy) {
          if (workersDone || stageDisposed) break;
          await yieldIfNeeded(7);
          if (workersDone || stageDisposed) break;
          const syncMs = await compileSubset([obj], prepareHdr);
          sliceSyncMs += syncMs;
          if (syncMs >= 10) slowCpu = true;
        }
        // Also precompile Land SVT bake shader in Stage 1 while ranges.worker / land tiles finish.
        if (!workersDone && !stageDisposed && scene.userData.compileLandBake) {
          await yieldIfNeeded(7);
          if (!workersDone && !stageDisposed) {
            const t0 = performance.now();
            const bakeP = scene.userData.compileLandBake(renderer);
            const syncMs = performance.now() - t0;
            sliceSyncMs += syncMs;
            await bakeP;
            if (syncMs >= 10) slowCpu = true;
          }
        }
        // Also drain any decoded surface maps while workers still finish.
        while (!workersDone && !stageDisposed && readyEntries.length) {
          const entry = readyEntries.shift()!;
          if (entry.hasPendingFull()) {
            entry.applyFull();
            uploadedTextures.delete(entry.texture);
          }
          const tex = entry.texture;
          if (tex.image && !uploadedTextures.has(tex)) {
            const t0 = performance.now();
            uploadedTextures.add(tex);
            renderer.initTexture(tex);
            sliceSyncMs += performance.now() - t0;
            await yieldIfNeeded(5);
          }
        }
      }

      await workersReady;
      scene.userData.clearSites?.();
      await allocated?.scanAsync?.(study ? yieldTask : nextFrame);
      if (!allocated?.scanAsync) allocated?.scan();
      sliceSyncMs = 0;
      lastFrameAt = performance.now();
      if (slowCpu && !study) await yieldCompileFrame();
      // Decouple shader compilation from JPEG downloads: Three r187 compiles identical
      // WGSL & GPURenderPipelines using 1x1 default textures while JPEGs finish in parallel.
      performance.mark("watershed-compiling");
      const lights: THREE.Light[] = [];
      let shadowProbe: THREE.Object3D | undefined;
      if (!study) {
        const seenKeys = new Set(compiledKeys);
        const lightTargets: (THREE.Mesh | THREE.Sprite | THREE.Line)[] = [];
        const heavyTargets: (THREE.Mesh | THREE.Sprite | THREE.Line)[] = [];
        // Traverse ALL scene objects (including initially hidden dam stoplogs, hints, foam,
        // raised plinths, sandbag walls, and signs) so first interaction never stalls.
        scene.traverse((obj) => {
          if (obj instanceof THREE.Light) {
            if (obj.visible) lights.push(obj);
            return;
          }
          if (!isRenderable(obj)) return;
          const heavy = isHeavyTarget(obj);
          if (!heavy && obj.visible && obj.receiveShadow && (!shadowProbe || (shadowProbe.frustumCulled && !obj.frustumCulled))) {
            shadowProbe = obj;
          }
          const keys = materialKeysFor(obj);
          if (!keys.some((k) => !seenKeys.has(k))) return;
          for (const k of keys) seenKeys.add(k);
          if (heavy) heavyTargets.push(obj);
          else lightTargets.push(obj);
        });

        // Fast 1x CPUs batch 4-6 parallel pipelines (exploiting Dawn multi-threaded compile
        // and WebGL2 KHR_parallel_shader_compile); slow/throttled CPUs pace 1 per frame.
        let batchSize = slowCpu ? 1 : 4;
        for (let i = 0; i < lightTargets.length; ) {
          const count = Math.min(batchSize, lightTargets.length - i);
          const syncMs = await compileSubset(lightTargets.slice(i, i + count), prepareHdr);
          sliceSyncMs += syncMs;
          i += count;
          if (syncMs >= 10) {
            slowCpu = true;
            batchSize = 1;
          } else if (!slowCpu && batchSize < 6) {
            batchSize = 6;
          }
          if (i < lightTargets.length || heavyTargets.length) {
            await yieldIfNeeded(7);
          }
        }
        // Compile heavy terrain & water meshes individually without child RVT coupling,
        // measuring synchronous main-thread TSL build time to pace slow CPUs smoothly.
        for (let i = 0; i < heavyTargets.length; i++) {
          if (stageDisposed) return;
          const syncMs = await compileSubset([heavyTargets[i]], prepareHdr);
          if (stageDisposed) return;
          sliceSyncMs += syncMs;
          if (syncMs >= 10) slowCpu = true;
          if (i + 1 < heavyTargets.length || slowCpu) await yieldIfNeeded(7);
        }
      } else {
        await renderer.compileAsync(scene, camera);
      }
      if (stageDisposed) return;
      if (prepareHdr) compiledHdr = true;
      else compiledCanvas = true;
      await yieldIfNeeded(7);
      if (stageDisposed) return;
      if (!skyCompiled && scene.userData.compileSky) {
        const t0 = performance.now();
        const skyP = scene.userData.compileSky(renderer);
        sliceSyncMs += performance.now() - t0;
        await skyP;
        if (stageDisposed) return;
        skyCompiled = true;
        await yieldIfNeeded(7);
      }
      if (stageDisposed) return;
      performance.mark("watershed-shadows");
      compilingShadowSkip = true;
      try {
        await compileShadows(renderer, scene, sun, study ? undefined : nextFrame);
      } finally {
        compilingShadowSkip = false;
      }
      if (stageDisposed) return;
      await yieldIfNeeded(7);
      if (stageDisposed) return;
      if (scene.userData.compileTerrainBakes) {
        const t0 = performance.now();
        const bakeP = scene.userData.compileTerrainBakes(renderer);
        sliceSyncMs += performance.now() - t0;
        await bakeP;
        if (stageDisposed) return;
      }
      if (prepareHdr && !painterlyCompiled) {
        const activePainterly = await ensurePainterlyAsync();
        if (activePainterly && !stageDisposed) {
          await activePainterly.compileAsync(renderer, study ? undefined : nextFrame, () => stageDisposed, slowCpu);
          if (stageDisposed) return;
          painterlyCompiled = true;
        }
      }
      performance.mark("watershed-compiled");
      // Ensure every valley texture (256² LOD or already-decoded 1024² full-res) is uploaded
      // BEFORE Sky LUT, RVT/SVT bakes, and Visible Frame 0.
      await assetsReady;
      if (stageDisposed) return;
      sliceSyncMs = 0;
      lastFrameAt = performance.now();
      const allPendingOrApplied = assetTextures.every((e) => e.isFullApplied() || e.hasPendingFull());
      for (const entry of assetTextures) {
        if (stageDisposed) return;
        if (allPendingOrApplied && entry.hasPendingFull()) {
          // Every full-res map already decoded before Frame 0 (e.g. Wi-Fi / localhost / SW repeat):
          // swap all coherently before initTexture to avoid redundant 256² upload & RVT re-bake.
          entry.applyFull();
          uploadedTextures.delete(entry.texture);
        }
        if (!uploadedTextures.has(entry.texture) && entry.texture.image) {
          const t0 = performance.now();
          uploadedTextures.add(entry.texture);
          renderer.initTexture(entry.texture);
          sliceSyncMs += performance.now() - t0;
          await yieldIfNeeded(5);
        }
      }
      if (stageDisposed) return;
      allFullTexturesApplied = assetTextures.every((e) => e.isFullApplied());
      if (allFullTexturesApplied) performance.mark("watershed-textures-full");
      if (!study) await yieldIfNeeded(6);
      else await yieldTask();
      if (stageDisposed) return;
      // Align camera to the opening descent pose before warming Sky LUT, SVT pages,
      // and culling so Visible Frame 0 hits warm caches with zero teleport re-bakes.
      if (!study && !still.matches) poseReveal?.();
      const context = renderer.getContext() as GPUCanvasContext | WebGL2RenderingContext;
      performance.mark("watershed-submitting");
      // On WebGL2, pace first-draw program specialization across animation frames
      // so neither cached nor cold draws lock the compositor during preview descent.
      if ("fenceSync" in context) {
        try {
          await pacePipelines(renderer, scene, camera, context);
          performance.mark("watershed-paced");
        } catch (error) {
          console.warn("WebGL warm-up unavailable, drawing directly", error);
        }
        if (stageDisposed) return;
        if (!study) await nextFrame();
        if (stageDisposed) return;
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
        scene.userData.updateSky?.(renderer, camera, prepareHdr, !still.matches && !study);
        if (!study && slowCpu) await nextFrame();
        if (stageDisposed) return;
        // Warm up Ranges RVT and Land SVT FIRST so heavy terrain geometry buffers upload
        // cleanly before the shadow draw (time-budgeted on 1x, 1 step/rAF on slow/4x CPUs).
        delete scene.userData.svtWarmStep;
        if (allocated) {
          await allocated.warmBakes(camera, !!scene.userData.fullDetail, study ? yieldTask : nextFrame, slowCpu);
          if (stageDisposed) return;
        }
        const activePainterly = prepareHdr ? await ensurePainterlyAsync() : undefined;
        if (stageDisposed) return;
        // Split the 4096^2 cached shadow pass (Frame A) from the main indirect-buffer
        // warmup draw (Frame B) on slow CPUs AND Cinematic cold load, binding sceneTarget
        // in Cinematic so Frame A hits the already-compiled HDR pipeline with 0 stall!
        if (!study && (slowCpu || prepareHdr) && shadowProbe && lights.length) {
          camera.updateMatrixWorld();
          const prevCamMask = camera.layers.mask;
          const prevShadowMask = sun.shadow.camera.layers.mask;
          const prevProbeCulled = shadowProbe.frustumCulled;
          // Ensure shadow camera has a non-layer-0 bit (SHADOW_LAYER=2) so Three's ShadowNode
          // does not inherit COMPILE_LAYER from camera, without adding rain/birds layer 1.
          if ((sun.shadow.camera.layers.mask & 0xfffffffe) === 0) {
            sun.shadow.camera.layers.enable(2);
          }
          for (const l of lights) l.layers.enable(COMPILE_LAYER);
          shadowProbe.layers.enable(COMPILE_LAYER);
          shadowProbe.frustumCulled = false;
          camera.layers.set(COMPILE_LAYER);
          if (activePainterly) {
            renderer.getDrawingBufferSize(drawSizeVec);
            if (drawSizeVec.x >= 2 && drawSizeVec.y >= 2) {
              activePainterly.setSize(drawSizeVec.x, drawSizeVec.y, Math.max(1, renderer.getPixelRatio()));
            }
            renderer.setRenderTarget(activePainterly.sceneTarget);
          }
          try {
            renderer.render(scene, camera);
          } finally {
            if (activePainterly) renderer.setRenderTarget(null);
            camera.layers.mask = prevCamMask;
            shadowProbe.frustumCulled = prevProbeCulled;
            shadowProbe.layers.disable(COMPILE_LAYER);
            for (const l of lights) l.layers.disable(COMPILE_LAYER);
            sun.shadow.camera.layers.mask = prevShadowMask;
          }
          await nextFrame();
          if (stageDisposed) return;
        }
        // Hidden warmup draw creates indirect buffers with the cached 4096² shadow map already warm;
        // in Cinematic, warmRenderAsync dispatches 1x1 compute bind-group warmups (split across 2 frames on slowCpu).
        if (activePainterly) {
          await activePainterly.warmRenderAsync(
            renderer,
            scene,
            camera,
            !study && slowCpu ? nextFrame : undefined,
            () => stageDisposed,
          );
          if (stageDisposed) return;
        } else {
          renderer.render(scene, camera);
        }
        performance.mark("watershed-warm-render");
        if (!study && slowCpu) await nextFrame();
        if (stageDisposed) return;
        // Compile & warm GPU compute culling/LOD passes before Visible Frame 0.
        if (allocated) {
          await allocated.warmCompute(camera, !!scene.userData.fullDetail, study ? yieldTask : nextFrame, slowCpu);
          if (stageDisposed) return;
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
      longTaskObserver?.disconnect();
      longTaskObserver = undefined;
      outputDispose?.();
      outputDispose = undefined;
      performance.mark("watershed-live");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("watershed-live"));
      canvas.style.visibility = "";
      startup = "ready";
      if (pendingQuality && !stageDisposed) {
        const next = pendingQuality;
        pendingQuality = undefined;
        if (next !== activeRenderMode) setQuality(next, true);
      }
    }
  }
  let showers: ReturnType<typeof fallingRain> | undefined;
  let lingeringCloud = 0;
  let settledFrames = 0;
  let landedAt = 0;
  let allFullTexturesApplied = false;
  let lastRenderAt = 0;
  let fullUpgradePendingRefresh = false;
  let rvtRefreshStage = 0;
  return {
    renderer,
    scene,
    camera,
    controls,
    setQuality,
    fullTexturesApplied: () => allFullTexturesApplied,
    resolutionScale: () => (useAdaptive ? budget?.scale() ?? 1 : 1),
    frameHomes(points: THREE.Vector3[]) { roofs = points; },
    /** Eases the sky and the sun toward the weather. rain is 0 when dry and 1 in a storm. */
    setRain(rain: number, dt: number) {
      scene.userData.soak?.(dt);
      const cover = Math.sqrt(THREE.MathUtils.clamp(rain, 0, 1));
      storm.value += (cover - storm.value) * (1 - Math.exp(-dt * 1.8));
      if (!still.matches && dt < 1) advanceAtmosphere(dt);
      if (!showers && !still.matches) {
        if (study) {
          showers = fallingRain(scene, camera, renderer);
        } else if (document.documentElement.dataset.landed === "true") {
          // Stagger fallingRain 150 ms after landing so it never collides with HUD reveal or SVT streaming.
          if (!landedAt) landedAt = performance.now();
          if (performance.now() - landedAt >= 150) {
            showers = fallingRain(scene, camera, renderer);
          }
        }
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
      if (orbitEase > 0) {
        const k = 1 - Math.exp(-dt * 18);
        orbitEase = Math.max(0, orbitEase - dt / 0.18);
        shadowIntensity += (1 - shadowIntensity) * k;
        sunFactor += (1 - sunFactor) * k;
        const done = orbitEase <= 0.001;
        if (done) {
          shadowIntensity = 1;
          sunFactor = 1;
        }
        sun.shadow.intensity = shadowIntensity;
        sun.intensity = weatherLight * sunFactor;
      }
    },
    render() {
      scene.userData.firstWater?.();
      if (scene.userData.firstWater) return;
      scene.userData.clearSites?.();
      // During the arrival prepare() scans, in steps, once every plant is in place.
      if (startup === "ready" || (startup === "idle" && !fly)) allocated?.scan();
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
      // Stream full-res 1024² texture upgrades after Frame 0 (max 1/rAF when frametime is smooth),
      // then stagger paced Land SVT and Ranges RVT refreshes across separate frames (zero burst hitch).
      const nowRender = performance.now();
      const renderDt = lastRenderAt ? nowRender - lastRenderAt : 16.7;
      lastRenderAt = nowRender;
      if (rvtRefreshStage > 0) {
        if (rvtRefreshStage === 1) {
          scene.userData.invalidateRvt?.(undefined, true);
          rvtRefreshStage = 2;
        } else if (rvtRefreshStage === 2) {
          rvtRefreshStage = 3;
        } else {
          scene.userData.invalidateRangesRvt?.(true);
          rvtRefreshStage = 0;
        }
      } else if (!allFullTexturesApplied && (!fly || renderDt < 22)) {
        // Wait until all full-res ImageBitmaps have decoded before starting the 1/rAF swap
        // so Slow 4G never shows mixed 1024² cliff rock next to 256² soil mid-download.
        const readyToSwap = assetTextures.every((e) => e.isFullApplied() || e.hasPendingFull());
        let upgraded = false;
        if (readyToSwap) {
          for (const entry of assetTextures) {
            if (entry.hasPendingFull()) {
              if (entry.applyFull()) {
                uploadedTextures.add(entry.texture);
                renderer.initTexture(entry.texture);
                fullUpgradePendingRefresh = true;
                upgraded = true;
                break;
              }
            }
          }
        }
        if (!upgraded && assetTextures.every((e) => e.isFullApplied())) {
          allFullTexturesApplied = true;
          if (fullUpgradePendingRefresh) {
            fullUpgradePendingRefresh = false;
            rvtRefreshStage = 1;
            performance.mark("watershed-textures-full");
          }
        }
      }
      // The overlap is temporary. Wait 15 settled frames after landing before
      // sampling adaptive resolution so landing transition never triggers a downscale.
      if (ratioPending) updateRatio();
      if (!fly && useAdaptive) {
        if (++settledFrames > 15) budget?.sample(performance.now());
      }
      // Stagger heavy shadow re-renders (e.g. dam placement) away from terrain RVT/SVT bakes.
      scene.userData.deferBakes = sun.shadow.needsUpdate;
      allocated?.frame(camera, scene.userData.fullDetail, !!fly);
      // Enforce canonical live renderer state around draw so a suspended finalQuad precompile
      // during live Performance -> Cinematic promotion can never corrupt live frames.
      const prevTone = renderer.toneMapping;
      const prevSpace = renderer.outputColorSpace;
      const prevAutoClear = renderer.autoClear;
      const prevShadow = renderer.shadowMap.enabled;
      const prevTarget = renderer.getRenderTarget();
      const activePainterly = activeRenderMode === "cinematic" ? painterly : undefined;
      renderer.shadowMap.enabled = true;
      renderer.autoClear = true;
      renderer.toneMapping = palette ? THREE.NeutralToneMapping : THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      try {
        if (activePainterly) {
          activePainterly.render(renderer, scene, camera);
        } else {
          renderer.setRenderTarget(null);
          renderer.render(scene, camera);
        }
      } finally {
        renderer.shadowMap.enabled = prevShadow;
        renderer.autoClear = prevAutoClear;
        renderer.toneMapping = prevTone;
        renderer.outputColorSpace = prevSpace;
        renderer.setRenderTarget(prevTarget);
      }
      if (timed || shown) {
        void renderer.resolveTimestampsAsync("render");
        if (activePainterly) void renderer.resolveTimestampsAsync("compute");
      }
      return true;
    },
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;
