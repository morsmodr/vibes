import { basin } from "./place.ts";
import { float } from "three/tsl";
import { ground } from "./ground.ts";
import * as THREE from "three/webgpu";

// Square rings share the exact vertex spacing of the outermost playable row.
// Each successive ring takes a longer step. Only the inner seam needs updates.
export function createRanges(n: number, cell: number, heights: Float32Array, inner: Float32Array, normals: THREE.BufferAttribute) {
  const half = (n - 1) * cell / 2;
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let i = 0; i < n - 1; i++) edge.push(i * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let i = n - 1; i > 0; i--) edge.push(i * n);
  const width = edge.length;
  const rings = [0];
  while (rings.at(-1)! < 1250) rings.push(rings.at(-1)! * 1.055 + cell);
  const count = rings.length * width;
  const pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const indices = new Uint32Array((count - width) * 6);
  const geometry = new THREE.BufferGeometry();
  const color = new THREE.Color();
  const grass = new THREE.Color(basin ? "#b6703e" : "#738d61"), rock = new THREE.Color(basin ? "#a95f45" : "#586e6c");

  // The relief under the headwaters gives each catchment its own skyline.
  // Read once at generation so moving soil never shifts the mountains.
  const height = (x: number) => heights[Math.floor(n * 0.23) * n + Math.floor(n * x)];
  const phase = height(0.24) * 1.73 + height(0.72);
  const shift = Math.sin(phase);
  const left = -178 + 48 * shift, right = 235 + 66 * Math.cos(phase);
  const ice = new THREE.Color(basin ? "#fdba64" : "#fff8ed"), slate = new THREE.Color(basin ? "#b96332" : "#465d67");

  function build() {
    for (let k = 0; k < rings.length; k++) {
      const d = rings[k];
      for (let j = 0; j < width; j++) {
        const src = edge[j], index = k * width + j;
        const x = ((src % n) * cell - half) * (1 + d / half);
        const z = (Math.floor(src / n) * cell - half) * (1 + d / half);
        const offset = Math.min(half, d * 0.8);
        const px = Math.round((x * (half - offset) / (half + d) + half) / cell);
        const pz = Math.round((z * (half - offset) / (half + d) + half) / cell);
        const mirror = pz * n + px;
        const blend = THREE.MathUtils.smoothstep(d, 0, 52);
        const h = THREE.MathUtils.lerp(heights[mirror], ridgeHeight(x, z, d, phase, left, right), blend);
        pos.setXYZ(index, x, h, z);
        color.copy(grass).lerp(rock, THREE.MathUtils.smoothstep(d, 0, 220));
        const high = THREE.MathUtils.smoothstep(h, 48, 92);
        color.lerp(slate, high);
        const snowLine = 88 + 9 * Math.sin(x * 0.08 + z * 0.13) + 5 * Math.sin(x * 0.34);
        color.lerp(ice, THREE.MathUtils.smoothstep(h, snowLine - 10, snowLine + 12));
        colors.setXYZ(index,
          THREE.MathUtils.lerp(inner[mirror * 3], color.r, blend),
          THREE.MathUtils.lerp(inner[mirror * 3 + 1], color.g, blend),
          THREE.MathUtils.lerp(inner[mirror * 3 + 2], color.b, blend));
        if (k) {
          const next = k * width + (j + 1) % width;
          const at = 6 * (index - width);
          indices[at] = index;
          indices[at + 1] = index - width;
          indices[at + 2] = next;
          indices[at + 3] = next;
          indices[at + 4] = index - width;
          indices[at + 5] = next - width;
        }
      }
    }
    pos.needsUpdate = colors.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  geometry.setAttribute("position", pos);
  geometry.setAttribute("color", colors);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  build();
  // Only the shared row follows editing. Copy its normals too so grazing
  // light cannot trace a square, and leave the rest of the range untouched.
  function patch() {
    const outer = geometry.attributes.normal as THREE.BufferAttribute;
    for (let j = 0; j < width; j++) {
      const i = edge[j];
      pos.setY(j, heights[i]);
      colors.setXYZ(j, inner[3 * i], inner[3 * i + 1], inner[3 * i + 2]);
      outer.copyAt(j, normals, i);
    }
    for (const attr of [pos, colors, outer]) {
      attr.addUpdateRange(0, width * 3);
      attr.needsUpdate = true;
    }
  }
  patch();
  const mesh = new THREE.Mesh(geometry, ground(float(0), float(0)));
  return { mesh, patch };
}

// Broken ridgelines rise in successive folds, well behind the playable foothills.
function ridgeHeight(x: number, z: number, distance: number, phase: number, left: number, right: number) {
  const range = THREE.MathUtils.smoothstep(distance, 35, 670);
  const fold = 0.5 + 0.5 * Math.sin(0.025 * Math.hypot(x, z) + 1.6 * Math.sin(x * 0.014 - z * 0.009));
  // The main divide splits around a low, sunlit pass. Offset the subsidiary
  // peaks along the ridge so they separate as the camera orbits.
  const ridge = (cx: number, cz: number, width: number, height: number) =>
    Math.max(0, 1 - Math.hypot((x - cx) / width, (z - cz + 0.18 * (x - cx)) / 157)) * height;
  const divide = z < -190 ? Math.max(
    ridge(left, -426, 176, 112 + 16 * Math.sin(phase)),
    ridge(left - 76, -440, 148, 86 + 18 * Math.cos(phase)),
    ridge(right, -388, 155, 104 - 15 * Math.sin(phase)),
    ridge(right + 91, -442, 141, 83),
  ) : 0;
  const bench = 13 * Math.sin(x * 0.017 + phase + z * 0.008);
  x += phase * 2;
  let v = 0;
  for (let i = 0, a = 0.5; i < 5; i++, a *= 0.53) {
    v += a * (1 - Math.abs(Math.sin(x * 0.012 + Math.cos(z * 0.015)) * Math.cos(z * 0.015 - x * 0.006)));
    const u = x * 1.63 - z * 1.17;
    z = z * 1.63 + x * 1.17;
    x = u;
  }
  const folds = (40 + range * 76) * Math.max(0, v - 0.21) * (0.38 + 0.62 * fold);
  if (basin) {
    const extent = divide + folds + bench;
    return 4 + folds * 0.54 + 32 * THREE.MathUtils.smoothstep(extent, 51, 64)
      + 37 * THREE.MathUtils.smoothstep(extent, 87, 96);
  }
  return 4 + folds + divide * (0.54 + 0.86 * v);
}
