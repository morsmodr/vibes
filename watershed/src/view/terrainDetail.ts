// Draw each tile of the surveyed land at the version the camera needs.
// One GPU thread picks a version per tile from the camera and lays the
// chosen ranges end to end. A second pass copies their indices into the
// index buffer the land draws through an indirect draw. Without WebGPU
// the whole land is drawn.
import * as THREE from "three/webgpu";
import { Fn, If, Loop, Return, float, instanceIndex, max, select, storage, uint, vec3 } from "three/tsl";
import { TILE, joinTiles, type Tiles } from "./terrainDetail.build.ts";
import { type SvtTileIndex } from "../engine/svtIndex.ts";
import { isValidCachedTiles } from "../engine/tilesCache.ts";
import { readCache } from "../engine/valleyCache.ts";
import { SHADOW_LAYER, type Allocation } from "./allocate.ts";
import tileWorkerUrl from "./terrainDetail.worker.ts?worker&url";

const nextPersistFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof document !== "undefined" && document.hidden) setTimeout(resolve, 0);
    else requestAnimationFrame(() => resolve());
  });

// Fetch terrainDetail.worker.js once into a shared Blob URL (rewriting any relative or root-relative
// ES imports to absolute URLs) so spawning 2-4 tile workers never downloads the script 2-4x on cold cache.
// Bypass Blob wrapping under Vite dev (where /src/... graph imports run unbundled) or if CSP rejects blob:.
const rawTileWorkerUrl = () =>
  typeof location !== "undefined" ? new URL(tileWorkerUrl, location.href).href : tileWorkerUrl;
