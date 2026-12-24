import * as math from "three/src/math/MathUtils.js";
import { seededRandom } from "../random.ts";
import { landform, MAX_HEIGHT } from "../terrain.ts";
import type { Valley } from "./approach.ts";

export function rangeNoise(key: number) {
  const lattice = Float32Array.from({ length: 256 * 256 }, seededRandom(key ^ 0x427ac));
  return function noise(x: number, z: number) {
    const a = Math.floor(x), b = Math.floor(z);
    const l = a & 255, r = (a + 1) & 255, t = (b & 255) * 256, d = ((b + 1) & 255) * 256;
    const fx = x - a, fz = z - b;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const top = lattice[t + l] + (lattice[t + r] - lattice[t + l]) * u;
    const bot = lattice[d + l] + (lattice[d + r] - lattice[d + l]) * u;
    return 2 * (top + (bot - top) * v) - 1;
  };
}

/** Precompute landform(key) [min, max] on the 128² calibration grid (16 bytes) to avoid repeating 16,384 octaves in ranges.worker. */
export function computeLandRange(key: number): [number, number] {
  const land = landform(key);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    const v = land(i / 128, j / 128);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

// The country around the map is the same landform, evaluated past its edge.
// What runoff added at the rim is averaged over a widening stretch of the
// rim and fades with distance, so no single cell is ever drawn outwards.
export function surroundings(key: number, basin: boolean, edge: Float32Array, n: number, landRange?: readonly [number, number]) {
  const land = landform(key), half = (n - 1) / 2;
  let min: number, max: number;
  if (landRange) {
    [min, max] = landRange;
  } else {
    min = Infinity; max = -Infinity;
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
      const v = land(i / 128, j / 128);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const base = (x: number, z: number) => {
    const t = Math.max(0, (land((x + half) / n, (z + half) / n) - min) / (max - min));
    return Math.pow(t, 1.4) * MAX_HEIGHT + (basin ? 2 : 0);
  };
  // Walk the rim once clockwise from the back left corner.
  const last = n - 1, length = 4 * last;
  const sums = new Float64Array(3 * length + 1);
  for (let k = 0; k < 3 * length; k++) {
    const side = Math.floor((k % length) / last), t = k % last;
    const x = side === 0 ? t : side === 1 ? last : side === 2 ? last - t : 0;
    const z = side === 0 ? 0 : side === 1 ? t : side === 2 ? last : last - t;
    sums[k + 1] = sums[k] + edge[z * n + x] - base(x - half, z - half);
  }
  const upTo = (k: number) => {
    const i = Math.floor(k);
    return sums[i] + (sums[i + 1] - sums[i]) * (k - i);
  };
  return (x: number, z: number, d: number) => {
    const u = math.clamp(x, -half, half) + half, v = math.clamp(z, -half, half) + half;
    const back = v, front = last - v, left = u, right = last - u, near = Math.min(back, front, left, right);
    const k = near === back ? u : near === right ? last + v : near === front ? 3 * last - u : 4 * last - v;
    const reach = 0.5 + 0.62 * d;
    const middle = length + k + 0.5;
    const rim = (upTo(middle + reach) - upTo(middle - reach)) / (2 * reach);
    return base(x, z) + rim * Math.exp(-d / 46);
  };
}

// Both resolutions sample the same folds, without loading the renderer in the worker.
export function horizon({ key, basin, bearing, balance, warmth }: Omit<Valley, "pitch">, heights: Float32Array, n: number, edge = heights, landRange?: readonly [number, number]) {
  const near = surroundings(key, basin, edge, n, landRange);
  const saddle = bearing * 585;
  const noise = rangeNoise(key);
  // The relief under the headwaters gives each catchment its own skyline.
  // Read once at generation so moving soil never shifts the mountains.
  const height = (x: number) => heights[Math.floor(n * 0.23) * n + Math.floor(n * x)];
  const phase = height(0.24) * 1.73 + height(0.72);
  const shift = Math.sin(phase);
  const left = saddle - 162 + 44 * shift, right = saddle + 176 + 33 * Math.cos(phase);

  // Broken ridgelines rise in successive folds, well behind the playable foothills.
  function distantHeight(x: number, z: number, distance: number) {
    const range = math.smoothstep(distance, 35, 670);
    const fold = 0.5 + 0.5 * noise(x * 0.0051, z * 0.0069);
    // The main divide splits around a low, sunlit pass. Offset the subsidiary
    // peaks along the ridge so they separate as the camera orbits.
    const ridge = (cx: number, cz: number, width: number, height: number) => {
      // Meet the long dip slope and shorter scarp at a sharp crest.
      const along = math.clamp((x - cx) / width, -1.5, 1.5);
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
    const shoulder = math.smoothstep(distance, 115, 250)
      * (1 - math.smoothstep(distance, 300, 495))
      * math.smoothstep(z, -370, -140)
      * math.smoothstep(Math.abs(x - saddle), 32, 180);
    const divide = headwaters + shoulder * (basin ? 81 : 66) * math.smoothstep(fold, 0.24, 0.93);
    const bench = 16 * noise(x * 0.009, z * 0.0068 + 37);
    let u = x + phase * 2 + 56 * fold, w = z + bench;
    let v = 0;
    for (let i = 0, a = 0.5; i < 5; i++, a *= 0.53) {
      const footprint = distance * (1 << i);
      const resolved = 1 - math.smoothstep(footprint, 760, 2250);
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
    const rim = math.smoothstep(distance, 36, 186);
    const folds = (45 + range * 74) * Math.max(0, v - 0.23) * (0.42 + 0.58 * fold)
      + rim * spur * spur * (basin ? 62 : 98) * (0.36 + fold)
        * (1 - math.smoothstep(divide, 0, 86));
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
        const face = t + 0.088 * joints + 0.155 * noise(x * 0.04, z * 0.035);
        const cap = 1 - math.smoothstep(face, 0.42, 0.54);
        return 0.36 * (1 - math.smoothstep(face, 0.46, 1.56))
          + 0.21 * (1 - math.smoothstep(face, 0.72, 0.82))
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
      const terrace = math.smoothstep(distance, 17, 96)
        * (1 - math.smoothstep(divide, 0, 38));
      const shelf = 27 * noise(x * 0.007 - 23, z * 0.004 + drift);
      const fissure = Math.abs(noise(x * 0.042 + drift, z * 0.032));
      const shoulderBlur = math.smoothstep(z, -243, -125) * (1 - terrace);
      const extent = divide * 0.78 + folds + bench + terrace * (14 + shelf)
        + (0.27 - fissure) * (9 - 7 * shoulderBlur) * (1 - math.smoothstep(distance, 300, 445));
      // A narrow band of high-frequency cuts on the side divides can
      // cross both ledge thresholds in one sample. Give those shoulders
      // a broad transition, preserving the headwater towers and pass.
      const blur = 1 + 16 * shoulderBlur + 7 * terrace + 29 * math.smoothstep(distance, 290, 605);
      const steps = (29 - 8 * terrace) * math.smoothstep(extent, 45 - blur, 55 + blur)
        + 37 * math.smoothstep(extent, 87 - blur, 96 + blur);
      const cap = towers * (0.98 + 0.024 * noise(x * 0.108, z * 0.064));
      return 4 + folds * (0.28 + 0.39 * terrace) + Math.max(cap, steps);
    }
    if (!divide) return 4 + folds;
    // Steep ravines descend from a broken crest. Keep the strongest cuts
    // on the main divide where the camera can resolve their silhouettes.
    const spurX = x + 0.27 * z + 41 * fold;
    const ravine = Math.abs(noise(spurX * 0.031, z * 0.011));
    const rib = Math.abs(noise(spurX * 0.083 + ravine * 0.68, z * 0.027));
    const chute = Math.abs(noise(spurX * 0.177 + rib * 0.52, z * 0.056));
    const h = 4 + folds + divide * (0.73 + 1.01 * v - ravine * 0.61 - rib * 0.34 - chute * 0.135);
    // Ease the tallest summits back into the opening frame without a flat cap.
    const excess = Math.max(0, h - 127);
    return h - 0.8 * excess * excess / (excess + 20);
  }
  function ridgeHeight(x: number, z: number, distance: number) {
    // Hand over to the ranges at an uneven distance, never along a ring.
    const drift = noise(x * 0.011 + 5, z * 0.012 - 9) * 34;
    const t = math.smoothstep(distance + drift * math.smoothstep(distance, 0, 60), 34, 236);
    if (t === 1) return distantHeight(x, z, distance);
    const land = near(x, z, distance);
    return t === 0 ? land : math.lerp(land, distantHeight(x, z, distance), t);
  }
  return { noise, ridgeHeight };
}
