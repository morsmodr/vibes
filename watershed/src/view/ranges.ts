import { balance, bearing, warmth } from "./light.ts";
import { seededRandom } from "../random.ts";
import { basin, key } from "./place.ts";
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
  // As a ring widens, keep its perimeter spacing close to its radial
  // step. This avoids long spokes at high zoom and saves distant vertices.
  const rings: { d: number; side: number; start: number }[] = [];
  let count = 0;
  for (let d = 0; ; d += cell + 0.035 * d) {
    const detail = THREE.MathUtils.smoothstep(d, 90, 200) * (1 - THREE.MathUtils.smoothstep(d, 290, 460));
    const side = Math.round(2 * (half + d) * (1 + detail * 0.66) / (cell + 0.035 * d));
    rings.push({ d, side, start: count });
    count += 4 * side;
    if (d >= 1250) break;
  }
  const pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const indices = new Uint32Array(3 * (2 * count - width - 4 * rings.at(-1)!.side));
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

  // Subcell sampling avoids steps where the widening rings no longer
  // coincide with the simulation grid.
  function read(data: Float32Array, stride: number, channel: number, x: number, z: number) {
    const u = Math.min(n - 2, Math.floor(x)), v = Math.min(n - 2, Math.floor(z));
    const a = (v * n + u) * stride + channel, b = a + n * stride;
    const { lerp } = THREE.MathUtils;
    return lerp(lerp(data[a], data[a + stride], x - u), lerp(data[b], data[b + stride], x - u), z - v);
  }
  function* build() {
    let at = 0;
    for (const [k, { d, side, start }] of rings.entries()) {
      if (k % 4 === 0) yield;
      const extent = half + d;
      for (let j = 0; j < 4 * side; j++) {
        const index = start + j;
        const along = extent * (2 * (j % side) / side - 1);
        const x = j < side ? along : j < 2 * side ? extent : j < 3 * side ? -along : -extent;
        const z = j < side ? -extent : j < 2 * side ? along : j < 3 * side ? extent : -along;
        const warp = noise(x * 0.029, z * 0.029);
        const scale = Math.max(0, half - d * (0.73 + 0.34 * warp)) / (half + d);
        const px = THREE.MathUtils.clamp((x * scale + half) / cell, 0, n - 1);
        const pz = THREE.MathUtils.clamp((z * scale + half) / cell, 0, n - 1);
        const blend = THREE.MathUtils.smoothstep(d, 0, 38 + 18 * warp);
        const far = ridgeHeight(x, z, d, phase, left, right);
        const h = blend === 1 ? far : THREE.MathUtils.lerp(read(heights, 1, 0, px, pz), far, blend);
        pos.setXYZ(index, x, h, z);
        color.copy(grass).lerp(rock, THREE.MathUtils.smoothstep(d, 0, 220));
        const high = THREE.MathUtils.smoothstep(h, 48, 92);
        color.lerp(slate, high);
        const snowLine = 88 + 11 * warp + 5 * noise(x * 0.081, z * 0.072);
        color.lerp(ice, THREE.MathUtils.smoothstep(h, snowLine - 10, snowLine + 12));
        if (blend === 1) {
          colors.setXYZ(index, color.r, color.g, color.b);
          continue;
        }
        colors.setXYZ(index,
          THREE.MathUtils.lerp(read(inner, 3, 0, px, pz), color.r, blend),
          THREE.MathUtils.lerp(read(inner, 3, 1, px, pz), color.g, blend),
          THREE.MathUtils.lerp(read(inner, 3, 2, px, pz), color.b, blend));
      }
      if (!k) continue;
      // Walk both perimeters in order. Whichever edge ends first supplies
      // the next triangle. Adjacent rings always share their corner vertices.
      const previous = rings[k - 1];
      const a = 4 * previous.side, b = 4 * side;
      for (let i = 0, j = 0; i < a || j < b;) {
        indices[at++] = start + j % b;
        indices[at++] = previous.start + i % a;
        if ((j + 1) * a <= (i + 1) * b) indices[at++] = start + ++j % b;
        else indices[at++] = previous.start + ++i % a;
      }
    }
    // Filter the sampled surface once at generation. Growing ring
    // spacing makes this a wider filter farther from the playable rim.
    // Weigh neighbours by horizontal distance so the long diagonals
    // across rings don't pull a bluff out into a point.
    yield;
    const sums = new Float32Array(count), weights = new Float32Array(count);
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const i = indices[t + e], j = indices[t + (e + 1) % 3];
        const dx = pos.getX(i) - pos.getX(j), dz = pos.getZ(i) - pos.getZ(j);
        const w = 1 / (dx * dx + dz * dz);
        sums[i] += w * (pos.getY(j) - pos.getY(i));
        weights[i] += w;
      }
    }
    for (const { d, side, start } of rings) {
      const amount = THREE.MathUtils.smoothstep(d, 1, 42)
        * (0.53 + 0.23 * THREE.MathUtils.smoothstep(d, 300, 570));
      for (let i = start; i < start + 4 * side; i++) {
        pos.setY(i, pos.getY(i) + amount * sums[i] / weights[i]);
      }
    }
    pos.needsUpdate = colors.needsUpdate = true;
    yield;
    geometry.computeVertexNormals();
    patch();
  }
  geometry.setAttribute("position", pos);
  geometry.setAttribute("color", colors);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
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
  // Carry the same wet soil a short distance past the simulated edge.
  // The clamped sampler repeats the final row under the outlet.
  const p = positionWorld.xz;
  const beyond = p.x.abs().max(p.y.abs()).sub(half);
  const damp = texture(soil, p.div(n * cell).add(0.5)).rg.mul(smoothstep(0, 9, beyond).oneMinus());
  const mesh = new THREE.Mesh(geometry, ground(damp.r, damp.g, beyond));
  return { mesh, patch, build };
}

