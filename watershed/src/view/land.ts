// The ground: a mesh of the heightfield, its colours, and the texture the water shader reads.

import { groundLight } from "./atmosphere.ts";
import { createRanges } from "./ranges.ts";
import { float, mix, texture as sample, uv, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { valleyFocus, type Rect } from "../terrain.ts";

/** An n×n vertex grid in the XZ plane, centred, cell world units apart; vertex i = row * n + col. */
export function gridGeometry(n: number, cell: number) {
  const g = new THREE.PlaneGeometry((n - 1) * cell, (n - 1) * cell, n - 1, n - 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

function gridTexture(n: number, data: Float32Array) {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

const meadow = new THREE.Color("#acc475");
const reeds = new THREE.Color("#68a565");
const forest = new THREE.Color("#2c664f");
const stone = new THREE.Color("#677777");
const scree = new THREE.Color("#98968c");
const snow = new THREE.Color("#fff9dc");
const { smoothstep } = THREE.MathUtils;

/** A continuous mix from valley grasses to steep, exposed rock. */
function soil(c: THREE.Color, height: number, slope: number, hollow: number) {
  c.copy(meadow).lerp(reeds, smoothstep(height, 2, 13));
  c.lerp(forest, smoothstep(height + slope * 4, 9, 23));
  c.lerp(stone, smoothstep(slope, 0.59, 1.4));
  c.lerp(scree, smoothstep(height, 25, 47) * 0.7);
  c.lerp(snow, smoothstep(height - slope * 2.6, 27, 44));
  // Sheltered gullies hold more moisture. High shoulders dry first.
  return c.multiplyScalar(1 - 0.26 * THREE.MathUtils.clamp(hollow, -0.6, 1));
}

// The worker streams a single grid for the lifetime of the stage. Keep its
// CPU view for camera placement and drying soil, without GPU readback.
export let waterDepth: Float32Array | undefined;
export function floatTexture(n: number, data: Float32Array) {
  waterDepth = data;
  return gridTexture(n, data);
}

/** Adds the ground to the scene. heights is shared, not copied: edit it, then call patch. */
export function createLand(scene: THREE.Scene, n: number, cell: number, heights: Float32Array) {
  const focus = valleyFocus(heights, n);
  const half = (n - 1) / 2;
  const index = (p: number) => THREE.MathUtils.clamp(Math.round(p / cell + half), 0, n - 1);
  // Snap the catchment focus to flowing water on the first depth upload.
  const aim = (x: number, y: number) => scene.userData.frameValley?.((x - half) * cell, (y - half) * cell,
    (wx: number, wz: number) => heights[index(wz) * n + index(wx)]);
  aim(focus.x, focus.y);
  scene.userData.firstWater = () => {
    if (!waterDepth?.some(d => d > 0.3)) return;
    let best = Infinity, target = -1;
    for (let i = 0; i < waterDepth.length; i++) {
      const x = i % n, y = Math.floor(i / n);
      if (waterDepth[i] < 0.35 || y < n * 0.48 || y > n * 0.74) continue;
      const cost = (x - half) ** 2 + 8 * (y - 0.61 * n) ** 2 + 0.42 * (x - focus.x) ** 2;
      if (cost < best) { best = cost; target = i; }
    }
    if (target >= 0) aim(target % n, Math.floor(target / n));
    delete scene.userData.firstWater;
  };
  const geometry = gridGeometry(n, cell);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(n * n * 3);
  const col = new THREE.BufferAttribute(colors, 3);
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  geometry.setAttribute("color", col);
  const c = new THREE.Color(), v = new THREE.Vector3();
  function update(rect: Rect) {
    const x0 = Math.max(0, rect.x0 - 2), x1 = Math.min(n, rect.x0 + rect.w + 2);
    const y0 = Math.max(0, rect.y0 - 2), y1 = Math.min(n, rect.y0 + rect.h + 2);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * n + x, h = heights[i];
        const left = heights[y * n + Math.max(0, x - 1)], right = heights[y * n + Math.min(n - 1, x + 1)];
        const back = heights[Math.max(0, y - 1) * n + x], front = heights[Math.min(n - 1, y + 1) * n + x];
        const dx = (left - right) / (2 * cell), dz = (back - front) / (2 * cell);
        v.set(dx, 1, dz).normalize();
        const hollow = (left + right + back + front - 4 * h) / cell;
        soil(c, h, Math.sqrt(dx * dx + dz * dz), hollow);
        col.setXYZ(i, c.r, c.g, c.b);
        pos.setY(i, h);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
    }
    for (const attribute of [pos, normal, col]) {
      attribute.addUpdateRange(y0 * n * 3, (y1 - y0) * n * 3);
      attribute.needsUpdate = true;
    }
  }
  update({ x0: 0, y0: 0, w: n, h: n });
  // sample the same CPU depth as the surface, but interpolate the soil response
  const moisture = new Uint8Array(n * n);
  const wet = new THREE.DataTexture(moisture, n, n, THREE.RedFormat);
  wet.minFilter = wet.magFilter = THREE.LinearFilter;
  wet.needsUpdate = true;
  const wetness = sample(wet, vec2(uv().x, float(1).sub(uv().y)).mul((n - 1) / n).add(0.5 / n)).r;
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true });
  material.colorNode = groundLight.mul(mix(float(1), float(0.54), wetness));
  material.roughnessNode = mix(float(0.95), float(0.48), wetness);
  const mesh = new THREE.Mesh(geometry, material);
  const saturation = new Float32Array(n * n);
  scene.userData.soak = (dt: number) => {
    if (!waterDepth) return;
    // Keep the decay in floats. Rounding a byte every frame makes the
    // drying time depend on frame rate and can leave a permanent stain.
    const retention = Math.exp(-dt / 4);
    for (let i = 0; i < moisture.length; i++) {
      saturation[i] = Math.max(saturation[i] * retention, Math.min(1, waterDepth[i] * 5));
      moisture[i] = saturation[i] * 255;
    }
    wet.needsUpdate = true;
  };
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  const ranges = createRanges(n, cell, heights, colors, normal);
  ranges.mesh.material.colorNode = groundLight;
  const texture = gridTexture(n, heights); // shares the array, so edits reach the water shader
  scene.add(mesh, ranges.mesh);

  return {
    /** Ground heights as a texture, for shaders. */
    texture,
    /** Shows the cells of rect after their heights changed. */
    patch(rect: Rect) {
      update(rect);
      texture.needsUpdate = true;
      if (rect.x0 <= 2 || rect.y0 <= 2 || rect.x0 + rect.w >= n - 2 || rect.y0 + rect.h >= n - 2) {
        ranges.patch();
      }
    },
  };
}

export type Land = ReturnType<typeof createLand>;
