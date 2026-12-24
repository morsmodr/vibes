// Shared Tiles payload types and structural validator (zero Three.js dependency)
// so sim.worker.ts can read tiles:${key}:256 from IndexedDB off the main thread
// in parallel with survey:${key} at t = 0.
import { SVT_TILE_COUNT, type SvtTileIndex } from "./svtIndex.ts";

export interface Tiles {
  side: number;
  versions: number;
  indices: Uint32Array;
  starts: Uint32Array;
  lengths: Uint32Array;
  steepLengths: Uint32Array;
  errors: Float32Array;
  floor: Float32Array;
  ceiling: Float32Array;
  svtIndex?: SvtTileIndex;
}

export function isValidCachedTiles(v: Tiles | null | undefined): v is Tiles {
  if (!v) return false;
  if (
    !Number.isInteger(v.side) ||
    v.side <= 0 ||
    !Number.isInteger(v.versions) ||
    v.versions <= 0 ||
    !(v.indices instanceof Uint32Array) ||
    !(v.starts instanceof Uint32Array) ||
    !(v.lengths instanceof Uint32Array) ||
    !(v.steepLengths instanceof Uint32Array) ||
    !(v.errors instanceof Float32Array) ||
    !(v.floor instanceof Float32Array) ||
    !(v.ceiling instanceof Float32Array) ||
    !v.svtIndex ||
    !(v.svtIndex.packed instanceof Uint32Array) ||
    !(v.svtIndex.tileStarts instanceof Uint32Array) ||
    !(v.svtIndex.tileCounts instanceof Uint32Array)
  ) return false;
  const tileCount = v.side * v.side;
  const slots = tileCount * v.versions;
  return (
    v.indices.length > 0 &&
    v.indices.length % 3 === 0 &&
    v.starts.length === slots &&
    v.lengths.length === slots &&
    v.steepLengths.length === slots &&
    v.errors.length === slots &&
    v.floor.length === tileCount &&
    v.ceiling.length === tileCount &&
    v.svtIndex.packed.length > 0 &&
    v.svtIndex.packed.length % 3 === 0 &&
    v.svtIndex.tileStarts.length === SVT_TILE_COUNT &&
    v.svtIndex.tileCounts.length === SVT_TILE_COUNT
  );
}

export function tileTransferables(t: Tiles): Transferable[] {
  const list: Transferable[] = [
    t.indices.buffer,
    t.starts.buffer,
    t.lengths.buffer,
    t.steepLengths.buffer,
    t.errors.buffer,
    t.floor.buffer,
    t.ceiling.buffer,
  ];
  if (t.svtIndex) {
    list.push(t.svtIndex.packed.buffer, t.svtIndex.tileStarts.buffer, t.svtIndex.tileCounts.buffer);
  }
  return list;
}
