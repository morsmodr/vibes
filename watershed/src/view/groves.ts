import { surfaces } from "./scene.ts";
import { habitat } from "./topsoil.ts";
import { detailed, mode } from "./studyMode.ts";
import { borderLimit, woodlandAsync, treeLimit } from "./woodland.ts";
import { forestLimit } from "./forest.ts";
import { outskirtsLimit, planted, type Outskirts } from "./outskirts.ts";
import * as THREE from "three/webgpu";
import { attribute, positionLocal, texture, varying, vec3, float } from "three/tsl";
import type { Rect } from "../terrain.ts";
import { seededRandom } from "../random.ts";
import { plantBreeze } from "./wind.ts";
import { clock, daylight, groundLight, storm, sunshine } from "./atmosphere.ts";
import { basin, key } from "./place.ts";
import { indexTrees, indexTreesAsync, restoreCanopyData } from "./reflection.ts";
import { scatter } from "./stone.ts";
import type { InstancedBatchData } from "../engine/scenePrepCache.ts";

// Four cutouts for a spray of needles or a leafy branch. Mipmaps merge
// the small gaps in the canopy before individual leaves become subpixel.
function* foliageAsync() {
  // 256x256 per branch spray (1024x256 total): 3-6x oversampled even at max Retina zoom
  // while cutting Canvas2D rasterization, GPU upload, mip generation, and RAM/VRAM by 4x (-7 MB).
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = 512 * scale;
  // The lower half holds whole firs, for the shape seen from afar.
  canvas.height = (basin ? 128 : 256) * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = "round";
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
    stroke(64, 0, 0, 114, 2.6, 91);
    for (let i = 0; i < (basin ? 25 : 37); i++) {
      const y = 4 + rand() * 96, side = i % 2 ? 1 : -1;
      const reach = (basin ? Math.sin(y * 0.029) ** 0.72 : 1 - y / 123) * (28 + rand() * 29);
      const rise = Math.min(123 - y, 14 + rand() * 27);
      stroke(64, y, reach * side, rise, 2.4, 125);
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
        stroke(x, v, side * (rand() - 0.4) * 13, 2 + rand() * 11, 2.1, shade);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    ctx.setTransform(scale, 0, 0, scale, i * 128 * scale, 0);
    branch();
    yield;
  }
  /** A whole fir, boughs drooping from a straight stem, from its foot at the top of the cell to its tip. */
  function standing() {
    stroke(64, 0, 0, 124, 3, 62);
    // From the top down, so each whorl hangs over the shade of the next.
    for (let y = 121; y > 9; y -= 4.2 + 3.4 * rand() + 0.02 * (121 - y)) {
      const t = (y - 9) / 115;
      for (const side of [-1, 1]) {
        if (rand() < 0.1) continue;
        const long = (4 + 57 * (1 - t) ** 0.9) * (0.52 + 0.48 * rand());
        const droop = -(2 + 13 * (1 - t)) * (0.4 + rand()), twigs = 5 + Math.round(long / 4);
        for (let k = 0; k < twigs; k++) {
          const u = (k + rand()) / twigs, x = 64 + side * u * long, v = y + u * u * droop, hang = 3 + 6 * (1 - u) * (1 - t * 0.6);
          stroke(x, v, side * 3 * rand(), -hang * (0.6 + 0.7 * rand()), 2.6, 58 + 44 * u + rand() * 34);
          stroke(x - side * 2, v + 1, side * (4 + 5 * rand()), 2 * rand() - 1.6, 2.4, 128 + 62 * u + rand() * 60);
        }
      }
    }
  }
  if (!basin) {
    for (let i = 0; i < 4; i++) {
      ctx.setTransform(scale, 0, 0, scale, i * 128 * scale, 128 * scale);
      standing();
      yield;
    }
  }
  ctx.resetTransform();
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 8 * scale, 8 * scale); // solid wood at the trunk UV
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.anisotropy = 4;
  return map;
}

