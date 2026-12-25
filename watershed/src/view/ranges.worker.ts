// Dedicated Web Worker for building outer mountain range geometry and spatial culling buckets
// off the main thread, with fast IndexedDB read-through caching for instant repeat visits.
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { width } from "../reach/domain.ts";
import { RANGES_BUCKETS } from "../engine/buckets.ts";
import { readCache, writeCache } from "../engine/valleyCache.ts";
import { buildRangesGeometry, type RangesBuildInput, type RangesBuildOutput, type Refine } from "./ranges.build.ts";
import { carveSize } from "./carveSize.ts";

export interface RangesWorkerResult extends RangesBuildOutput {
  fromCache?: boolean;
  cacheKey?: string;
  /** The rings are out. A finer cut of the same land follows them. */
  more?: boolean;
}

// The land now follows the ground and the traced rivers as well as the seed.
function fingerprint({ heights, outerBed, original, rivers }: RangesBuildInput) {
  let a = 0x811c9dc5, b = 0x1b873593;
  const add = (data?: Float32Array) => {
    if (!data) return;
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length);
    for (let i = 0; i < words.length; i++) {
      a = Math.imul(a ^ words[i], 0x01000193);
      a ^= a >>> 15;
      b = Math.imul(b + words[i], 0x85ebca6b) ^ (b >>> 13);
    }
  };
  add(heights);
  add(outerBed);
  add(original);
  if (rivers) {
    add(rivers.lift);
    for (const { path } of rivers.threads) add(path);
    add(Float32Array.from(rivers.mouths.flat().flatMap((m) => [m.center, m.radius, m.depth])));
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function isValidCachedRanges(v: RangesBuildOutput | null, { withBuckets, outerBed, outlets, carve }: RangesBuildInput): v is RangesBuildOutput {
  if (!v) return false;
  if (
    !(v.position instanceof Float32Array) ||
    !(v.normal instanceof Float32Array) ||
    !(v.color instanceof Float32Array) ||
    !(v.riverbed instanceof Float32Array) ||
    !(v.exposure instanceof Float32Array) ||
    !(v.indices instanceof Uint16Array || v.indices instanceof Uint32Array)
  ) return false;
  const posLen = v.position.length;
  if (posLen === 0 || posLen % 3 !== 0) return false;
  const verts = posLen / 3;
  if (
    v.normal.length !== posLen ||
    v.color.length !== posLen ||
    v.riverbed.length !== verts ||
    v.exposure.length !== verts ||
    v.indices.length === 0 ||
    v.indices.length % 3 !== 0
  ) return false;
  if (carve && v.lines?.length !== 4 * carveSize * carveSize) return false;
  if (carve && !(v.rings instanceof Float32Array && v.relief instanceof Uint8Array && v.relief.length === 4 * carveSize * carveSize)) return false;
  if (withBuckets) {
    if (
      !v.bucketData ||
      !Array.isArray(v.bucketData.buckets) ||
      v.bucketData.buckets.length !== RANGES_BUCKETS ||
      !(v.bucketData.sourceIndices instanceof Uint32Array) ||
      v.bucketData.sourceIndices.length !== v.indices.length
    ) return false;
  }
  if (outerBed && outlets) {
    if (
      !(v.plants?.trees instanceof Float32Array) ||
      !(v.plants.scrub instanceof Float32Array) ||
      !(v.banks instanceof Float32Array) ||
      !(v.washes instanceof Uint8Array) ||
      v.banks.length !== width * width ||
      v.washes.length !== width * width
    ) return false;
  }
  return true;
}

export type RangesWorkerRequest =
  | (RangesBuildInput & { type?: "build" })
  | { type: "persist" };

let pendingPersist: { cacheKey: string; snapshot: RangesBuildOutput } | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

function flushPersist() {
  if (fallbackTimer !== undefined) {
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  }
  const job = pendingPersist;
  pendingPersist = null;
  if (job) void writeCache(job.cacheKey, job.snapshot).finally(() => self.close());
  else self.close();
}

async function receive({ data }: MessageEvent<RangesWorkerRequest>) {
  if (data.type === "persist") {
    flushPersist();
    return;
  }
  const cacheKey = `ranges:${data.key}:${data.n}:${data.withBuckets ? 1 : 0}:${data.outerBed ? 1 : 0}:${data.rim ? 1 : 0}:${data.carve ? 1 : 0}:${fingerprint(data)}`;
  const cached = data.skipCache ? null : await readCache<RangesBuildOutput>(cacheKey);
  const fromCache = isValidCachedRanges(cached, data);
  let refine: Refine | undefined;
  const built = fromCache ? cached : buildRangesGeometry(data, data.carve ? (then) => { refine = then; } : undefined);
  let snapshot = fromCache ? null : copy(built);
  send({ ...built, fromCache, cacheKey: fromCache ? cacheKey : undefined, more: !!refine });
  if (refine && snapshot) {
    await MeshoptSimplifier.ready;
    const finer = refine(snapshot);
    snapshot = copy(finer);
    send(finer);
  }
  if (snapshot) {
    // Wait for explicit post-landing "persist" signal so the ~20 MB IDB write never hitches
    // the 60 fps arrival flight (25 s safety timeout for headless ?still pages).
    pendingPersist = { cacheKey, snapshot };
    fallbackTimer = setTimeout(flushPersist, 25000);
  } else {
    self.close();
  }
}

function copy(built: RangesBuildOutput): RangesBuildOutput {
  return {
    position: built.position.slice(),
    normal: built.normal.slice(),
    color: built.color.slice(),
    riverbed: built.riverbed.slice(),
    exposure: built.exposure.slice(),
    indices: built.indices.slice(),
    boundingSphere: built.boundingSphere?.slice() as [number, number, number, number] | undefined,
    bucketData: built.bucketData
      ? { buckets: built.bucketData.buckets, sourceIndices: built.bucketData.sourceIndices.slice() }
      : undefined,
    banks: built.banks?.slice(),
    washes: built.washes?.slice(),
    plants: built.plants && { trees: built.plants.trees.slice(), scrub: built.plants.scrub.slice() },
    relief: built.relief?.slice(),
    lines: built.lines?.slice(),
    rings: built.rings?.slice(),
  };
}

function send(result: RangesWorkerResult) {
  const transfers: Transferable[] = [
    result.position.buffer,
    result.normal.buffer,
    result.color.buffer,
    result.riverbed.buffer,
    result.exposure.buffer,
    result.indices.buffer,
  ];
  if (result.bucketData) transfers.push(result.bucketData.sourceIndices.buffer);
  if (result.banks) transfers.push(result.banks.buffer);
  if (result.washes) transfers.push(result.washes.buffer);
  if (result.plants) transfers.push(result.plants.trees.buffer, result.plants.scrub.buffer);
  if (result.relief) transfers.push(result.relief.buffer);
  if (result.lines) transfers.push(result.lines.buffer);
  if (result.rings) transfers.push(result.rings.buffer);
  self.postMessage(result, transfers);
}
// Rethrow outside the promise, or the page never hears of it and waits for ever.
self.onmessage = (event: MessageEvent<RangesWorkerRequest>) =>
  void receive(event).catch((error) => setTimeout(() => { throw error; }));
