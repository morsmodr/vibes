import { detailed, mode } from "./studyMode.ts";
import * as THREE from "three/webgpu";
import { attribute, texture, vec3 } from "three/tsl";
import type { Rect } from "../terrain.ts";
import { seededRandom } from "../random.ts";
import { daylight, groundLight, storm, sunshine } from "./atmosphere.ts";
import { basin, key } from "./place.ts";
import { indexTrees } from "./reflection.ts";
import { scatter } from "./stone.ts";

// Four cutouts for a spray of needles or a leafy branch. Mipmaps merge
// the small gaps in the canopy before individual leaves become subpixel.
function foliage() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const rand = seededRandom(1807);
  function stroke(x: number, y: number, dx: number, dy: number, width: number, shade: number) {
    const c = Math.round(shade);
    ctx.strokeStyle = `rgb(${c},${c},${c})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();
  }
  function branch() {
    stroke(64, 0, 0, 114, 3, 91);
    for (let i = 0; i < (basin ? 25 : 37); i++) {
      const y = 4 + rand() * 96, side = i % 2 ? 1 : -1;
      const reach = (basin ? Math.sin(y * 0.029) ** 0.72 : 1 - y / 123) * (28 + rand() * 29);
      const rise = Math.min(123 - y, 14 + rand() * 27);
      stroke(64, y, reach * side, rise, 3, 125);
      for (let k = 0; k < 16; k++) {
        const u = rand(), shade = 93 + u * 62 + rand() * 95;
        const x = 64 + side * u * reach + (rand() - 0.5) * 13, v = y + u * rise;
        if (basin) {
          const r = rand() * 3.8 + 1.15;
          ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
          ctx.beginPath();
          ctx.arc(x, v + rand() * 8, r, 0, 2 * Math.PI);
          ctx.fill();
          continue;
        }
        stroke(x, v, side * (rand() - 0.4) * 13, 2 + rand() * 11, 2.6, shade);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    ctx.setTransform(1, 0, 0, 1, i * 128, 0);
    branch();
  }
  ctx.resetTransform();
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 8, 8); // solid wood at the trunk UV
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  return map;
}

// Raked sprays spiral around the trunk. Each card follows a branch,
// so it has depth in both the overhead map and the low orbit.
function tree(low = false) {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [], coords: number[] = [];
  const random = seededRandom(7127);
  function vertex(x: number, y: number, z: number, u: number, v: number, shade: number) {
    vertices.push(x, y, z);
    coords.push(u, v);
    if (shade < 0) colors.push(0.47, 0.18, 0.09);
    else colors.push(shade * (0.72 + y * 0.38), shade, shade * 0.87);
  }
  if (!low) {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI * 0.5, j = i * 2, next = (j + 2) % 8;
      vertex(0.032 * Math.cos(a), -0.18, 0.032 * Math.sin(a), 0.007, 0.03, -1);
      vertex(0.008 * Math.cos(a), 0.84, 0.008 * Math.sin(a), 0.007, 0.03, -1);
      indices.push(j, j + 1, next, next, j + 1, next + 1);
    }
  }
  const fir = detailed && mode!=="stone" && !low && !basin;
  if(fir) {
    // Buttress roots vanish into the grade well inside the crown footprint.
    for(let i=0;i<5;i++){
      const a=i*2.4,x=Math.cos(a),z=Math.sin(a),k=vertices.length/3;
      vertex(0,.095,0,.007,.03,-1);
      vertex(.038*z,-.06,-.038*x,.007,.03,-1);
      vertex(-.038*z,-.06,.038*x,.007,.03,-1);
      vertex(x*.23,-.035,z*.23,.007,.03,-1);
      indices.push(k,k+1,k+3,k,k+3,k+2);
    }
  }
  const count = low ? 5 : fir ? 76 : 20;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const a = i * 2.39996 + random() * 0.36;
    const c = Math.cos(a), s = Math.sin(a);
    // Rounded cottonwood crowns above the wash, tapered firs in the alpine.
    const span = low ? 0.32 + 0.25 * random()
      : basin ? (0.29 + 0.2 * random()) * Math.sqrt(1 - t * t * 0.91)
      : fir ? (0.17 + 0.16 * random()) * (1 - t ** 1.45 * .93) : (0.25 + 0.1 * random()) * (1 - t * 0.88);
    const width = low ? 0.42 : basin ? 0.226 : span * (fir ? .56 : .79);
    const base = low ? -0.09 : basin ? 0.29 + t * 0.41 : fir ? .17 + t * .88 : 0.32 + t * 0.69;
    const lift = low ? 0.17 + random() * 0.48
      : basin ? (random() - 0.45) * 0.38 + t * 0.17
      : fir ? (.14 * random() - .20) * (1 - t) + .058*t : -0.26 + random() * 0.1;
    const shade = 0.56 + t * 0.50 + random() * 0.3;
    const tilt = width * (random() - 0.5) * (basin ? 1.62 : 1.1);
    const j = vertices.length / 3;
    for (const side of [-1, 1]) {
      const u = (i % 4 + (side > 0 ? 0.985 : 0.015)) / 4;
      vertex(s * side * width * 0.53, base, -c * side * width * 0.53, u, 0.075, shade * 0.46);
      vertex(c * span + s * side * width, base + lift + tilt * side,
        s * span - c * side * width, u, 0.985, shade * 1.29);
    }
    indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(coords, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function groves(n: number, cell: number, heights: Float32Array, depth: Float32Array,
  distance: Float32Array, surface: Float32Array) {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: detailed && mode!=="stone" ? .26 : .29 });
  const spray = texture(foliage());
  material.opacityNode = spray.a;
  material.colorNode = attribute("color", "vec3").mul(spray.r).mul(groundLight).mul(storm.mul(-0.22).add(1));
  // Warm light passing through the outer needles, strongest at the tips.
  material.emissiveNode = attribute("color", "vec3").r.pow(2)
    .mul(basin ? vec3(0.055, 0.052, 0.009) : vec3(0.035, 0.051, 0.022))
    .mul(spray.r).mul(daylight.mul(sunshine).add(0.126));
  const mesh = new THREE.InstancedMesh(tree(), material, basin ? 415 : 1340);
  mesh.name="Standing trees";
  const indices: number[] = [];
  const random = seededRandom(key ^ 0x523ec8);
  const evergreen = new THREE.Color(basin ? "#364e35" : "#1d5544");
  const sunlit = new THREE.Color(basin ? "#91a758" : "#678855");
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
      const size = (basin ? 1.09 : 1.07) + (basin ? 2.96 : 3.36) * vigor * random();
      const jitterX = random() * 0.76 - 0.38, jitterZ = random() * 0.76 - 0.38;
      pose.position.set((u - half + jitterX) * cell, h - 0.5 * (jitterX * dx + jitterZ * dz),
        (v - half + jitterZ) * cell);
      const width = size * (0.62 + 0.57 * random());
      pose.scale.set(width, size, width * (0.75 + vigor * 0.41));
      pose.rotation.set(random() * 0.12, random() * Math.PI * 2, random() * 0.12 - 0.06);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(evergreen).lerp(sunlit, 0.08 + random() * vigor * 0.76));
      indices.push(i);
      occupied[i] = 1;
    }
  }
  // Patches of low riparian scrub. Follow soil height above the initial
  // river and leave the open dry benches and freshly edited soil clear.
  const brush = new THREE.InstancedMesh(tree(true), material, basin ? 2550 : 1500);
  const thickets: number[] = [];
  const leaf = new THREE.Color(basin ? "#728156" : "#688451");
  const dry = new THREE.Color(basin ? "#cfb883" : "#abaf59");
  for (let j = 0; j < 1450 && thickets.length < brush.instanceMatrix.count; j++) {
    const x = 8 + Math.floor(random() * (n - 16)), y = 8 + Math.floor(random() * (n - 16));
    const center = y * n + x;
    if (!Number.isFinite(distance[center]) || heights[center] - surface[center] > 3.8) continue;
    const size = 0.45 + random() * 0.55;
    for (let k = 0; k < 19 && thickets.length < brush.instanceMatrix.count; k++) {
      const reach = Math.sqrt(k) * (0.27 + 0.9 * random());
      const u = x + (random() * 2 - 1) * reach, v = y + (random() * 2 - 1) * reach;
      const i = Math.round(v) * n + Math.round(u);
      if (depth[i] > 0.024 || !Number.isFinite(distance[i])) continue;
      const rise = heights[i] - surface[i];
      const dx = heights[i + 1] - heights[i - 1], dz = heights[i + n] - heights[i - n];
      if (dx * dx + dz * dz > 1.16 * cell * cell || rise > 3.3 || (!basin && distance[i] > 6)) continue;
      const h = heights[i] + 0.5 * (dx * (u - Math.round(u)) + dz * (v - Math.round(v)));
      const scale = size * (0.56 + random() * 0.76);
      pose.position.set((u - half) * cell, h - 0.05, (v - half) * cell);
      pose.scale.set(scale, scale * (0.47 + random() * 0.68), scale * (0.57 + size * 0.8));
      pose.rotation.set(0, random() * Math.PI * 2, 0);
      pose.updateMatrix();
      brush.setMatrixAt(thickets.length, pose.matrix);
      const exposure = THREE.MathUtils.smoothstep(rise, 0, 2.8);
      brush.setColorAt(thickets.length, color.copy(leaf).lerp(dry, exposure * 0.6 + random() * 0.33));
      thickets.push(i);
    }
  }
  const trees = scatter(mesh, indices, n), shrubs = scatter(brush, thickets, n);
  // Most shrubs cover only a few shadow texels. Keep their received shade.
  brush.castShadow = false;
  indexTrees(mesh);
  return {
    mesh, brush,
    patch(rect: Rect) {
      const before = mesh.count;
      trees.patch(rect);
      if (mesh.count !== before) indexTrees(mesh);
      shrubs.patch(rect);
    },
  };
}
