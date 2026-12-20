import * as THREE from "three/webgpu";
import { positionWorld, texture } from "three/tsl";
import { groundLight, storm } from "./atmosphere.ts";
import { basin } from "./place.ts";
import type { Rect } from "../terrain.ts";

// A seamless tile of fractured stone. Bake the two slopes, height and
// mineral variation once so a cliff and its gravel can share one sampler.
function fractureMap() {
  const size = 256, count = 16;
  let seed = 41;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const cells = Float32Array.from({ length: count * count * 3 }, random);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const u = (i % size) * count / size, v = Math.floor(i / size) * count / size;
    let near = Infinity, second = Infinity, tone = 0;
    for (let y = Math.floor(v) - 1; y <= Math.floor(v) + 1; y++) {
      for (let x = Math.floor(u) - 1; x <= Math.floor(u) + 1; x++) {
        const j = 3 * (((y + count) % count) * count + (x + count) % count);
        const dx = x + 0.1 + cells[j] * 0.8 - u, dy = y + 0.1 + cells[j + 1] * 0.8 - v;
        const d = dx * dx + dy * dy;
        if (d < near) {
          second = near;
          near = d;
          tone = cells[j + 2];
        } else second = Math.min(second, d);
      }
    }
    const edge = Math.sqrt(second) - Math.sqrt(near);
    data[4 * i + 2] = 18 + 148 * Math.min(1, edge * 2.7) + 68 * tone + random() * 20;
    data[4 * i + 3] = tone * 255;
  }
  const height = (x: number, y: number) => data[4 * ((y & (size - 1)) * size + (x & (size - 1))) + 2];
  const pack = (s: number) => THREE.MathUtils.clamp(128 + s, 0, 255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      data[i] = pack(height(x - 1, y) - height(x + 1, y));
      data[i + 1] = pack(height(x, y - 1) - height(x, y + 1));
    }
  }
  const tile = new THREE.DataTexture(data, size, size);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.generateMipmaps = true;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.magFilter = THREE.LinearFilter;
  tile.needsUpdate = true;
  return tile;
}

export const fractures = fractureMap();

// Scatter once on the initial catchment. Loose stone stays put as the
// channel moves. A brush stroke removes the affected outcrops.
export function talus(n: number, cell: number, heights: Float32Array, depth: Float32Array) {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.84 });
  const fleck = texture(fractures, positionWorld.xz.add(positionWorld.y.mul(0.48)).mul(0.18));
  material.colorNode = groundLight.mul(storm.mul(-0.43).add(1)).mul(fleck.b.mul(0.6).add(0.64));
  const geometry = new THREE.DodecahedronGeometry(1);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    pos.setXYZ(i, x + 0.24 * y * z, Math.min(0.62 + 0.16 * x, y) - 0.16 * z, z - 0.18 * y);
  }
  geometry.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(geometry, material, 2400);
  const indices: number[] = [];
  const pose = new THREE.Object3D();
  const stone = new THREE.Color(basin ? "#b96c43" : "#8e897e");
  const color = new THREE.Color();
  const half = (n - 1) / 2;
  let seed = 137;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let j = 0; j < 7200; j++) {
    const x = 4 + Math.floor(random() * (n - 8)), y = 4 + Math.floor(random() * (n - 8));
    const i = y * n + x, h = heights[i];
    const cliff = Math.max(heights[i + 2], heights[i - 2], heights[i + n * 2], heights[i - n * 2]) - h;
    const channel = Math.max(depth[i - 1], depth[i + 1], depth[i + n], depth[i - n]) > 0.18;
    if (depth[i] > 0.42 || (channel ? cliff < 0.34 : cliff < 2.46 || h > 36)) continue;
    const radius = (channel ? 0.33 : 0.78) + random() * Math.min(cliff * 0.4, 1.14);
    const turn = random() * 3;
    for (let k = 0; k < 5 && indices.length < mesh.instanceMatrix.count; k++) {
      const spread = k * 0.78;
      const u = x + Math.round((random() - 0.5) * 2 * spread);
      const v = y + Math.round((random() - 0.5) * 2 * spread);
      const index = v * n + u;
      if (depth[index] > 0.48) continue;
      const r = radius * (1 - k * 0.19);
      pose.position.set((u - half) * cell, heights[index] - r * 0.21, (v - half) * cell);
      pose.scale.set(1.25 * r, r * (0.52 + random() * 0.5), 0.76 * r);
      pose.rotation.set(random() * 0.7, turn + random() * 0.65, random() * 0.58);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(stone).multiplyScalar(0.71 + random() * 0.88));
      indices.push(index);
    }
  }
  return scatter(mesh, indices, n);
}

// Both the trees and the loose rock clear from a freshly worked patch.
export function scatter(mesh: THREE.InstancedMesh, indices: number[], n: number) {
  const pose = new THREE.Matrix4(), color = new THREE.Color();
  mesh.count = indices.length;
  mesh.receiveShadow = mesh.castShadow = true;
  function patch(rect: Rect) {
    for (let j = mesh.count - 1; j >= 0; j--) {
      const i = indices[j], x = i % n - rect.x0, y = Math.floor(i / n) - rect.y0;
      if (x < -1 || y < -1 || x > rect.w || y > rect.h) continue;
      // Fill the hole with the last instance, keeping the draw compact.
      const last = --mesh.count;
      indices[j] = indices[last];
      mesh.getMatrixAt(last, pose);
      mesh.getColorAt(last, color);
      mesh.setMatrixAt(j, pose);
      mesh.setColorAt(j, color);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }
  return { mesh, patch };
}
