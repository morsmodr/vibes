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
): SvtTileIndex {
  const span = 2 * halfExtent;
  const tileSpan = span / SVT_GRID;
  const gutterWu = tileSpan * (SVT_GUTTER / SVT_INNER);
  const invTile = SVT_GRID / span;
  const pad = gutterWu + 0.05;

  const tileCounts = new Uint32Array(SVT_TILE_COUNT);
  const tileStarts = new Uint32Array(SVT_TILE_COUNT);

  for (let i = 0; i < arr.length; i += 3) {
    const a = arr[i], b = arr[i + 1], c = arr[i + 2];
    const a3 = a * 3, b3 = b * 3, c3 = c * 3;
    const ax = pa[a3], bx = pa[b3], cx = pa[c3];
    const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
    const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
    const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
    const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
    const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
    const tx0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minX + halfExtent) * invTile)));
    const tx1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
    const tz0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
    const tz1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
    for (let tz = tz0; tz <= tz1; tz++) {
      const row = tz * SVT_GRID;
      for (let tx = tx0; tx <= tx1; tx++) tileCounts[row + tx] += 3;
    }
  }

  let total = 0;
  for (let t = 0; t < SVT_TILE_COUNT; t++) {
    tileStarts[t] = total;
    total += tileCounts[t];
  }
  const packed = new Uint32Array(total);
  const cursor = tileStarts.slice();

  for (let i = 0; i < arr.length; i += 3) {
    const a = arr[i], b = arr[i + 1], c = arr[i + 2];
    const a3 = a * 3, b3 = b * 3, c3 = c * 3;
    const ax = pa[a3], bx = pa[b3], cx = pa[c3];
    const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
    const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
    const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
    const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
    const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
    const tx0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minX + halfExtent) * invTile)));
    const tx1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
    const tz0 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
    const tz1 = Math.max(0, Math.min(SVT_GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
    for (let tz = tz0; tz <= tz1; tz++) {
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

  return { packed, tileStarts, tileCounts };
}
