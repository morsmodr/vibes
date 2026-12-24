// Coarser versions of the surveyed land, one set per tile of cells.
// Every version re-indexes the same vertices, so colour, wetness, shadow
// and edit updates stay shared with the full mesh. Lattice vertices are
// never removed: the water lies on them, and land above the bed would
// hide a shallow sheet. Tile borders are locked so neighbours at
// different versions meet without cracks.
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { joinSvtTileIndices, type SvtTileIndex } from "../engine/svtIndex.ts";

/** Cells along one side of a tile. */
export const TILE = 16;
/** Largest surface error of each coarser version, in world units. */
export const ERRORS = [0.018, 0.05, 0.12, 0.3, 0.8];
const VERSIONS = ERRORS.length + 1;

export interface Tiles {
  /** Tiles along one side of the map. */
  side: number;
  versions: number;
  /** Indices of every version of every tile, back to back. */
  indices: Uint32Array;
/** Start, total length, and steep-cliff prefix length of tile t, version v at [t * versions + v]. */
  starts: Uint32Array;
  lengths: Uint32Array;
  steepLengths: Uint32Array;
  /** Surface error of tile t, version v in world units. Zero for the full version. */
  errors: Float32Array;
  /** Lowest and highest vertex of each tile. */
  floor: Float32Array;
  ceiling: Float32Array;
  /** Optional prebuilt 16x16 SVT tile index computed off the main thread. */
  svtIndex?: SvtTileIndex;
}

// With 31 texels/wu Sparse Virtual Texturing on steep tiles, only near-vertical sheer
// walls (>76 deg, normal.y < 0.24) need to bypass SVT and stay procedural.
const CLIFF_NORMAL_Y = 0.24;

/** Partition triangles into [steep cliff triangles..., rolling-slope triangles...]. */
function partitionSteep(part: Uint32Array, normal: Float32Array): { indices: Uint32Array; steepCount: number } {
  const n = part.length;
  let steepCount = 0;
  for (let i = 0; i < n; i += 3) {
    const ya = normal[part[i] * 3 + 1];
    const yb = normal[part[i + 1] * 3 + 1];
    const yc = normal[part[i + 2] * 3 + 1];
    if (ya < CLIFF_NORMAL_Y || yb < CLIFF_NORMAL_Y || yc < CLIFF_NORMAL_Y) steepCount += 3;
  }
  if (steepCount === 0 || steepCount === n) return { indices: part, steepCount };
  const out = new Uint32Array(n);
  let s = 0, f = steepCount;
  for (let i = 0; i < n; i += 3) {
    const a = part[i], b = part[i + 1], c = part[i + 2];
    if (normal[a * 3 + 1] < CLIFF_NORMAL_Y || normal[b * 3 + 1] < CLIFF_NORMAL_Y || normal[c * 3 + 1] < CLIFF_NORMAL_Y) {
      out[s++] = a; out[s++] = b; out[s++] = c;
    } else {
      out[f++] = a; out[f++] = b; out[f++] = c;
    }
  }
  return { indices: out, steepCount };
}

