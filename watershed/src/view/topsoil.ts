import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import type { rockSurface, debris } from "./strata.ts";
import { basin } from "./place.ts";
import { physical } from "./studyMode.ts";
import type { Rect } from "../terrain.ts";

// Only the study loads the colour and roughness / height / occlusion tiles.
async function layer(name: string) {
  const loader = new THREE.TextureLoader();
  const [color, rha] = await Promise.all([
    loader.loadAsync(new URL(`./surfaces/${name}_color.jpg`, import.meta.url).href),
    loader.loadAsync(new URL(`./surfaces/${name}_rha.jpg`, import.meta.url).href),
  ]);
  color.colorSpace = THREE.SRGBColorSpace;
  for (const t of [color, rha]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  return { color, rha };
}
const maps = physical
  ? await Promise.all([
      layer(basin ? "cliff_side" : "marble_cliff_04"),
      layer(basin ? "aerial_ground_rock" : "aerial_grass_rock"),
    ]).catch(() => null)
  : null;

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
// footprint of surviving trees. A is persistent water access.
const size = 256;
const field = new Uint8Array(size * size * 4);
export const habitat = new THREE.DataTexture(field, size, size);
habitat.minFilter = habitat.magFilter = THREE.LinearFilter;
habitat.needsUpdate = true;

export function bakeHabitat(
  h: Float32Array,
  depth: Float32Array,
  trees: THREE.InstancedMesh,
  stones: THREE.InstancedMesh[],
) {
  const directions = [1, -1, size, -size, size + 1, size - 1, -size + 1, -size - 1];
  function horizon(rect: Rect) {
    const bottom = Math.min(244, rect.y0 + rect.h + 12),
      right = Math.min(244, rect.x0 + rect.w + 12);
    for (let z = Math.max(12, rect.y0 - 12); z < bottom; z++)
      for (let x = Math.max(12, rect.x0 - 12); x < right; x++) {
        const i = z * size + x,
          y = h[i];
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
    habitat.needsUpdate = true;
  }
  horizon({ x0: 0, y0: 0, w: size, h: size });
  for (let i = 0; i < h.length; i++) if (depth[i] > 0.05) field[4 * i + 3] = 255;
  for (let j = 0; j < 2; j++)
    for (let k = 0; k < h.length; k++) {
      const i = (j ? h.length - 1 - k : k) * 4 + 3,
        step = j ? -4 : 4;
      const horizontal = k % size ? field[i - step] : 0;
      field[i] = Math.max(field[i], horizontal - 19, (field[i - size * step] || 0) - 19);
    }
  let count = -1;
  function contacts() {
    const total = trees.count + stones.reduce((n, m) => n + m.count, 0);
    if (count === total) return;
    count = total;
    for (let i = 0; i < h.length; i++) field[4 * i + 1] = field[4 * i + 2] = 0;
    for (const mesh of [trees, ...stones]) {
      const tree = mesh === trees,
        m = mesh.instanceMatrix.array;
      for (let j = 0; j < mesh.count * 16; j += 16) {
        const u = m[j + 12] + 127.5,
          v = m[j + 14] + 127.5;
        const r = Math.max(0.83, (tree ? 1.15 : 1.62) * Math.hypot(m[j], m[j + 1], m[j + 2]));
        for (let z = Math.ceil(v - r); z <= v + r; z++)
          for (let x = Math.ceil(u - r); x <= u + r; x++) {
            const i = z * size + x,
              weight = 1 - ((x - u) ** 2 + (z - v) ** 2) / (r * r);
            if (weight <= 0 || Math.abs(h[i] - m[j + 13]) > r + 1) continue;
            const k = 4 * i + (tree ? 2 : 1);
            field[k] = Math.min(255, field[k] + weight * weight * (tree ? 226 : 202));
          }
      }
    }
    habitat.needsUpdate = true;
  }
  contacts();
  return { contacts, horizon, field };
}
