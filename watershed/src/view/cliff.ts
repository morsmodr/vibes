// Seed 42, left bank. A vertical section in world units, u along the river,
// y up the face, d out from the wall. The section can turn back on
// itself in elevation, leaving real roofs and shadowed alcoves.
import * as THREE from "three/webgpu";
import {
  attribute,
  mix,
  dot,
  texture,
  vec2,
  vec3,
  normalize,
  normalWorldGeometry,
  transformNormalToView,
  smoothstep,
} from "three/tsl";
import { seededRandom } from "../random.ts";

import { rockSurface } from "./strata.ts";
import { block, rockMaterial } from "./outcrop.ts";
import { groundLight, storm } from "./atmosphere.ts";

const { smoothstep: s, lerp } = THREE.MathUtils;
function variation() {
  const rand = seededRandom(10429);
  const f = Float32Array.from({ length: 512 * 512 }, () => rand() * 2 - 1);
  return (x: number, y: number) => {
    const a = Math.floor(x),
      b = Math.floor(y),
      i = a & 511,
      j = (b & 511) << 9,
      k = (a + 1) & 511,
      l = ((b + 1) & 511) << 9;
    const t = s(x - a, 0, 1),
      w = s(y - b, 0, 1);
    return lerp(lerp(f[j + i], f[j + k], t), lerp(f[l + i], f[l + k], t), w);
  };
}
// Sample the nearest crossing of the original cliff in each vertical slice.
// Smooth over the grid steps before extracting the upper shoulder.
function profile(h: Float32Array) {
  const size = 241;
  let data = new Float32Array(size * size);
  for (let x = 0; x < size; x++) {
    const u = x * 0.25 - 26;
    let row = 0;
    for (let v = 14; v >= -31 && row < size; v -= 0.125) {
      const a = 80.5 + 0.84 * u + 0.542586 * v,
        b = 104.5 - 0.542586 * u + 0.84 * v;
      const i = Math.floor(a) + Math.floor(b) * 256;
      const dx = a % 1,
        dz = b % 1;
      const height = lerp(lerp(h[i], h[i + 1], dx), lerp(h[i + 256], h[i + 257], dx), dz);
      while (row < size && row * 0.25 < height) data[row++ * size + x] = v;
    }
    while (row < size) data[row++ * size + x] = -31;
  }
  const original = data;
  for (const width of [4, 6, 4, 3]) {
    for (const step of [1, size]) {
      const next = new Float32Array(data.length);
      for (let i = 0; i < data.length; i++) {
        const axis = step === 1 ? i % size : Math.floor(i / size);
        let sum = 0;
        for (let k = -width; k <= width; k++)
          sum += data[i + Math.max(-axis, Math.min(size - 1 - axis, k)) * step];
        next[i] = sum / (2 * width + 1);
      }
      data = next;
    }
  }
  return (u: number, y: number, raw = false) => {
    const field = raw ? original : data;
    const a = Math.min(239.99, (u + 26) * 4),
      b = y * 4;
    const i = Math.floor(a) + Math.floor(b) * size;
    return lerp(lerp(field[i], field[i + 1], a % 1), lerp(field[i + size], field[i + size + 1], a % 1), b % 1);
  };
}

const samples = 26;
const nx = 60 * samples + 1,
  ny = 881;
