// Spatial Culling & Index Compaction Primitives.
//
// Provides tight 6-plane frustum culling, spatial bucket index compaction,
// and front-to-back distance sorting with bitmask + camera-shift upload throttling.

import * as THREE from "three/webgpu";

export interface SpatialBucket {
  id: number;
  start: number;
  count: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  cx: number;
  cy: number;
  cz: number;
  minNormalY: number;
}

export class FastFrustum {
  readonly planes = new Float32Array(24);
  private readonly projScreen = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();

  update(camera: THREE.Camera): void {
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen, camera.coordinateSystem, camera.reversedDepth);
    for (let i = 0; i < 6; i++) {
      const p = this.frustum.planes[i];
      const o = i * 4;
      this.planes[o] = p.normal.x;
      this.planes[o + 1] = p.normal.y;
      this.planes[o + 2] = p.normal.z;
      this.planes[o + 3] = p.constant;
    }
  }

  intersectsBox(
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
  ): boolean {
    const p = this.planes;
    for (let i = 0; i < 24; i += 4) {
      const nx = p[i], ny = p[i + 1], nz = p[i + 2], d = p[i + 3];
      const px = nx > 0 ? maxX : minX;
      const py = ny > 0 ? maxY : minY;
      const pz = nz > 0 ? maxZ : minZ;
      if (nx * px + ny * py + nz * pz + d < 0) return false;
    }
    return true;
  }
}

export class CompactedMeshIndex {
  readonly buckets: SpatialBucket[];
  readonly sourceIndices: Uint32Array;
  readonly totalIndices: number;
  private readonly liveIndices: Uint32Array;
  private readonly indexAttr: THREE.BufferAttribute;
  private readonly distSq: Float32Array;
  private readonly lastMask: Uint32Array;
  private readonly curMask: Uint32Array;
  private readonly lastNearMask: Uint32Array;
  private readonly curNearMask: Uint32Array;
  private readonly lastShadowMask: Uint32Array;
  private readonly curShadowMask: Uint32Array;
  private lastSortCamX = Infinity;
  private lastSortCamY = Infinity;
  private lastSortCamZ = Infinity;
  private showingFull = false;

  constructor(
    geometry: THREE.BufferGeometry,
    bucketCount: number,
    classifyTriangle: (a: number, b: number, c: number, pos: THREE.BufferAttribute, norm?: THREE.BufferAttribute) => number,
    private readonly frontToBack = true,
  ) {
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const norm = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const rawIndex = geometry.getIndex();
    if (!rawIndex) throw new Error("CompactedMeshIndex requires an indexed BufferGeometry");
    const raw = rawIndex.array;
    const triCount = Math.floor(raw.length / 3);

    const counts = new Uint32Array(bucketCount);
    const triBucket = new Uint16Array(triCount);
    for (let t = 0; t < triCount; t++) {
      const a = raw[t * 3], b = raw[t * 3 + 1], c = raw[t * 3 + 2];
      const bid = Math.max(0, Math.min(bucketCount - 1, classifyTriangle(a, b, c, pos, norm)));
      triBucket[t] = bid;
      counts[bid] += 3;
    }

    const offsets = new Uint32Array(bucketCount);
    let cursor = 0;
    const buckets: SpatialBucket[] = [];
    for (let b = 0; b < bucketCount; b++) {
      offsets[b] = cursor;
      buckets.push({
        id: b,
        start: cursor,
        count: counts[b],
        minX: Infinity, minY: Infinity, minZ: Infinity,
        maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
        cx: 0, cy: 0, cz: 0,
        minNormalY: 1,
      });
      cursor += counts[b];
    }

    const source = new Uint32Array(cursor);
    const write = offsets.slice();
    for (let t = 0; t < triCount; t++) {
      const bid = triBucket[t];
      const dst = write[bid];
      source[dst] = raw[t * 3];
      source[dst + 1] = raw[t * 3 + 1];
      source[dst + 2] = raw[t * 3 + 2];
      write[bid] = dst + 3;
    }

    this.buckets = buckets;
    this.sourceIndices = source;
    this.totalIndices = cursor;
    this.liveIndices = new Uint32Array(source);
    this.indexAttr = new THREE.BufferAttribute(this.liveIndices, 1);
    this.distSq = new Float32Array(bucketCount);
    const maskWords = Math.ceil(bucketCount / 32);
    this.lastMask = new Uint32Array(maskWords);
    this.curMask = new Uint32Array(maskWords);
    this.lastNearMask = new Uint32Array(maskWords);
    this.curNearMask = new Uint32Array(maskWords);
    this.lastShadowMask = new Uint32Array(maskWords);
    this.curShadowMask = new Uint32Array(maskWords);
    this.showingFull = true;

    geometry.setIndex(this.indexAttr);
    geometry.setDrawRange(0, cursor);
    this.refreshBounds(geometry);
  }