// Independent, seeded variations of relief across the distant folds.
const lattice = Float32Array.from({ length: 256 * 256 }, seededRandom(key ^ 0x427ac));
function noise(x: number, z: number) {
  const a = Math.floor(x), b = Math.floor(z);
  const l = a & 255, r = (a + 1) & 255, t = (b & 255) * 256, d = ((b + 1) & 255) * 256;
  const { smoothstep, lerp } = THREE.MathUtils;
  const u = smoothstep(x - a, 0, 1), v = smoothstep(z - b, 0, 1);
  return 2 * lerp(lerp(lattice[t + l], lattice[t + r], u), lerp(lattice[d + l], lattice[d + r], u), v) - 1;
}

// Broken ridgelines rise in successive folds, well behind the playable foothills.
function ridgeHeight(x: number, z: number, distance: number, phase: number, left: number, right: number) {
  const shift = Math.sin(phase);
  const range = THREE.MathUtils.smoothstep(distance, 35, 670);
  const fold = 0.5 + 0.5 * noise(x * 0.0051, z * 0.0069);
  // The main divide splits around a low, sunlit pass. Offset the subsidiary
  // peaks along the ridge so they separate as the camera orbits.
  const ridge = (cx: number, cz: number, width: number, height: number) => {
    // Long dip slope, shorter scarp. Ease the crest and let the toe
    // flatten where it runs out into the pass.
    const along = THREE.MathUtils.clamp((x - cx) / width, -1.5, 1.5);
    const across = (z - cz + 0.29 * (x - cx)) / 157;
    const r = Math.sqrt(0.003 + along * along * (0.94 + 0.26 * Math.sign(cx) * along)
      + across * across * 1.08);
    const t = Math.max(0, 1 - r);
    return height * t * (1.26 - 0.20 * t);
  };
  const divide = z < -190 ? Math.max(
    ridge(left, -426, 153 + 28 * shift, 92 + 42 * balance),
    ridge(left - 83, -440, 141, 65 + 26 * Math.cos(phase)),
    ridge(right, -388, 141 - 23 * shift, 87 - 32 * balance),
    ridge(right + 91, -442, 141, 63 - 20 * shift),
  ) : 0;
  const bench = 16 * noise(x * 0.009, z * 0.0068 + 37);
  let u = x + phase * 2 + 56 * fold, w = z + bench;
  let v = 0;
  for (let i = 0, a = 0.5; i < 5; i++, a *= 0.53) {
    const footprint = distance * (1 << i);
    const resolved = 1 - THREE.MathUtils.smoothstep(footprint, 760, 2250);
    if (!resolved) {
      v += a * 0.61;
      continue;
    }
    v += a * (0.61 + resolved * (0.39 - Math.abs(noise(u * 0.0102, w * 0.0117))));
    const next = u * 1.63 - w * 1.17;
    w = w * 1.63 + u * 1.17;
    u = next;
  }
  // Subsidiary ridges run across the lower watershed. Skew the
  // watershed divide so a reverse orbit sees a broken line of spurs.
  const drift = noise(x * 0.0047 + phase, z * 0.0045) * 0.56;
  const cut = noise(x * 0.0082 + drift, z * 0.0054 + drift);
  // Round off cuts narrower than the outer mesh can resolve.
  const spur = Math.max(0, 0.55 - Math.sqrt(cut * cut + 0.006 + 0.04 * range));
  const rim = THREE.MathUtils.smoothstep(distance, 36, 186);
  const folds = (45 + range * 74) * Math.max(0, v - 0.23) * (0.42 + 0.58 * fold)
    + rim * spur * spur * (basin ? 62 : 98) * (0.36 + fold)
      * (1 - THREE.MathUtils.smoothstep(divide, 0, 86));
  if (basin) {
    // Eroded caprock leaves a group of isolated pillars off one shoulder.
    const flank = balance > 0 ? right : left;
    const pillar = (cx: number, cz: number, r: number) => {
      const t = Math.sqrt((x - cx) ** 2 + (z - cz) ** 2) / r;
      // Even the widest foothill and its weathered edge end before 2r.
      if (t >= 2) return 0;
      // Weathered buttresses beneath a narrower band of resistant rock.
      const flutes = 0.086 * noise(x * 0.114, z * 0.036) + 0.155 * noise(x * 0.044, z * 0.018);
      const face = t + flutes + 0.39 * (v - 0.6);
      return 0.43 * (1 - THREE.MathUtils.smoothstep(face, 0.37, 1.42))
        + 0.36 * (1 - THREE.MathUtils.smoothstep(face, 0.53, 0.86))
        + 0.21 * (1 - THREE.MathUtils.smoothstep(face, 0.31, 0.55));
    };
    const towers = z < -205 ? Math.max((81 + warmth * 31) * pillar(flank, -339, 67),
      (102 - warmth * 39) * pillar(flank * 0.62, -294, 41), 88 * pillar(flank * 1.42, -352, 43)) : 0;
    // Widen the transition across distant, coarser rings to suppress needles.
    // Let long banks of resistant sandstone reappear outside the
    // headwaters. Interrupt the ledges at washes instead of making
    // the central plateau repeat in every direction.
    const terrace = THREE.MathUtils.smoothstep(distance, 17, 96)
      * (1 - THREE.MathUtils.smoothstep(divide, 0, 38));
    const shelf = 27 * noise(x * 0.007 - 23, z * 0.004 + drift);
    const extent = divide * 0.78 + folds + bench + terrace * (14 + shelf);
    const blur = 3 + 38 * THREE.MathUtils.smoothstep(distance, 157, 605);
    return 4 + folds * (0.45 + 0.22 * terrace) + Math.max(towers * (0.98 + 0.055 * noise(x * 0.058, z * 0.014)), (29 - 8 * terrace) * THREE.MathUtils.smoothstep(extent, 44 - blur, 56 + blur)
      + 37 * THREE.MathUtils.smoothstep(extent, 87 - blur, 96 + blur));
  }
  if (!divide) return 4 + folds;
  // Steep ravines descend from a broken crest. Keep the strongest cuts
  // on the main divide where the camera can resolve their silhouettes.
  const ravine = Math.abs(noise(x * 0.032 + fold * 1.8, (z + 0.42 * x) * 0.011));
  // Ease the tallest summits back into the opening frame without a flat cap.
  const h = 4 + folds + divide * (0.55 + 0.96 * v - ravine * 0.31);
  const excess = Math.max(0, h - 127);
  return h - 0.64 * excess * excess / (excess + 23);
}