/** Build the tiles whose row is part modulo parts, so a pool of workers can share the map. */
export async function buildTiles(
  position: Float32Array,
  normal: Float32Array,
  faces: Uint32Array,
  n: number,
  part = 0,
  parts = 1,
  tileRowOffsets?: Uint32Array,
): Promise<Tiles> {
  await MeshoptSimplifier.ready;
  const side = Math.ceil((n - 1) / TILE), half = (n - 1) / 2;
  const mine = (t: number) => Math.floor(t / side) % parts === part;
  const counts = new Uint32Array(side * side + 1);
  let sorted: Uint32Array;
  if (tileRowOffsets && tileRowOffsets.length === side + 1) {
    // Fast path: survey.ts Morton-sorted faces into contiguous 16-cell tile rows,
    // so this worker scans ONLY its own tile rows instead of all 857k triangles.
    let ownedFaces = 0;
    for (let tz = part; tz < side; tz += parts) ownedFaces += tileRowOffsets[tz + 1] - tileRowOffsets[tz];
    const tileOfOwned = new Uint16Array(ownedFaces / 3);
    let idx = 0;
    for (let tz = part; tz < side; tz += parts) {
      const rowBase = tz * side;
      const start = tileRowOffsets[tz], end = tileRowOffsets[tz + 1];
      for (let f = start; f < end; f += 3) {
        const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3;
        const x = Math.min(n - 2, Math.floor((position[a] + position[b] + position[c]) / 3 + half));
        const t = rowBase + (x >> 4);
        tileOfOwned[idx++] = t;
        counts[t + 1] += 3;
      }
    }
    for (let t = 0; t < side * side; t++) counts[t + 1] += counts[t];
    sorted = new Uint32Array(counts[side * side]);
    const cursor = counts.slice();
    idx = 0;
    for (let tz = part; tz < side; tz += parts) {
      const start = tileRowOffsets[tz], end = tileRowOffsets[tz + 1];
      for (let f = start; f < end; f += 3) {
        const t = tileOfOwned[idx++];
        const o = cursor[t];
        sorted[o] = faces[f];
        sorted[o + 1] = faces[f + 1];
        sorted[o + 2] = faces[f + 2];
        cursor[t] = o + 3;
      }
    }
  } else {
    const tileOf = new Uint16Array(faces.length / 3);
    for (let f = 0; f < faces.length; f += 3) {
      const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3;
      const x = Math.min(n - 2, Math.floor((position[a] + position[b] + position[c]) / 3 + half));
      const z = Math.min(n - 2, Math.floor((position[a + 2] + position[b + 2] + position[c + 2]) / 3 + half));
      const t = Math.floor(z / TILE) * side + Math.floor(x / TILE);
      tileOf[f / 3] = t;
      if (mine(t)) counts[t + 1] += 3;
    }
    for (let t = 0; t < side * side; t++) counts[t + 1] += counts[t];
    sorted = new Uint32Array(counts[side * side]);
    const cursor = counts.slice();
    for (let f = 0; f < faces.length; f += 3) if (mine(tileOf[f / 3])) sorted.set(faces.subarray(f, f + 3), (cursor[tileOf[f / 3]] += 3) - 3);
  }

  const pieces: Uint32Array[] = [];
  const starts = new Uint32Array(side * side * VERSIONS), lengths = new Uint32Array(side * side * VERSIONS);
  const steepLengths = new Uint32Array(side * side * VERSIONS);
  const errors = new Float32Array(side * side * VERSIONS);
  const floor = new Float32Array(side * side).fill(Infinity), ceiling = new Float32Array(side * side).fill(-Infinity);
  const local = new Int32Array(position.length / 3).fill(-1);
  let total = 0;
  function push(t: number, v: number, part: Uint32Array, error: number) {
    const { indices: partitioned, steepCount } = partitionSteep(part, normal);
    starts[t * VERSIONS + v] = total;
    lengths[t * VERSIONS + v] = partitioned.length;
    steepLengths[t * VERSIONS + v] = steepCount;
    errors[t * VERSIONS + v] = error;
    pieces.push(partitioned);
    total += partitioned.length;
  }
  for (let t = 0; t < side * side; t++) {
    if (!mine(t)) continue;
    const full = sorted.subarray(counts[t], counts[t + 1]);
    push(t, 0, full, 0);
    // A compact copy keeps each call proportional to the tile, not the map.
    const ids: number[] = [];
    const compact = new Uint32Array(full.length);
    for (let i = 0; i < full.length; i++) {
      const g = full[i];
      if (local[g] < 0) local[g] = ids.push(g) - 1;
      compact[i] = local[g];
    }
    const points = new Float32Array(ids.length * 3), normals = new Float32Array(ids.length * 3), lock = new Uint8Array(ids.length);
    for (let i = 0; i < ids.length; i++) {
      const g = ids[i];
      points.set(position.subarray(g * 3, g * 3 + 3), i * 3);
      normals.set(normal.subarray(g * 3, g * 3 + 3), i * 3);
      lock[i] = g < n * n ? 1 : 0;
      floor[t] = Math.min(floor[t], position[g * 3 + 1]);
      ceiling[t] = Math.max(ceiling[t], position[g * 3 + 1]);
      local[g] = -1;
    }
    let previous = full.length;
    for (let v = 1; v < VERSIONS; v++) {
      const [coarse, error] = full.length
        ? MeshoptSimplifier.simplifyWithAttributes(compact, points, 3, normals, 3, [0.5, 0.5, 0.5], lock, 0, ERRORS[v - 1], ["LockBorder", "ErrorAbsolute"])
        : [compact, 0];
      // A version that saves little is not worth a switch.
      if (coarse.length > previous * 0.85) {
        for (const table of [starts, lengths, steepLengths, errors]) table[t * VERSIONS + v] = table[t * VERSIONS + v - 1];
        continue;
      }
      previous = coarse.length;
      const part = new Uint32Array(coarse.length);
      for (let i = 0; i < coarse.length; i++) part[i] = ids[coarse[i]];
      push(t, v, part, Math.max(error, errors[t * VERSIONS + v - 1]));
    }
  }
  const indices = new Uint32Array(total);
  let at = 0;
  for (const part of pieces) {
    indices.set(part, at);
    at += part.length;
  }
  return { side, versions: VERSIONS, indices, starts, lengths, steepLengths, errors, floor, ceiling };
}

/** Join the parts built by a pool into one set, in tile order. */
export function joinTiles(parts: Tiles[]): Tiles {
  const { side, versions } = parts[0], tiles = side * side;
  const joined: Tiles = {
    side, versions,
    indices: new Uint32Array(parts.reduce((sum, p) => sum + p.indices.length, 0)),
    starts: new Uint32Array(tiles * versions), lengths: new Uint32Array(tiles * versions),
    steepLengths: new Uint32Array(tiles * versions),
    errors: new Float32Array(tiles * versions), floor: new Float32Array(tiles), ceiling: new Float32Array(tiles),
  };
  let at = 0;
  for (let t = 0; t < tiles; t++) {
    const p = parts[Math.floor(t / side) % parts.length], k = t * versions;
    joined.floor[t] = p.floor[t];
    joined.ceiling[t] = p.ceiling[t];
    // Versions alias earlier ones, so copy each distinct range once.
    for (let v = 0; v < versions; v++) {
      joined.lengths[k + v] = p.lengths[k + v];
      joined.steepLengths[k + v] = p.steepLengths[k + v];
      joined.errors[k + v] = p.errors[k + v];
      if (v && p.starts[k + v] === p.starts[k + v - 1]) {
        joined.starts[k + v] = joined.starts[k + v - 1];
        continue;
      }
      joined.indices.set(p.indices.subarray(p.starts[k + v], p.starts[k + v] + p.lengths[k + v]), at);
      joined.starts[k + v] = at;
      at += p.lengths[k + v];
    }
  }
  const svtPartials = parts.map((p) => p.svtIndex);
  const svtIndex = svtPartials.every((s): s is SvtTileIndex => !!s)
    ? joinSvtTileIndices(svtPartials)
    : svtPartials.find((s): s is SvtTileIndex => !!s);
  return { ...joined, indices: new Uint32Array(joined.indices.buffer, 0, at), ...(svtIndex ? { svtIndex } : {}) };
}
