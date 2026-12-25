import { surfaces } from "./scene.ts";
import { tiles } from "./tiles.ts";
import * as THREE from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { normalWorld, positionWorld, texture, vec3 } from "three/tsl";
import { daylight, groundLight, storm, sunshine } from "./atmosphere.ts";
import { basin } from "./place.ts";
import { SHADOW_LAYER } from "./allocate.ts";
import type { Rect } from "../terrain.ts";
import type { InstancedBatchData } from "../engine/scenePrepCache.ts";

let webglShadowMat: THREE.MeshBasicNodeMaterial | undefined;
/** On WebGL2 (no GPU compute culler), give opaque instanced rock meshes a shared 0-tap
 *  depth-only shadow twin on SHADOW_LAYER so shadow passes skip 20-tap triplanar PBR. */
export function attachOpaqueShadowProxy(scene: THREE.Scene, mesh: THREE.InstancedMesh): void {
  if (scene.userData.allocation || !mesh.castShadow || mesh.userData.shadowProxy) return;
  webglShadowMat ??= new THREE.MeshBasicNodeMaterial();
  const proxy = new THREE.InstancedMesh(mesh.geometry, webglShadowMat, mesh.instanceMatrix.count);
  proxy.instanceMatrix = mesh.instanceMatrix;
  proxy.count = mesh.count;
  proxy.name = `${mesh.name} shadow`;
  proxy.castShadow = true;
  proxy.receiveShadow = false;
  proxy.frustumCulled = false;
  proxy.layers.set(SHADOW_LAYER);
  mesh.castShadow = false;
  mesh.userData.shadowProxy = proxy;
  scene.add(proxy);
}

function pendingFractureMap() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 128;
    data[i + 3] = 255;
  }
  const tile = new THREE.DataTexture(data, size, size);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.generateMipmaps = true;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.magFilter = THREE.LinearFilter;
  tile.needsUpdate = true;
  const ready = tiles().then(({ rock }) => {
    data.set(rock);
    tile.needsUpdate = true;
  });
  return { tile, ready };
}

const fractureEntry = pendingFractureMap();
export const fractures = fractureEntry.tile;
export const fracturesReady: Promise<void> = fractureEntry.ready;

function weatherBoulder(base: THREE.BufferGeometry) {
  const geometry = mergeVertices(base.deleteAttribute("uv").deleteAttribute("normal"));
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
  return geometry;
}

function createTalusGeometryAndMaterial() {
  const material = new THREE.MeshLambertNodeMaterial();
  material.userData.fastShadow = true;
  const fleck = texture(fractures, positionWorld.xz.add(positionWorld.y.mul(0.48)).mul(0.18));
  const grain = fleck.b.mul(1.24).add(0.17);
  material.colorNode = groundLight.mul(storm.mul(-0.43).add(1)).mul(grain);
  // The faces turned from the sun still see lit ground and open sky. Without
  // that return a boulder in a cloud's shade went nearly black.
  material.emissiveNode = vec3(...(basin ? [0.066, 0.024, 0.013] as const : [0.042, 0.044, 0.034] as const))
    .mul(grain).mul(normalWorld.y.mul(0.45).add(0.6)).mul(daylight.mul(sunshine).mul(0.5).add(0.62)).mul(storm.mul(-0.4).add(1));
  const webgpuCapable =
    typeof navigator !== "undefined" &&
    !!navigator.gpu &&
    !(typeof location !== "undefined" && new URLSearchParams(location.search).has("cpu"));
  // 80-facet sculpted boulders on WebGPU with a 20-facet LOD1 for distant cobbles;
  // keep lightweight 36-facet dodecahedra on WebGL2 where GPU instanced culling is inactive.
  const geometry = weatherBoulder(webgpuCapable ? new THREE.IcosahedronGeometry(1, 1) : new THREE.DodecahedronGeometry(1));
  const lodGeometry = webgpuCapable ? weatherBoulder(new THREE.IcosahedronGeometry(1, 0)) : undefined;
  return { geometry, lodGeometry, material };
}