function section(terrain: Float32Array, displacement: ImageData) {
  const { data, width, height } = displacement;
  const front = profile(terrain);
  const noise = variation();
  const n = nx * ny;
  const uv = new Float32Array(2 * n);
  const pos = new Float32Array(n * 3),
    color = new Float32Array(n * 3);
  const depth = new Float32Array(n),
    indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
  // Laid out in the seed's local frame. Each break has an independent
  // rake, aperture and setback. Big joints cross several courses.
  const joints = [
    [-24, 0.1, 1.8, 4.1],
    [-18.1, -0.041, 0.31, 1.6],
    [-15.6, -0.12, 0.94, 3.9],
    [-12.4, 0.06, 0.26, 1.3],
    [-6.5, 0.036, 0.43, 2.9],
    [-4, 0.065, 0.2, 0.9],
    [-1.2, -0.134, 1.67, 5.5],
    [3.45, 0.048, 0.32, 1.4],
    [7.8, 0.038, 0.54, 2.7],
    [10.8, -0.08, 0.16, 1.2],
    [13.1, -0.09, 0.78, 4.1],
    [19.2, 0.023, 0.34, 1.6],
    [21, -0.04, 0.21, 1.05],
    [24.8, -0.08, 1.35, 5.5],
    [28, 0.053, 0.42, 1.45],
  ];
  for (let row = 0; row < ny; row++) {
    const y = 6 + row / samples;
    for (let col = 0; col < nx; col++) {
      const u = col / samples - 26,
        i = row * nx + col;
      const broad = noise(0.26 * u, 0.14 * y),
        mid = noise(1.35 * u, 1.59 * y),
        grit = noise(5.3 * u, 6.6 * y);
      const h =
        y +
        0.048 * u +
        0.23 * noise(0.128 * u, 0.035 * y) +
        0.083 * noise(0.5 * u, 0.22 * y) +
        0.024 * mid +
        0.018 * grit;
      const cross = u + 0.19 * broad + 0.088 * noise(0.9 * u, 0.52 * y) + 0.041 * mid + 0.018 * grit;
      let cut = 0,
        crack = 0;
      for (const [at, rake, width, amount] of joints) {
        const t = Math.abs(cross - at - rake * (y - 23));
        if (t > width * 3) continue;
        const breakUp = s(noise(at + 17, h * 0.092) + 0.18 * broad, -0.53, 0.44);
        const r = t / (width * (0.26 + 0.84 * breakUp));
        cut = Math.max(
          cut,
          (0.18 + 0.95 * breakUp) * amount * ((1 - s(r, 0.18, 0.54)) * 0.72 + (1 - s(r, 0.27, 1.67)) * 0.28),
        );
        crack = Math.max(crack, breakUp * (1 - s(r, 0.1, 0.86)));
      }
      const rib = noise(cross * 0.61, h * 0.062);
      const fresh = noise(cross * 0.21, h * 0.23 + 11);
      // Local planes split on different sides of a brittle bed.
      // Offset the bed by small faults rather than slicing across the whole wall.
      const fault = s(cross + 0.105 * y, -6.1, -5.79) - 0.73 * s(cross - 0.09 * y, 3.3, 3.46);
      const bed = h - 0.84 * fault + 0.12 * broad;
      const chipped = 1 - s(Math.abs(noise(cross * 0.93, bed * 0.65) + 0.17 * mid), 0.025, 0.31);
      const mask = s(noise(0.27 * cross, bed * 0.46) + 0.29 * broad, -0.49, 0.46);
      const panel = noise(0.15 * u, 0.024 * y);
      const rift = 1 - s(Math.abs(rib + 0.11 * mid + 0.045 * grit), 0.015, 0.12);
      const broken = 0.63 + 0.31 * panel + 0.13 * mid;
      const notch = (y0: number, r: number) => 1 - s(Math.abs(h - y0), r * 0.25, r);
      const cap = s(h, 28.8, 29.1) * (1 - s(h, 31.5, 31.92));
      const shale = 1 - s(h, 13, 16);
      const hard = s(noise(0.092 * u, 29) + 0.5 * panel, -0.78, 0.5);
      const slab = s(noise(0.17 * u, 14) + 0.41 * broad, -0.65, 0.5);
      const foot = s(h + 0.83 * panel + 0.24 * mid, 6.2, 10);
      const a = (u + 27 + 0.21 * broad + 0.46 * panel) / 62;
      const b = THREE.MathUtils.clamp((h - 5) / 37, 0.001, 0.999);
      uv[i * 2] = a;
      uv[i * 2 + 1] = b;
      const stone = data[4 * (Math.floor(a * width) + Math.floor((1 - b) * height) * width)] / 255;
      // Pull the massive central course upright, then let bedding
      // retreat under the overhang. Vary the fracture depth with the scan.
      const ledge = s(h, 15, 19) * (1 - s(h, 26, 30));
      const bank = lerp(front(u, y), front(u, 21), 0.26 * ledge);
      const x = cross + 0.043 * (y - 19) + 0.24 * broad;
      const setback =
        6.3 * (1 - s(x, -10, -2)) -
        3.9 * (1 - s(Math.abs(x - 1.6), 1.1, 6.2)) +
        2.8 * s(x, 7.1, 8.4) -
        1.75 * s(x, 12.4, 13.6) +
        2.76 * s(x, 15, 17) -
        2.4 * s(x, 21.8, 22.5);
      const lift = 5.2 * noise(u * 0.063, 19.2) + 1.15 * panel + 0.28 * mid - 1.7 * crack;
      const toe = 1 - s(h, 13.6, 17.97);
      const body = 2.64 + setback + 0.125 * (23 - y) + 0.72 * panel + 0.59 * fresh;
      const shoulder = s(h + lift, 27.8, 30.1);
      const stand = lerp(body, bank, shoulder * 0.89);
      const apron = 10.2 + setback * 0.56 + 1.03 * (13.2 - y) + 2.7 * noise(u * 0.21, 2.14);
      let d = lerp(stand, apron, toe) + 0.12 * panel + 4.65 * (stone - 0.5);
      // Buttresses shear away at different levels. Leave some sections
      // of the existing wall exposed in the back of the gullies.
      d += 1.36 * s(noise(x * 0.085, y * 0.11) + 0.11 * mid, -0.43, 0.03) - 0.94 * noise(0.46 * x, 0.08 * y);
      d -= 1.85 * notch(25.4 + panel, 0.81) * (1 - s(Math.abs(u - 9.3), 2, 6));
      const shelf = s(bed, 20.4, 20.66) * (1 - s(bed, 23.76, 24.44));
      const lip = s(bed, 24.28, 24.61) * (1 - s(bed, 25.28, 25.66));
      const seam = 1 - s(Math.abs(bed - 24.08), 0.045, 0.39);
      const split = s(x, -13, -11) * (1 - s(x, 8.4, 9.1));
      d += split * (0.76 * shelf * (0.52 + mask) + lip * (0.69 + 0.74 * mask) - seam * (0.47 + 0.73 * mask));
      d -= chipped * (0.073 + 0.13 * mask + 0.26 * crack + 0.115 * lip);
      d +=
        0.19 * rib + 0.15 * fresh + 0.16 * broad + 0.029 * mid + 0.015 * grit + 0.009 * noise(11 * u, 13 * y);
      d += hard * (1.18 * cap - 1.07 * notch(28.65, 1.03));
      d += slab * (1.31 * notch(18.1, 1.1) - 0.62 * notch(16.48, 0.79));
      d -= 0.29 * notch(23.96, 0.24) * slab + 0.13 * notch(19.8, 0.14) * hard;
      d += 0.028 * noise(u * 0.41, h * 4.6) + 0.068 * noise(u * 0.65, h * 1.65);
      d -= (1 - 0.64 * toe) * (1.12 * cut + 0.34 * rift * broken);
      const fade =
        s(u + panel * 2, -26, -16) *
        (1 - s(u + panel * 2, 26, 34)) *
        foot *
        (1 - s(h + 1.65 * panel, 30.5, 35));
      // Keep a thin skin between the deepest cracks and the original
      // bank. Without this the brighter bank pokes through the splits
      // as the camera moves sideways. Let the perimeter sink as before.
      const contact = s(y, 10.4, 13.2) * (1 - s(y, 25, 29)) * fade;
      const backing = front(u, y - 0.55, true) + 0.91 + 0.13 * mid + 0.05 * grit;
      d += contact * Math.max(0, backing - d);
      d -= 6.3 * (1 - fade);
      if (u < -23 || u > 31) d -= 25 * s(Math.abs(u - 4), 26, 30);
      depth[i] = d;
      pos[3 * i] = -47 + 0.84 * u + 0.542586 * d;
      pos[3 * i + 1] = y;
      pos[3 * i + 2] = -23 - 0.542586 * u + 0.84 * d;
      const patina = s(rib + 0.47 * noise(2.3 * cross, 0.093 * y) + 0.23 * broad, 0.19, 0.75);
      const streak = s(noise(cross * 1.64, 0.063 * y) + 0.25 * grit + 0.17 * mid, 0.04, 0.88);
      const value =
        (1 - 0.53 * crack) *
        (1 - 0.17 * patina) *
        (1 - 0.17 * rift) *
        (1 + 0.082 * broad + 0.084 * mid + 0.072 * grit + 0.11 * panel - 0.16 * streak);

      color[i * 3] = value * (0.39 + 0.12 * cap + 0.067 * lip * split - 0.044 * shale);
      color[i * 3 + 1] = value * (0.266 + 0.11 * cap + 0.064 * lip * split - 0.038 * shale - 0.029 * patina);
      color[i * 3 + 2] = value * (0.227 + 0.1 * cap + 0.047 * lip * split - 0.019 * shale);
      if (row < ny - 1 && col < nx - 1) {
        const j = (row * (nx - 1) + col) * 6;
        indices[j] = i;
        indices[j + 1] = i + 1;
        indices[j + 2] = i + nx;
        indices[j + 3] = i + 1;
        indices[j + 4] = i + nx + 1;
        indices[j + 5] = i + nx;
      }
    }
  }
  // Reach across adjacent courses to estimate the open hemisphere
  // at each sample. A lip shades the rock immediately below it.
  const light = new Float32Array(n);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const i = y * nx + x;
      let sum = 0;
      for (const step of [-nx - 1, -nx, -nx + 1, -1, 1, nx - 1, nx, nx + 1]) {
        let m = 0;
        for (let r = 2; r <= 128; r *= 2) {
          const j = i + r * step;
          if (j < 0 || j >= n || r > x || x + r >= nx) break;
          m = Math.max(m, ((depth[j] - depth[i]) * samples) / r);
        }
        const a = m * (step === -nx || step === nx || Math.abs(step) === 1 ? 1 : 0.707);
        sum += ((step > 1 ? 1.4 : step < -1 ? 0.6 : 1) * a) / Math.sqrt(1 + a * a);
      }
      light[i] = Math.min(1, Math.max(0.17, 1.27 - 0.16 * sum));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  g.setAttribute("sky", new THREE.BufferAttribute(light, 1));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeVertexNormals();
  return g;
}

