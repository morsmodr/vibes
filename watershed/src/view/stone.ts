import * as THREE from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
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
  // Break up the straight edges with weathering at several scales.
  // Bake it once, including the fine grit on the exposed faces.
  const erosion = new Float32Array(size * size);
  for (let span = 32, gain = 0.47; span >= 1; span /= 2, gain *= 0.77) {
    const width = size / span, mask = width - 1;
    const grid = Float32Array.from({ length: width * width }, () => random() - 0.5);
    for (let i = 0; i < erosion.length; i++) {
      const x = (i % size) / span, y = Math.floor(i / size) / span;
      const a = Math.floor(x), b = Math.floor(y), next = (a + 1) & mask;
      const row = b * width, below = ((b + 1) & mask) * width;
      const u = x - a, v = y - b;
      erosion[i] += gain * ((grid[row + a] * (1 - u) + grid[row + next] * u) * (1 - v)
        + (grid[below + a] * (1 - u) + grid[below + next] * u) * v);
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const u = (i % size) * count / size + erosion[i] * 0.71;
    const v = Math.floor(i / size) * count / size + erosion[(i + size * 81) % erosion.length] * 0.73;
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
    const cut = (1 - Math.min(1, edge * 5)) * THREE.MathUtils.smoothstep(tone, 0.39, 0.86);
    data[4 * i + 2] = THREE.MathUtils.clamp(132 + erosion[i] * 151 + tone * 37 - 68 * cut + random() * 28, 0, 255);
    data[4 * i + 3] = THREE.MathUtils.clamp(45 + tone * 165 + erosion[i] * 139, 0, 255);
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
  const material = new THREE.MeshLambertNodeMaterial();
  const fleck = texture(fractures, positionWorld.xz.add(positionWorld.y.mul(0.48)).mul(0.18));
  material.colorNode = groundLight.mul(storm.mul(-0.43).add(1)).mul(fleck.b.mul(1.24).add(0.17));
  // Weather the twenty distinct corners once. Sharing them also keeps
  // the expanded shingle beds cheaper than the old unindexed boulders.
  const geometry = mergeVertices(new THREE.DodecahedronGeometry(1)
    .deleteAttribute("uv").deleteAttribute("normal"));
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    pos.setXYZ(i, x + 0.31 * y * z, Math.min(0.62 + 0.16 * x, y) - 0.16 * z + x * z * 0.18, z - 0.18 * y);
  }
  geometry.computeVertexNormals();
  // Round off hard edges on worn stone.
  const normals = geometry.attributes.normal;
  const normal = new THREE.Vector3(), outward = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    outward.fromBufferAttribute(pos, i).normalize();
    normal.fromBufferAttribute(normals, i).lerp(outward, 0.23).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  const mesh = new THREE.InstancedMesh(geometry, material, 2400);
  const indices: number[] = [];
  const pose = new THREE.Object3D();
  const stone = new THREE.Color(basin ? "#604d48" : "#757269");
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
      // Loose debris comes to rest on lower ledges and along the toe.
      const dx = heights[index + 1] - heights[index - 1];
      const dz = heights[index + n] - heights[index - n];
      if (depth[index] > 0.48 || dx * dx + dz * dz > 3.24 * cell * cell) continue;
      const r = radius * (1 - k * 0.19) * (channel ? 0.82 : 1);
      pose.position.set((u - half) * cell, heights[index] - r * 0.21, (v - half) * cell);
      pose.scale.set((1.13 + 0.24 * Math.cos(turn)) * r, r * (0.4 + random() * 0.48), (0.57 + 0.1 * k) * r);
      pose.rotation.set(random() * 0.7, turn + random() * 0.65, random() * 0.58);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(stone).multiplyScalar(0.55 + random() * 0.74));
      indices.push(index);
    }
  }
  // Spend the remaining stone budget on shingle, strung along the
  // initial waterline. Seat each piece on the actual grid triangle so
  // even the smallest stones meet the bank, including on a steep bend.
  const pale = new THREE.Color(basin ? "#d29d73" : "#beb295");
  const edge = Math.min(mesh.instanceMatrix.count, indices.length + 820);
  for (let j = 0; j < 9500 && indices.length < edge; j++) {
    const x = 4 + Math.floor(random() * (n - 8)), z = 4 + Math.floor(random() * (n - 8));
    const i = z * n + x;
    if (depth[i] > 0.24) continue;
    const dx = depth[i + 1] - depth[i - 1], dz = depth[i + n] - depth[i - n];
    if (dx * dx + dz * dz < 0.025) continue;
    const turn = Math.atan2(dx, dz);
    const alongX = Math.cos(turn), alongZ = -Math.sin(turn);
    const size = 0.15 + 0.36 * random();
    for (let k = 0; k < 9 && indices.length < edge; k++) {
      const along = (random() - 0.5) * (0.68 + k * 0.5), across = random() * 1.45 - 0.87;
      const u = x + along * alongX - across * alongZ, v = z + along * alongZ + across * alongX;
      const a = u % 1, b = v % 1;
      const q = Math.floor(v) * n + Math.floor(u);
      const index = Math.round(v) * n + Math.round(u);
      const r = size * (1 - k * 0.087) * (0.59 + random() * 0.62);
      if (depth[index] > r + 0.08) continue;
      const h = a + b < 1
        ? heights[q] * (1 - a - b) + heights[q + 1] * a + heights[q + n] * b
        : heights[q + n + 1] * (a + b - 1) + heights[q + 1] * (1 - b) + heights[q + n] * (1 - a);
      pose.position.set((u - half) * cell, h - 0.07 * r, (v - half) * cell);
      pose.scale.set(r, r * (0.33 + random() * 0.41), r * (0.5 + random() * 0.42));
      pose.rotation.set(random() * 0.61, turn + random() - 0.5, random() * 0.6 - 0.3);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(stone).lerp(pale, random() ** 2).multiplyScalar(0.75 + random() * 0.5));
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
