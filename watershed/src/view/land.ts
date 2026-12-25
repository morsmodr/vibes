import { bogs, boggy } from "./bogs.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { soilPalette } from "./materials.ts";
import { riverCell, surveyed } from "./framing.ts";
import { contacts } from "./contact.ts";
import { relief } from "./relief.ts";
import { bearing, pitch } from "./light.ts";
import { sweepRidgeLight, type RidgeLightData } from "./ridgeLight.ts";
import { surveyedLandAsync, createSurveySampler } from "./surveyedLand.ts";
import { landDetail, startLandTiles } from "./terrainDetail.ts";
import type { Survey } from "../reach/survey.ts";
import { detailed, occlusion } from "./studyMode.ts";
import { basin, study, key } from "./place.ts";
// The ground: a mesh of the heightfield, its colours, and the texture the water shader reads.

import { nearestWater, nearestWaterAsync } from "../houses.ts";
import { groves, grovesAsync, grovesFromCache } from "./groves.ts";
import { copyCanopyData } from "./reflection.ts";
import { attachOpaqueShadowProxy, talus, talusAsync, talusFromCache } from "./stone.ts";
import { ground, groundRvtBake } from "./ground.ts";
import { film } from "./quality.ts";
import { filmSheet } from "./scene.ts";
import { lightAir } from "./atmosphere.ts";
import { createRanges } from "./ranges.ts";
import { waterlines } from "./waterlines.ts";
import { homesteads, treadPaths } from "./yard.ts";
import type { Trodden } from "./footpaths.ts";
import { valleyMatch } from "./place.ts";
import { SHADOW_LAYER, type Allocation } from "./allocate.ts";
import type { InstancedBatchData, ScenePrepCache } from "../engine/scenePrepCache.ts";
import { makeRvtBakeMaterial } from "../engine/rvt.ts";
import { createPlayableSvtMaterial, createSparseVirtualTerrain, type SparseVirtualTerrain } from "../engine/svt.ts";
import { positionLocal, vec3, attribute, float, texture as sample, uv, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { valleyFocus } from "../drainage.ts";
import type { Rect } from "../terrain.ts";

import { gridGeometry, grade } from "./grid.ts";
export { gridGeometry };

function gridTexture(n: number, data: Float32Array) {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

const soil = soilPalette(basin, false);
const { smoothstep } = THREE.MathUtils;

// The worker streams a single grid for the lifetime of the stage. Keep its
// CPU view for camera placement and drying soil, without GPU readback.
export let waterDepth: Float32Array | undefined;
let depthTexture: THREE.DataTexture | undefined;
export function floatTexture(n: number, data: Float32Array) {
  waterDepth = data;
  depthTexture = gridTexture(n, data);
  return depthTexture;
}

// Sweep two sun elevations down the grid. The separation grows behind
// a distant ridge and collapses at contact. Leave the regular shadow
// map in charge of small casters and the ground immediately under them.
function ridgeLight(n: number, cell: number, heights: Float32Array, geometry: THREE.BufferGeometry, preloaded?: RidgeLightData) {
  // WebGPU requires a four-byte stride. Padding here lets a field edit
  // upload just its changed rows without Three repacking every vertex.
  const stride = 4;
  const light = preloaded && preloaded.light.length === n * n * stride ? preloaded.light : new Uint8Array(n * n * stride);
  const ramp = new THREE.BufferAttribute(light, stride, true);
  geometry.setAttribute("penumbra", ramp);
  const lo = preloaded && preloaded.lo.length === n * n ? preloaded.lo : new Float32Array(n * n);
  const hi = preloaded && preloaded.hi.length === n * n ? preloaded.hi : new Float32Array(n * n);
  return (rect: Rect) => {
    const endRow = sweepRidgeLight(n, cell, heights, bearing, pitch, light, lo, hi, rect);
    ramp.addUpdateRange(stride * n * rect.y0, stride * n * (endRow - rect.y0));
    ramp.needsUpdate = true;
  };
}

/** Adds the ground to the scene. heights is shared, not copied: edit it, then call patch. */
export function createLand(scene: THREE.Scene, n: number, cell: number, heights: Float32Array, survey?: Survey, outerBed?: Float32Array, original?: Float32Array, outlets?: Outlet[]) {
  const initial = study ? valleyFocus(heights, n) : undefined;
  const half = (n - 1) / 2;
  const index = (p: number) => THREE.MathUtils.clamp(Math.round(p / cell + half), 0, n - 1);
  // Snap the catchment focus to flowing water on the first depth upload.
  const aim = (x: number, y: number) => scene.userData.frameValley?.((x - half) * cell, (y - half) * cell,
    (wx: number, wz: number) => heights[index(wz) * n + index(wx)]);
  if (initial) aim(initial.x, initial.y);
  let slopeMesh: { patch(rect: Rect, preserve?: boolean): void } | undefined;
  let stones: ReturnType<typeof talus> | undefined;
  let floodplain: ReturnType<typeof nearestWater> | undefined;
  let trees: ReturnType<typeof groves> | undefined;
  // The ground and its perimeter don't depend on water. Start them on
  // receipt of the carved grid, even if the 600 warm-up steps are pending.
  const all = { x0: 0, y0: 0, w: n, h: n };
  const syncBuild = study || !scene.userData.quality?.gameplay;
  let prepared = false, preparing = false, finishing = false, changed = false;
  let tilesPromise: ReturnType<typeof startLandTiles> | undefined;
  function launchLandTiles() {
    if (tilesPromise || !allocation || !survey) return;
    const early = scene.userData.earlyLandTilesP as ReturnType<typeof startLandTiles> | undefined;
    if (early) {
      delete scene.userData.earlyLandTilesP;
      delete scene.userData.preloadedTiles;
      scene.userData.tilesSnapshotReady = Promise.resolve();
      tilesPromise = early;
      return;
    }
    let resolveSnapshot!: () => void;
    scene.userData.tilesSnapshotReady = new Promise<void>((resolve) => {
      resolveSnapshot = resolve;
    });
    const preloaded = scene.userData.preloadedTiles;
    delete scene.userData.preloadedTiles;
    tilesPromise = startLandTiles(survey, n, syncBuild ? undefined : key, resolveSnapshot, preloaded);
  }
  function* dry() {
    // Launch ranges.worker on the first dry() frame (separate from synchronous createLand)
    // so outer mountains build in parallel with dry() without stacking onto terrain arrival.
    if (!syncBuild) {
      scene.userData.rangesReady = ranges.startWorker(!scene.userData.surveyFromCache, true).then(plantBeyondAsync);
      yield;
    }
    // Kick off land tile LOD simplification + SVT tile partitioning immediately on terrain arrival,
    // running in parallel with dry(), ranges.worker, groves, talus, habitat, and populate.
    launchLandTiles();
    yield;
    ensureLandSvt();
    yield;
    for (let y = 0; y < n; y += 12) {
      update({ x0: 0, y0: y, w: n, h: Math.min(12, n - y) });
      yield;
    }
    if (syncBuild) {
      if (!hasPreloadedPenumbra) {
        refreshLight(all);
        yield;
      }
      if (surveySampler) yield* surveySampler.build();
      scene.userData.surveyReady = true;
      if (scene.userData.buildRangesSync) yield* ranges.build(scene.userData.buildRangesSync);
      else scene.userData.rangesReady = ranges.startWorker(true).then(plantBeyondAsync);
    } else {
      if (!hasPreloadedPenumbra) {
        refreshLight(all);
        yield;
      }
      if (surveySampler) yield* surveySampler.build();
      scene.userData.surveyReady = true;
    }
    prepared = true;
    if (changed) refreshGround();
    performance.mark("watershed-mesh");
  }
  function refreshGround() {
    surveyed.delete(heights);
    changed = true;
    if (!prepared) return;
    update(all);
    refreshLight(all);
    ranges.patch();
    landSvt?.refreshBounds(n, cell, heights, normal);
    landSvt?.invalidate();
    texture.needsUpdate = true;
  }
  function packBatch(inst: THREE.InstancedMesh, ids: number[]): InstancedBatchData {
    const count = inst.count;
    return {
      matrices: (inst.instanceMatrix.array as Float32Array).slice(0, count * 16),
      colors: inst.instanceColor ? (inst.instanceColor.array as Float32Array).slice(0, count * 3) : new Float32Array(count * 3),
      ids: Int32Array.from(ids.slice(0, count)),
    };
  }
  // Whichever comes last, the outer land or the valley's own stands.
  // Gate plantBeyondAsync() on finishAtBeyond so ranges.worker resolving mid-finish() can never
  // run concurrently with finish() / footprints.updateAsync() or leave finish() skipping beyond.
  let beyond = false;
  let finishAtBeyond = false;
  let beyondPromise: Promise<void> | undefined;
  function* plantBeyondGen() {
    if (beyond || !trees || !ranges.plants) return;
    beyond = true;
    const stands = yield* trees.beyond(ranges.plants, !!allocation);
    if (stands.length) scene.add(...stands);
  }
  function plantBeyondAsync(): Promise<void> {
    if (!finishAtBeyond || beyond || !trees || !ranges.plants) return beyondPromise ?? Promise.resolve();
    if (beyondPromise) return beyondPromise;
    const gen = plantBeyondGen();
    beyondPromise = new Promise<void>((resolve) => {
      const step = () => {
        const until = performance.now() + 4.5;
        for (;;) {
          const next = gen.next();
          if (next.done) return resolve();
          if (performance.now() >= until) break;
        }
        if (typeof document !== "undefined" && document.hidden) setTimeout(step, 0);
        else requestAnimationFrame(step);
      };
      step();
    });
    return beyondPromise;
  }
  function* finish(waterDepth: Float32Array) {
    launchLandTiles();
    yield;
    ensureLandSvt();
    yield;
    const preloadedPrep = !syncBuild ? (scene.userData.preloadedScenePrep as ScenePrepCache | null | undefined) : undefined;
    if (preloadedPrep) {
      stones = talusFromCache(n, preloadedPrep.talus);
      floodplain = { distance: preloadedPrep.floodplainDist, surface: preloadedPrep.floodplainSurf };
      yield;
      const stand = yield* grovesFromCache(n, {
        trees: preloadedPrep.trees,
        scrub: preloadedPrep.scrub,
        canopy: preloadedPrep.canopy,
      });
      trees = stand;
    } else {
      stones = yield* talusAsync(n, cell, heights, waterDepth);
      yield;
      // The mature vegetation follows the initial river, even after a diversion.
      floodplain = yield* nearestWaterAsync(n, heights, waterDepth, basin ? 18 : 21);
      const { distance, surface } = floodplain;
      yield;
      const stand = yield* grovesAsync(n, cell, heights, waterDepth, distance, surface);
      trees = stand;
      if (!syncBuild) {
        scene.userData.scenePrepDraft = {
          talus: packBatch(stones.mesh, stones.ids),
          floodplainDist: floodplain.distance.slice(),
          floodplainSurf: floodplain.surface.slice(),
          trees: packBatch(stand.mesh, stand.treeIds),
          scrub: packBatch(stand.brush, stand.scrubIds),
          canopy: copyCanopyData(),
        } satisfies ScenePrepCache;
      }
    }
    const stand = trees!;
    // Nothing thins the woods here, so every fir takes the light shape.
    if (!allocation && !basin && !study && !scene.userData.quality?.originalInstances && stand.mesh.userData.lodGeometry)
      stand.mesh.geometry = stand.mesh.userData.lodGeometry as THREE.BufferGeometry;
    yield;
    for (let i = 0; i < heights.length; i++) {
      if (i && i % 16384 === 0) yield;
      c.fromBufferAttribute(col, i);
      riparian(i, c);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    ranges.patch();
    yield;
    const rock = survey ? yield* surveyedLandAsync(geometry, survey, n) : yield* relief(geometry, n, waterDepth, cell, key, basin, detailed);
    slopeMesh = rock;
    mesh.geometry = rock.geometry;
    if (webglShadow) webglShadow.geometry = rock.geometry;
    if (bakeMesh) bakeMesh.geometry = rock.geometry;
    yield;
    if (survey) {
      scene.userData.landDetailReady = landDetail(
        scene,
        mesh,
        n,
        landRvtMat,
        tilesPromise,
        (svtIndex) => {
          if (landSvt && bakeMesh) landSvt.setPrebuiltTileIndex(bakeMesh.geometry, svtIndex);
        },
      );
    }
    lightAir(scene, stones.mesh.material as THREE.NodeMaterial);
    lightAir(scene, trees.mesh.material as THREE.NodeMaterial);
    scene.add(stones.mesh, trees.mesh, trees.brush);
    if (!syncBuild && !allocation) attachOpaqueShadowProxy(scene, stones.mesh);
    finishAtBeyond = true;
    yield* plantBeyondGen();
    const debris = stones.mesh;
    scene.userData.footprintsApi = footprints;
    scene.userData.footprintsMeshes = { trees: stand.mesh, brush: stand.brush, debris };
    if (!preloadedPrep?.footprints || (!detailed && !occlusion)) {
      yield* footprints.updateAsync(stand.mesh, stand.brush, debris);
      yield;
    }
    landSvt?.refreshBounds(n, cell, heights, normal);
    landSvt?.invalidate();
    // Homes and fields enter as groups after the first depth upload.
    // Clear their immediate surroundings once, after placement (heights do not change here,
    // so skip redundant synchronous refreshPatch calls that stall slow CPUs for >100 ms).
    let seen = 0;
    function* clearSitesGen() {
      if (seen === scene.children.length) return;
      let cleared = false;
      const beforeTrees = stand.mesh.count;
      while (seen < scene.children.length) {
        const site = scene.children[seen++];
        if (!(site instanceof THREE.Group)) continue;
        cleared = true;
        const rect = { x0: index(site.position.x) - 5, y0: index(site.position.z) - 5, w: 10, h: 10 };
        stand.patch(rect, true);
      }
      if (!cleared) return;
      if (stand.mesh.count !== beforeTrees) {
        yield;
        yield* stand.reindexAsync();
      }
      scene.userData.invalidateShadows?.();
      if (!scene.userData.deferFootprintsUpdate) {
        yield;
        yield* footprints.updateAsync(stand.mesh, stand.brush, debris);
      }
      landSvt?.invalidate();
    }
    scene.userData.clearSitesAsync = clearSitesGen;
    scene.userData.clearSites = () => {
      const gen = clearSitesGen();
      while (!gen.next().done) {}
    };
    const focus = initial ?? surveyed.get(heights) ?? (original ? surveyed.get(original) : undefined) ?? valleyFocus(heights, n);
    const target = riverCell(n, focus.x, waterDepth);
    if (target >= 0) aim(target % n, Math.floor(target / n));
    else aim(focus.x, focus.y);
    delete scene.userData.firstWater;
    scene.userData.onRelief?.();
  }
  function run(work: Generator) {
    let lastStart = 0;
    function advance() {
      const now = performance.now();
      const dt = lastStart ? now - lastStart : 16.7;
      lastStart = now;
      // Self-adaptive slice budget: stay tight on slow / 4x-throttled CPUs (6 ms)
      // while using 8 ms on fast 60 fps devices so cold load stays both fast and jank-free.
      const budget = dt > 26 ? 6 : 8;
      const until = now + budget;
      while (!work.next().done) {
        if (!study && performance.now() >= until) {
          if (typeof document !== "undefined" && document.hidden) setTimeout(advance, 0);
          else requestAnimationFrame(advance);
          return;
        }
      }
      preparing = false;
    }
    preparing = true;
    advance();
  }
  const prepareGround = () => {
    if (preparing || prepared) return;
    if (study) {
      run(dry());
    } else {
      preparing = true;
      if (typeof document !== "undefined" && document.hidden) setTimeout(() => run(dry()), 0);
      else requestAnimationFrame(() => run(dry()));
    }
  };
  scene.userData.firstWater = () => {
    if (scene.userData.deferGround || preparing || finishing || !waterDepth) return;
    if (!prepared) prepareGround();
    if (!prepared) return;
    finishing = true;
    run(finish(waterDepth));
  };
  const geometry = gridGeometry(n, cell);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(n * n * 3);
  const col = new THREE.BufferAttribute(colors, 3);
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  geometry.setAttribute("color", col);
  const grass = new THREE.Color(basin ? "#c5a17f" : "#c6ae61"), moss = new THREE.Color(basin ? "#826128" : "#11644a");
  const c = new THREE.Color(), v = new THREE.Vector3();
  const sedge = new THREE.Color(basin ? "#465f44" : "#29704b");
  function riparian(i: number, color: THREE.Color) {
    if (!floodplain) return;
    const { distance, surface } = floodplain;
    const reach = 1 - smoothstep(distance[i], 1, 11);
    const damp = 1 - smoothstep(heights[i] - surface[i], 0.5, 3.2);
    color.lerp(sedge, reach * damp * (basin ? 0.82 : 0.69));
  }
  let soakedVersion = -1;
  function update(rect: Rect) {
    const x0 = Math.max(0, rect.x0 - 3), x1 = Math.min(n, rect.x0 + rect.w + 3);
    const y0 = Math.max(0, rect.y0 - 3), y1 = Math.min(n, rect.y0 + rect.h + 3);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * n + x, h = heights[i];
        // Keep bank details at low elevations. Blend the high ridges
        // toward their broader grade to soften isolated bright facets.
        const { dx, dz, hollow } = grade(heights, n, cell, x, y);
        soil(c, h, Math.sqrt(dx * dx + dz * dz), hollow);
        const exposure = THREE.MathUtils.clamp(-hollow + dx * 0.33, -1, 1);
        c.lerp(exposure > 0 ? grass : moss, Math.abs(exposure) * (1 - smoothstep(h, 13, 25)) * 0.6);
        riparian(i, c);
        v.set(dx, 1, dz).normalize();
        col.setXYZ(i, c.r, c.g, c.b);
        pos.setY(i, h);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
    }
    for (const attribute of [pos, normal, col]) {
      attribute.addUpdateRange(y0 * n * 3, (y1 - y0) * n * 3);
      attribute.needsUpdate = true;
    }
  }
  // During planning only the bank line can change. Rebuild its one-cell
  // halo from all adjacent wet sources, including ones outside the stroke.
  function bankLine(x0: number, y0: number, x1: number, y1: number) {
    if (!waterDepth) return;
    if (!basin && x1 - x0 >= n && y1 - y0 >= n) bogs(n, waterDepth, bog);
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = y * n + x;
        moisture[2 * i + 1] = Math.min(boggy(bog[i], waterDepth[i]) ? 28 : 255, waterDepth[i] * 1900);
      }
    for (let y = Math.max(1, y0 - 1); y < Math.min(n - 1, y1 + 1); y++)
      for (let x = Math.max(1, x0 - 1); x < Math.min(n - 1, x1 + 1); x++) {
        const i = y * n + x;
        if (waterDepth[i] < 0.075 || boggy(bog[i], waterDepth[i])) continue;
        const top = heights[i] + waterDepth[i] + 0.48;
        for (const offset of neighbors) {
          const j = i + offset, index = 2 * j + 1;
          moisture[index] = Math.max(moisture[index], Math.min(255, (top - heights[j]) * 430));
        }
      }
    wet.needsUpdate = true;
  }
  // sample the same CPU depth as the surface, but interpolate the soil response
  const moisture = new Uint8Array(2 * n * n);
  const bog = new Uint8Array(n * n);
  const surveySampler = survey ? createSurveySampler(survey, n, moisture) : undefined;
  const sampleHeight = surveySampler?.sample;
  const wet = new THREE.DataTexture(moisture, n, n, THREE.RGFormat);
  wet.minFilter = wet.magFilter = THREE.LinearFilter;
  wet.needsUpdate = true;
  const soilUV = vec2(uv().x, float(1).sub(uv().y)).mul((n - 1) / n).add(0.5 / n);
  const wetness = sample(wet, soilUV);
  // The bed and banks as the calm river leaves them. A flood wets the meadow; it
  // does not turn it to shingle while it passes. Tiles shaded live used to follow
  // the flood, and met pages baked before or after it along straight edges.
  // It reaches as far as the river's own sheet, so a bend crosses the border whole.
  const sheet = filmSheet, reach: number = sheet?.image.width ?? n, inset = (reach - n) / 2;
  const lines = waterlines(reach);
  const footprints = contacts(n, cell);
  const contact = sample(footprints.map, soilUV).r;
  // A film opens in the middle of its storm, so it has no calm river to read.
  const settled = lines.at(soilUV.sub(0.5).mul(n));
  const riverbed = film ? undefined : settled.r, banks = film ? wetness.g : settled.g;
  const washed = outerBed && !film && scene.userData.allocation ? settled.ba : undefined;
  lines.changed = () => landSvt?.invalidate(undefined, true);
  const material = ground(wetness.r, banks, undefined, contact, filmSheet, false, riverbed, undefined, washed);
  if (survey) {
    // Fade only sub-cell displacement as the wet margin moves. Lattice
    // vertices have zero residual and stay on the hydraulic bed.
    const offset = attribute("relief", "float").mul(wetness.g.mul(8).min(1));
    material.positionNode = vec3(positionLocal.x, positionLocal.y.sub(offset), positionLocal.z);
  }
  const preloadedPenumbra = scene.userData.preloadedPenumbra as RidgeLightData | undefined;
  delete scene.userData.preloadedPenumbra;
  const hasPreloadedPenumbra = !!(preloadedPenumbra && preloadedPenumbra.light.length === n * n * 4);
  const refreshLight = ridgeLight(n, cell, heights, geometry, preloadedPenumbra);
  const penumbra = attribute("penumbra", "vec4");
  // Three passes the filtered shadow here even though its type declares a zero-argument callback.
  Object.assign(material, {
    receivedShadowNode: (shadow: THREE.Node<"float">) => shadow.mul(penumbra.x.oneMinus()).add(penumbra.y),
  });
  const allocation = scene.userData.allocation as Allocation | undefined;
  // Capture filmSheet synchronously before filmLand.ts's endLand() clears it.
  const activeSheet = filmSheet;
  let landSvt: SparseVirtualTerrain | undefined;
  let landRvtMat: ReturnType<typeof createPlayableSvtMaterial> | undefined;
  let bakeMesh: THREE.Mesh | undefined;
  let landBakeMat: THREE.NodeMaterial | undefined;
  let landFiller: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial } | undefined;
  let landSvtInit = false;
  function ensureLandSvt() {
    if (landSvtInit || !allocation || !survey) return;
    landSvtInit = true;
    landSvt = createSparseVirtualTerrain(((n - 1) * cell) * 0.5);
    landRvtMat = createPlayableSvtMaterial(landSvt, wetness.r);
    lightAir(scene, landRvtMat);
    const bakeMat = makeRvtBakeMaterial(() => groundRvtBake(float(0), banks, undefined, contact, activeSheet, riverbed, undefined, washed));
    if (material.positionNode) {
      bakeMat.positionNode = material.positionNode;
    }
    bakeMesh = new THREE.Mesh(mesh.geometry, material);
    landBakeMat = bakeMat;
    landFiller = { mesh: bakeMesh, bakeMat };
    scene.userData.invalidateRvt = (worldRect?: { minX: number; maxX: number; minZ: number; maxZ: number }, paced?: boolean) =>
      landSvt?.invalidate(worldRect, paced);
    allocation.onBake((renderer, camera, _full, stepOnly) => {
      if (!landSvt || !bakeMesh) return false;
      // SVT bakes into offscreen atlases via bakeMesh without mutating culled buffers.
      if (stepOnly) {
        // Warmup paces Tier-0 fallback, per-tile index build, and 1 single Tier-1 page
        // across separate rAFs so every frame stays under 16.7 ms even on Basin's 896k survey.
        const step = (scene.userData.svtWarmStep as number | undefined) ?? 0;
        if (step === 0) {
          scene.userData.svtWarmStep = 1;
          landSvt.bakePending(renderer, camera, bakeMesh, bakeMat, { skipTier1: true });
          return true;
        }
        if (step === 1) {
          scene.userData.svtWarmStep = 2;
          if (!landSvt.hasTileIndex(bakeMesh.geometry)) {
            landSvt.prepareTileIndex(bakeMesh.geometry);
            return true;
          }
          // Per-tile index was prebuilt in terrainDetail.worker; bake 1 Tier-1 page now.
          landSvt.bakePending(renderer, camera, bakeMesh, bakeMat, { maxPages: 1 });
          return false;
        }
        landSvt.bakePending(renderer, camera, bakeMesh, bakeMat, { maxPages: 1 });
        return false;
      }
      if (!stepOnly && scene.userData.deferBakes) return false;
      const maxPages = scene.userData.svtMaxPages as number | undefined;
      const skipTier1 = !!scene.userData.svtSkipTier1;
      landSvt.bakePending(renderer, camera, bakeMesh, bakeMat, {
        skipTier1,
        ...(maxPages !== undefined ? { maxPages } : {}),
      });
      return false;
    });
    allocation.onDispose(() => {
      landSvt?.dispose();
      bakeMat.dispose();
    });
  }
  const mesh = new THREE.Mesh(geometry, material);
  // On WebGL2 gameplay, keep the visible Land mesh off castShadow and attach a 0-tap
  // SHADOW_LAYER child so Three r187 never compiles/executes the 44-tap PBR ground shader
  // inside the directional shadow map.
  let webglShadow: THREE.Mesh | undefined;
  if (!allocation && !syncBuild) {
    const shadowMat = new THREE.MeshBasicNodeMaterial();
    if (material.positionNode) shadowMat.positionNode = material.positionNode;
    webglShadow = new THREE.Mesh(geometry, shadowMat);
    webglShadow.name = "Land shadow";
    webglShadow.castShadow = true;
    webglShadow.layers.set(SHADOW_LAYER);
    mesh.add(webglShadow);
  }
  const neighbors = [-n, n, -1, 1, -n - 1, -n + 1, n - 1, n + 1];
  // Soil dries over seconds. Let the river animate at full rate and
  // refresh its damp fringe at most 24 times per second.
  let elapsed = 0;
  let drying = false;
  const saturation = new Float32Array(n * n);
  // People keep to the same lines between their doors, their fields and the river.
  // Work those out once, when the calm river, the woods and the homes are all there.
  let trodden = film || study;
  function tread() {
    const level = valleyMatch?.level;
    if (!level || !trees || !stones || !waterDepth || !footprints.laid() || homesteads.length < level.homes.length) return;
    trodden = true;
    let worker: Worker;
    try {
      worker = new Worker(new URL("./footpaths.worker.ts", import.meta.url), { type: "module" });
    } catch { return; }
    worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
      worker.terminate();
      treadPaths(data);
      landSvt?.invalidate(undefined, true);
    };
    worker.onerror = () => worker.terminate();
    worker.postMessage({
      n, heights, depth: waterDepth, cover: footprints.copyData(), fields: level.farms.map(({ x, y }) => ({ x, y })),
      homes: homesteads.map(({ home }) => home), doors: homesteads.map(({ door }) => door),
    } satisfies Trodden);
  }
  scene.userData.soak = (dt: number) => {
    if (!trodden) tread();
    // The worker pauses during planning. A stroke away from the river
    // needs neither a full-grid soil pass nor another texture upload.
    if (!waterDepth || !depthTexture || (!drying && depthTexture.version === soakedVersion)) return;
    elapsed += dt;
    if (elapsed < 1 / 24 && soakedVersion !== -1) return;
    const firstSoak = soakedVersion === -1;
    soakedVersion = depthTexture.version;
    drying = false;
    // Keep the decay in floats. Rounding a byte every frame makes the
    // drying time depend on frame rate and can leave a permanent stain.
    const retention = Math.exp(-elapsed / 4);
    elapsed = 0;
    for (let i = 0; i < saturation.length; i++) {
      const target = Math.min(1, waterDepth[i] * 4);
      saturation[i] = Math.max(saturation[i] * retention, target);
      if (saturation[i] - target > 1 / 255) drying = true;
      moisture[2 * i] = saturation[i] * 255;
    }
    bankLine(0, 0, n, n);
    // Only invalidate once after initial river warmup so permanent channel gravel
    // bars bake into the RVT; live flood wetness darkening runs per-pixel at zero bake cost.
    if (firstSoak) {
      // The bank fell from full to nothing inside one cell, so a pool ending
      // on the grid had a square beach. Spread it for the shingle to break up.
      const kept = new Uint8Array(2 * reach * reach), bank = new Float32Array(reach * reach);
      const water = (sheet?.image.data ?? waterDepth) as Float32Array;
      const inside = (x: number, y: number) => x >= inset && y >= inset && x < n + inset && y < n + inset;
      for (let y = 0; y < reach; y++)
        for (let x = 0; x < reach; x++) {
          const i = y * reach + x;
          if (inside(x, y)) { bank[i] = moisture[2 * ((y - inset) * n + x - inset) + 1]; continue; }
          // Past the border a film of water lies all over the solver's floor.
          const deep = smoothstep(water[i], 0.1, 0.35);
          bank[i] = Math.max(bank[i], 255 * deep);
          if (!outerBed || !deep) continue;
          for (let v = Math.max(0, y - 1); v <= Math.min(reach - 1, y + 1); v++)
            for (let u = Math.max(0, x - 1); u <= Math.min(reach - 1, x + 1); u++) {
              const j = v * reach + u;
              if (!inside(u, v)) bank[j] = Math.max(bank[j], deep * Math.min(255, (outerBed[i] + water[i] + 0.48 - outerBed[j]) * 430));
            }
        }
      const held = (i: number) => Math.max(0, Math.min(reach - 1, i));
      for (let y = 0; y < reach; y++)
        for (let x = 0; x < reach; x++) {
          let sum = 0;
          for (let v = -1; v <= 1; v++)
            for (let u = -1; u <= 1; u++)
              sum += bank[held(y + v) * reach + held(x + u)] * (2 - Math.abs(u)) * (2 - Math.abs(v));
          const i = y * reach + x;
          kept[2 * i] = 255 * (inside(x, y) ? smoothstep(water[i], 0.014, 0.19) : smoothstep(water[i], 0.1, 0.35));
          kept[2 * i + 1] = sum / 16;
        }
      lines.settle(kept);
      landSvt?.refreshBounds(n, cell, heights, normal);
      landSvt?.invalidate();
      ranges.invalidateRvt();
    }
  };
  mesh.receiveShadow = true;
  mesh.castShadow = !webglShadow;
  const landRange = scene.userData.landRange as readonly [number, number] | undefined;
  delete scene.userData.landRange;
  const ranges = createRanges(n, cell, heights, colors, normal, wet, outerBed, original, outlets, undefined, allocation, () => landFiller, landRange, film ? undefined : lines);
  scene.userData.invalidateRangesRvt = ranges.invalidateRvt;
  scene.userData.persistRanges = ranges.persist;
  scene.userData.disposeRanges = ranges.dispose;
  let landBakeCompiled = false;
  scene.userData.compileLandBake = async (renderer: THREE.WebGPURenderer) => {
    ensureLandSvt();
    if (!landBakeCompiled && landSvt && bakeMesh && landBakeMat) {
      landBakeCompiled = true;
      await landSvt.compileBake(renderer, bakeMesh, landBakeMat);
    }
  };
  scene.userData.compileTerrainBakes = async (renderer: THREE.WebGPURenderer) => {
    ensureLandSvt();
    await ranges.compileBake(renderer, !landBakeCompiled);
    if (landFiller) landBakeCompiled = true;
    // ranges.compileBake already compiles landFiller (landBakeMat) against an identical
    // 2x RGBA8 depth-free MRT render target; only invoke landSvt.compileBake when absent.
    if (!landBakeCompiled && landSvt && bakeMesh && landBakeMat) {
      landBakeCompiled = true;
      await landSvt.compileBake(renderer, bakeMesh, landBakeMat);
    }
  };
  const texture = gridTexture(n, heights); // shares the array, so edits reach the water shader
  scene.add(mesh, ranges.mesh);

  function refreshPatch(rect: Rect, preserve = false, deferGlobal = false) {
    update(rect);
    bankLine(Math.max(0, rect.x0 - 1), Math.max(0, rect.y0 - 1),
      Math.min(n, rect.x0 + rect.w + 1), Math.min(n, rect.y0 + rect.h + 1));
    refreshLight(rect);
    slopeMesh?.patch(rect, preserve);
    if (!deferGlobal) landSvt?.refreshBounds(n, cell, heights, normal);
    landSvt?.invalidate({
      minX: (rect.x0 - 6 - half) * cell,
      maxX: (rect.x0 + rect.w + 6 - half) * cell,
      minZ: (rect.y0 - 6 - half) * cell,
      maxZ: (rect.y0 + rect.h + 6 - half) * cell,
    });
  }

  return {
    prepareGround, refreshGround, sampleHeight,
    /** Ground heights as a texture, for shaders. */
    texture,
    /** Shows the cells of rect after their heights changed. Set deferGlobal=true inside a multi-farm batch. */
    patch(rect: Rect, deferGlobal = false) {
      refreshPatch(rect, false, deferGlobal);
      stones?.patch(rect);
      trees?.patch(rect);
      if (trees && stones) footprints.patch(rect, trees.mesh, trees.brush, stones.mesh);
      if (!deferGlobal) {
        scene.userData.invalidateShadows?.();
        texture.needsUpdate = true;
      }
      if (rect.x0 <= 3 || rect.y0 <= 3 || rect.x0 + rect.w >= n - 3 || rect.y0 + rect.h >= n - 3) {
        ranges.patch();
      }
    },
    /** Fast startup farm clearing: heights were already graded in sim.worker, so skip redundant
     *  grid/bankLine/refreshLight (and 300k-vertex shadowEnd sweeps), flattening only the farm rect. */
    clearFarm(rect: Rect, deferGlobal = false) {
      (geometry.attributes.penumbra as THREE.BufferAttribute).clearUpdateRanges();
      slopeMesh?.patch(rect, false);
      if (!deferGlobal) landSvt?.refreshBounds(n, cell, heights, normal);
      landSvt?.invalidate({
        minX: (rect.x0 - 6 - half) * cell,
        maxX: (rect.x0 + rect.w + 6 - half) * cell,
        minZ: (rect.y0 - 6 - half) * cell,
        maxZ: (rect.y0 + rect.h + 6 - half) * cell,
      });
      stones?.patch(rect);
      trees?.patch(rect);
      if (trees && stones) footprints.patch(rect, trees.mesh, trees.brush, stones.mesh);
      if (!deferGlobal) scene.userData.invalidateShadows?.();
    },
  };
}

export type Land = ReturnType<typeof createLand>;
