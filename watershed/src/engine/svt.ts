// Sparse Virtual Texturing (SVT) Adaptive Page Pool for Playable Valley Terrain.
//
// Combines a permanent 2048x2048 Tier-0 fallback MRT cache (~8 texels/wu across the full valley)
// with a 4096x4096 Tier-1 physical page pool (8x8 = 64 LRU slots of 512x512 with 8px gutters,
// delivering 31.1 texels/wu = 3.2 cm/texel on visible near-camera & steep cliff tiles).
//
// Key v3 optimizations:
// - Depth-free heightfield MRT RenderTargets (-80 MiB VRAM, zero 64 MiB depth clears).
// - Per-tile index slices (~3.5k tris/tile instead of 896k = ~250x fewer vertices per slot bake).
// - Per-slot mipmap generation (mips 0..3 via a 512^2 scratch MRT target + copyTextureToTexture,
//   skipping 24 full-4096^2 mipmap render passes = ~64x less mip bandwidth on orbit!).
// - +18% LRU priority stickiness preventing rank-64 page thrashing during gentle orbiting.
// - Progressive cold-load Tier-1 streaming (1-2 micro-tiles/frame during descent, 0 prepare() stall).

import * as THREE from "three/webgpu";
import { dFdx, dFdy, dot, float, Fn, If, ivec2, mix, normalWorldGeometry, normalize, positionWorld, smoothstep, texture, textureLoad, transformNormalToView, uv, vec2, vec3, vec4 } from "three/tsl";
import { groundLight, storm } from "../view/atmosphere.ts";
import { computeWallNormal } from "../view/ground.ts";
import { active as raking, look as R } from "../view/high-water/preview.ts";
import { basin, integrated } from "../view/place.ts";
import { photographic } from "../view/quality.ts";
import { occlusion } from "../view/studyMode.ts";
import { surfaceRecipe } from "../view/sunbreak.ts";
import { habitat } from "../view/topsoil.ts";
import { FastFrustum } from "./cull.ts";

const GRID = 16;
const TILE_COUNT = GRID * GRID;
const SLOTS_PER_AXIS = 8;
const SLOT_COUNT = SLOTS_PER_AXIS * SLOTS_PER_AXIS; // 64 high-res physical pages
const PAGE_SIZE = 512;
const ATLAS_SIZE = SLOTS_PER_AXIS * PAGE_SIZE; // 4096
const GUTTER = 8;
const INNER = PAGE_SIZE - 2 * GUTTER; // 496 usable texels per tile (~31.1 texels/wu)
const FALLBACK_RES = 2048;
const COPY_MIPS = 4; // mips 0 (512), 1 (256), 2 (128), 3 (64) — matches maxGrad = 4 / ATLAS_SIZE

interface TileBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  minNormalY: number;
}

interface SlotState {
  tileId: number; // -1 if free
  lastUsedFrame: number;
  priority: number;
  dirty: boolean;
}

export interface SparseVirtualTerrain {
  readonly halfExtent: number;
  readonly fallbackTarget: THREE.RenderTarget;
  readonly physicalTarget: THREE.RenderTarget;
  readonly pageTable: THREE.DataTexture;
  refreshBounds(n: number, cell: number, heights: Float32Array, normals: THREE.BufferAttribute): void;
  invalidate(worldRect?: { minX: number; maxX: number; minZ: number; maxZ: number }): void;
  prepareTileIndex(geo: THREE.BufferGeometry): void;
  compileBake(renderer: THREE.WebGPURenderer, mesh: THREE.Mesh, bakeMat: THREE.NodeMaterial): Promise<void>;
  bakePending(
    renderer: THREE.WebGPURenderer,
    camera: THREE.Camera,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    options?: { skipTier1?: boolean; maxPages?: number },
  ): number;
  dispose(): void;
}

function makeMrtTarget(resolution: number, autoMips = true): THREE.RenderTarget {
  const rt = new THREE.RenderTarget(resolution, resolution, {
    count: 2,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
  });
  for (const tex of rt.textures) {
    tex.anisotropy = 4;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.mipmapsAutoUpdate = autoMips;
  }
  return rt;
}

