import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import { loadImageIntoTexture, type AssetTextureEntry, type rockSurface, type debris } from "./strata.ts";
import { needSoilPbr } from "./startup.ts";
import { wind } from "./light.ts";
import { basin } from "./place.ts";
import { physical } from "./studyMode.ts";
import type { Rect } from "../terrain.ts";

// The physical material loads colour and roughness / height / occlusion together
// asynchronously without top-level await so WebGPU init & simulation overlap downloads.
function pendingLayer(name: string, neutralColorRgba: readonly [number, number, number, number], active = true) {
  const color = new THREE.Texture();
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = color.wrapT = THREE.RepeatWrapping;
  color.anisotropy = 8;
  color.flipY = false;
  const rha = new THREE.Texture();
  rha.wrapS = rha.wrapT = THREE.RepeatWrapping;
  rha.anisotropy = 8;
  rha.flipY = false;
  if (!active) {
    const resolved = Promise.resolve();
    const noop = (tex: THREE.Texture): AssetTextureEntry => ({
      texture: tex,
      ready: resolved,
      fullReady: resolved,
      isFullApplied: () => true,
      hasPendingFull: () => false,
      applyFull: () => false,
      disposePending: () => {},
    });
    return {
      color,
      rha,
      colorEntry: noop(color),
      rhaEntry: noop(rha),
      ready: resolved,
      fullReady: resolved,
      active: false,
    };
  }
  const colorEntry = loadImageIntoTexture(
    new URL(`./surfaces/${name}_color.jpg`, import.meta.url).href,
    color,
    neutralColorRgba,
    new URL(`./surfaces/lod/${name}_color.webp`, import.meta.url).href,
  );
  const rhaEntry = loadImageIntoTexture(
    new URL(`./surfaces/${name}_rha.jpg`, import.meta.url).href,
    rha,
    [204, 128, 255, 255],
    new URL(`./surfaces/lod/${name}_rha.webp`, import.meta.url).href,
  );
  const ready = Promise.all([colorEntry.ready, rhaEntry.ready]).then(() => {});
  const fullReady = Promise.all([colorEntry.fullReady, rhaEntry.fullReady]).then(() => {});
  return { color, rha, colorEntry, rhaEntry, ready, fullReady, active: true };
}
// Neutral sRGB fallbacks cancel each layer's channel gains (to linear 1.0) if offline.
const layers = physical
  ? [
      pendingLayer(basin ? "cliff_side" : "marble_cliff_04", basin ? [130, 99, 79, 255] : [195, 163, 142, 255], true),
      pendingLayer(basin ? "aerial_ground_rock" : "aerial_grass_rock", basin ? [131, 108, 93, 255] : [118, 102, 54, 255], needSoilPbr),
    ]
  : null;
const maps = layers ? layers.map(({ color, rha }) => ({ color, rha })) : null;
export const topsoilTextures: readonly AssetTextureEntry[] = layers
  ? layers.flatMap((l) => (l.active ? [l.colorEntry, l.rhaEntry] : []))
  : [];
export const topsoilReady: Promise<void> = layers
  ? Promise.all(layers.map((l) => l.ready)).then(() => {})
  : Promise.resolve();
export const topsoilFullReady: Promise<void> = layers
  ? Promise.all(layers.map((l) => l.fullReady)).then(() => {})
  : Promise.resolve();

export function rockMaps(stone: ReturnType<typeof rockSurface>) {
  if (!maps) return null;
  const [rock] = maps;
  const cliff = stone.sample(rock.color).rgb;
  return {
    cliff: cliff.mul(basin ? vec3(4.45, 8, 13) : vec3(1.83, 2.71, 3.69)).clamp(0.29, 2.2),
    wall: stone.sample(rock.rha),
  };
}

export function surfaces(stone: ReturnType<typeof rockSurface>, deposit: ReturnType<typeof debris>) {
  const projected = rockMaps(stone);
  if (!maps || !projected) return null;
  const soil = maps[1];
  const patch = deposit.sample(soil.color).rgb;
  return {
    ...projected,
    soil: patch.mul(basin ? vec3(4.42, 6.6, 9.24) : vec3(5.56, 7.54, 28)).clamp(0.32, 2.35),
    earth: deposit.sample(soil.rha),
  };
}

