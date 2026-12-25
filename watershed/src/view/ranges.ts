import { rimByBed } from "./approach.ts";
import { filmSheet, surfaces } from "./scene.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { balance, bearing, pitch, warmth } from "./light.ts";
import { basin, key } from "./place.ts";
import { attribute, float, positionWorld, smoothstep, texture, uniform, vec3 } from "three/tsl";
import { ground, groundRvtBake, sampleSubmerged, soaked } from "./ground.ts";
import { grit } from "./strata.ts";
import { riversOf, surveyed, surveyMouths } from "./threads.ts";
import type { Allocation } from "./allocate.ts";
import { CompactedMeshIndex, FastFrustum, type CompactedBucketData } from "../engine/cull.ts";
import { RANGES_BUCKETS, RANGES_STEEP } from "../engine/buckets.ts";
import { createRangesRvtMaterial, createTerrainRvtCache, makeRvtBakeMaterial, type TerrainRvtCache } from "../engine/rvt.ts";
import { recordCacheTouch } from "../engine/valleyCache.ts";
import { carveSize } from "./carveSize.ts";
import { layRings, surfaceAt } from "./ranges.rings.ts";
import type { Waterlines } from "./waterlines.ts";
import type { RangesBuildInput, RangesBuildOutput, RangesPalette } from "./ranges.build.ts";
import type { RangesWorkerResult } from "./ranges.worker.ts";
import * as THREE from "three/webgpu";