// Local study inputs only. The game never requests these files.
export async function cliff(scene: THREE.Scene, terrain: Float32Array) {
  const load = new THREE.TextureLoader();
  const [diff, normal, arm, disp] = await Promise.all(
    ["diff", "nor_gl", "arm", "disp"].map((name) => load.loadAsync("./scan/" + name + ".jpg")),
  );
  // World projections run outside [0,1]. Clamping them smears a
  // single edge column across entire side walls.
  for (const map of [diff, normal, arm]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
  }
  diff.colorSpace = THREE.SRGBColorSpace;
  const canvas = document.createElement("canvas");
  canvas.width = disp.image.width;
  canvas.height = disp.image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(disp.image, 0, 0);
  const geometry = section(terrain, ctx.getImageData(0, 0, canvas.width, canvas.height));
  disp.dispose();
  const mat = new THREE.MeshStandardNodeMaterial();
  const tint = attribute("color", "vec3");
  const sky = attribute("sky", "float");
  const n = normalWorldGeometry;
  const rock = rockSurface(vec2(0));
  const facing = smoothstep(0.62, 0.96, dot(n, vec3(0.542586, 0, 0.84)));
  const facingWeight = facing.mul(0.48);
  const sample = (map: THREE.Texture) => mix(rock.sample(map), texture(map), facingWeight);
  const scan = sample(diff)
    .rgb.mul(vec3(4.3, 10.7, 18))
    .clamp(0.16, 2.4);
  const minerals = sample(arm);
  const albedo = tint.mul(scan).mul(groundLight).mul(storm.mul(-0.45).add(1));
  mat.colorNode = albedo.mul(minerals.r.mul(0.59).add(0.41));
  mat.aoNode = sky.mul(minerals.r);
  mat.emissiveNode = albedo
    .mul(vec3(0.064, 0.063, 0.082))
    .mul(sky)
    .mul(minerals.r);
  const relief = texture(normal).xy.sub(0.5).mul(facing);
  const tilt = rock.slope.mul(1.28).add(vec3(relief.x.mul(-0.84), relief.y.negate(), relief.x.mul(0.543)));
  mat.normalNode = transformNormalToView(normalize(n.add(tilt.sub(n.mul(dot(tilt, n))))));
  mat.roughnessNode = minerals.g.max(0.4);
  const wall = new THREE.Mesh(geometry, mat);
  wall.name = "White Rim study";
  wall.castShadow = wall.receiveShadow = true;
  scene.add(wall);
  rockfall(scene, terrain, geometry);
}

