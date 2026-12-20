// The ground: a mesh of the heightfield, its colours, and the texture the water shader reads.

import { createRanges } from "./ranges.ts";
import * as THREE from "three/webgpu";
import { valleyFocus, MAX_HEIGHT, type Rect } from "../terrain.ts";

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

// Low-poly palette, picked by height with steep slopes turning to rock.
const palette = {
  sand: new THREE.Color("#d8c79a"),
  grass: new THREE.Color("#8fae5d"),
  forest: new THREE.Color("#5f8a4a"),
  rock: new THREE.Color("#8d8578"),
  snow: new THREE.Color("#f1f0ea"),
};

function cellColor(n: number, cell: number, h: Float32Array, x: number, y: number, c: THREE.Color) {
  const i = y * n + x;
  const t = h[i] / MAX_HEIGHT;
  const dx = h[y * n + Math.min(n - 1, x + 1)] - h[y * n + Math.max(0, x - 1)];
  const dz = h[Math.min(n - 1, y + 1) * n + x] - h[Math.max(0, y - 1) * n + x];
  const slope = Math.hypot(dx, dz) / (2 * cell);
  if (t > 0.78) c.copy(palette.snow);
  else if (slope > 1.1) c.copy(palette.rock);
  else if (t < 0.04) c.copy(palette.sand);
  else c.copy(t < 0.3 ? palette.grass : palette.forest).lerp(palette.rock, Math.max(0, (t - 0.5) * 1.5));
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
  for (let i = 0; i < n * n; i++) pos.setY(i, heights[i]);
  const colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      cellColor(n, cell, heights, x, y, c);
      c.toArray(colors, (y * n + x) * 3);
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); // flat shading derives normals per face, so edits need no recompute
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  const ranges = createRanges(n, cell, heights, colors);
  const texture = gridTexture(n, heights); // shares the array, so edits reach the water shader
  scene.add(mesh, ranges.mesh);

  return {
    /** Ground heights as a texture, for shaders. */
    texture,
    /** Shows the cells of rect after their heights changed. */
    patch(rect: Rect) {
      const col = geometry.attributes.color as THREE.BufferAttribute;
      for (let y = rect.y0; y < rect.y0 + rect.h; y++)
        for (let x = rect.x0; x < rect.x0 + rect.w; x++) pos.setY(y * n + x, heights[y * n + x]);
      // Slope colours depend on neighbours, so recolour one cell beyond the edit.
      const y0 = Math.max(0, rect.y0 - 1), y1 = Math.min(n - 1, rect.y0 + rect.h);
      const x0 = Math.max(0, rect.x0 - 1), x1 = Math.min(n - 1, rect.x0 + rect.w);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          cellColor(n, cell, heights, x, y, c);
          col.setXYZ(y * n + x, c.r, c.g, c.b);
        }
      }
      // Upload only the rows that changed.
      pos.addUpdateRange(y0 * n * 3, (y1 - y0 + 1) * n * 3);
      col.addUpdateRange(y0 * n * 3, (y1 - y0 + 1) * n * 3);
      pos.needsUpdate = col.needsUpdate = true;
      texture.needsUpdate = true;
      if (rect.x0 < 44 / cell || rect.y0 < 44 / cell || rect.x0 + rect.w > n - 44 / cell || rect.y0 + rect.h > n - 44 / cell) {
        ranges.patch();
      }
    },
  };
}

export type Land = ReturnType<typeof createLand>;