  refreshBounds(geometry: THREE.BufferGeometry): void {
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const norm = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const pa = pos.array;
    const na = norm?.array;
    const src = this.sourceIndices;
    for (let b = 0; b < this.buckets.length; b++) {
      const bk = this.buckets[b];
      if (bk.count === 0) continue;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let minNy = 1;
      const end = bk.start + bk.count;
      for (let i = bk.start; i < end; i++) {
        const vi3 = src[i] * 3;
        const x = pa[vi3], y = pa[vi3 + 1], z = pa[vi3 + 2];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
        if (na) {
          const ny = na[vi3 + 1];
          if (ny < minNy) minNy = ny;
        }
      }
      bk.minX = minX; bk.minY = minY; bk.minZ = minZ;
      bk.maxX = maxX; bk.maxY = maxY; bk.maxZ = maxZ;
      bk.cx = (minX + maxX) * 0.5;
      bk.cy = (minY + maxY) * 0.5;
      bk.cz = (minZ + maxZ) * 0.5;
      bk.minNormalY = minNy;
    }
  }

  cullAndSplit(
    nearGeo: THREE.BufferGeometry,
    farGeo: THREE.BufferGeometry,
    farLive: Uint32Array,
    farIndexAttr: THREE.BufferAttribute,
    frustum: FastFrustum,
    camX: number,
    camY: number,
    camZ: number,
    isNearBucket: (bk: SpatialBucket, distSq: number) => boolean,
    margin = 2,
    unshadowedFar?: {
      geo: THREE.BufferGeometry;
      live: Uint32Array;
      indexAttr: THREE.BufferAttribute;
      isShadowed: (bk: SpatialBucket) => boolean;
    },
  ): { nearIndices: number; farIndices: number; farUnshadowedIndices: number; visibleBuckets: number; totalBuckets: number } {
    const nearOrder: number[] = [];
    const farOrder: number[] = [];
    const farNoShadowOrder: number[] = [];
    const distSq = this.distSq;
    const curMask = this.curMask;
    const curNearMask = this.curNearMask;
    const curShadowMask = this.curShadowMask;
    curMask.fill(0);
    curNearMask.fill(0);
    curShadowMask.fill(0);

    let nonEmptyBuckets = 0;
    for (let b = 0; b < this.buckets.length; b++) {
      const bk = this.buckets[b];
      if (bk.count === 0) continue;
      nonEmptyBuckets++;
      if (
        !frustum.intersectsBox(
          bk.minX - margin, bk.minY - margin, bk.minZ - margin,
          bk.maxX + margin, bk.maxY + margin, bk.maxZ + margin,
        )
      ) {
        continue;
      }
      curMask[b >>> 5] |= 1 << (b & 31);
      const dx = bk.cx - camX, dy = bk.cy - camY, dz = bk.cz - camZ;
      distSq[b] = dx * dx + dy * dy + dz * dz;
      const qx = camX < bk.minX ? bk.minX - camX : camX > bk.maxX ? camX - bk.maxX : 0;
      const qy = camY < bk.minY ? bk.minY - camY : camY > bk.maxY ? camY - bk.maxY : 0;
      const qz = camZ < bk.minZ ? bk.minZ - camZ : camZ > bk.maxZ ? camZ - bk.maxZ : 0;
      const minD2 = qx * qx + qy * qy + qz * qz;
      if (isNearBucket(bk, minD2)) {
        curNearMask[b >>> 5] |= 1 << (b & 31);
        nearOrder.push(b);
      } else if (unshadowedFar && !unshadowedFar.isShadowed(bk)) {
        farNoShadowOrder.push(b);
      } else {
        curShadowMask[b >>> 5] |= 1 << (b & 31);
        farOrder.push(b);
      }
    }

    let maskChanged = this.showingFull;
    if (!maskChanged) {
      for (let i = 0; i < curMask.length; i++) {
        if (
          curMask[i] !== this.lastMask[i] ||
          curNearMask[i] !== this.lastNearMask[i] ||
          curShadowMask[i] !== this.lastShadowMask[i]
        ) {
          maskChanged = true;
          break;
        }
      }
    }
    const camShiftSq =
      (camX - this.lastSortCamX) ** 2 +
      (camY - this.lastSortCamY) ** 2 +
      (camZ - this.lastSortCamZ) ** 2;
    const needSort = this.frontToBack && camShiftSq > 576;

    if (!maskChanged && !needSort) {
      return {
        nearIndices: nearGeo.drawRange.count,
        farIndices: farGeo.drawRange.count,
        farUnshadowedIndices: unshadowedFar ? unshadowedFar.geo.drawRange.count : 0,
        visibleBuckets: nearOrder.length + farOrder.length + farNoShadowOrder.length,
        totalBuckets: nonEmptyBuckets,
      };
    }

    if (this.frontToBack) {
      if (nearOrder.length > 1) nearOrder.sort((a, b) => distSq[a] - distSq[b]);
      if (farOrder.length > 1) farOrder.sort((a, b) => distSq[a] - distSq[b]);
      if (farNoShadowOrder.length > 1) farNoShadowOrder.sort((a, b) => distSq[a] - distSq[b]);
      this.lastSortCamX = camX;
      this.lastSortCamY = camY;
      this.lastSortCamZ = camZ;
    }

    const src = this.sourceIndices;
    const nearDst = this.liveIndices;
    let nearOut = 0;
    for (let i = 0; i < nearOrder.length; i++) {
      const bk = this.buckets[nearOrder[i]];
      nearDst.set(src.subarray(bk.start, bk.start + bk.count), nearOut);
      nearOut += bk.count;
    }
    nearGeo.setDrawRange(0, nearOut);
    if (nearOut > 0) {
      this.indexAttr.clearUpdateRanges();
      this.indexAttr.addUpdateRange(0, nearOut);
      this.indexAttr.needsUpdate = true;
    }

    let farOut = 0;
    for (let i = 0; i < farOrder.length; i++) {
      const bk = this.buckets[farOrder[i]];
      farLive.set(src.subarray(bk.start, bk.start + bk.count), farOut);
      farOut += bk.count;
    }
    farGeo.setDrawRange(0, farOut);
    if (farOut > 0) {
      farIndexAttr.clearUpdateRanges();
      farIndexAttr.addUpdateRange(0, farOut);
      farIndexAttr.needsUpdate = true;
    }

    let farNoShadowOut = 0;
    if (unshadowedFar) {
      for (let i = 0; i < farNoShadowOrder.length; i++) {
        const bk = this.buckets[farNoShadowOrder[i]];
        unshadowedFar.live.set(src.subarray(bk.start, bk.start + bk.count), farNoShadowOut);
        farNoShadowOut += bk.count;
      }
      unshadowedFar.geo.setDrawRange(0, farNoShadowOut);
      if (farNoShadowOut > 0) {
        unshadowedFar.indexAttr.clearUpdateRanges();
        unshadowedFar.indexAttr.addUpdateRange(0, farNoShadowOut);
        unshadowedFar.indexAttr.needsUpdate = true;
      }
    }

    this.lastMask.set(curMask);
    this.lastNearMask.set(curNearMask);
    this.lastShadowMask.set(curShadowMask);
    this.showingFull = false;
    return {
      nearIndices: nearOut,
      farIndices: farOut,
      farUnshadowedIndices: farNoShadowOut,
      visibleBuckets: nearOrder.length + farOrder.length + farNoShadowOrder.length,
      totalBuckets: nonEmptyBuckets,
    };
  }

  showAll(geometry: THREE.BufferGeometry): void {
    if (this.showingFull) return;
    this.liveIndices.set(this.sourceIndices);
    geometry.setDrawRange(0, this.totalIndices);
    this.indexAttr.clearUpdateRanges();
    this.indexAttr.addUpdateRange(0, this.totalIndices);
    this.indexAttr.needsUpdate = true;
    this.showingFull = true;
    this.lastMask.fill(0xffffffff);
    this.lastNearMask.fill(0xffffffff);
    this.lastShadowMask.fill(0xffffffff);
  }
}