// Square rings share the exact vertex spacing of the outermost playable row.
// Each successive ring takes a longer step. Only the inner seam needs updates.
export function createRanges(
  n: number,
  cell: number,
  heights: Float32Array,
  inner: Float32Array,
  normals: THREE.BufferAttribute,
  soil: THREE.DataTexture,
  outerBed?: Float32Array,
  original?: Float32Array,
  outlets?: Outlet[],
  sheet?: THREE.DataTexture,
  allocation?: Allocation,
  landFiller?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial } | (() => { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial } | undefined),
  landRange?: readonly [number, number],
  /** The bed and banks as the calm river leaves them. */
  lines?: Waterlines,
) {
  const resolveLandFiller = () => (typeof landFiller === "function" ? landFiller() : landFiller);
  const half = (n - 1) * cell / 2;
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let i = 0; i < n - 1; i++) edge.push(i * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let i = n - 1; i > 0; i--) edge.push(i * n);
  const width = edge.length;

  const { rings, outerHalf } = layRings(n, cell, !!outerBed);
  if (outerBed && outlets && !surveyed(outlets)) surveyMouths(outlets, outerBed);
  // Capture filmSheet synchronously before filmLand.ts's endLand() clears it.
  const activeSheet = sheet ?? filmSheet;

  let geometry = new THREE.BufferGeometry();
  geometry.userData.horizon = true;

  const grass = new THREE.Color(basin ? "#b6703e" : "#738d61");
  const rock = new THREE.Color(basin ? "#a95f45" : "#586e6c");
  const ice = new THREE.Color(basin ? "#fdba64" : "#fff8ed");
  const slate = new THREE.Color(basin ? "#b96332" : "#465d67");
  const dry = new THREE.Color(basin ? "#c5a17f" : "#c6ae61");
  const moss = new THREE.Color(basin ? "#826128" : "#11644a");
  const palette: RangesPalette = {
    grass: [grass.r, grass.g, grass.b],
    rock: [rock.r, rock.g, rock.b],
    ice: [ice.r, ice.g, ice.b],
    slate: [slate.r, slate.g, slate.b],
    dry: [dry.r, dry.g, dry.b],
    moss: [moss.r, moss.g, moss.b],
  };

  let built = false, plants: RangesBuildOutput["plants"];
  // The water lies on the plain rings, and stays there when finer land replaces them.
  let laid: Float32Array | undefined;
  let posAttr: THREE.BufferAttribute | undefined;
  let colorAttr: THREE.BufferAttribute | undefined;
  let normalAttr: THREE.BufferAttribute | undefined;

  function makeBuildInput(cloneBuffers: boolean, skipCache = false, carve = false): RangesBuildInput {
    const rim = basin && outerBed ? rimByBed.get(heights) : undefined;
    return {
      n,
      cell,
      key,
      basin,
      bearing,
      pitch,
      balance,
      warmth,
      heights: cloneBuffers ? heights.slice() : heights,
      outerBed: outerBed ? (cloneBuffers ? outerBed.slice() : outerBed) : undefined,
      original: original ? (cloneBuffers ? original.slice() : original) : undefined,
      outlets,
      rivers: cloneBuffers && outlets ? riversOf(outlets) : undefined,
      rim: rim
        ? {
            signals: [
              rim.signals[0].slice(),
              rim.signals[1].slice(),
              rim.signals[2].slice(),
            ],
            outlets: rim.outlets,
          }
        : undefined,
      landRange,
      palette,
      withBuckets: !!allocation,
      skipCache,
      carve: carve && cell === 1 && !!outerBed,
    };
  }

  /** Slopes finer than the triangles and the mountains' shadows, once the worker has carved them. */
  const carvedLand = uniform(0);
  const relief = allocation && outerBed ? new THREE.DataTexture(new Uint8Array(4), 1, 1) : undefined;
  if (relief) {
    relief.magFilter = THREE.LinearFilter;
    relief.minFilter = THREE.LinearMipmapLinearFilter;
    relief.generateMipmaps = true;
    relief.anisotropy = 4;
    relief.needsUpdate = true;
  }

  function applyBuilt(result: RangesBuildOutput) {
    posAttr = new THREE.BufferAttribute(result.position, 3);
    normalAttr = new THREE.BufferAttribute(result.normal, 3);
    colorAttr = new THREE.BufferAttribute(result.color, 3);
    geometry.setAttribute("position", posAttr);
    geometry.setAttribute("normal", normalAttr);
    geometry.setAttribute("color", colorAttr);
    geometry.setAttribute("riverbed", new THREE.BufferAttribute(result.riverbed, 1));
    geometry.setAttribute("exposure", new THREE.BufferAttribute(result.exposure, 1));
    geometry.setIndex(new THREE.BufferAttribute(result.indices, 1));
    if (result.boundingSphere) {
      const [cx, cy, cz, r] = result.boundingSphere;
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r);
    }
    const survey = outlets && surveyed(outlets);
    if (survey && result.banks && result.washes) {
      survey.banks = result.banks;
      survey.washes = result.washes;
    }
    plants = result.plants;
    laid ??= result.rings ?? result.position;
    if (relief && result.relief) {
      carvedLand.value = 1;
      relief.dispose();
      relief.image = { data: result.relief as Uint8Array<ArrayBuffer>, width: carveSize, height: carveSize };
      relief.needsUpdate = true;
    }
    if (result.lines) lines?.lay(result.lines);
    built = true;
    // Initial applyBuilt matches worker heights/bucketData already; skip redundant 570k-index refreshBounds.
    patch(true);
    initCullingAndRvt(result.bucketData);
  }

  // Finer land from the worker. Between frames, so nothing sees half of it.
  let finer: RangesBuildOutput | undefined;
  function adopt() {
    if (!finer || !built) return;
    const result = finer, old = geometry;
    finer = undefined;
    geometry = new THREE.BufferGeometry();
    geometry.userData.horizon = true;
    applyBuilt(result);
    mesh.geometry = geometry;
    old.dispose();
  }

  // Lay the water over the finished land, now or with its first frame.
  function* drape(): Generator<void> {
    const survey = outlets && surveyed(outlets);
    if (!survey) return;
    survey.drawn = (x, z) => surfaceAt(rings, half, laid!, x, z);
    if (survey.finished) yield* survey.finished();
  }

  function* build(builder: (input: RangesBuildInput) => Generator<void, RangesBuildOutput, void>) {
    applyBuilt(yield* builder(makeBuildInput(false)));
    yield* drape();
  }

  function inSlices<T>(work: Generator<void, T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const step = () => {
        try {
          const until = performance.now() + 7;
          for (;;) {
            const next = work.next();
            if (next.done) return resolve(next.value);
            if (performance.now() >= until) break;
          }
        } catch (error) {
          return reject(error);
        }
        if (typeof document !== "undefined" && document.hidden) setTimeout(step, 0);
        else requestAnimationFrame(step);
      };
      step();
    });
  }

  let persistWorker: Worker | undefined;
  let persistPending = false;
  function persist() {
    persistPending = true;
    const w = persistWorker;
    persistWorker = undefined;
    if (w) {
      try { w.postMessage({ type: "persist" }); } catch { w.terminate(); }
    }
  }
  function dispose() {
    const w = persistWorker;
    persistWorker = undefined;
    w?.terminate();
  }

  // Resolves to nothing wherever a worker cannot be had.
  function inWorker(worker: Worker, skipCache: boolean, carve: boolean): Promise<RangesBuildOutput | undefined> {
    return new Promise((resolve) => {
      const begun = performance.now();
      const settle = (result?: RangesWorkerResult) => {
        worker.onerror = worker.onmessageerror = worker.onmessage = null;
        // Should the finer land fail, the rings stand.
        if (result?.more) worker.onmessage = ({ data }: MessageEvent<RangesBuildOutput>) => {
          worker.onmessage = null;
          performance.measure("ranges carved", { start: begun });
          finer = data;
          if (!allocation) adopt();
        };
        if (result) {
          performance.measure("ranges worker", { start: begun });
          if (result.fromCache && result.cacheKey) {
            recordCacheTouch(result.cacheKey);
          } else if (!result.fromCache) {
            if (persistPending) {
              try { worker.postMessage({ type: "persist" }); } catch { worker.terminate(); }
            } else {
              persistWorker = worker;
            }
          }
        } else {
          worker.terminate();
        }
        resolve(result);
      };
      worker.onerror = worker.onmessageerror = () => settle();
      worker.onmessage = ({ data }: MessageEvent<RangesWorkerResult>) => settle(data);
      try {
        const job = makeBuildInput(true, skipCache, carve);
        const transfers: Transferable[] = [job.heights.buffer];
        if (job.outerBed) transfers.push(job.outerBed.buffer);
        if (job.original) transfers.push(job.original.buffer);
        if (job.rim) {
          transfers.push(job.rim.signals[0].buffer, job.rim.signals[1].buffer, job.rim.signals[2].buffer);
        }
        worker.postMessage(job, transfers);
      } catch {
        settle();
      }
    });
  }

  let readyPromise: Promise<void> | undefined;
  function startWorker(skipCache = false, carve = false): Promise<void> {
    return (readyPromise ??= start(skipCache, carve));
  }
  async function start(skipCache: boolean, carve: boolean) {
    if (built) return;
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL("./ranges.worker.ts", import.meta.url), { type: "module" });
    } catch { /* build it here */ }
    const result = worker && await inWorker(worker, skipCache, carve);
    applyBuilt(result ?? await inSlices((await import("./ranges.build.ts")).buildRangesGeometryGen(makeBuildInput(false))));
    await inSlices(drape());
  }

  // Only the shared row follows editing. Copy its normals too so grazing
  // light cannot trace a square, and leave the rest of the range untouched.
  function patch(initial = false) {
    if (!built || !posAttr || !colorAttr || !normalAttr) return;
    for (let j = 0; j < width; j++) {
      const i = edge[j];
      posAttr.setY(j, heights[i]);
      colorAttr.setXYZ(j, inner[3 * i], inner[3 * i + 1], inner[3 * i + 2]);
      normalAttr.copyAt(j, normals, i);
    }
    for (const attr of [posAttr, colorAttr, normalAttr]) {
      attr.addUpdateRange(0, width * 3);
      attr.needsUpdate = true;
    }
    if (!initial) rangesCulleBoundsDirty = true;
    rangesRvt?.invalidate();
  }
  // Carry the same wet soil a short distance past the simulated edge.
  // The clamped sampler repeats the final row under the outlet.
  const p = positionWorld.xz;
  const beyond = p.x.abs().max(p.y.abs()).sub(half);
  const damp = texture(soil, p.div(n * cell).add(0.5)).rg.mul(smoothstep(0, 9, beyond).oneMinus());
  const settled = lines?.at(p.div(cell));
  const washed = allocation && outerBed ? settled?.ba : undefined;
  const riverbed = settled?.r, banks = settled ? settled.g.mul(smoothstep(0, 9, beyond).oneMinus()) : damp.g;
  const fine = relief && {
    relief: texture(relief, p.add(carveSize / 2).div(carveSize)),
    trust: carvedLand.mul(smoothstep(16, 30, beyond)).mul(smoothstep(carveSize / 2 - half - 34, carveSize / 2 - half - 8, beyond).oneMinus()),
    shade: carvedLand.mul(smoothstep(0, 2, beyond)).mul(smoothstep(carveSize / 2 - half - 90, carveSize / 2 - half - 8, beyond).oneMinus()),
    sun: vec3(bearing, pitch, -1).normalize(),
  };
  const mesh = new THREE.Mesh(geometry, ground(damp.r, banks, beyond, undefined, activeSheet, !!allocation, riverbed, fine, washed));
  const surface = surfaces.get(mesh.material);
  if (surface?.kind === "ranges") surface.moisture = soil.image.data as Uint8Array;
  mesh.receiveShadow = !!outerBed;

  let rangesRvt: TerrainRvtCache | undefined;
  let rangeBakeMat: THREE.NodeMaterial | undefined;
  let rangesRvtMat: ReturnType<typeof createRangesRvtMaterial> | undefined;
  let rangesCulleBoundsDirty = false;
  // What the per-frame hooks draw from. Finer land replaces all of it.
  let culled: { bake(renderer: THREE.WebGPURenderer): boolean; cull(camera: THREE.Camera, full: boolean, lossless: boolean): void; remove(): void } | undefined;

  function initCullingAndRvt(sorted?: CompactedBucketData) {
    if (!sorted || !allocation) return;
    // Defer RVT cache and heavy TSL bake/read graph construction until ranges.worker completes
    // so synchronous createLand() on terrain arrival stays lightweight.
    if (!rangesRvt) {
      rangesRvt = createTerrainRvtCache([
        { halfExtent: 512, resolution: 2048 },
        { halfExtent: outerHalf, resolution: 1024 },
      ]);
      // The cache holds gravel pigment. Apply the same live darkening on
      // both sides of the culling split without rebaking during play.
      const submerged = sampleSubmerged(activeSheet, attribute<"float">("riverbed", "float").max(0));
      const liveWet = soaked(damp.r, submerged, beyond);
      rangesRvtMat = createRangesRvtMaterial(rangesRvt, liveWet, grit());
      rangeBakeMat = makeRvtBakeMaterial(() => groundRvtBake(float(0), banks, beyond, undefined, activeSheet, riverbed, fine, washed));
      allocation.onDispose(() => {
        rangesRvt?.dispose();
        rangeBakeMat?.dispose();
        relief?.dispose();
      });
      allocation.onBake((renderer, _camera, _full, stepOnly) => {
        if (!stepOnly && (mesh.parent as THREE.Scene | null)?.userData?.deferBakes) return false;
        adopt();
        return culled?.bake(renderer) ?? false;
      });
      allocation.onCull((camera, full, lossless) => culled?.cull(camera, full, !!lossless));
    }
    if (!rangeBakeMat || !rangesRvtMat) return;
    culled?.remove();
    const culler = new CompactedMeshIndex(
      geometry,
      RANGES_BUCKETS,
      () => 0, // sorted already, by buildRangesBuckets
      true,
      sorted,
    );
    const rvtLive = new Uint32Array(culler.totalIndices);
    const rvtIndexAttr = new THREE.BufferAttribute(rvtLive, 1);
    const rvtGeo = new THREE.BufferGeometry();
    rvtGeo.userData.horizon = true;
    for (const [name, attr] of Object.entries(geometry.attributes)) rvtGeo.setAttribute(name, attr);
    rvtGeo.setIndex(rvtIndexAttr);
    rvtGeo.setDrawRange(0, 0);
    if (geometry.boundingSphere) rvtGeo.boundingSphere = geometry.boundingSphere.clone();
    const rvtMesh = new THREE.Mesh(rvtGeo, rangesRvtMat);
    rvtMesh.name = "Ranges RVT";
    rvtMesh.receiveShadow = !!outerBed;
    rvtMesh.frustumCulled = false;

    // Buckets completely outside the ±153.6 wu directional shadow frustum render
    // through a shadow-free variant so distant mountains skip all 5 Vogel PCF taps.
    const rvtFarLive = new Uint32Array(culler.totalIndices);
    const rvtFarIndexAttr = new THREE.BufferAttribute(rvtFarLive, 1);
    const rvtFarGeo = new THREE.BufferGeometry();
    rvtFarGeo.userData.horizon = true;
    for (const [name, attr] of Object.entries(geometry.attributes)) rvtFarGeo.setAttribute(name, attr);
    rvtFarGeo.setIndex(rvtFarIndexAttr);
    rvtFarGeo.setDrawRange(0, 0);
    if (geometry.boundingSphere) rvtFarGeo.boundingSphere = geometry.boundingSphere.clone();
    const rvtFarMesh = new THREE.Mesh(rvtFarGeo, rangesRvtMat);
    rvtFarMesh.name = "Ranges RVT Far";
    rvtFarMesh.receiveShadow = false;
    rvtFarMesh.frustumCulled = false;

    mesh.frustumCulled = false;
    mesh.add(rvtMesh, rvtFarMesh);
    // Shade the costly faces last, once everything that hides them is drawn.
    rvtMesh.renderOrder = rvtFarMesh.renderOrder = 1;
    mesh.renderOrder = 2;

    const frustum = new FastFrustum();
    const camPos = new THREE.Vector3();
    // Account for the oblique directional sun shadow frustum footprint on y = 0:
    // ortho half-width 153.6 stretches along Z by 1/sin(atan(pitch)) (~276-310 wu) and shifts in X by bearing.
    const shadowExtentX = Math.ceil(154 + 160 * Math.abs(bearing) / Math.max(0.25, pitch)) + 8;
    const shadowExtentZ = Math.ceil(154 / Math.sin(Math.atan(pitch))) + 16;
    const unshadowedFar = {
      geo: rvtFarGeo,
      live: rvtFarLive,
      indexAttr: rvtFarIndexAttr,
      isShadowed: (bk: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
        bk.maxX >= -shadowExtentX && bk.minX <= shadowExtentX &&
        bk.maxZ >= -shadowExtentZ && bk.minZ <= shadowExtentZ,
    };
    const own = geometry;
    culled = { bake, cull, remove() {
      mesh.remove(rvtMesh, rvtFarMesh);
      rvtGeo.dispose();
      rvtFarGeo.dispose();
    } };
    function bake(renderer: THREE.WebGPURenderer) {
      if (rangesCulleBoundsDirty) {
        culler.refreshBounds(own);
        rangesCulleBoundsDirty = false;
      }
      return rangesRvt!.bakePending(
        renderer,
        mesh,
        rangeBakeMat!,
        () => culler.showAll(own),
        resolveLandFiller(),
        1,
      ) > 0;
    }
    function cull(camera: THREE.Camera, full: boolean, lossless: boolean) {
      if (full) {
        culler.showAll(own);
        rvtGeo.setDrawRange(0, 0);
        rvtFarGeo.setDrawRange(0, 0);
        return;
      }
      frustum.update(camera);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      const nearSq = lossless ? 165 * 165 : 150 * 150;
      const cliffMaxSq = lossless ? 260 * 260 : 250 * 250;
      const cliffCut = 0.52;
      culler.cullAndSplit(
        own,
        rvtGeo,
        rvtLive,
        rvtIndexAttr,
        frustum,
        camPos.x,
        camPos.y,
        camPos.z,
        (bk, d2) => d2 < nearSq || (d2 < cliffMaxSq && (lossless ? bk.minNormalY < cliffCut : bk.id >= RANGES_STEEP)),
        6,
        unshadowedFar,
      );
    }
  }

  return {
    mesh,
    patch,
    build,
    startWorker,
    persist,
    dispose,
    /** Trees and scrub for the land outside, once it is built. */
    get plants() { return plants; },
    invalidateRvt: () => rangesRvt?.invalidate(),
    compileBake: async (renderer: THREE.WebGPURenderer, includeFiller = true) => {
      if (readyPromise) await readyPromise;
      if (rangesRvt && rangeBakeMat) {
        await rangesRvt.compileBake(renderer, mesh, rangeBakeMat, includeFiller ? resolveLandFiller() : undefined);
      }
    },
  };
}
