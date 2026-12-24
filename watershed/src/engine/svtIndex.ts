// Pure TypedArray SVT 16x16 per-tile index builder with zero Three.js dependency,
// allowing terrainDetail workers to pre-partition the 785k-triangle survey off the main thread.

export const SVT_GRID = 16;
export const SVT_TILE_COUNT = SVT_GRID * SVT_GRID;
export const SVT_PAGE_SIZE = 512;
export const SVT_GUTTER = 8;
export const SVT_INNER = SVT_PAGE_SIZE - 2 * SVT_GUTTER;

export interface SvtTileIndex {
  packed: Uint32Array;
  tileStarts: Uint32Array;
  tileCounts: Uint32Array;
}

export function buildSvtTileIndex(
  pa: ArrayLike<number>,
  arr: ArrayLike<number>,
  halfExtent: number,
  part = 0,
  parts = 1,
  tileRowOffsets?: Uint32Array,
): SvtTileIndex {
  const span = 2 * halfExtent;
  const tileSpan = span / SVT_GRID;
  const gutterWu = tileSpan * (SVT_GUTTER / SVT_INNER);
  const invTile = SVT_GRID / span;
  const pad = gutterWu + 0.05;
  const mineRow = (tz: number) => parts <= 1 || tz % parts === part;

  // Build list of index ranges [start, end) to scan. When tileRowOffsets (17 entries, 1 per
  // 16-cell tile row from survey.ts Morton binning) is supplied and parts > 1, only scan rows
  // adjacent (tz - 1 .. tz + 1) to our owned tile rows so each worker scans a fraction of faces.
  const scanRanges: number[] = [];
  if (parts > 1 && tileRowOffsets && tileRowOffsets.length === SVT_GRID + 1) {
    const needed = new Uint8Array(SVT_GRID);
    for (let tz = part; tz < SVT_GRID; tz += parts) {
      if (tz > 0) needed[tz - 1] = 1;
      needed[tz] = 1;
      if (tz + 1 < SVT_GRID) needed[tz + 1] = 1;
    }
    let r = 0;
    while (r < SVT_GRID) {
      if (!needed[r]) { r++; continue; }
      const r0 = r;
      while (r < SVT_GRID && needed[r]) r++;
      const s = tileRowOffsets[r0], e = tileRowOffsets[r];
      if (e > s) scanRanges.push(s, e);
    }
  } else {
    scanRanges.push(0, arr.length);
  }

  const tileCounts = new Uint32Array(SVT_TILE_COUNT);
  const tileStarts = new Uint32Array(SVT_TILE_COUNT);

  for (let rg = 0; rg < scanRanges.length; rg += 2) {
    const start = scanRanges[rg], end = scanRanges[rg + 1];
    for (let i = start; i < end; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const ax = pa[a3], bx = pa[b3], cx = pa[c3];
      const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
      const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
      const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
      const tz0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
      const tz1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
      let anyMine = false;
      for (let tz = tz0; tz <= tz1; tz++) if (mineRow(tz)) { anyMine = true; break; }
      if (!anyMine) continue;
      const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
      const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
      const tx0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minX + halfExtent) * invTile)));
      const tx1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
      for (let tz = tz0; tz <= tz1; tz++) {
        if (!mineRow(tz)) continue;
        const row = tz * SVT_GRID;
        for (let tx = tx0; tx <= tx1; tx++) tileCounts[row + tx] += 3;
      }
    }
  }

  let total = 0;
  for (let t = 0; t < SVT_TILE_COUNT; t++) {
    tileStarts[t] = total;
    total += tileCounts[t];
  }
  const packed = new Uint32Array(total);
  const cursor = tileStarts.slice();

  for (let rg = 0; rg < scanRanges.length; rg += 2) {
    const start = scanRanges[rg], end = scanRanges[rg + 1];
    for (let i = start; i < end; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const ax = pa[a3], bx = pa[b3], cx = pa[c3];
      const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
      const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
      const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
      const tz0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
      const tz1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
      let anyMine = false;
      for (let tz = tz0; tz <= tz1; tz++) if (mineRow(tz)) { anyMine = true; break; }
      if (!anyMine) continue;
      const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
      const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
      const tx0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minX + halfExtent) * invTile)));
      const tx1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
      for (let tz = tz0; tz <= tz1; tz++) {
        if (!mineRow(tz)) continue;
        const row = tz * SVT_GRID;
        for (let tx = tx0; tx <= tx1; tx++) {
          const tid = row + tx;
          const o = cursor[tid];
          packed[o] = a;
          packed[o + 1] = b;
          packed[o + 2] = c;
          cursor[tid] = o + 3;
        }
      }
    }
  }

  return { packed, tileStarts, tileCounts };
}

/** Merge stripe-partitioned SVT tile indices into one canonical 256-tile index (bit-identical to single-thread). */
export function joinSvtTileIndices(partials: SvtTileIndex[]): SvtTileIndex {
  if (partials.length === 1) return partials[0];
  let total = 0;
  for (const p of partials) total += p.packed.length;
  const packed = new Uint32Array(total);
  const tileStarts = new Uint32Array(SVT_TILE_COUNT);
  const tileCounts = new Uint32Array(SVT_TILE_COUNT);
  let at = 0;
  const parts = partials.length;
  for (let tz = 0; tz < SVT_GRID; tz++) {
    const src = partials[tz % parts];
    const row = tz * SVT_GRID;
    for (let tx = 0; tx < SVT_GRID; tx++) {
      const tid = row + tx;
      const len = src.tileCounts[tid];
      tileStarts[tid] = at;
      tileCounts[tid] = len;
      if (len) {
        const s = src.tileStarts[tid];
        packed.set(src.packed.subarray(s, s + len), at);
        at += len;
      }
    }
  }
  return { packed, tileStarts, tileCounts };
}
