import { balance, bearing, warmth } from "./light.ts";
import { basin } from "./place.ts";
import { positionWorld, smoothstep, texture } from "three/tsl";
import { ground } from "./ground.ts";
import * as THREE from "three/webgpu";

// Square rings share the exact vertex spacing of the outermost playable row.
// Each successive ring takes a longer step. Only the inner seam needs updates.
export function createRanges(n: number, cell: number, heights: Float32Array, inner: Float32Array, normals: THREE.BufferAttribute, soil: THREE.DataTexture) {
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
  const pass = bearing * 585;
  const left = pass - 162 + 44 * shift, right = pass + 176 + 33 * Math.cos(phase);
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
  // Carry the same wet soil a short distance past the simulated edge.
  // The clamped sampler repeats the final row under the outlet.
  const p = positionWorld.xz;
  const beyond = p.x.abs().max(p.y.abs()).sub(half);
  const damp = texture(soil, p.div(n * cell).add(0.5)).rg.mul(smoothstep(0, 9, beyond).oneMinus());
  const mesh = new THREE.Mesh(geometry, ground(damp.r, damp.g));
  return { mesh, patch };
}

// Broken ridgelines rise in successive folds, well behind the playable foothills.
function ridgeHeight(x: number, z: number, distance: number, phase: number, left: number, right: number) {
  const shift = Math.sin(phase);
  const range = THREE.MathUtils.smoothstep(distance, 35, 670);
  const fold = 0.5 + 0.5 * Math.sin(0.025 * Math.hypot(x, z) + 1.6 * Math.sin(x * 0.014 - z * 0.009));
  // The main divide splits around a low, sunlit pass. Offset the subsidiary
  // peaks along the ridge so they separate as the camera orbits.
  const ridge = (cx: number, cz: number, width: number, height: number) =>
    Math.max(0, 1 - Math.hypot((x - cx) / width, (z - cz + 0.18 * (x - cx)) / 157)) * height;
  const divide = z < -190 ? Math.max(
    ridge(left, -426, 153 + 28 * shift, 92 + 42 * balance),
    ridge(left - 83, -440, 141, 65 + 26 * Math.cos(phase)),
    ridge(right, -388, 141 - 23 * shift, 87 - 32 * balance),
    ridge(right + 91, -442, 141, 63 - 20 * shift),
  ) : 0;
  const bench = 13 * Math.sin(x * 0.017 + phase + z * 0.008);
  let u = x + phase * 2, w = z;
  let v = 0;
  for (let i = 0, a = 0.5; i < 5; i++, a *= 0.53) {
    v += a * (1 - Math.abs(Math.sin(u * 0.012 + Math.cos(w * 0.015)) * Math.cos(w * 0.015 - u * 0.006)));
    const next = u * 1.63 - w * 1.17;
    w = w * 1.63 + u * 1.17;
    u = next;
  }
  const folds = (40 + range * 76) * Math.max(0, v - 0.21) * (0.38 + 0.62 * fold);
  if (basin) {
    // Eroded caprock leaves a group of isolated pillars off one shoulder.
    const flank = balance > 0 ? right : left;
    const pillar = (cx: number, cz: number, r: number) => {
      const t = Math.hypot(x - cx, z - cz) / r;
      // Weathered buttresses beneath a narrower band of resistant rock.
      const flutes = 0.057 * Math.sin(x * 0.32) + 0.11 * Math.sin(x * 0.13 + phase);
      const face = t + flutes + 0.34 * (v - 0.6);
      return 0.43 * (1 - THREE.MathUtils.smoothstep(face, 0.37, 1.42))
        + 0.36 * (1 - THREE.MathUtils.smoothstep(face, 0.53, 0.86))
        + 0.21 * (1 - THREE.MathUtils.smoothstep(face, 0.31, 0.55));
    };
    const towers = z < -205 ? Math.max((81 + warmth * 31) * pillar(flank, -339, 67),
      (102 - warmth * 39) * pillar(flank * 0.62, -294, 41), 88 * pillar(flank * 1.42, -352, 43)) : 0;
    // Widen the transition across distant, coarser rings to suppress needles.
    const extent = divide * 0.78 + folds + bench;
    const blur = 44 * THREE.MathUtils.smoothstep(distance, 260, 660);
    return 4 + folds * 0.45 + Math.max(towers, 32 * THREE.MathUtils.smoothstep(extent, 51 - blur, 64 + blur)
      + 37 * THREE.MathUtils.smoothstep(extent, 87 - blur, 96 + blur));
  }
  return 4 + folds + divide * (0.64 + 0.69 * v);
}