function applySurfaceLighting(incident: THREE.Node<"vec3">) {
  if (!photographic) return incident;
  const p = positionWorld, n = normalWorldGeometry;
  const steep = smoothstep(0.08, 0.57, n.y.oneMinus()).mul(smoothstep(4, 17, p.y));
  const indirect = vec3(0.72, 0.81, 0.98).mul(surfaceRecipe.fill).mul(steep.mul(0.6).add(0.4));
  const dusk = smoothstep(0.04, 0.8, dot(incident, vec3(0.2126, 0.7152, 0.0722))).oneMinus();
  const bounceLight = vec3(0.95, 0.83, 0.78).mul(surfaceRecipe.bounce).mul(dusk);
  return incident.add(indirect).add(bounceLight);
}

export function createSparseVirtualTerrain(halfExtent: number): SparseVirtualTerrain {
  const span = 2 * halfExtent;
  const tileSpan = span / GRID;
  const gutterWu = tileSpan * (GUTTER / INNER);

  const fallbackTarget = makeMrtTarget(FALLBACK_RES, true);
  // Physical 4096^2 atlas receives per-slot mips 0..3 copied from the 512^2 scratch slotTarget,
  // avoiding 24 full-4096^2 mipmap render passes whenever a tile streams in.
  const physicalTarget = makeMrtTarget(ATLAS_SIZE, false);
  const slotTarget = makeMrtTarget(PAGE_SIZE, true);

  // Pre-allocated copy regions/positions for mips 0..3 (zero per-frame GC).
  const mipBoxes = Array.from({ length: COPY_MIPS }, (_, m) => {
    const dim = PAGE_SIZE >> m;
    return new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(dim, dim));
  });
  const dstPos = new THREE.Vector2();

  // 16x16 indirection table: R = slotX (0..7), G = slotY (0..7), B = resident (0 or 255), A = 255
  const pageData = new Uint8Array(TILE_COUNT * 4);
  for (let i = 0; i < TILE_COUNT; i++) pageData[4 * i + 3] = 255;
  const pageTable = new THREE.DataTexture(pageData, GRID, GRID, THREE.RGBAFormat, THREE.UnsignedByteType);
  pageTable.minFilter = THREE.NearestFilter;
  pageTable.magFilter = THREE.NearestFilter;
  pageTable.generateMipmaps = false;
  pageTable.needsUpdate = true;

  const tiles: TileBounds[] = Array.from({ length: TILE_COUNT }, (_, id) => {
    const tx = id % GRID;
    const tz = Math.floor(id / GRID);
    return {
      minX: -halfExtent + tx * tileSpan,
      maxX: -halfExtent + (tx + 1) * tileSpan,
      minZ: -halfExtent + tz * tileSpan,
      maxZ: -halfExtent + (tz + 1) * tileSpan,
      minY: -10,
      maxY: 120,
      minNormalY: 0,
    };
  });

  const tileToSlot = new Int16Array(TILE_COUNT).fill(-1);
  const slots: SlotState[] = Array.from({ length: SLOT_COUNT }, () => ({
    tileId: -1,
    lastUsedFrame: -1,
    priority: 0,
    dirty: false,
  }));

  // Per-tile index partition of the survey geometry (~3.5k tris/tile vs 896k full mesh).
  let indexedGeoSource: THREE.BufferGeometry | null = null;
  let tileGeo: THREE.BufferGeometry | null = null;
  const tileStarts = new Uint32Array(TILE_COUNT);
  const tileCounts = new Uint32Array(TILE_COUNT);

  let fallbackDirtyFull = true;
  let fallbackDirtyRect: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  let physicalInitialized = false;
  let hasBakedAnyTier1 = false;
  let hasLandedBurst = false;
  let lastTeleport = false;
  let frameCounter = 0;
  let lastEvalCamX = NaN, lastEvalCamY = NaN, lastEvalCamZ = NaN;
  const lastEvalMat = new THREE.Matrix4();
  const curEvalMat = new THREE.Matrix4();
  const camPos = new THREE.Vector3();
  const frustum = new FastFrustum();

  const bakeScene = new THREE.Scene();
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000);
  orthoCam.position.set(0, 600, 0);
  orthoCam.up.set(0, 0, -1);
  orthoCam.lookAt(0, 0, 0);
  orthoCam.updateMatrixWorld();

  const clearNeutral = new THREE.Color(0.5, 0.5, 0.5);
  const savedClear = new THREE.Color();

  const placeholderGeo = new THREE.BufferGeometry();
  const placeholderMat = new THREE.NodeMaterial();
  const proxy = new THREE.Mesh(placeholderGeo, placeholderMat);
  proxy.frustumCulled = false;
  proxy.matrixAutoUpdate = false;
  bakeScene.add(proxy);

  const candidates: { tileId: number; priority: number }[] = [];

  function disposeTileGeo() {
    if (!tileGeo) return;
    // Detach borrowed vertex attributes owned by mesh.geometry before disposing tileGeo's index buffer.
    for (const name of Object.keys(tileGeo.attributes)) tileGeo.deleteAttribute(name);
    tileGeo.dispose();
    tileGeo = null;
  }

  function ensureTileIndex(geo: THREE.BufferGeometry) {
    if (indexedGeoSource === geo && tileGeo) return;
    disposeTileGeo();
    const rawIdx = geo.getIndex();
    const pos = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!rawIdx || !pos) return;
    const arr = rawIdx.array;
    const pa = pos.array;
    const invTile = GRID / span;
    const pad = gutterWu + 0.05;

    tileCounts.fill(0);
    // Pass 1: count overlapping triangles per tile (including 8px gutter).
    for (let i = 0; i < arr.length; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const ax = pa[a3], bx = pa[b3], cx = pa[c3];
      const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
      const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
      const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
      const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
      const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
      const tx0 = Math.max(0, Math.min(GRID - 1, Math.floor((minX + halfExtent) * invTile)));
      const tx1 = Math.max(0, Math.min(GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
      const tz0 = Math.max(0, Math.min(GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
      const tz1 = Math.max(0, Math.min(GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
      for (let tz = tz0; tz <= tz1; tz++) {
        const row = tz * GRID;
        for (let tx = tx0; tx <= tx1; tx++) tileCounts[row + tx] += 3;
      }
    }

    let total = 0;
    for (let t = 0; t < TILE_COUNT; t++) {
      tileStarts[t] = total;
      total += tileCounts[t];
    }
    const packed = new Uint32Array(total);
    const cursor = tileStarts.slice();

    // Pass 2: scatter triangle indices into contiguous per-tile ranges.
    for (let i = 0; i < arr.length; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const ax = pa[a3], bx = pa[b3], cx = pa[c3];
      const az = pa[a3 + 2], bz = pa[b3 + 2], cz = pa[c3 + 2];
      const minX = (ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)) - pad;
      const maxX = (ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)) + pad;
      const minZ = (az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz)) - pad;
      const maxZ = (az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz)) + pad;
      const tx0 = Math.max(0, Math.min(GRID - 1, Math.floor((minX + halfExtent) * invTile)));
      const tx1 = Math.max(0, Math.min(GRID - 1, Math.floor((maxX + halfExtent) * invTile)));
      const tz0 = Math.max(0, Math.min(GRID - 1, Math.floor((minZ + halfExtent) * invTile)));
      const tz1 = Math.max(0, Math.min(GRID - 1, Math.floor((maxZ + halfExtent) * invTile)));
      for (let tz = tz0; tz <= tz1; tz++) {
        const row = tz * GRID;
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

    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr);
    g.setIndex(new THREE.BufferAttribute(packed, 1));
    tileGeo = g;
    indexedGeoSource = geo;
  }

  function refreshBounds(n: number, cell: number, heights: Float32Array, normals: THREE.BufferAttribute) {
    const half = (n - 1) * cell * 0.5;
    for (let id = 0; id < TILE_COUNT; id++) {
      tiles[id].minY = Infinity;
      tiles[id].maxY = -Infinity;
      tiles[id].minNormalY = 1;
    }
    for (let z = 0; z < n; z++) {
      const wz = z * cell - half;
      const tz = Math.min(GRID - 1, Math.max(0, Math.floor(((wz + halfExtent) / span) * GRID)));
      const row = z * n;
      for (let x = 0; x < n; x++) {
        const wx = x * cell - half;
        const tx = Math.min(GRID - 1, Math.max(0, Math.floor(((wx + halfExtent) / span) * GRID)));
        const idx = row + x;
        const h = heights[idx];
        const ny = normals.getY(idx);
        const tb = tiles[tz * GRID + tx];
        if (h < tb.minY) tb.minY = h;
        if (h > tb.maxY) tb.maxY = h;
        if (ny < tb.minNormalY) tb.minNormalY = ny;
      }
    }
    for (let id = 0; id < TILE_COUNT; id++) {
      if (!Number.isFinite(tiles[id].minY)) {
        tiles[id].minY = 0;
        tiles[id].maxY = 1;
      }
    }
  }

  function invalidate(worldRect?: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    if (!worldRect) {
      fallbackDirtyFull = true;
      fallbackDirtyRect = null;
      for (let s = 0; s < SLOT_COUNT; s++) {
        if (slots[s].tileId >= 0) slots[s].dirty = true;
      }
      hasBakedAnyTier1 = false;
      hasLandedBurst = false;
      return;
    }

    if (
      worldRect.maxX < -halfExtent ||
      worldRect.minX > halfExtent ||
      worldRect.maxZ < -halfExtent ||
      worldRect.minZ > halfExtent
    ) {
      return;
    }

    if (!fallbackDirtyFull) {
      if (!fallbackDirtyRect) {
        fallbackDirtyRect = { ...worldRect };
      } else {
        fallbackDirtyRect.minX = Math.min(fallbackDirtyRect.minX, worldRect.minX);
        fallbackDirtyRect.maxX = Math.max(fallbackDirtyRect.maxX, worldRect.maxX);
        fallbackDirtyRect.minZ = Math.min(fallbackDirtyRect.minZ, worldRect.minZ);
        fallbackDirtyRect.maxZ = Math.max(fallbackDirtyRect.maxZ, worldRect.maxZ);
      }
    }

    const pad = gutterWu + 1.0;
    for (let id = 0; id < TILE_COUNT; id++) {
      const slotIdx = tileToSlot[id];
      if (slotIdx < 0) continue;
      const tb = tiles[id];
      if (
        worldRect.maxX < tb.minX - pad ||
        worldRect.minX > tb.maxX + pad ||
        worldRect.maxZ < tb.minZ - pad ||
        worldRect.minZ > tb.maxZ + pad
      ) {
        continue;
      }
      slots[slotIdx].dirty = true;
    }
  }

  function allocateNeededPages(camera: THREE.Camera): boolean {
    curEvalMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    const camShiftSq =
      (camPos.x - lastEvalCamX) ** 2 +
      (camPos.y - lastEvalCamY) ** 2 +
      (camPos.z - lastEvalCamZ) ** 2;
    lastTeleport = !Number.isFinite(camShiftSq) || camShiftSq > 2500;
    const needScan = !hasBakedAnyTier1 || lastTeleport || camShiftSq > 9 || !curEvalMat.equals(lastEvalMat);
    if (!needScan) return false;

    lastEvalCamX = camPos.x;
    lastEvalCamY = camPos.y;
    lastEvalCamZ = camPos.z;
    lastEvalMat.copy(curEvalMat);

    frustum.update(camera);
    candidates.length = 0;
    for (let id = 0; id < TILE_COUNT; id++) {
      const tb = tiles[id];
      if (!frustum.intersectsBox(tb.minX - 2, tb.minY - 2, tb.minZ - 2, tb.maxX + 2, tb.maxY + 2, tb.maxZ + 2)) {
        continue;
      }
      const qx = camPos.x < tb.minX ? tb.minX - camPos.x : camPos.x > tb.maxX ? camPos.x - tb.maxX : 0;
      const qy = camPos.y < tb.minY ? tb.minY - camPos.y : camPos.y > tb.maxY ? camPos.y - tb.maxY : 0;
      const qz = camPos.z < tb.minZ ? tb.minZ - camPos.z : camPos.z > tb.maxZ ? camPos.z - tb.maxZ : 0;
      const dist = Math.sqrt(qx * qx + qy * qy + qz * qz);
      const isSteep = tb.minNormalY < 0.72;
      if (!isSteep && dist > 220) continue;
      // +18% hysteresis stickiness for already-resident pages prevents rank-64 thrashing during gentle orbit.
      const stickiness = tileToSlot[id] >= 0 ? 1.18 : 1.0;
      const weight = (isSteep ? 2.4 : 1.0) * stickiness;
      candidates.push({ tileId: id, priority: weight / (dist + 12) });
    }

    candidates.sort((a, b) => b.priority - a.priority);
    const keepCount = Math.min(SLOT_COUNT, candidates.length);
    let tableChanged = false;

    for (let i = 0; i < keepCount; i++) {
      const tid = candidates[i].tileId;
      const existing = tileToSlot[tid];
      if (existing >= 0) {
        slots[existing].lastUsedFrame = frameCounter;
        slots[existing].priority = candidates[i].priority;
      }
    }

    for (let i = 0; i < keepCount; i++) {
      const tid = candidates[i].tileId;
      if (tileToSlot[tid] >= 0) continue;

      let bestSlot = -1;
      let oldestFrame = Infinity;
      for (let s = 0; s < SLOT_COUNT; s++) {
        if (slots[s].tileId < 0) {
          bestSlot = s;
          break;
        }
        if (slots[s].lastUsedFrame < oldestFrame) {
          oldestFrame = slots[s].lastUsedFrame;
          bestSlot = s;
        }
      }
      if (bestSlot < 0 || slots[bestSlot].lastUsedFrame === frameCounter) break;

      const evicted = slots[bestSlot].tileId;
      if (evicted >= 0) {
        tileToSlot[evicted] = -1;
        pageData[4 * evicted + 2] = 0;
        tableChanged = true;
      }

      slots[bestSlot].tileId = tid;
      slots[bestSlot].lastUsedFrame = frameCounter;
      slots[bestSlot].priority = candidates[i].priority;
      slots[bestSlot].dirty = true;
      tileToSlot[tid] = bestSlot;
      pageData[4 * tid + 0] = bestSlot % SLOTS_PER_AXIS;
      pageData[4 * tid + 1] = Math.floor(bestSlot / SLOTS_PER_AXIS);
      pageData[4 * tid + 2] = 0;
      tableChanged = true;
    }

    if (tableChanged) pageTable.needsUpdate = true;
    return true;
  }

  async function compileBake(
    renderer: THREE.WebGPURenderer,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
  ): Promise<void> {
    const prevTarget = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.enabled;
    proxy.geometry = mesh.geometry;
    proxy.material = bakeMat;
    proxy.matrix.copy(mesh.matrixWorld);
    proxy.matrixWorld.copy(mesh.matrixWorld);
    renderer.shadowMap.enabled = false;
    try {
      renderer.setRenderTarget(fallbackTarget);
      await renderer.compileAsync(bakeScene, orthoCam);
    } finally {
      renderer.shadowMap.enabled = prevShadow;
      renderer.setRenderTarget(prevTarget);
    }
  }

  function bakePending(
    renderer: THREE.WebGPURenderer,
    camera: THREE.Camera,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    options?: { skipTier1?: boolean; maxPages?: number },
  ): number {
    frameCounter++;
    const skipTier1 = !!options?.skipTier1;
    if (!skipTier1) allocateNeededPages(camera);

    const dirtySlots: number[] = [];
    if (!skipTier1) {
      for (let s = 0; s < SLOT_COUNT; s++) {
        if (slots[s].tileId >= 0 && slots[s].dirty) dirtySlots.push(s);
      }
      if (dirtySlots.length > 1) dirtySlots.sort((a, b) => slots[b].priority - slots[a].priority);
    }

    // Progressive pacing: stream 2 micro-tiles/frame during live arrival descent or smooth orbit,
    // and burst up to 32 micro-tiles (~110k tris total, ~2ms) on ?still/early-skip landings or teleports.
    const landed = typeof document !== "undefined" && document.documentElement.dataset.landed === "true";
    const needLandedBurst = landed && (!hasLandedBurst || lastTeleport);
    const defaultBudget = options?.maxPages ?? (needLandedBurst ? 32 : 2);
    const pagesToBake = skipTier1 ? 0 : Math.min(dirtySlots.length, defaultBudget);
    const needFallback = fallbackDirtyFull || fallbackDirtyRect !== null;

    if (!needFallback && pagesToBake === 0) return 0;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap.enabled;
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(savedClear);

    proxy.material = bakeMat;
    proxy.matrix.copy(mesh.matrixWorld);
    proxy.matrixWorld.copy(mesh.matrixWorld);

    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;

    let bakedCount = 0;
    let bakedPhysical = 0;
    try {
      // 1. Update Tier-0 fallback 2048x2048 MRT cache (depth-free heightfield render).
      if (needFallback) {
        proxy.geometry = mesh.geometry;
        orthoCam.left = -halfExtent;
        orthoCam.right = halfExtent;
        orthoCam.top = halfExtent;
        orthoCam.bottom = -halfExtent;
        orthoCam.updateProjectionMatrix();

        const useScissor = !fallbackDirtyFull && fallbackDirtyRect !== null;
        if (useScissor && fallbackDirtyRect) {
          const pad = 12;
          const x0 = Math.min(FALLBACK_RES - 1, Math.max(0, Math.floor(((fallbackDirtyRect.minX + halfExtent) / span) * FALLBACK_RES) - pad));
          const x1 = Math.min(FALLBACK_RES, Math.max(x0 + 1, Math.ceil(((fallbackDirtyRect.maxX + halfExtent) / span) * FALLBACK_RES) + pad));
          const y0 = Math.min(FALLBACK_RES - 1, Math.max(0, Math.floor(((fallbackDirtyRect.minZ + halfExtent) / span) * FALLBACK_RES) - pad));
          const y1 = Math.min(FALLBACK_RES, Math.max(y0 + 1, Math.ceil(((fallbackDirtyRect.maxZ + halfExtent) / span) * FALLBACK_RES) + pad));
          fallbackTarget.scissorTest = true;
          fallbackTarget.scissor.set(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        } else {
          fallbackTarget.scissorTest = false;
        }
        fallbackTarget.viewport.set(0, 0, FALLBACK_RES, FALLBACK_RES);

        renderer.setRenderTarget(fallbackTarget);
        renderer.setClearColor(clearNeutral, 1.0);
        if (!useScissor) renderer.clear(true, false, false);
        renderer.render(bakeScene, orthoCam);

        fallbackTarget.scissorTest = false;
        fallbackDirtyFull = false;
        fallbackDirtyRect = null;
        bakedCount++;
      }

      // 2. Bake pending Tier-1 512x512 physical pages using per-tile index slices (~3.5k tris)
      // into the 512x512 scratch MRT target (auto-generating mips 0..3 in 64x less work),
      // then copy mips 0..3 into the 4096x4096 physical atlas slot.
      if (pagesToBake > 0) {
        ensureTileIndex(mesh.geometry);
        if (!physicalInitialized) {
          physicalTarget.scissorTest = false;
          physicalTarget.viewport.set(0, 0, ATLAS_SIZE, ATLAS_SIZE);
          renderer.setRenderTarget(physicalTarget);
          renderer.setClearColor(clearNeutral, 1.0);
          renderer.clear(true, false, false);
          physicalInitialized = true;
        }

        const srcTex0 = slotTarget.textures[0];
        const srcTex1 = slotTarget.textures[1];
        const dstTex0 = physicalTarget.textures[0];
        const dstTex1 = physicalTarget.textures[1];
        slotTarget.scissorTest = false;
        slotTarget.viewport.set(0, 0, PAGE_SIZE, PAGE_SIZE);

        for (let i = 0; i < pagesToBake; i++) {
          const s = dirtySlots[i];
          const tid = slots[s].tileId;
          const tb = tiles[tid];
          const sx = s % SLOTS_PER_AXIS;
          const sy = Math.floor(s / SLOTS_PER_AXIS);

          orthoCam.left = tb.minX - gutterWu;
          orthoCam.right = tb.maxX + gutterWu;
          // orthoCam.up = (0, 0, -1), so camera +Y aligns with -worldZ.
          orthoCam.top = -(tb.minZ - gutterWu);
          orthoCam.bottom = -(tb.maxZ + gutterWu);
          orthoCam.updateProjectionMatrix();

          if (tileGeo && tileCounts[tid] > 0) {
            tileGeo.setDrawRange(tileStarts[tid], tileCounts[tid]);
            proxy.geometry = tileGeo;
          } else {
            proxy.geometry = mesh.geometry;
          }

          renderer.setRenderTarget(slotTarget);
          renderer.setClearColor(clearNeutral, 1.0);
          renderer.clear(true, false, false);
          renderer.render(bakeScene, orthoCam);

          // WebGPU top-down Y convention matches RenderTarget viewport & pageUV orientation (SVT is WebGPU-only).
          for (let m = 0; m < COPY_MIPS; m++) {
            const dim = PAGE_SIZE >> m;
            dstPos.set(sx * dim, sy * dim);
            renderer.copyTextureToTexture(srcTex0, dstTex0, mipBoxes[m], dstPos, m, m);
            renderer.copyTextureToTexture(srcTex1, dstTex1, mipBoxes[m], dstPos, m, m);
          }

          slots[s].dirty = false;
          pageData[4 * tid + 0] = sx;
          pageData[4 * tid + 1] = sy;
          pageData[4 * tid + 2] = 255;
          bakedCount++;
          bakedPhysical++;
        }

        hasBakedAnyTier1 = true;
        if (options?.maxPages === undefined && landed) hasLandedBurst = true;
      }
    } finally {
      fallbackTarget.scissorTest = false;
      physicalTarget.scissorTest = false;
      slotTarget.scissorTest = false;
      if (bakedPhysical > 0) pageTable.needsUpdate = true;
      renderer.shadowMap.enabled = prevShadow;
      renderer.setClearColor(savedClear, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }

    return bakedCount;
  }

  function dispose() {
    fallbackTarget.dispose();
    physicalTarget.dispose();
    slotTarget.dispose();
    pageTable.dispose();
    disposeTileGeo();
    placeholderGeo.dispose();
    placeholderMat.dispose();
  }

  return { halfExtent, fallbackTarget, physicalTarget, pageTable, refreshBounds, invalidate, prepareTileIndex: ensureTileIndex, compileBake, bakePending, dispose };
}

/**
 * Runtime Sparse Virtual Texturing PBR material for playable valley terrain.
 * Uses Tier-1 512x512 physical pages (~31.1 texels/wu) on visible steep/near tiles and
 * falls back seamlessly to Tier-0 2048x2048 (~8 texels/wu) on distant flat tiles.
 */
export function createPlayableSvtMaterial(
  svt: SparseVirtualTerrain,
  liveWet: THREE.Node<"float">,
): THREE.MeshStandardNodeMaterial {
  const half = svt.halfExtent;
  const span = 2 * half;
  const invSpan = 1 / span;
  const tileSpan = span / GRID;
  const invTileSpan = 1 / tileSpan;

  const p = positionWorld;
  const uv0 = vec2(p.x.add(half).mul(invSpan), p.z.add(half).mul(invSpan));
  const dx0 = dFdx(uv0);
  const dy0 = dFdy(uv0);

  const gridPos = p.xz.add(half).mul(invTileSpan);
  const tileCoord = gridPos.floor().clamp(0, GRID - 1);
  const rawLocal = gridPos.sub(tileCoord);
  // Inset outer valley-perimeter edges by 4 texels (matching maxGrad = 4 / ATLAS_SIZE)
  // so perimeter tiles never sample uncovered gutter pixels outside [-half, +half].
  const edgePad = 4 / INNER;
  const minLX = tileCoord.x.lessThan(0.5).select(float(edgePad), float(0));
  const maxLX = tileCoord.x.greaterThan(GRID - 1.5).select(float(1 - edgePad), float(1));
  const minLZ = tileCoord.y.lessThan(0.5).select(float(edgePad), float(0));
  const maxLZ = tileCoord.y.greaterThan(GRID - 1.5).select(float(1 - edgePad), float(1));
  const local = vec2(rawLocal.x.clamp(minLX, maxLX), rawLocal.y.clamp(minLZ, maxLZ));

  const page = textureLoad(svt.pageTable, ivec2(tileCoord));
  const hasPage = page.z.greaterThan(0.5);
  const slotOrigin = page.xy.mul(255).add(0.5).floor().mul(1 / SLOTS_PER_AXIS);
  const pageUV = slotOrigin.add(local.mul(INNER / ATLAS_SIZE).add(GUTTER / ATLAS_SIZE));

  // Scale continuous uv0 derivatives to physical atlas UV space and clamp to mip <= 2.5
  // so trilinear/anisotropic filtering never reads past the 8px per-page gutter or mips 0..3.
  const gradScale = (INNER / ATLAS_SIZE) * GRID;
  const maxGrad = 4 / ATLAS_SIZE;
  const dxP = dx0.mul(gradScale).clamp(-maxGrad, maxGrad);
  const dyP = dy0.mul(gradScale).clamp(-maxGrad, maxGrad);

  const albedoSample = Fn(() => {
    const out = vec4(0).toVar();
    If(hasPage, () => {
      out.assign(texture(svt.physicalTarget.textures[0], pageUV).grad(dxP, dyP));
    }).Else(() => {
      out.assign(texture(svt.fallbackTarget.textures[0], uv0).grad(dx0, dy0));
    });
    return out;
  })();

  const normalSample = Fn(() => {
    const out = vec4(0.5, 0.5, 0.5, 1.0).toVar();
    If(hasPage, () => {
      out.assign(texture(svt.physicalTarget.textures[1], pageUV).grad(dxP, dyP));
    }).Else(() => {
      out.assign(texture(svt.fallbackTarget.textures[1], uv0).grad(dx0, dy0));
    });
    return out;
  })();

  const rockMask = smoothstep(0.08, 0.35, normalWorldGeometry.y.oneMinus());
  const stormMul = mix(float(1), storm.mul(-0.32).add(1), rockMask);
  const pigment = albedoSample.rgb.mul(albedoSample.rgb).mul(4.0).mul(liveWet.mul(-0.47).add(1)).mul(stormMul);
  const roughness = mix(albedoSample.a.max(0.32), float(0.42), liveWet.max(rockMask.mul(storm)).mul(0.81)).max(0.32);
  const pores = normalSample.a.max(0.35);

  const wallNormal = computeWallNormal();
  const normalDelta = normalSample.rgb.mul(2.0).sub(1.0);
  const finalNormal = normalize(wallNormal.add(normalDelta));

  const incident = applySurfaceLighting(basin ? groundLight.mul(vec3(0.81, 0.96, 1.13)) : groundLight);
  const baseApprox = pigment.div(pores.mul(0.52).add(0.48));
  let bounce: THREE.Node<"vec3"> = vec3(0);
  if (occlusion) {
    const border = uv().sub(0.5).abs();
    const edge = integrated ? smoothstep(0.445, 0.5, border.x.max(border.y)).oneMinus() : float(1);
    const siteR = texture(habitat, p.xz.div(256).add(0.5)).r;
    bounce = baseApprox
      .mul(basin ? vec3(0.16, 0.075, 0.043) : vec3(0.046, 0.063, 0.080))
      .mul(siteR)
      .mul(edge)
      .mul(storm.mul(-0.82).add(1));
  }
  if (raking) {
    const warmth = basin ? vec3(1, 0.62, 0.44) : vec3(0.86, 1, 0.96);
    const floor = float(30).sub(p.y).div(25).clamp().mul(R.bounceFloor);
    bounce = bounce.add(baseApprox.mul(warmth).mul(floor).mul(storm.mul(-0.6).add(1)));
  }

  const material = new THREE.MeshStandardNodeMaterial();
  material.normalNode = transformNormalToView(finalNormal);
  material.colorNode = pigment.mul(incident);
  material.roughnessNode = roughness;
  material.aoNode = pores;
  material.emissiveNode = bounce;
  return material;
}