export function talusFromCache(n: number, data: InstancedBatchData) {
  const { geometry, lodGeometry, material } = createTalusGeometryAndMaterial();
  const count = data.ids.length;
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
  (mesh.instanceMatrix.array as Float32Array).set(data.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(count ? data.colors.slice() : new Float32Array(3), 3);
  mesh.instanceColor.needsUpdate = true;
  mesh.name = "Loose stone";
  if (lodGeometry) {
    mesh.userData.lodGeometry = lodGeometry;
    mesh.userData.lodPx = 6;
    mesh.userData.lodPxCinematic = 4;
  }
  surfaces.set(material, { kind: "stone" });
  return scatter(mesh, Array.from(data.ids), n);
}

/** The drawn ground between cells, which splits each square corner to corner. */
function seat(heights: Float32Array, n: number, u: number, v: number) {
  const a = u % 1, b = v % 1, q = Math.floor(v) * n + Math.floor(u);
  return a + b < 1
    ? heights[q] * (1 - a - b) + heights[q + 1] * a + heights[q + n] * b
    : heights[q + n + 1] * (a + b - 1) + heights[q + 1] * (1 - b) + heights[q + n] * (1 - a);
}

// Scatter once on the initial catchment. Loose stone stays put as the
// channel moves. A brush stroke removes the affected outcrops.
export function* talusAsync(n: number, cell: number, heights: Float32Array, depth: Float32Array) {
  const { geometry, lodGeometry, material } = createTalusGeometryAndMaterial();
  yield;
  const mesh = new THREE.InstancedMesh(geometry, material, 3700);
  if (lodGeometry) {
    mesh.userData.lodGeometry = lodGeometry;
    mesh.userData.lodPx = 6;
    mesh.userData.lodPxCinematic = 4;
  }
  const indices: number[] = [];
  const pose = new THREE.Object3D();
  const stone = new THREE.Color(basin ? "#604d48" : "#757269");
  const color = new THREE.Color();
  const half = (n - 1) / 2;
  let seed = 137;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let j = 0; j < 11900 && indices.length < 1470; j++) {
    if (j && j % 2048 === 0) yield;
    const x = 4 + Math.floor(random() * (n - 8)), y = 4 + Math.floor(random() * (n - 8));
    const i = y * n + x, h = heights[i];
    const cliff = Math.max(heights[i + 2], heights[i - 2], heights[i + n * 2], heights[i - n * 2]) - h;
    const channel = Math.max(depth[i - 1], depth[i + 1], depth[i + n], depth[i - n]) > 0.18;
    if (depth[i] > 0.42 || (channel ? cliff < 0.29 : cliff < 1.37 || h > 28)) continue;
    const radius = (channel ? 0.31 : 0.42) + random() * Math.min(cliff * 0.29, 0.79);
    const turn = random() * 3;
    // Seated on whole cells, a dense fall of rock showed the grid from above.
    const offX = (turn * 7.31) % 1 - 0.5, offZ = (turn * 13.17) % 1 - 0.5;
    for (let k = 0; k < 5 && indices.length < mesh.instanceMatrix.count; k++) {
      const spread = k * 0.78;
      const u = x + offX + (random() - 0.5) * 2 * spread;
      const v = y + offZ + (random() - 0.5) * 2 * spread;
      if (Math.min(u, v) < 1.5 || Math.max(u, v) > n - 2.5) continue;
      const index = Math.round(v) * n + Math.round(u);
      // Loose debris comes to rest on lower ledges and along the toe.
      const dx = heights[index + 1] - heights[index - 1];
      const dz = heights[index + n] - heights[index - n];
      if (depth[index] > 0.48 || dx * dx + dz * dz > 3.24 * cell * cell) continue;
      const r = radius * (1 - k * 0.19) * (channel ? 0.82 : 1);
      pose.position.set((u - half) * cell, seat(heights, n, u, v) - r * 0.31, (v - half) * cell);
      pose.scale.set((1.13 + 0.24 * Math.cos(turn)) * r, r * (0.4 + random() * 0.48), (0.57 + 0.1 * k) * r);
      pose.rotation.set(random() * 0.7, turn + random() * 0.65, random() * 0.58);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(stone).multiplyScalar(0.55 + random() * 0.74));
      indices.push(index);
    }
  }
  yield;
  // Spend the remaining stone budget on shingle, strung along the
  // initial waterline. Seat each piece on the actual grid triangle so
  // even the smallest stones meet the bank, including on a steep bend.
  const pale = new THREE.Color(basin ? "#d29d73" : "#beb295");
  const edge = Math.min(mesh.instanceMatrix.count, indices.length + 2250);
  for (let j = 0; j < 32000 && indices.length < edge; j++) {
    if (j && j % 2048 === 0) yield;
    const x = 4 + Math.floor(random() * (n - 8)), z = 4 + Math.floor(random() * (n - 8));
    const i = z * n + x;
    if (depth[i] > 0.24) continue;
    const dx = depth[i + 1] - depth[i - 1], dz = depth[i + n] - depth[i - n];
    if (dx * dx + dz * dz < 0.025) continue;
    const turn = Math.atan2(dx, dz);
    const alongX = Math.cos(turn), alongZ = -Math.sin(turn);
    const size = 0.115 + 0.32 * random();
    for (let k = 0; k < 9 && indices.length < edge; k++) {
      const along = (random() - 0.5) * (0.68 + k * 0.5), across = random() * 1.45 - 0.87;
      const u = x + along * alongX - across * alongZ, v = z + along * alongZ + across * alongX;
      const index = Math.round(v) * n + Math.round(u);
      const r = size * (1 - k * 0.087) * (0.59 + random() * 0.62);
      if (depth[index] > r + 0.08) continue;
      pose.position.set((u - half) * cell, seat(heights, n, u, v) - 0.14 * r, (v - half) * cell);
      pose.scale.set(r, r * (0.33 + random() * 0.41), r * (0.5 + random() * 0.42));
      pose.rotation.set(random() * 0.61, turn + random() - 0.5, random() * 0.6 - 0.3);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(stone).lerp(pale, random() ** 2).multiplyScalar(0.75 + random() * 0.5));
      indices.push(index);
    }
  }
  mesh.name = "Loose stone";
  surfaces.set(material, { kind: "stone" });
  return scatter(mesh, indices, n);
}

