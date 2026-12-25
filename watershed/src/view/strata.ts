import * as THREE from "three/webgpu";
import { cameraPosition, dFdx, dFdy, dot, length, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { seededRandom } from "../random.ts";
import { basin, key } from "./place.ts";
import {
  fetchSurfaceBlob,
  fullSurfacesGate,
  fullSurfacesReleased,
  progressiveSurfaces,
  releaseSurfaceBlob,
  surfaceLods,
  surfaces,
} from "./startup.ts";

export interface AssetTextureEntry {
  texture: THREE.Texture;
  ready: Promise<void>;
  fullReady: Promise<void>;
  isFullApplied(): boolean;
  hasPendingFull(): boolean;
  applyFull(): boolean;
  disposePending(): void;
}

// Decode valley surface maps off the main thread when createImageBitmap is available
// so image decompression never stalls the arrival clouds or preview descent.
// Uses a non-blocking THREE.Texture (version 0 until decoded) so module evaluation
// and WebGPU initialization never wait behind network image downloads.
function fallbackCanvas(rgba: readonly [number, number, number, number]): HTMLCanvasElement | OffscreenCanvas {
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  c.width = c.height = 1;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (ctx) {
    ctx.fillStyle = `rgba(${rgba[0]},${rgba[1]},${rgba[2]},${rgba[3] / 255})`;
    ctx.fillRect(0, 0, 1, 1);
  }
  return c;
}

async function decodeSurfaceBitmap(href: string, priority: "auto" | "low"): Promise<ImageBitmap> {
  try {
    const blob = await fetchSurfaceBlob(href, priority);
    return await createImageBitmap(blob, { imageOrientation: "flipY" });
  } finally {
    releaseSurfaceBlob(href);
  }
}

export function loadImageIntoTexture(
  href: string,
  tex: THREE.Texture,
  fallbackRgba: readonly [number, number, number, number] = [128, 128, 128, 255],
  lodHref?: string,
): AssetTextureEntry {
  if (!progressiveSurfaces || !lodHref || fullSurfacesReleased() || typeof createImageBitmap !== "function") {
    let done = false;
    const load = async () => {
      if (typeof createImageBitmap === "function") {
        try {
          const bitmap = await decodeSurfaceBitmap(href, "low");
          tex.image = bitmap;
          tex.flipY = false;
          tex.needsUpdate = true;
          done = true;
          return;
        } catch {
          /* fall through to TextureLoader */
        }
      }
      const loaded = await new THREE.TextureLoader().loadAsync(href);
      tex.image = loaded.image;
      tex.flipY = loaded.flipY;
      tex.needsUpdate = true;
      done = true;
    };
    const ready = load().catch(() => {
      // Keep the procedural surface playable if an optional map is offline.
      tex.image = fallbackCanvas(fallbackRgba);
      tex.flipY = false;
      tex.needsUpdate = true;
      done = true;
    });
    return {
      texture: tex,
      ready,
      fullReady: ready,
      isFullApplied: () => done,
      hasPendingFull: () => false,
      applyFull: () => false,
      disposePending: () => {},
    };
  }

  // 2-tier progressive streaming: unblock Frame 0 as soon as the tiny 256² WebP LOD decodes,
  // then stream the full 1024² map in the background and hot-swap cleanly via tex.dispose().
  // If any LOD fails (4G drop / unsupported WebP / offline), break the full-res gate for that
  // single entry immediately so assetsReady can never deadlock behind watershed-live.
  let fullApplied = false;
  let disposed = false;
  let pendingFull: ImageBitmap | null = null;
  let resolveReady!: () => void;
  let readyResolved = false;
  const markReady = () => {
    if (!readyResolved) {
      readyResolved = true;
      resolveReady();
    }
  };
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  let markLodFailed!: () => void;
  const lodFailed = new Promise<void>((resolve) => {
    markLodFailed = resolve;
  });

  const lodDone = decodeSurfaceBitmap(lodHref, "auto")
    .then((bitmap) => {
      if (disposed || fullApplied) {
        bitmap.close();
        return;
      }
      tex.image = bitmap;
      tex.flipY = false;
      tex.needsUpdate = true;
      markReady();
    })
    .catch(() => {
      markLodFailed();
    });

  const fullReady = Promise.race([fullSurfacesGate, lodFailed])
    .then(() => decodeSurfaceBitmap(href, "low"))
    .then((bitmap) => {
      if (disposed) {
        bitmap.close();
        return;
      }
      if (!tex.image) {
        // Full-res arrived before LOD (or LOD failed): apply directly with zero swap needed.
        tex.image = bitmap;
        tex.flipY = false;
        tex.needsUpdate = true;
        fullApplied = true;
        markReady();
        return;
      }
      pendingFull = bitmap;
      markReady();
    })
    .catch(async () => {
      if (disposed) return;
      await lodDone;
      if (disposed) return;
      if (!tex.image) {
        try {
          const loaded = await new THREE.TextureLoader().loadAsync(href);
          if (disposed) return;
          tex.image = loaded.image;
          tex.flipY = loaded.flipY;
          tex.needsUpdate = true;
        } catch {
          if (disposed) return;
          tex.image = fallbackCanvas(fallbackRgba);
          tex.flipY = false;
          tex.needsUpdate = true;
        }
      }
      fullApplied = true;
      markReady();
    });

  return {
    texture: tex,
    ready,
    fullReady,
    isFullApplied: () => fullApplied,
    hasPendingFull: () => pendingFull !== null,
    applyFull() {
      const bitmap = pendingFull;
      if (!bitmap) return false;
      pendingFull = null;
      const prev = tex.image;
      // Always dispose() before changing texture dimensions: Three r187 may have already uploaded
      // the 256² texture implicitly during compileAsync() even if initTexture() was not called yet.
      tex.dispose();
      tex.image = bitmap;
      tex.flipY = false;
      tex.needsUpdate = true;
      if (typeof ImageBitmap !== "undefined" && prev instanceof ImageBitmap) prev.close();
      fullApplied = true;
      return true;
    },
    disposePending() {
      disposed = true;
      if (pendingFull) {
        pendingFull.close();
        pendingFull = null;
      }
    },
  };
}

function pendingTile(url: URL, lodUrl: URL) {
  const map = new THREE.Texture();
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.flipY = false;
  return loadImageIntoTexture(url.href, map, [128, 128, 128, 255], lodUrl.href);
}

const [rockEntry, soilEntry] = surfaces.map((url, i) => pendingTile(url, surfaceLods[i]));
const rock = rockEntry.texture;
const soil = soilEntry.texture;
export const strataTextures: readonly AssetTextureEntry[] = [rockEntry, soilEntry];
export const strataReady: Promise<void> = Promise.all([rockEntry.ready, soilEntry.ready]).then(() => {});
export const strataFullReady: Promise<void> = Promise.all([rockEntry.fullReady, soilEntry.fullReady]).then(() => {});

// Each material projection owns its offsets, weights and continuous mip
// gradients. Reuse it for every channel so a colour patch cannot repeat
// independently of its relief, moisture response or occlusion.
// On cliffs and on fine grit use a continuous warp. No patch boundaries,
// and each additional material channel costs one filtered sample.
function offsetMap() {
  const size = 128,
    stride = 8;
  const rand = seededRandom(key ^ 0x720178);
  const data = new Uint8Array(size * size * 2);
  const count = size / stride;
  const coarse = Float32Array.from({ length: count * count * 2 }, rand);
  const at = (x: number, y: number, k: number) => coarse[((y % count) * count + (x % count)) * 2 + k];
  const { smoothstep, lerp } = THREE.MathUtils;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = Math.floor(x / stride),
        j = Math.floor(y / stride);
      const u = smoothstep(x / stride - i, 0, 1),
        v = smoothstep(y / stride - j, 0, 1);
      for (let k = 0; k < 2; k++)
        data[(y * size + x) * 2 + k] = Math.round(
          255 * lerp(lerp(at(i, j, k), at(i + 1, j, k), u), lerp(at(i, j + 1, k), at(i + 1, j + 1, k), u), v),
        );
    }
  const map = new THREE.DataTexture(data, size, size, THREE.RGFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}
let offsetsCache: THREE.DataTexture | undefined;
function getOffsets() {
  return (offsetsCache ??= offsetMap());
}
const patchSeed = uniform((key % 997) / 997);
function projection(uv: THREE.Node<"vec2">) {
  const skew = vec2(uv.x.mul(0.84).sub(uv.y.mul(0.46)), uv.y.mul(0.84).add(uv.x.mul(0.46)));
  const warped = uv.add(texture(getOffsets(), skew.mul(0.052)).rg.sub(0.5).mul(0.53));
  return (map: THREE.Texture, centered = false) => {
    const value = texture(map, warped);
    return centered ? value.sub(0.5) : value;
  };
}

// A photograph laid edge to edge shows as woven cloth from the air. Slide it
// to a new origin along the contours of a slow, wandering field, and blend
// from each origin into the next. The mip choice follows the unbroken
// coordinates, so the slides leave no seams. Two reads, no third for the field.
export function wandering(uv: THREE.Node<"vec2">) {
  const dx = dFdx(uv), dy = dFdy(uv);
  const course = sin(uv.x.mul(2.13).add(sin(uv.y.mul(1.31)).mul(1.9)))
    .add(sin(uv.y.mul(1.71).add(sin(uv.x.mul(1.13)).mul(2.3)).add(2))).mul(4.4).add(12);
  const step = course.floor(), t = course.fract().smoothstep(0.22, 0.78);
  const origin = (i: THREE.Node<"float">) => uv.add(vec2(i.mul(0.6180), i.mul(0.7549)).add(patchSeed).fract());
  const a = origin(step), b = origin(step.add(1));
  return (map: THREE.Texture, centered = false) => {
    const value = mix(texture(map, a).grad(dx, dy), texture(map, b).grad(dx, dy), t);
    // Two blended photographs lose contrast half way. Give it back.
    return centered ? value.sub(0.5).div(t.mul(t).add(t.oneMinus().mul(t.oneMinus())).sqrt()) : value;
  };
}

// Soil has distinctive large patches. Mix three independent origins.
function patches(uv: THREE.Node<"vec2">) {
  const dx = dFdx(uv), dy = dFdy(uv);
  // Skew into an equilateral lattice. The two corners on the diagonal
  // belong to both triangles. The sign picks the third corner.
  const skew = uv.y.mul(1 / Math.sqrt(3));
  const grid = vec2(uv.x.sub(skew), skew.mul(2)).mul(2.68);
  const cell = grid.floor(), f = grid.fract();
  const edge = f.x.add(f.y).sub(1);
  const corner = edge.greaterThan(0).select(1, 0);
  function patch(id: THREE.Node<"vec2">) {
    const hash = vec2(dot(id, vec2(0.06711, 0.83569)), dot(id, vec2(0.6134, 0.2377))).add(patchSeed).fract();
    const shift = hash.mul(hash.add(2.4)).mul(9.14).fract();
    return uv.add(shift);
  }
  const a = patch(cell.add(vec2(1, 0)));
  const b = patch(cell.add(vec2(0, 1)));
  const c = patch(cell.add(corner));
  const w = vec3(f.x.min(f.y.oneMinus()), f.y.min(f.x.oneMinus()), edge.abs());
  return (map: THREE.Texture, centered = false) => {
    const value = texture(map, a).grad(dx, dy).mul(w.x)
      .add(texture(map, b).grad(dx, dy).mul(w.y))
      .add(texture(map, c).grad(dx, dy).mul(w.z));
    // Unit-length weights preserve contrast for the centred normal/tone tile.
    return centered ? value.sub(0.5).div(w.length()) : value;
  };
}

// Align the hard beds across faces and outcrops. Resolve splits along the
// two horizontal axes, cutting over sharply to avoid soft double images.
export function rockSurface(drift: THREE.Node<"vec2">) {
  const p = positionWorld;
  const n = normalWorldGeometry;
  // Deform across the rock face more than vertically so beds stay level.
  const u = p.x.add(p.z.mul(0.17)).add(drift.x.mul(12));
  const v = p.z.sub(p.x.mul(0.17)).add(drift.y.mul(12));
  const height = p.y.add(drift.y.mul(3)).add(p.x.mul(basin ? 0.046 : -0.24)).sub(p.z.mul(0.054));
  const scale = basin ? 0.044 : 0.032;
  const front = projection(vec2(u.add(height.mul(basin ? 0.025 : 0.28)), height).mul(scale));
  const side = projection(vec2(v, height).mul(scale).add(0.32));
  const w = n.z.pow2().div(n.z.pow2().add(n.x.pow2()).add(0.001)).smoothstep(0.18, 0.82);
  const x = front(rock, true), z = side(rock, true);
  const wall = mix(z, x, w);
  const above = projection(vec2(u, v).mul(0.065));
  const plane = above(rock, true);
  const top = n.y.abs().smoothstep(0.58, 0.92);
  const face = vec3(x.r.mul(w), wall.g, z.r.mul(w.oneMinus()));
  return {
    sample: (map: THREE.Texture) => mix(mix(side(map), front(map), w), above(map), top),
    slope: mix(face, vec3(plane.r, 0, plane.g), top).mul(basin ? 2.65 : 1.46),
    tone: mix(wall.b, plane.b, top),
  };
}

// The surface cache outside the map stores two texels to the unit. One read
// of the soil tile gives back the finer grit between them, until the
// distance hides it. The slope and tone are centred on zero.
export function grit() {
  const p = positionWorld.xz, rate = basin ? 0.112 : 0.088;
  const near = smoothstep(170, 460, length(positionWorld.sub(cameraPosition))).oneMinus();
  const uv = vec2(p.x.mul(0.83).add(p.y.mul(0.56)), p.y.mul(0.83).sub(p.x.mul(0.56))).mul(rate);
  // Drawn in every frame, so one plain read. Slow waves slide each copy of the
  // tile against its neighbours, too gently to see the grains stretch.
  const t = texture(soil, uv.add(sin(uv.yx.mul(vec2(0.61, 0.47)).add(uv.mul(0.23))).mul(1.1))).rgb.sub(0.5);
  const slope = vec2(t.x.mul(0.83).sub(t.y.mul(0.56)), t.y.mul(0.83).add(t.x.mul(0.56)));
  return vec3(slope.mul(1.1), t.b.mul(1.5).clamp(-0.45, 0.6)).mul(near);
}

// Paint smaller patches than a source tile. Neighbouring triangles use
// the same random offsets along their shared edge. Derivatives come from
// the continuous projection so the mip choice ignores the offset jumps.
export function debris(drift: THREE.Node<"vec2">, bend: THREE.Node<"vec2">) {
  const p = positionWorld.xz;
  const rate = basin ? 0.066 : 0.052;
  const uv = p.add(drift.mul(5)).mul(rate);
  const sample = patches(uv);
  const dirt = sample(soil, true).rgb;
  // Slow waves slide each copy of the tile against its neighbours, or from the
  // air they line up like cloth. The ground's own noise turns too sharply for
  // this: it drew the grain out into whorls, like marbled paper.
  const slid = p.sub(drift.yx.mul(8)).add(bend.mul(basin ? 6 : 4));
  // The desert's coarser sand hides its tiles without them.
  const q = basin ? slid : slid.add(sin(p.yx.mul(vec2(0.071, 0.053)).add(p.mul(0.031))).mul(7));
  const rotated = vec2(q.x.mul(0.8).add(q.y.mul(0.6)), q.y.mul(0.8).sub(q.x.mul(0.6)));
  const t = texture(soil, rotated.mul(rate * (basin ? 3.21 : 3.6))).sub(0.5);
  const fineGrain = vec3(t.x.mul(0.8).sub(t.y.mul(0.6)), t.y.mul(0.8).add(t.x.mul(0.6)), t.b);
  return { dirt, fineGrain, sample };
}
