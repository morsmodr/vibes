import { rimByBed } from "./approach.ts";
import { filmSheet, surfaces } from "./scene.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { balance, bearing, pitch, warmth } from "./light.ts";
import { basin, key } from "./place.ts";
import { attribute, float, positionWorld, smoothstep, texture } from "three/tsl";
import { ground, groundRvtBake, sampleSubmerged } from "./ground.ts";
import type { Allocation } from "./allocate.ts";
import { CompactedMeshIndex, FastFrustum, type CompactedBucketData } from "../engine/cull.ts";
import { RANGES_RADIAL, RANGES_SECTORS } from "../engine/buckets.ts";
import { createRangesRvtMaterial, createTerrainRvtCache, makeRvtBakeMaterial, type TerrainRvtCache } from "../engine/rvt.ts";
import { buildRangesGeometryGen, computeOuterHalf, type RangesBuildInput, type RangesBuildOutput, type RangesPalette } from "./ranges.build.ts";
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
  landFiller?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial },
) {
  const half = (n - 1) * cell / 2;
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let i = 0; i < n - 1; i++) edge.push(i * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let i = n - 1; i > 0; i--) edge.push(i * n);
  const width = edge.length;

  const geometry = new THREE.BufferGeometry();
  geometry.userData.horizon = true;

  const grass = new THREE.Color(basin ? "#b6703e" : "#738d61");
  const rock = new THREE.Color(basin ? "#a95f45" : "#586e6c");
  const ice = new THREE.Color(basin ? "#fdba64" : "#fff8ed");
  const slate = new THREE.Color(basin ? "#b96332" : "#465d67");
  const palette: RangesPalette = {
    grass: [grass.r, grass.g, grass.b],
    rock: [rock.r, rock.g, rock.b],
    ice: [ice.r, ice.g, ice.b],
    slate: [slate.r, slate.g, slate.b],
  };

  let built = false;
  let posAttr: THREE.BufferAttribute | undefined;
  let colorAttr: THREE.BufferAttribute | undefined;
  let normalAttr: THREE.BufferAttribute | undefined;

  function makeBuildInput(cloneBuffers: boolean): RangesBuildInput {
    const rim = basin && outerBed ? rimByBed.get(heights) : undefined;
    return {
      n,
      cell,
      key,
      basin,
      bearing,
      balance,
      warmth,
      heights: cloneBuffers ? heights.slice() : heights,
      inner: cloneBuffers ? inner.slice() : inner,
      outerBed: outerBed ? (cloneBuffers ? outerBed.slice() : outerBed) : undefined,
      original: original ? (cloneBuffers ? original.slice() : original) : undefined,
      outlets,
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
      palette,
      withBuckets: !!allocation,
    };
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
    built = true;
    patch();
    initCullingAndRvt(result.bucketData);
  }

  function* build() {
    const result = yield* buildRangesGeometryGen(makeBuildInput(false));
    applyBuilt(result);
  }

  let readyPromise: Promise<void> | undefined;
  function startWorker(): Promise<void> {
    if (readyPromise) return readyPromise;
    if (built) return (readyPromise = Promise.resolve());
    if (typeof Worker === "undefined") {
      readyPromise = new Promise<void>((resolve) => {
        const gen = build();
        const step = () => {
          const until = performance.now() + 7;
          while (!gen.next().done) {
            if (performance.now() >= until) {
              if (typeof document !== "undefined" && document.hidden) setTimeout(step, 0);
              else requestAnimationFrame(step);
              return;
            }
          }
          resolve();
        };
        step();
      });
      return readyPromise;
    }
    readyPromise = new Promise<void>((resolve) => {
      const begun = performance.now();
      let worker: Worker | undefined;
      let settled = false;
      const fallback = () => {
        if (settled) return;
        settled = true;
        if (worker) {
          worker.onerror = null;
          worker.onmessageerror = null;
          worker.terminate();
        }
        const gen = build();
        const step = () => {
          const until = performance.now() + 7;
          while (!gen.next().done) {
            if (performance.now() >= until) {
              if (typeof document !== "undefined" && document.hidden) setTimeout(step, 0);
              else requestAnimationFrame(step);
              return;
            }
          }
          resolve();
        };
        step();
      };
      try {
        worker = new Worker(new URL("./ranges.worker.ts", import.meta.url), { type: "module" });
        worker.onerror = fallback;
        worker.onmessageerror = fallback;
        worker.onmessage = ({ data }: MessageEvent<RangesWorkerResult>) => {
          if (settled) return;
          settled = true;
          // Worker stays alive briefly to finish deferred IndexedDB persistence; detach
          // error hooks so a late background failure can never trigger a duplicate rebuild.
          if (worker) {
            worker.onerror = null;
            worker.onmessageerror = null;
          }
          applyBuilt(data);
          performance.measure("ranges worker", { start: begun });
          resolve();
        };
        const job = makeBuildInput(true);
        const transfers: Transferable[] = [job.heights.buffer, job.inner.buffer];
        if (job.outerBed) transfers.push(job.outerBed.buffer);
        if (job.original) transfers.push(job.original.buffer);
        if (job.rim) {
          transfers.push(job.rim.signals[0].buffer, job.rim.signals[1].buffer, job.rim.signals[2].buffer);
        }
        worker.postMessage(job, transfers);
      } catch {
        fallback();
      }
    });
    return readyPromise;
  }

  // Only the shared row follows editing. Copy its normals too so grazing
  // light cannot trace a square, and leave the rest of the range untouched.
  function patch() {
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
    rangesCulleBoundsDirty = true;
    rangesRvt?.invalidate();
  }
  // Carry the same wet soil a short distance past the simulated edge.
  // The clamped sampler repeats the final row under the outlet.
  const p = positionWorld.xz;
  const beyond = p.x.abs().max(p.y.abs()).sub(half);
  const damp = texture(soil, p.div(n * cell).add(0.5)).rg.mul(smoothstep(0, 9, beyond).oneMinus());
  const mesh = new THREE.Mesh(geometry, ground(damp.r, damp.g, beyond, undefined, sheet));
  const surface = surfaces.get(mesh.material);
  if (surface?.kind === "ranges") surface.moisture = soil.image.data as Uint8Array;
  mesh.receiveShadow = !!outerBed;

  let rangesRvt: TerrainRvtCache | undefined;
  let rangeBakeMat: THREE.NodeMaterial | undefined;
  let rangesRvtMat: THREE.MeshStandardNodeMaterial | undefined;
  let rangesCulleBoundsDirty = false;
  if (allocation) {
    const outerHalf = computeOuterHalf(n, cell, !!outerBed);
    rangesRvt = createTerrainRvtCache([
      { halfExtent: 512, resolution: 2048 },
      { halfExtent: outerHalf, resolution: 1024 },
    ]);
    // The cache holds gravel pigment. Apply the same live darkening on
    // both sides of the culling split without rebaking during play.
    const submerged = sampleSubmerged(sheet ?? filmSheet, attribute("riverbed", "float"));
    const liveWet = damp.r.max(submerged.mul(0.82));
    rangesRvtMat = createRangesRvtMaterial(rangesRvt, liveWet);
    rangeBakeMat = makeRvtBakeMaterial(() => groundRvtBake(float(0), damp.g, beyond, undefined, sheet));
    allocation.onDispose(() => {
      rangesRvt?.dispose();
      rangeBakeMat?.dispose();
    });
  }

  function initCullingAndRvt(prebuiltBuckets?: CompactedBucketData) {
    if (!allocation || !rangesRvt || !rangeBakeMat || !rangesRvtMat) return;
    const culler = new CompactedMeshIndex(
      geometry,
      RANGES_RADIAL * RANGES_SECTORS,
      (a, b, c, posAttr) => {
        const cx = (posAttr.getX(a) + posAttr.getX(b) + posAttr.getX(c)) / 3;
        const cz = (posAttr.getZ(a) + posAttr.getZ(b) + posAttr.getZ(c)) / 3;
        const d = Math.max(Math.abs(cx), Math.abs(cz)) - half;
        const rb = Math.min(RANGES_RADIAL - 1, Math.max(0, Math.floor((Math.sqrt(Math.max(0, d)) / Math.sqrt(1260)) * RANGES_RADIAL)));
        const angle = Math.atan2(cz, cx) + Math.PI;
        const sb = Math.min(RANGES_SECTORS - 1, Math.floor((angle / (Math.PI * 2)) * RANGES_SECTORS));
        return rb * RANGES_SECTORS + sb;
      },
      true,
      prebuiltBuckets,
    );
    const rvtLive = new Uint32Array(culler.totalIndices);
    const rvtIndexAttr = new THREE.BufferAttribute(rvtLive, 1);
    const rvtGeo = new THREE.BufferGeometry();
    rvtGeo.userData.horizon = true;
    for (const [name, attr] of Object.entries(geometry.attributes)) rvtGeo.setAttribute(name, attr);
    rvtGeo.setIndex(rvtIndexAttr);
    rvtGeo.setDrawRange(0, 0);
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
    const rvtFarMesh = new THREE.Mesh(rvtFarGeo, rangesRvtMat);
    rvtFarMesh.name = "Ranges RVT Far";
    rvtFarMesh.receiveShadow = false;
    rvtFarMesh.frustumCulled = false;

    mesh.frustumCulled = false;
    mesh.add(rvtMesh, rvtFarMesh);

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
    allocation.onBake((renderer, _camera, _full, stepOnly) => {
      if (rangesCulleBoundsDirty) {
        culler.refreshBounds(geometry);
        rangesCulleBoundsDirty = false;
      }
      return rangesRvt!.bakePending(
        renderer,
        mesh,
        rangeBakeMat!,
        () => culler.showAll(geometry),
        landFiller,
        stepOnly ? 1 : Infinity,
      ) > 0;
    });
    allocation.onCull((camera, full, lossless) => {
      if (full) {
        culler.showAll(geometry);
        rvtGeo.setDrawRange(0, 0);
        rvtFarGeo.setDrawRange(0, 0);
        return;
      }
      frustum.update(camera);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      const nearSq = lossless ? 220 * 220 : 195 * 195;
      const cliffMaxSq = lossless ? 340 * 340 : 250 * 250;
      const cliffCut = lossless ? 0.52 : 0.42;
      culler.cullAndSplit(
        geometry,
        rvtGeo,
        rvtLive,
        rvtIndexAttr,
        frustum,
        camPos.x,
        camPos.y,
        camPos.z,
        (bk, d2) => d2 < nearSq || (d2 < cliffMaxSq && bk.minNormalY < cliffCut),
        6,
        unshadowedFar,
      );
    });
  }

  return {
    mesh,
    patch,
    build,
    startWorker,
    invalidateRvt: () => rangesRvt?.invalidate(),
    compileBake: async (renderer: THREE.WebGPURenderer) => {
      if (readyPromise) await readyPromise;
      if (rangesRvt && rangeBakeMat) await rangesRvt.compileBake(renderer, mesh, rangeBakeMat, landFiller);
    },
  };
}
