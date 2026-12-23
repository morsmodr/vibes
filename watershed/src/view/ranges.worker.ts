// Dedicated Web Worker for building outer mountain range geometry and spatial culling buckets
// off the main thread, with fast IndexedDB read-through caching for instant repeat visits.
import { RANGES_RADIAL, RANGES_SECTORS } from "../engine/buckets.ts";
import { readCache, writeCache } from "../engine/valleyCache.ts";
import { buildRangesGeometry, type RangesBuildInput, type RangesBuildOutput } from "./ranges.build.ts";

export interface RangesWorkerResult extends RangesBuildOutput {
  fromCache?: boolean;
}

const EXPECTED_BUCKETS = RANGES_RADIAL * RANGES_SECTORS;

function isValidCachedRanges(v: RangesBuildOutput | null, withBuckets: boolean): v is RangesBuildOutput {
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
  if (withBuckets) {
    if (
      !v.bucketData ||
      !Array.isArray(v.bucketData.buckets) ||
      v.bucketData.buckets.length !== EXPECTED_BUCKETS ||
      !(v.bucketData.sourceIndices instanceof Uint32Array) ||
      v.bucketData.sourceIndices.length !== v.indices.length
    ) return false;
  }
  return true;
}

self.onmessage = async ({ data }: MessageEvent<RangesBuildInput>) => {
  const cacheKey = `ranges:${data.key}:${data.n}:${data.withBuckets ? 1 : 0}:${data.outerBed ? 1 : 0}:${data.rim ? 1 : 0}`;
  const cached = await readCache<RangesBuildOutput>(cacheKey);
  const fromCache = isValidCachedRanges(cached, data.withBuckets);
  const built = fromCache ? cached : buildRangesGeometry(data);
  const snapshot: RangesBuildOutput | null = fromCache
    ? null
    : {
        position: built.position.slice(),
        normal: built.normal.slice(),
        color: built.color.slice(),
        riverbed: built.riverbed.slice(),
        exposure: built.exposure.slice(),
        indices: built.indices.slice(),
        bucketData: built.bucketData
          ? { buckets: built.bucketData.buckets, sourceIndices: built.bucketData.sourceIndices.slice() }
          : undefined,
      };
  const result: RangesWorkerResult = { ...built, fromCache };
  const transfers: Transferable[] = [
    result.position.buffer,
    result.normal.buffer,
    result.color.buffer,
    result.riverbed.buffer,
    result.exposure.buffer,
    result.indices.buffer,
  ];
  if (result.bucketData) transfers.push(result.bucketData.sourceIndices.buffer);
  self.postMessage(result, transfers);
  if (snapshot) {
    // Write to IndexedDB entirely off the main thread after cold-load handoff completes.
    setTimeout(() => void writeCache(cacheKey, snapshot).finally(() => self.close()), 2200);
  } else {
    self.close();
  }
};