// Raked sprays spiral around the trunk. Each card follows a branch,
// so it has depth in both the overhead map and the low orbit.
function tree(low = false, lod = false) {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [], coords: number[] = [];
  const flex: number[] = [];
  const random = seededRandom(7127);
  function vertex(x: number, y: number, z: number, u: number, v: number, shade: number, joint = y, tip = 0) {
    // Woody attachments follow the trunk. Only the free end gets the
    // extra give of a spray. Scrub starts below grade and has no trunk.
    const stem = Math.max(0, joint) * (basin ? .045 : .038);
    const reach = low ? .029 : basin ? .032 : .016;
    flex.push(stem + tip * reach, tip * (.45 + u * .72));
    vertices.push(x, y, z);
    coords.push(u, v);
    if (shade < 0) colors.push(0.47, 0.18, 0.09);
    else colors.push(shade * (0.72 + y * 0.38), shade, shade * 0.87);
  }
  if (!low) {
    const trunkSides = lod ? 4 : 6;
    const total = trunkSides * 2;
    for (let i = 0; i < trunkSides; i++) {
      const a = (i * Math.PI * 2) / trunkSides, j = i * 2, next = (j + 2) % total;
      vertex(0.032 * Math.cos(a), -0.18, 0.032 * Math.sin(a), 0.007, 0.03, -1);
      vertex(0.008 * Math.cos(a), 0.84, 0.008 * Math.sin(a), 0.007, 0.03, -1);
      indices.push(j, j + 1, next, next, j + 1, next + 1);
    }
  }
  const fir = detailed && mode!=="stone" && !low && !basin;
  if(fir && !lod) {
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
  if (!basin) for (let k = 1; k < coords.length; k += 2) coords[k] /= 2;
  if (fir && lod) {
    // Whole firs on three crossed planes. Afar they keep a clean outline that
    // loose sprays lose, with a tenth of the triangles.
    vertices.length = colors.length = coords.length = flex.length = indices.length = 0;
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3 + 0.2, c = Math.cos(a), s = Math.sin(a), j = vertices.length / 3;
      for (const [y, v, shade] of [[-0.02, 0.5, 0.5], [0.5, 0.748, 0.98], [1.03, 0.995, 1.5]])
        for (const side of [-1, 1]) vertex(c * side * 0.37, y, s * side * 0.37, (i + 0.5 + side * 0.49) / 4, v, shade, y, 0);
      for (const k of [j, j + 2]) indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  const count = low ? 5 : fir ? (lod ? 0 : 76) : (lod ? 10 : 20);
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const a = i * 2.39996 + random() * 0.36;
    const c = Math.cos(a), s = Math.sin(a);
    // Rounded cottonwood crowns above the wash, tapered firs in the alpine.
    const span = low ? 0.32 + 0.25 * random()
      : basin ? (0.29 + 0.2 * random()) * Math.sqrt(1 - t * t * 0.91)
      : fir ? (0.17 + 0.16 * random()) * (1 - t ** 1.45 * .93) : (0.25 + 0.1 * random()) * (1 - t * 0.88);
    const width = low ? 0.42 : basin ? (lod ? 0.31 : 0.226) : span * (fir ? (lod ? .88 : .56) : .79);
    const base = low ? -0.09 : basin ? 0.29 + t * 0.41 : fir ? .17 + t * .88 : 0.32 + t * 0.69;
    const lift = low ? 0.17 + random() * 0.48
      : basin ? (random() - 0.45) * 0.38 + t * 0.17
      : fir ? (.14 * random() - .20) * (1 - t) + .058*t : -0.26 + random() * 0.1;
    const shade = 0.56 + t * 0.50 + random() * 0.3;
    const tilt = width * (random() - 0.5) * (basin ? 1.62 : 1.1);
    const j = vertices.length / 3;
    for (const side of [-1, 1]) {
      const u = (i % 4 + (side > 0 ? 0.985 : 0.015)) / 4;
      vertex(s * side * width * 0.53, base, -c * side * width * 0.53, u, basin ? 0.075 : 0.0375, shade * 0.46);
      vertex(c * span + s * side * width, base + lift + tilt * side,
        s * span - c * side * width, u, basin ? 0.985 : 0.4925, shade * 1.29, base, 1);
    }
    indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(coords, 2));
  geometry.setAttribute("flex", new THREE.Float32BufferAttribute(flex, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const evergreen = new THREE.Color(basin ? "#364e35" : "#1d5544");
const sunlit = new THREE.Color(basin ? "#91a758" : "#678855");
const leaf = new THREE.Color(basin ? "#728156" : "#688451");
const dry = new THREE.Color(basin ? "#cfb883" : "#abaf59");

/** The stands past the border, once the land there is built. Where the
 *  graphics card culls, they join the valley's own and need no draws of
 *  their own. Elsewhere nothing thins them, so they come back as separate
 *  meshes of the coarser shape. */
function outskirts(mesh: THREE.InstancedMesh, brush: THREE.InstancedMesh, indices: number[], thickets: number[]) {
  const pose = new THREE.Object3D(), color = new THREE.Color();
  return ({ trees: far, scrub }: Outskirts, culled: boolean) => {
    const apart: THREE.InstancedMesh[] = [];
    for (const [own, places, rows, from, to] of [[mesh, indices, far, evergreen, sunlit], [brush, thickets, scrub, leaf, dry]] as const) {
      const more = rows.length / planted;
      if (!more) continue;
      // Culling trims the spare places, so join only before it starts.
      const joins = culled && own.count + more <= own.instanceMatrix.count;
      const plants = joins ? own : new THREE.InstancedMesh(own.userData.lodGeometry as THREE.BufferGeometry ?? own.geometry, own.material, more);
      const first = joins ? own.count : 0;
      for (let i = 0; i < more; i++) {
        const [x, y, z, wide, tall, long, rx, ry, rz, tint] = rows.subarray(i * planted, (i + 1) * planted);
        pose.position.set(x, y, z);
        pose.scale.set(wide, tall, long);
        pose.rotation.set(rx, ry, rz);
        pose.updateMatrix();
        plants.setMatrixAt(first + i, pose.matrix);
        plants.setColorAt(first + i, color.copy(from).lerp(to, tint));
        if (joins) places[first + i] = -1;
      }
      if (joins) {
        own.count += more;
        own.boundingSphere = null;
        own.instanceMatrix.needsUpdate = own.instanceColor!.needsUpdate = true;
        continue;
      }
      plants.name = own.name;
      plants.receiveShadow = true;
      plants.castShadow = own.castShadow;
      apart.push(plants);
    }
    return apart;
  };
}

export function* grovesFromCache(
  n: number,
  data: { trees: InstancedBatchData; scrub: InstancedBatchData; canopy: Uint8Array },
) {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: detailed && mode!=="stone" ? .26 : .29 });
  material.userData.fastShadow = true;
  const flex = attribute("flex", "vec2");
  const exposure = texture(habitat, positionLocal.xz.div(n).add(.5)).level(float(0)).a;
  const air = plantBreeze(positionLocal.xz, clock, storm, flex.y);
  const bend = air.mul(flex.x).mul(exposure.mul(2.65).add(.86));
  const movement = varying(bend.length().mul(5).min(1));
  material.positionNode = positionLocal.add(vec3(bend.x, 0, bend.y));
  const leaves = yield* foliageAsync();
  surfaces.set(material, { kind: "tree", leaves: leaves.image });
  const spray = texture(leaves);
  material.opacityNode = spray.a;
  material.colorNode = attribute("color", "vec3").mul(spray.r).mul(groundLight).mul(storm.mul(-0.22).add(1));
  material.emissiveNode = attribute("color", "vec3").r.pow(2)
    .mul(basin ? vec3(0.055, 0.052, 0.009) : vec3(0.035, 0.051, 0.022))
    .mul(spray.r).mul(daylight.mul(sunshine).mul(movement.mul(2.7).add(1.6)).add(.24))
    .add(attribute("color", "vec3").mul(spray.r).mul(vec3(.025, .039, .023))
      .mul(movement.mul(1.2).add(.48)).mul(storm.mul(-.65).add(1)));

  const treeCount = data.trees.ids.length;
  const mesh = new THREE.InstancedMesh(tree(), material, treeCount + outskirtsLimit.trees);
  mesh.name = "Standing trees";
  if (detailed && mode !== "stone") {
    mesh.userData.lodGeometry = tree(false, true);
    mesh.userData.lodPx = basin ? 14 : 34;
    mesh.userData.lodPxCinematic = basin ? 6 : 22;
  }
  (mesh.instanceMatrix.array as Float32Array).set(data.trees.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.count = treeCount;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * mesh.instanceMatrix.count), 3);
  (mesh.instanceColor.array as Float32Array).set(data.trees.colors);
  mesh.instanceColor.needsUpdate = true;

  const scrubCount = data.scrub.ids.length;
  const brush = new THREE.InstancedMesh(tree(true), material, scrubCount + outskirtsLimit.scrub);
  brush.name = "Scrub";
  (brush.instanceMatrix.array as Float32Array).set(data.scrub.matrices);
  brush.instanceMatrix.needsUpdate = true;
  brush.count = scrubCount;
  brush.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * brush.instanceMatrix.count), 3);
  (brush.instanceColor.array as Float32Array).set(data.scrub.colors);
  brush.instanceColor.needsUpdate = true;
  yield;

  const treeIds = Array.from(data.trees.ids);
  const scrubIds = Array.from(data.scrub.ids);
  const trees = scatter(mesh, treeIds, n), shrubs = scatter(brush, scrubIds, n);
  brush.castShadow = false;
  restoreCanopyData(data.canopy);
  return {
    mesh, brush,
    treeIds, scrubIds,
    beyond: outskirts(mesh, brush, treeIds, scrubIds),
    patch(rect: Rect) {
      const before = mesh.count;
      trees.patch(rect);
      if (mesh.count !== before) indexTrees(mesh);
      shrubs.patch(rect);
    },
  };
}

