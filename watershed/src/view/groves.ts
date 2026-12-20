import * as THREE from "three/webgpu";
import { attribute, vec3 } from "three/tsl";
import { seededRandom } from "../random.ts";
import { daylight, groundLight, storm, sunshine } from "./atmosphere.ts";
import { basin, key } from "./place.ts";
import { scatter } from "./stone.ts";

// One opaque mesh per species. Tiered fir boughs and low spreading crowns
// keep distinct silhouettes from overhead as well as across the channel.
function tree() {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [];
  const random = seededRandom(7127);
  function crown(x: number, z: number, base: number, radius: number, top: number, trunk = false) {
    const count = trunk ? 3 : basin ? 7 : 10;
    const start = vertices.length / 3;
    const leaf = (px: number, y: number, pz: number, shade: number) => {
      vertices.push(px, y, pz);
      if (trunk) colors.push(0.65, 0.21, 0.08);
      else colors.push(shade * (0.64 + y * 0.62), shade, shade * 0.85);
    };
    leaf(x + 0.023, top, z, 1.72);
    leaf(x, base - radius * 0.43, z, 0.28);
    const twist = random() * Math.PI;
    for (let i = 0; i < count; i++) {
      const a = twist + i * Math.PI * 2 / count;
      const branch = !basin && !trunk && i % 2 === 0;
      const r = radius * (branch ? 0.56 : 1) * (0.76 + 0.38 * random());
      leaf(x + r * Math.cos(a), base + radius * (random() * 0.48 + (branch ? 0.58 : 0)), z + r * Math.sin(a), (branch ? 0.31 : 0.57) + random() * 0.5);
      const j = start + 2 + i, next = start + 2 + (i + 1) % count;
      indices.push(start, next, j, start + 1, j, next);
    }
  }
  crown(0, 0, -0.12, 0.073, 0.84, true);
  if (basin) {
    crown(-0.21, 0.07, 0.54, 0.37, 0.86);
    crown(0.22, 0.06, 0.51, 0.36, 0.81);
    crown(0, -0.12, 0.66, 0.44, 1);
  } else {
    crown(0, 0, 0.16, 0.244, 0.48);
    crown(0, 0, 0.3, 0.221, 0.67);
    crown(0, 0, 0.46, 0.197, 0.78);
    crown(0, 0, 0.59, 0.157, 0.9);
    crown(0, 0, 0.73, 0.102, 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function groves(n: number, cell: number, heights: Float32Array, depth: Float32Array,
  distance: Float32Array, surface: Float32Array) {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.94 });
  material.colorNode = attribute("color", "vec3").mul(groundLight).mul(storm.mul(-0.22).add(1));
  // Warm light passing through the outer needles, strongest at the tips.
  material.emissiveNode = attribute("color", "vec3").r.pow(2)
    .mul(basin ? vec3(0.11, 0.072, 0.008) : vec3(0.042, 0.062, 0.013))
    .mul(daylight.mul(sunshine).add(0.126));
  const mesh = new THREE.InstancedMesh(tree(), material, basin ? 415 : 1340);
  const indices: number[] = [];
  const random = seededRandom(key ^ 0x523ec8);
  const evergreen = new THREE.Color(basin ? "#526335" : "#1d5544");
  const sunlit = new THREE.Color(basin ? "#c1c34e" : "#709848");
  const pose = new THREE.Object3D(), color = new THREE.Color();
  const half = (n - 1) / 2;
  const occupied = new Uint8Array(n * n);

  // Start stands on the wet side of the divide, then let them thin out at
  // the treeline, on scree, and away from the water table in the dry basin.
  for (let j = 0; j < 800 && indices.length < mesh.instanceMatrix.count; j++) {
    const x = 9 + Math.floor(random() * (n - 18)), y = 9 + Math.floor(random() * (n - 18));
    const center = y * n + x;
    if (!Number.isFinite(distance[center]) || heights[center] > (basin ? 29 : 28)) continue;
    const vigor = random();
    for (let k = 0; k < 27 && indices.length < mesh.instanceMatrix.count; k++) {
      const span = Math.sqrt(k) * (0.58 + 0.82 * vigor);
      const u = x + Math.round((2 * random() - 1) * span);
      const v = y + Math.round((2 * random() - 1) * span);
      const i = v * n + u;
      const h = heights[i], d = distance[i];
      if (!Number.isFinite(d) || d < 1.5 || depth[i] > 0.018 || occupied[i]) continue;
      const above = h - surface[i];
      if (above > (basin ? 2.8 : 8) || h > 28 + 4 * vigor) continue;
      const dx = heights[i - 1] - heights[i + 1], dz = heights[i - n] - heights[i + n];
      const grade = (dx * dx + dz * dz) / (4 * cell * cell);
      if (grade > 0.68 || (!basin && grade < 0.085 && (d > 5 || random() < 0.79))) continue;
      if (vigor < d * (basin ? 0.084 : 0.026) || (d < 3 && random() < 0.5)) continue;
      const size = (basin ? 0.91 : 1.07) + (basin ? 2.96 : 3.36) * vigor * random();
      const jitterX = random() * 0.76 - 0.38, jitterZ = random() * 0.76 - 0.38;
      pose.position.set((u - half + jitterX) * cell, h - 0.5 * (jitterX * dx + jitterZ * dz),
        (v - half + jitterZ) * cell);
      const width = size * (0.66 + 0.57 * random());
      pose.scale.set(width, size, width);
      pose.rotation.set(random() * 0.12, random() * Math.PI * 2, random() * 0.12 - 0.06);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(evergreen).lerp(sunlit, 0.09 + random() * vigor * 0.84));
      indices.push(i);
      occupied[i] = 1;
    }
  }
  return scatter(mesh, indices, n);
}
