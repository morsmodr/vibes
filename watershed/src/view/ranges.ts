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
  const step = (d: number) => cell + 0.052 * d;
  for (let d = 0; ; d += step(d)) {
    const side = Math.round(2 * (half + d) / step(d));
    rings.push({ d, side, start: count });
    count += 4 * side;
    if (d >= 1250) break;
  }
  // Keep a fixed ceiling on extra detail. Each interior edge split adds
  // one vertex and two faces. Never discard the seam on larger grids.
  const capacity = Math.max(count, 49000);
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
  const IndexArray = capacity <= 65535 ? Uint16Array : Uint32Array;
  const indices = new IndexArray(3 * (2 * capacity - width - 4 * rings.at(-1)!.side));
  const geometry = new THREE.BufferGeometry();
  const color = new THREE.Color();
  const grass = new THREE.Color(basin ? "#b6703e" : "#738d61"), rock = new THREE.Color(basin ? "#a95f45" : "#586e6c");

  // The relief under the headwaters gives each catchment its own skyline.
  // Read once at generation so moving soil never shifts the mountains.
  const height = (x: number) => heights[Math.floor(n * 0.23) * n + Math.floor(n * x)];
  const phase = height(0.24) * 1.73 + height(0.72);
  const shift = Math.sin(phase);
  const left = saddle - 162 + 44 * shift, right = saddle + 176 + 33 * Math.cos(phase);
  const ice = new THREE.Color(basin ? "#fdba64" : "#fff8ed"), slate = new THREE.Color(basin ? "#b96332" : "#465d67");

  // Subcell sampling avoids steps where the widening rings no longer
  // coincide with the simulation grid.
  function read(data: Float32Array, stride: number, channel: number, x: number, z: number) {
    const u = Math.min(n - 2, Math.floor(x)), v = Math.min(n - 2, Math.floor(z));
    const a = (v * n + u) * stride + channel, b = a + n * stride;
    const { lerp } = THREE.MathUtils;
    return lerp(lerp(data[a], data[a + stride], x - u), lerp(data[b], data[b + stride], x - u), z - v);
  }
  function sample(index: number, x: number, z: number, d: number) {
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
      return;
    }
    colors.setXYZ(index,
      THREE.MathUtils.lerp(read(inner, 3, 0, px, pz), color.r, blend),
      THREE.MathUtils.lerp(read(inner, 3, 1, px, pz), color.g, blend),
      THREE.MathUtils.lerp(read(inner, 3, 2, px, pz), color.b, blend));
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
        sample(index, x, z, d);
      }
      if (!k) continue;
      // Advance the nearer edge midpoint to avoid long diagonals.
      // Adjacent rings always share their corner vertices.
      const previous = rings[k - 1];
      const a = 4 * previous.side, b = 4 * side;
      for (let i = 0, j = 0; i < a || j < b;) {
        indices[at++] = start + j % b;
        indices[at++] = previous.start + i % a;
        if ((j + 0.5) * a <= (i + 0.5) * b) indices[at++] = start + ++j % b;
        else indices[at++] = previous.start + ++i % a;
      }
    }
    yield;
    at = yield* refine(at);
    geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, at), 1));
    yield;
    smooth(at);
    yield;
    geometry.computeVertexNormals();
    patch();
  }

  function* refine(at: number) {
    // Spend the remaining vertices on tall relief and steep edges. Adjacent
    // triangles share a midpoint, even when the budget runs out mid-pass.
    const midpoints = new Map<number, number>();
    function split(a: number, b: number) {
      const x = (pos.getX(a) + pos.getX(b)) * 0.5;
      const z = (pos.getZ(a) + pos.getZ(b)) * 0.5;
      const d = Math.max(Math.abs(x), Math.abs(z)) - half;
      if (d < 45 || d > 495) return -1;
      const h = Math.max(pos.getY(a), pos.getY(b));
      const dy = pos.getY(a) - pos.getY(b);
      const dx = pos.getX(a) - pos.getX(b), dz = pos.getZ(a) - pos.getZ(b);
      // Allow longer edges away from the valley and its main skyline.
      // Steep drops still merit extra samples even at lower elevations.
      const flank = THREE.MathUtils.smoothstep(z, -375, -130);
      const span = 2.4 + d * 0.013 + (basin ? 1.5 : 3.8) * flank;
      const importance = THREE.MathUtils.smoothstep(h, 47, 93);
      if ((dx * dx + dz * dz) * importance + dy * dy * 0.32 < span * span) return -1;
      const id = Math.min(a, b) * capacity + Math.max(a, b);
      const existing = midpoints.get(id);
      if (existing !== undefined) return existing;
      if (count >= capacity) return -1;
      midpoints.set(id, count);
      sample(count, x, z, d);
      return count++;
    }

    function triangle(i: number, j: number, k: number) {
      indices[at++] = i; indices[at++] = j; indices[at++] = k;
    }
    function divide(t: number, i: number, j: number, k: number, ij: number, jk: number) {
      indices[t] = i; indices[t + 1] = ij; indices[t + 2] = k;
      if (jk < 0) triangle(ij, j, k);
      else {
        triangle(ij, j, jk);
        triangle(ij, jk, k);
      }
    }

    for (let pass = 0; pass < 3 && count < capacity; pass++) {
      midpoints.clear();
      const end = at;
      for (let t = 0; t < end; t += 3) {
        // Give the startup scheduler a checkpoint every 8,192 triangles.
        if (t % (8192 * 3) === 0) yield;
        const a = indices[t], b = indices[t + 1], c = indices[t + 2];
        const ab = split(a, b), bc = split(b, c), ca = split(c, a);
        if (ab < 0 && bc < 0 && ca < 0) continue;
        // Cut off each corner with two split edges. For one or two
        // splits, rotate the triangle to start at the first divided edge.
        if (ab >= 0 && bc >= 0 && ca >= 0) {
          indices[t] = ab; indices[t + 1] = bc; indices[t + 2] = ca;
          triangle(a, ab, ca);
          triangle(b, bc, ab);
          triangle(c, ca, bc);
        } else if (ab >= 0 && ca < 0) divide(t, a, b, c, ab, bc);
        else if (bc >= 0 && ab < 0) divide(t, b, c, a, bc, ca);
        else divide(t, c, a, b, ca, ab);
      }
    }
    return at;
  }

  function smooth(at: number) {
    // Filter the sampled surface once at generation. Growing ring
    // spacing makes this a wider filter farther from the playable rim.
    // Weigh neighbours by horizontal distance so the long diagonals
    // across rings don't pull a bluff out into a point.
    const sums = new Float32Array(count), weights = new Float32Array(count);
    for (let t = 0; t < at; t += 3) {
      for (let e = 0; e < 3; e++) {
        const i = indices[t + e], j = indices[t + (e + 1) % 3];
        const dx = pos.getX(i) - pos.getX(j), dz = pos.getZ(i) - pos.getZ(j);
        const w = 1 / (dx * dx + dz * dz);
        sums[i] += w * (pos.getY(j) - pos.getY(i));
        weights[i] += w;
      }
    }
    for (let i = width; i < count; i++) {
      const d = Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))) - half;
      const amount = THREE.MathUtils.smoothstep(d, 1, 42)
        * (0.19 + 0.55 * THREE.MathUtils.smoothstep(d, 265, 540));
      pos.setY(i, pos.getY(i) + amount * sums[i] / weights[i]);
    }
  }
  geometry.setAttribute("position", pos);
  geometry.setAttribute("color", colors);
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
const saddle = bearing * 585;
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
    // Meet the long dip slope and shorter scarp at a sharp crest.
    const along = THREE.MathUtils.clamp((x - cx) / width, -1.5, 1.5);
    const across = (z - cz + 0.29 * (x - cx)) / 157;
    const r = Math.sqrt(along * along * (0.94 + 0.26 * Math.sign(cx) * along)
      + across * across * 1.08);
    const t = Math.max(0, 1 - r);
    return height * t * (1.14 - 0.06 * t);
  };
  const headwaters = z < -190 ? Math.max(
    ridge(left, -426, 153 + 28 * shift, 92 + 42 * balance),
    ridge(left - 83, -440, 141, 65 + 26 * Math.cos(phase)),
    ridge(right, -388, 141 - 23 * shift, 87 - 32 * balance),
    ridge(right + 91, -442, 141, 63 - 20 * shift),
  ) : 0;
  // Follow a lower, broken escarpment around the flanks. Leave a
  // saddle downstream, where the river can run out of the valley.
  const shoulder = THREE.MathUtils.smoothstep(distance, 115, 250)
    * (1 - THREE.MathUtils.smoothstep(distance, 300, 495))
    * THREE.MathUtils.smoothstep(z, -370, -140)
    * THREE.MathUtils.smoothstep(Math.abs(x - saddle), 32, 180);
  const divide = headwaters + shoulder * (basin ? 81 : 66) * THREE.MathUtils.smoothstep(fold, 0.24, 0.93);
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
      // Intersect joint planes for a chipped cap and a second, wider
      // step of hard rock above the talus.
      const u = (x - cx) / r, w = (z - cz) / r;
      const t = Math.max(Math.abs(u + 0.21 * w), Math.abs(w - 0.17 * u),
        (Math.abs(u) + Math.abs(w)) * 0.72);
      if (t >= 2) return 0;
      const joints = noise(x * 0.09, z * 0.082);
      const face = t + 0.066 * joints + 0.155 * noise(x * 0.04, z * 0.035);
      const cap = 1 - THREE.MathUtils.smoothstep(face, 0.42, 0.54);
      return 0.36 * (1 - THREE.MathUtils.smoothstep(face, 0.46, 1.56))
        + 0.21 * (1 - THREE.MathUtils.smoothstep(face, 0.72, 0.82))
        + 0.43 * cap;
    };
    const towers = z < -205 ? Math.max(
      (81 + warmth * 31) * pillar(flank, -339, 67),
      (102 - warmth * 39) * pillar(flank * 0.55, -292, 35),
      (77 + 12 * shift) * pillar(flank * 1.48, -352, 39),
    ) : 0;
    // Widen the transition across distant, coarser rings to suppress needles.
    // Let long banks of resistant sandstone reappear outside the
    // headwaters. Interrupt the ledges at washes instead of making
    // the central plateau repeat in every direction.
    const terrace = THREE.MathUtils.smoothstep(distance, 17, 96)
      * (1 - THREE.MathUtils.smoothstep(divide, 0, 38));
    const shelf = 27 * noise(x * 0.007 - 23, z * 0.004 + drift);
    const fissure = Math.abs(noise(x * 0.042 + drift, z * 0.032));
    const extent = divide * 0.78 + folds + bench + terrace * (14 + shelf)
      + (0.27 - fissure) * 9 * (1 - THREE.MathUtils.smoothstep(distance, 300, 445));
    const blur = 3 + 9 * terrace + 29 * THREE.MathUtils.smoothstep(distance, 290, 605);
    const steps = (29 - 8 * terrace) * THREE.MathUtils.smoothstep(extent, 45 - blur, 55 + blur)
      + 37 * THREE.MathUtils.smoothstep(extent, 87 - blur, 96 + blur);
    const cap = towers * (0.98 + 0.024 * noise(x * 0.108, z * 0.064));
    return 4 + folds * (0.28 + 0.39 * terrace) + Math.max(cap, steps);
  }
  if (!divide) return 4 + folds;
  // Steep ravines descend from a broken crest. Keep the strongest cuts
  // on the main divide where the camera can resolve their silhouettes.
  const spurX = x + 0.27 * z + 41 * fold;
  const ravine = Math.abs(noise(spurX * 0.031, z * 0.011));
  const rib = Math.abs(noise(spurX * 0.083 + ravine * 0.68, z * 0.027));
  const h = 4 + folds + divide * (0.62 + 1.03 * v - ravine * 0.46 - rib * 0.26);
  // Ease the tallest summits back into the opening frame without a flat cap.
  const excess = Math.max(0, h - 127);
  return h - 0.8 * excess * excess / (excess + 20);
}