export function* grovesAsync(n: number, cell: number, heights: Float32Array, depth: Float32Array,
  distance: Float32Array, surface: Float32Array) {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: detailed && mode!=="stone" ? .26 : .29 });
  material.userData.fastShadow = true;
  // Three applies the instance transform before positionNode. Wind is in
  // valley coordinates and stays put when clearing compacts the instances.
  const flex = attribute("flex", "vec2");
  const exposure = texture(habitat, positionLocal.xz.div(n).add(.5)).level(float(0)).a;
  const air = plantBreeze(positionLocal.xz, clock, storm, flex.y);
  const bend = air.mul(flex.x).mul(exposure.mul(2.65).add(.86));
  const movement = varying(bend.length().mul(5).min(1));
  material.positionNode = positionLocal.add(vec3(bend.x, 0, bend.y));
  const leaves = yield* foliageAsync();
  surfaces.set(material, { kind: "tree", leaves: leaves.image });
  const spray = texture(leaves);
  material.opacityNode = spray.a;
  material.colorNode = attribute("color", "vec3").mul(spray.r).mul(groundLight).mul(storm.mul(-0.22).add(1));
  // Warm light passing through the outer needles, strongest at the tips.
  material.emissiveNode = attribute("color", "vec3").r.pow(2)
    .mul(basin ? vec3(0.055, 0.052, 0.009) : vec3(0.035, 0.051, 0.022))
    .mul(spray.r).mul(daylight.mul(sunshine).mul(movement.mul(2.7).add(1.6)).add(.24))
    .add(attribute("color", "vec3").mul(spray.r).mul(vec3(.025, .039, .023))
      .mul(movement.mul(1.2).add(.48)).mul(storm.mul(-.65).add(1)));
  const mesh = new THREE.InstancedMesh(tree(), material,
    treeLimit(basin) + borderLimit + (basin ? 0 : forestLimit) + outskirtsLimit.trees);
  mesh.name = "Standing trees";
  if (detailed && mode !== "stone") {
    mesh.userData.lodGeometry = tree(false, true);
    mesh.userData.lodPx = basin ? 14 : 34;
    mesh.userData.lodPxCinematic = basin ? 6 : 22;
  }
  yield;
  const indices: number[] = [];
  const pose = new THREE.Object3D(), color = new THREE.Color();
  const half = (n - 1) / 2;
  const random = yield* woodlandAsync(key, basin, n, cell, heights, depth, distance, surface,
    (i, x, y, z, width, height, length, rx, ry, rz, tint) => {
      pose.position.set(x, y, z);
      pose.scale.set(width, height, length);
      pose.rotation.set(rx, ry, rz);
      pose.updateMatrix();
      mesh.setMatrixAt(indices.length, pose.matrix);
      mesh.setColorAt(indices.length, color.copy(evergreen).lerp(sunlit, tint));
      indices.push(i);
    });
  yield;
  // Patches of low riparian scrub. Follow soil height above the initial
  // river and leave the open dry benches and freshly edited soil clear.
  const most = basin ? 2550 : 1500;
  const brush = new THREE.InstancedMesh(tree(true), material, most + outskirtsLimit.scrub);
  brush.name = "Scrub";
  const thickets: number[] = [];
  for (let j = 0; j < 1450 && thickets.length < most; j++) {
    if (j && j % 200 === 0) yield;
    const x = 8 + Math.floor(random() * (n - 16)), y = 8 + Math.floor(random() * (n - 16));
    const center = y * n + x;
    if (!Number.isFinite(distance[center]) || heights[center] - surface[center] > 3.8) continue;
    const size = 0.45 + random() * 0.55;
    for (let k = 0; k < 19 && thickets.length < most; k++) {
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
  yield;
  const trees = scatter(mesh, indices, n), shrubs = scatter(brush, thickets, n);
  // Most shrubs cover only a few shadow texels. Keep their received shade.
  brush.castShadow = false;
  yield* indexTreesAsync(mesh);
  return {
    mesh, brush,
    treeIds: indices, scrubIds: thickets,
    beyond: outskirts(mesh, brush, indices, thickets),
    patch(rect: Rect) {
      const before = mesh.count;
      trees.patch(rect);
      if (mesh.count !== before) indexTrees(mesh);
      shrubs.patch(rect);
    },
  };
}

export function groves(n: number, cell: number, heights: Float32Array, depth: Float32Array,
  distance: Float32Array, surface: Float32Array) {
  const gen = grovesAsync(n, cell, heights, depth, distance, surface);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}