let blobTileWorkerBlocked = false;
let sharedTileWorkerUrlP: Promise<string> | undefined;
function getTileWorkerUrl(): Promise<string> {
  const resolved = rawTileWorkerUrl();
  if (blobTileWorkerBlocked || import.meta.env?.DEV) return Promise.resolve(resolved);
  if (sharedTileWorkerUrlP) return sharedTileWorkerUrlP;
  if (
    typeof fetch !== "function" ||
    typeof URL.createObjectURL !== "function" ||
    resolved.startsWith("file:") ||
    resolved.startsWith("data:")
  ) {
    return (sharedTileWorkerUrlP = Promise.resolve(resolved));
  }
  sharedTileWorkerUrlP = fetch(resolved)
    .then(async (res) => {
      if (!res.ok) return resolved;
      const src = await res.text();
      // Rewrite relative (./, ../) and root-relative (/...) static/dynamic ES imports to absolute URLs.
      const toAbs = (rel: string) => new URL(rel, resolved).href;
      const rewritten = src
        .replace(/(\bfrom\s*["'`])((?:\.\.?\/|\/(?!\/))[^"'`]+)(["'`])/g, (_, a, rel, b) => `${a}${toAbs(rel)}${b}`)
        .replace(/(\bimport\s*\(\s*["'`])((?:\.\.?\/|\/(?!\/))[^"'`]+)(["'`]\s*\))/g, (_, a, rel, b) => `${a}${toAbs(rel)}${b}`)
        .replace(/(\bimport\s*["'`])((?:\.\.?\/|\/(?!\/))[^"'`]+)(["'`])/g, (_, a, rel, b) => `${a}${toAbs(rel)}${b}`);
      return URL.createObjectURL(new Blob([rewritten], { type: "text/javascript" }));
    })
    .catch(() => resolved);
  return sharedTileWorkerUrlP;
}

function createTileWorker(preferredUrl: string): Worker {
  try {
    return new Worker(preferredUrl, { type: "module" });
  } catch (err) {
    if (preferredUrl.startsWith("blob:")) {
      blobTileWorkerBlocked = true;
      sharedTileWorkerUrlP = undefined;
      return new Worker(rawTileWorkerUrl(), { type: "module" });
    }
    throw err;
  }
}

function persistTilesOffThread(cacheKey: string, joined: Tiles) {
  const send = () => {
    setTimeout(() => {
      void (async () => {
        try {
          // Spread TypedArray copies across rAFs so main-thread copy work stays sub-ms even on slow CPUs.
          const indices = joined.indices.slice();
          await nextPersistFrame();
          const svtPacked = joined.svtIndex ? joined.svtIndex.packed.slice() : undefined;
          await nextPersistFrame();
          const copy: Tiles = {
            side: joined.side,
            versions: joined.versions,
            indices,
            starts: joined.starts.slice(),
            lengths: joined.lengths.slice(),
            steepLengths: joined.steepLengths.slice(),
            errors: joined.errors.slice(),
            floor: joined.floor.slice(),
            ceiling: joined.ceiling.slice(),
            svtIndex:
              joined.svtIndex && svtPacked
                ? {
                    packed: svtPacked,
                    tileStarts: joined.svtIndex.tileStarts.slice(),
                    tileCounts: joined.svtIndex.tileCounts.slice(),
                  }
                : undefined,
          };
          const workerUrl = await getTileWorkerUrl();
          const w = createTileWorker(workerUrl);
          const cleanup = () => w.terminate();
          w.onerror = cleanup;
          w.onmessageerror = cleanup;
          const transfers: Transferable[] = [
            copy.indices.buffer,
            copy.starts.buffer,
            copy.lengths.buffer,
            copy.steepLengths.buffer,
            copy.errors.buffer,
            copy.floor.buffer,
            copy.ceiling.buffer,
          ];
          if (copy.svtIndex) {
            transfers.push(copy.svtIndex.packed.buffer, copy.svtIndex.tileStarts.buffer, copy.svtIndex.tileCounts.buffer);
          }
          w.postMessage({ cacheKey, tiles: copy }, transfers);
        } catch {
          /* ignore worker failures */
        }
      })();
    }, 1200);
  };
  if (typeof document !== "undefined" && document.documentElement?.dataset?.landed === "true") send();
  else if (typeof window !== "undefined") window.addEventListener("watershed-landed", send, { once: true });
  else send();
}

function tileWorkerCount(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  // Cap to 2 workers on mobile phones so big.LITTLE cores aren't oversubscribed during Catchment.warm().
  const mobile =
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 0 &&
    typeof screen !== "undefined" &&
    Math.min(screen.width, screen.height) < 900;
  return Math.max(1, Math.min(mobile ? 2 : 4, Math.floor(cores / 2)));
}

/**
 * Kick off background worker tile simplification as soon as the survey arrives,
 * running in parallel with Catchment.warm, dry terrain, ranges, groves, and habitat setup.
 * Uses preloadedTiles fetched off-thread by sim.worker when available (0 ms main-thread IDB).
 */
export function startLandTiles(
  survey: { position: Float32Array; normal: Float32Array; indices: Uint32Array; tileRowOffsets?: Uint32Array },
  n: number,
  seedKey?: number,
  onSnapshotDone?: () => void,
  preloadedTiles?: Tiles | null | Promise<Tiles | null>,
  ownedBuffers = false,
): Promise<Tiles | null> {
  const begun = performance.now();
  const cacheKey = seedKey !== undefined ? `tiles:${seedKey}:${n}` : undefined;
  let notified = false;
  const notifySnapshot = () => {
    if (notified) return;
    notified = true;
    onSnapshotDone?.();
  };
  return (async () => {
    try {
      const preloaded = preloadedTiles !== undefined ? await preloadedTiles : undefined;
      if (isValidCachedTiles(preloaded)) {
        notifySnapshot();
        performance.measure("land tiles", { start: begun, detail: { parts: 0, cached: true } });
        return preloaded;
      }
      if (preloadedTiles === undefined && cacheKey) {
        const cached = await readCache<Tiles>(cacheKey, 600);
        if (isValidCachedTiles(cached)) {
          notifySnapshot();
          performance.measure("land tiles", { start: begun, detail: { parts: 0, cached: true } });
          return cached;
        }
      }
      const parts = tileWorkerCount();
      const workerUrlP = parts > 1 ? getTileWorkerUrl() : Promise.resolve(rawTileWorkerUrl());
      let posCopy: Float32Array;
      let normCopy: Float32Array;
      let idxCopy: Uint32Array;
      let offCopy: Uint32Array | undefined;
      if (ownedBuffers) {
        // sim.worker already transferred dedicated buffer copies for early overlap (0 ms main-thread slice).
        posCopy = survey.position;
        normCopy = survey.normal;
        idxCopy = survey.indices;
        offCopy = survey.tileRowOffsets;
      } else {
        // Slice the 21.6 MB survey buffers across animation frames when slow CPUs exceed 3.5 ms
        // so starting the land-tile workers never stalls the arrival preview.
        let sliceStart = performance.now();
        posCopy = survey.position.slice();
        if (performance.now() - sliceStart >= 3.5) {
          await nextPersistFrame();
          sliceStart = performance.now();
        }
        normCopy = survey.normal.slice();
        if (performance.now() - sliceStart >= 3.5) {
          await nextPersistFrame();
        }
        idxCopy = survey.indices.slice();
        offCopy = survey.tileRowOffsets?.slice();
      }
      notifySnapshot();
      const workerUrl = await workerUrlP;
      const spawnPool = (url: string, allowBlobFallback: boolean): Promise<Tiles | null> =>
        new Promise<Tiles | null>((resolve) => {
          const built: Tiles[] = [];
          const channels = Array.from({ length: parts - 1 }, () => new MessageChannel());
          const workers: Worker[] = [];
          let settled = false;
          const fail = () => {
            notifySnapshot();
            if (settled) return;
            settled = true;
            for (const w of workers) w.terminate();
            if (allowBlobFallback && url.startsWith("blob:")) {
              blobTileWorkerBlocked = true;
              sharedTileWorkerUrlP = undefined;
              // Cannot re-transfer already detached posCopy/normCopy/idxCopy; only fallback before postMessage.
              resolve(null);
              return;
            }
            resolve(null);
          };
          try {
            for (let part = 0; part < parts; part++) {
              const worker = createTileWorker(url);
              workers.push(worker);
              worker.onerror = fail;
              worker.onmessageerror = fail;
              worker.onmessage = ({ data }: MessageEvent<Tiles>) => {
                worker.terminate();
                built[part] = data;
                if (built.filter(Boolean).length < parts || settled) return;
                settled = true;
                const joined = joinTiles(built);
                performance.measure("land tiles", { start: begun, detail: { parts } });
                if (cacheKey) persistTilesOffThread(cacheKey, joined);
                resolve(joined);
              };
              if (part) {
                const port = channels[part - 1].port2;
                worker.postMessage({ port, part, parts }, [port]);
                continue;
              }
              const ports = channels.map((c) => c.port1);
              const job = {
                position: posCopy,
                normal: normCopy,
                indices: idxCopy,
                tileRowOffsets: offCopy,
                n,
                part,
                parts,
                ports,
              };
              const xfer: Transferable[] = [job.position.buffer, job.normal.buffer, job.indices.buffer, ...ports];
              if (job.tileRowOffsets) xfer.push(job.tileRowOffsets.buffer);
              worker.postMessage(job, xfer);
            }
          } catch {
            fail();
          }
        });
      return await spawnPool(workerUrl, true);
    } finally {
      notifySnapshot();
    }
  })();
}

export function landDetail(
  scene: THREE.Scene,
  mesh: THREE.Mesh,
  n: number,
  rvtMaterial?: THREE.MeshStandardNodeMaterial,
  prebuilt?: Promise<Tiles | null>,
  onSvtIndex?: (index: SvtTileIndex) => void,
): Promise<void> {
  const allocation = scene.userData.allocation as Allocation | undefined;
  if (!allocation) return Promise.resolve();
  const full = mesh.geometry;
  const { position, normal } = full.attributes;
  const parts = tileWorkerCount();

  const workerUrlP = parts > 1 ? getTileWorkerUrl() : Promise.resolve(rawTileWorkerUrl());
  const ready = prebuilt ?? workerUrlP.then((workerUrl) => new Promise<Tiles | null>((resolve) => {
    const built: Tiles[] = [], begun = performance.now();
    const channels = Array.from({ length: parts - 1 }, () => new MessageChannel());
    const workers: Worker[] = [];
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      for (const w of workers) w.terminate();
      resolve(null);
    };
    try {
      for (let part = 0; part < parts; part++) {
        const worker = createTileWorker(workerUrl);
        workers.push(worker);
        worker.onerror = fail;
        worker.onmessageerror = fail;
        worker.onmessage = ({ data }: MessageEvent<Tiles>) => {
          worker.terminate();
          built[part] = data;
          if (built.filter(Boolean).length < parts || settled) return;
          settled = true;
          performance.measure("land tiles", { start: begun, detail: { parts } });
          resolve(joinTiles(built));
        };
        if (part) {
          const port = channels[part - 1].port2;
          worker.postMessage({ port, part, parts }, [port]);
          continue;
        }
        const ports = channels.map((c) => c.port1);
        const job = { position: position.array.slice(), normal: normal.array.slice(), indices: (full.index!.array as Uint32Array).slice(), n, part, parts, ports };
        worker.postMessage(job, [job.position.buffer, job.normal.buffer, job.indices.buffer, ...ports]);
      }
    } catch {
      fail();
    }
  }));

  return ready.then(async (tiles) => {
    if (!tiles) return;
    if (tiles.svtIndex) onSvtIndex?.(tiles.svtIndex);
    await start(tiles, allocation);
  });

  async function start(tiles: Tiles, { view, add, counts, land }: Allocation) {
    let sliceStart = performance.now();
    const maybeYield = async () => {
      if (performance.now() - sliceStart >= 3.5) {
        await nextPersistFrame();
        sliceStart = performance.now();
      }
    };
    const { side, versions, indices, starts, lengths, steepLengths, errors, floor, ceiling } = tiles;
    const count = full.index!.count, tileCount = side * side;
    // Start from the whole land so nothing is missing before the first pick.
    const drawn = new THREE.StorageBufferAttribute(new Uint32Array(full.index!.array), 1);
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array([count, 1, 0, 0, 0]), 5);
    const geometry = new THREE.BufferGeometry().setIndex(drawn).setIndirect(args);
    for (const [name, attribute] of Object.entries(full.attributes)) geometry.setAttribute(name, attribute);
    if (full.boundingSphere) geometry.boundingSphere = full.boundingSphere.clone();
    await maybeYield();

    // Use a 0-tap depth-only material on the SHADOW_LAYER-only land caster (copying only
    // positionNode for exact wet-margin silhouettes) so Three r187 does not compile or execute
    // the 44-tap PBR ground fragment graph inside the 4096² shadow pass.
    const landMat = mesh.material as THREE.NodeMaterial;
    const shadowMat = new THREE.MeshBasicNodeMaterial();
    if (landMat instanceof THREE.NodeMaterial && landMat.positionNode) {
      shadowMat.positionNode = landMat.positionNode;
    }
    const caster = new THREE.Mesh(full, shadowMat);
    caster.name = "Land shadow";
    caster.castShadow = true;
    caster.layers.set(SHADOW_LAYER);
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    mesh.geometry = geometry;
    scene.add(caster);

    // Optional sibling RVT draw sharing the exact same vertex attributes (0 extra vertex VRAM).
    let drawnRvt: THREE.StorageBufferAttribute | undefined;
    let argsRvt: THREE.IndirectStorageBufferAttribute | undefined;
    if (rvtMaterial) {
      const baseMat = mesh.material as THREE.MeshStandardNodeMaterial & {
        positionNode?: THREE.Node;
        receivedShadowNode?: unknown;
      };
      if (baseMat.positionNode) rvtMaterial.positionNode = baseMat.positionNode;
      if (baseMat.receivedShadowNode) {
        Object.assign(rvtMaterial, { receivedShadowNode: baseMat.receivedShadowNode });
      }
      drawnRvt = new THREE.StorageBufferAttribute(new Uint32Array(count), 1);
      argsRvt = new THREE.IndirectStorageBufferAttribute(new Uint32Array([0, 1, 0, 0, 0]), 5);
      const rvtGeometry = new THREE.BufferGeometry().setIndex(drawnRvt).setIndirect(argsRvt);
      for (const [name, attribute] of Object.entries(full.attributes)) rvtGeometry.setAttribute(name, attribute);
      if (full.boundingSphere) rvtGeometry.boundingSphere = full.boundingSphere.clone();
      const rvtMesh = new THREE.Mesh(rvtGeometry, rvtMaterial);
      rvtMesh.name = "Land RVT";
      rvtMesh.receiveShadow = true;
      rvtMesh.castShadow = false;
      rvtMesh.frustumCulled = false;
      mesh.add(rvtMesh);
      await maybeYield();
    }

    const table = (array: Uint32Array | Float32Array) => new THREE.StorageBufferAttribute(array, 1);
    const source = storage(table(indices), "uint", indices.length).toReadOnly();
    // WebGPU allows 8 storage buffers per pass by default, so pack tables tightly.
    // range: [start, totalLen, steepLen] per (tile, version).
    const ranges = new Uint32Array(starts.length * 3);
    starts.forEach((s, k) => ranges.set([s, lengths[k], steepLengths[k]], k * 3));
    const range = storage(table(ranges), "uint", ranges.length).toReadOnly();
    const error = storage(table(errors), "float", errors.length).toReadOnly();
    const heights = new Float32Array(tileCount * 2);
    heights.set(floor);
    heights.set(ceiling, tileCount);
    const height = storage(table(heights), "float", heights.length).toReadOnly();
    // meta: [procOffset, procFirst, rvtOffset, rvtFirst] per tile (keeps pick at 7 storage buffers <= 8).
    const metaAttr = table(new Uint32Array(tileCount * 4));
    const meta = storage(metaAttr, "uint", tileCount * 4);
    const target = storage(drawn, "uint", count);
    // The version each tile drew this frame, versions when hidden, for the allocation view.
    const shown = new THREE.StorageBufferAttribute(new Uint32Array(tileCount).fill(versions), 1);
    const version = storage(shown, "uint", tileCount);
    const total = storage(args, "uint", 5);
    const totalRvt = argsRvt && storage(argsRvt, "uint", 5);
    const half = (n - 1) / 2;

    const pick = Fn(() => {
      const sumProc = uint(0).toVar();
      const sumRvt = uint(0).toVar();
      Loop(tileCount, ({ i }) => {
        const t = uint(i);
        const x = float(t.mod(side).mul(TILE)).sub(half), z = float(t.div(side).mul(TILE)).sub(half);
        const lo = vec3(x, height.element(t), z), hi = vec3(x.add(TILE), height.element(t.add(tileCount)), z.add(TILE));
        // A box is outside when its corner farthest along a plane's normal is behind it.
        let inside: THREE.Node<"bool"> | undefined;
        for (let k = 0; k < 6; k++) {
          const plane = view.plane(k);
          const pickCorner = (a: "x" | "y" | "z") => select(plane[a].greaterThanEqual(0), hi[a], lo[a]);
          const corner = vec3(pickCorner("x"), pickCorner("y"), pickCorner("z"));
          const test = plane.xyz.dot(corner).add(plane.w).greaterThanEqual(0);
          inside = inside ? inside.and(test) : test;
        }
        const nearest = max(lo.sub(view.eye), max(view.eye.sub(hi), vec3(0))).length();
        const allowed = view.pixelLimit.mul(max(nearest, float(1))).div(view.pixels);
        const v = uint(0).toVar();
        // Errors never fall as versions coarsen, so the last within the allowance is the coarsest.
        for (let k = 1; k < versions; k++)
          If(view.full.equal(uint(0)).and(error.element(t.mul(versions).add(k)).lessThanEqual(allowed)), () => {
            v.assign(k);
          });
        const k = t.mul(versions).add(v);
        const srcStart = range.element(k.mul(3));
        const totalLen = range.element(k.mul(3).add(1));
        const steepLen = range.element(k.mul(3).add(2));
        const baseMeta = t.mul(4);
        meta.element(baseMeta).assign(sumProc);
        meta.element(baseMeta.add(1)).assign(srcStart);
        meta.element(baseMeta.add(2)).assign(sumRvt);
        meta.element(baseMeta.add(3)).assign(srcStart.add(steepLen));
        version.element(t).assign(uint(versions));
        If(view.full.equal(uint(1)).or(inside!), () => {
          if (totalRvt) {
            const useAllProc = view.full.equal(uint(1)).or(nearest.lessThan(view.rvtNearDist));
            const procLen = select(useAllProc, totalLen, steepLen);
            const rvtLen = totalLen.sub(procLen);
            sumProc.addAssign(procLen);
            sumRvt.addAssign(rvtLen);
          } else {
            sumProc.addAssign(totalLen);
          }
          version.element(t).assign(v);
        });
      });
      total.element(0).assign(sumProc);
      if (totalRvt) totalRvt.element(0).assign(sumRvt);
    })().compute(1);

    // Copy one triangle (3 indices) per thread. When RVT is active, pack both procedural
    // [0 .. procCount) and RVT [procCount .. procCount + rvtCount) into a single compute
    // dispatch (6 storage buffers <= 8 WebGPU limit, 2x fewer threads than dual copy passes).
    const steps = Math.ceil(Math.log2(tileCount)) + 1;
    const copyAt = (
      dstTarget: typeof target,
      base: THREE.Node<"uint">,
      offsetField: number,
      firstField: number,
    ) => {
      const lo = uint(0).toVar(), hi = uint(tileCount - 1).toVar();
      Loop(steps, () => {
        const mid = lo.add(hi).add(1).div(2);
        If(meta.element(mid.mul(4).add(offsetField)).lessThanEqual(base), () => {
          lo.assign(mid);
        }).Else(() => {
          hi.assign(mid.sub(1));
        });
      });
      const loBase = lo.mul(4);
      const src = meta.element(loBase.add(firstField)).add(base.sub(meta.element(loBase.add(offsetField)))).toVar();
      dstTarget.element(base).assign(source.element(src));
      dstTarget.element(base.add(1)).assign(source.element(src.add(1)));
      dstTarget.element(base.add(2)).assign(source.element(src.add(2)));
    };

    if (drawnRvt && totalRvt && argsRvt) {
      const targetRvt = storage(drawnRvt, "uint", count);
      const copyBoth = Fn(() => {
        const idx = instanceIndex.mul(3).toVar();
        const procCount = total.element(0).toVar();
        If(idx.lessThan(procCount), () => {
          copyAt(target, idx, 0, 1);
          Return();
        });
        const rvtBase = idx.sub(procCount).toVar();
        If(rvtBase.greaterThanEqual(totalRvt.element(0)), () => {
          Return();
        });
        copyAt(targetRvt, rvtBase, 2, 3);
      })().compute(count / 3);
      add(pick, copyBoth);
      counts.push({ name: "Land", args, slot: 0, per: 1 / 3, most: count / 3 });
      counts.push({ name: "Land", args: argsRvt, slot: 0, per: 1 / 3, most: 0 });
    } else {
      const copyProc = Fn(() => {
        const base = instanceIndex.mul(3).toVar();
        If(base.greaterThanEqual(total.element(0)), () => {
          Return();
        });
        copyAt(target, base, 0, 1);
      })().compute(count / 3);
      add(pick, copyProc);
      counts.push({ name: "Land", args, slot: 0, per: 1 / 3, most: count / 3 });
    }
    const measured = performance.getEntriesByName("land tiles").at(-1) as PerformanceMeasure | undefined;
    Object.assign(land, { side, versions, lengths, shown, ms: measured?.duration ?? 0, workers: parts });
  }
}