// A debris fan below each gap. Intersect the section and terrain along
// gravity before placing a stone, keeping it in contact with the apron.
function rockfall(scene: THREE.Scene, terrain: Float32Array, g: THREE.BufferGeometry) {
  const random = seededRandom(90137);
  const position = g.attributes.position;
  const pose = new THREE.Object3D(),
    tone = new THREE.Color();
  const material = rockMaterial();
  const stone = Array.from(
    { length: 8 },
    (_, i) => new THREE.InstancedMesh(block(1779 + i, true), material, 960),
  );
  for (const mesh of stone) mesh.count = 0;
  for (const [breakAt, spread, scale] of [
    [-14, 2.3, 1.1],
    [-5, 3, 1.35],
    [1.9, 4.5, 1.63],
    [7.7, 3, 0.8],
    [13.5, 3, 1.43],
    [21, 2, 0.67],
  ]) {
    for (let k = 0; k < 530; k++) {
      const u = breakAt + (random() + random() - 1) * spread * 1.53;
      const d = 4 + random() * 12;
      const x = -47 + 0.84 * u + 0.542586 * d,
        z = -23 - 0.542586 * u + 0.84 * d;
      const a = x + 127.5,
        b = z + 127.5,
        j = Math.floor(a) + Math.floor(b) * 256;
      let y = lerp(
        lerp(terrain[j], terrain[j + 1], a % 1),
        lerp(terrain[j + 256], terrain[j + 257], a % 1),
        b % 1,
      );
      const col = Math.round((u + 26) * samples);
      for (let row = ny - 1; row >= 0; row--) {
        const i = row * nx + col;
        if (position.getY(i) < y) break;
        if ((position.getX(i) + 47) * 0.542586 + (position.getZ(i) + 23) * 0.84 > d) {
          y = position.getY(i);
          break;
        }
      }
      if (y > 17.8 || y < 8.8) continue;
      const r = (scale * (0.64 + random() * 0.68)) / (1 + k * 0.061);
      const m = stone[k % stone.length];
      pose.position.set(x, y - 0.19 * r, z);
      pose.rotation.set(0.1 + random() * 0.51, 0.32 + random() * 0.67, random() * 0.91 - 0.45, "YXZ");
      pose.scale.set(1.19 * r, r * (0.31 + 0.46 * random()), r * (0.58 + 0.42 * random()));
      pose.updateMatrix();
      m.setMatrixAt(m.count, pose.matrix);
      m.setColorAt(
        m.count++,
        tone.setHex(random() > 0.69 ? 0xb48965 : 0x995f47).multiplyScalar(0.46 + random() * 0.62),
      );
    }
  }
  for (const m of stone) {
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
}