export function talus(n: number, cell: number, heights: Float32Array, depth: Float32Array) {
  const gen = talusAsync(n, cell, heights, depth);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

// Both the trees and the loose rock clear from a freshly worked patch.
export function scatter(mesh: THREE.InstancedMesh, indices: number[], n: number) {
  const pose = new THREE.Matrix4(), color = new THREE.Color();
  mesh.count = indices.length;
  mesh.receiveShadow = mesh.castShadow = true;
  // Pre-set conservative valley bounds so compileShadows never unions 6,000+ instance spheres synchronously.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 30, 0), 210);
  function patch(rect: Rect) {
    for (let j = mesh.count - 1; j >= 0; j--) {
      const i = indices[j];
      if (i < 0) continue; // past the border
      const x = i % n - rect.x0, y = Math.floor(i / n) - rect.y0;
      if (x < -1 || y < -1 || x > rect.w || y > rect.h) continue;
      // Disc-shaped edits and planting beds leave their corners intact.
      // Vary the last half-cell to break up a hard line of surviving scrub.
      const radius = (rect.w - 1) * .5;
      if (rect.w === rect.h && Math.hypot(x - radius, y - radius) > radius + .55 + .35 * Math.sin(i * 17)) continue;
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
    const proxy = mesh.userData.shadowProxy as THREE.InstancedMesh | undefined;
    if (proxy) proxy.count = mesh.count;
  }
  return { mesh, patch, ids: indices };
}