// R is terrain enclosure, G is contact with dry rock and B is the
// footprint of surviving trees. A is exposure to the prevailing wind.
const size = 256;
const field = new Uint8Array(size * size * 4);
export const habitat = new THREE.DataTexture(field, size, size);
habitat.minFilter = habitat.magFilter = THREE.LinearFilter;
habitat.needsUpdate = true;

export function* bakeHabitat(
  h: Float32Array,
  depth: Float32Array,
  trees: THREE.InstancedMesh,
  stones: THREE.InstancedMesh[],
  prebaked?: { horizonRA: Uint8Array; moisture: Uint8Array; gb?: Uint8Array },
) {
  // Look upwind along the mean flow in wind.ts. The 12-cell halo of
  // the sky bake also bounds every lee affected by a changed bank.
  const up = Math.sign(wind);
  const near = 3 * up - size, mid = 6 * up - size * Math.round(1.51 / Math.abs(wind));
  const far = 12 * up - size * Math.round(3.02 / Math.abs(wind));
  const directions = [1, -1, size, -size, size + 1, size - 1, -size + 1, -size - 1];
  // Build the initial field in brush-sized strips. The small hot loop
  // also serves a single edit without a cold whole-map pass.
  function horizonRow(z: number, left: number, right: number) {
    for (let x = left; x < right; x++) {
      const i = z * size + x,
        y = h[i];
      const rise = Math.max(0, (h[i + near] - y) / 3, (h[i + mid] - y) / 6, (h[i + far] - y) / 12);
      field[4 * i + 3] = 255 / (1 + 3.6 * rise);
      let sum = 0;
      for (let d = 0; d < 8; d++) {
        const s = directions[d];
        const grade =
          Math.max(
            0,
            (h[i + s] - y) * 0.87,
            (h[i + 3 * s] - y) / 3,
            (h[i + 6 * s] - y) / 6,
            (h[i + 12 * s] - y) / 12,
          ) * (d < 4 ? 1 : 0.707);
        sum += grade / Math.sqrt(1 + grade * grade);
      }
      field[4 * i] = sum * 31.875 * THREE.MathUtils.smoothstep(Math.min(x, z, 255 - x, 255 - z), 12, 19);
    }
  }
  function horizon(rect: Rect) {
    const bottom = Math.min(244, rect.y0 + rect.h + 12);
    const left = Math.max(12, rect.x0 - 12), right = Math.min(244, rect.x0 + rect.w + 12);
    for (let z = Math.max(12, rect.y0 - 12); z < bottom; z++) horizonRow(z, left, right);
    habitat.needsUpdate = true;
  }
  if (prebaked) {
    for (let i = 0; i < h.length; i++) {
      field[4 * i] = prebaked.horizonRA[2 * i];
      field[4 * i + 3] = prebaked.horizonRA[2 * i + 1];
    }
    if (prebaked.gb) {
      for (let i = 0; i < h.length; i++) {
        field[4 * i + 1] = prebaked.gb[2 * i];
        field[4 * i + 2] = prebaked.gb[2 * i + 1];
      }
    }
    habitat.needsUpdate = true;
  } else {
    for (let z = 12; z < 244; z++) {
      if (z % 2 === 0) yield;
      horizonRow(z, 12, 244);
    }
    habitat.needsUpdate = true;
    yield;
  }
  // Initial moisture drives placement only. Keep it independent of
  // changing topography and transient water during a flood.
  let moisture: Uint8Array;
  if (prebaked) {
    moisture = prebaked.moisture.slice();
  } else {
    moisture = new Uint8Array(h.length);
    for (let i = 0; i < h.length; i++) if (depth[i] > 0.05) moisture[i] = 255;
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < h.length; k++) {
        const i = j ? h.length - 1 - k : k,
          step = j ? -1 : 1;
        const horizontal = k % size ? moisture[i - step] : 0;
        moisture[i] = Math.max(moisture[i], horizontal - 19, (moisture[i - size * step] || 0) - 19);
      }
  }
  function stamp(
    mesh: THREE.InstancedMesh,
    start: number,
    end: number,
    clipX0 = 0,
    clipZ0 = 0,
    clipX1 = size - 1,
    clipZ1 = size - 1,
  ) {
    const tree = mesh === trees,
      m = mesh.instanceMatrix.array;
    for (let j = start; j < end; j += 16) {
      const u = m[j + 12] + 127.5,
        v = m[j + 14] + 127.5;
      const r = Math.max(0.83, (tree ? 1.15 : 1.62) * Math.hypot(m[j], m[j + 1], m[j + 2]));
      if (u + r < clipX0 || u - r > clipX1 || v + r < clipZ0 || v - r > clipZ1) continue;
      const left = Math.max(clipX0, Math.ceil(u - r));
      const right = Math.min(clipX1, Math.floor(u + r));
      const top = Math.max(clipZ0, Math.ceil(v - r));
      const bottom = Math.min(clipZ1, Math.floor(v + r));
      for (let z = top; z <= bottom; z++)
        for (let x = left; x <= right; x++) {
          const i = z * size + x,
            weight = 1 - ((x - u) ** 2 + (z - v) ** 2) / (r * r);
          if (weight <= 0 || Math.abs(h[i] - m[j + 13]) > r + 1) continue;
          const k = 4 * i + (tree ? 2 : 1);
          field[k] = Math.min(255, field[k] + weight * weight * (tree ? 226 : 202));
        }
    }
  }
  let count = -1;
  function contacts(rect?: Rect) {
    const total = trees.count + stones.reduce((n, m) => n + m.count, 0);
    if (!rect && count === total) return;
    count = total;
    if (rect) {
      const pad = 10;
      const x0 = Math.max(0, rect.x0 - pad);
      const z0 = Math.max(0, rect.y0 - pad);
      const x1 = Math.min(size - 1, rect.x0 + rect.w + pad);
      const z1 = Math.min(size - 1, rect.y0 + rect.h + pad);
      for (let z = z0; z <= z1; z++) {
        const row = z * size;
        for (let x = x0; x <= x1; x++) {
          const idx = 4 * (row + x);
          field[idx + 1] = field[idx + 2] = 0;
        }
      }
      for (const mesh of [trees, ...stones]) {
        const end = mesh.count * 16;
        stamp(mesh, 0, end, x0, z0, x1, z1);
      }
    } else {
      for (let i = 0; i < h.length; i++) field[4 * i + 1] = field[4 * i + 2] = 0;
      for (const mesh of [trees, ...stones]) {
        const end = mesh.count * 16;
        for (let j = 0; j < end; j += 2048) stamp(mesh, j, Math.min(j + 2048, end));
      }
    }
    habitat.needsUpdate = true;
  }
  function* stampContacts(stonesOnly = false) {
    const total = trees.count + stones.reduce((n, m) => n + m.count, 0);
    if (count === total) return;
    count = total;
    if (stonesOnly) {
      for (let i = 0; i < h.length; i++) field[4 * i + 1] = 0;
      for (const mesh of stones) {
        const end = mesh.count * 16;
        for (let j = 0; j < end; j += 2048) {
          stamp(mesh, j, Math.min(j + 2048, end));
          yield;
        }
      }
    } else {
      for (let i = 0; i < h.length; i++) field[4 * i + 1] = field[4 * i + 2] = 0;
      for (const mesh of [trees, ...stones]) {
        const end = mesh.count * 16;
        for (let j = 0; j < end; j += 2048) {
          stamp(mesh, j, Math.min(j + 2048, end));
          yield;
        }
      }
    }
    habitat.needsUpdate = true;
  }
  if (prebaked?.gb) {
    count = trees.count + stones.reduce((n, m) => n + m.count, 0);
  } else {
    yield;
    // Always stamp tree footprints (channel B) before populate() reads canopy density.
    yield* stampContacts(false);
    yield;
  }
  return { contacts, stampContacts, horizon, field, moisture };
}
