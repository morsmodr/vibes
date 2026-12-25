// Where storm water runs over open ground. Rain falls on the whole land,
// valley and mountains together, and each cell passes it on downhill. The paths
// that gather enough lie as pale sand in the Basin and as damp hollows in an
// Alpine meadow. One grid, so none stops at the border.
// Pure arrays, for a worker.
import { smoothstep } from "three/src/math/MathUtils.js";
import { route } from "./erosion.ts";

/** Higher up the ground shows rock and snow, and no wash is drawn. */
const top = 34;

/** `sinks` take the water: rivers and the rim. Returns one byte a sample: full
 *  along the middle of a wash, half at its banks, nothing two half widths out.
 *  `least` is the ground, in cells, that must drain through a point before it
 *  shows, and `broad` widens them all. */
export function washes(h: Float32Array, n: number, sinks: Uint8Array, noise: (x: number, z: number) => number, half: number, margin: number, least = 130, broad = 1) {
  const size = n * n, land = new Float32Array(size), level = new Float32Array(size), area = new Float32Array(size);
  const order = new Int32Array(size), next = new Int32Array(size);
  // The solver lets its rivers out over a low floor around the map. Grade the
  // ground across it, or every wash would turn and run along the border. The low
  // line of the plain beyond wanders off for the same reason.
  const mid = (n - 1) / 2;
  const across = (x: number, z: number) => {
    const u = x - mid, v = z - mid, d = Math.max(Math.abs(u), Math.abs(v)) - half;
    if (d <= 0) return h[z * n + x];
    const lie = 1.5 * smoothstep(d, 0, 55) * (1 - smoothstep(d, 55, 150)) * (1 + 1.3 * noise(x * 0.017 + 31, z * 0.017));
    if (d >= margin) return h[z * n + x] - lie;
    const side = Math.max(Math.abs(u), Math.abs(v)), t = d / margin;
    const reach = (e: number) => h[Math.round(v * e / side + mid) * n + Math.round(u * e / side + mid)];
    return reach(half) * (1 - t) + reach(half + margin) * t - lie;
  };
  // On an even plain eight ways are too few and the water runs in ruled lines.
  // Swells too low to see turn it aside.
  for (let i = 0; i < size; i++) {
    const x = i % n, z = (i - x) / n;
    if (h[i] > top + 2) { land[i] = h[i]; continue; }
    land[i] = across(x, z) + 0.34 * noise(x * 0.055, z * 0.055) + 0.2 * noise(x * 0.13 + 9, z * 0.13) + 0.1 * noise(x * 0.31, z * 0.31 + 5);
  }
  const count = route(land, n, sinks, level, order, next);
  const near = [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1], nearness = [Math.SQRT1_2, 1, Math.SQRT1_2, 1, 1, Math.SQRT1_2, 1, Math.SQRT1_2];
  // Only toward ground the flood reached sooner, or water would be lost on the flats.
  const rank = new Int32Array(size);
  for (let k = 0; k < count; k++) rank[order[k]] = k;
  for (let k = 0; k < count; k++) {
    const i = order[k], x = i % n;
    if (sinks[i] || !x || x === n - 1 || i < n || i >= size - n) continue;
    let best = 0;
    for (let e = 0; e < 8; e++) {
      const fall = (level[i] - level[i + near[e]]) * nearness[e];
      if (fall > best && rank[i + near[e]] < k) { best = fall; next[i] = i + near[e]; }
    }
  }
  area.fill(1);
  const main = new Int32Array(size).fill(-1);
  for (let k = count - 1; k >= 0; k--) {
    const i = order[k], j = next[i];
    if (j < 0) continue;
    area[j] += area[i];
    if (main[j] < 0 || area[i] > area[main[j]]) main[j] = i;
  }
  // Water rounds its corners.
  const paths: number[] = [];
  for (let k = 0; k < count; k++) if (area[order[k]] > least && next[order[k]] >= 0 && land[order[k]] < top) paths.push(order[k]);
  const px = new Float32Array(size), pz = new Float32Array(size);
  for (let i = 0; i < size; i++) { px[i] = i % n; pz[i] = (i - px[i]) / n; }
  for (let round = 0; round < 10; round++) for (const i of paths) {
    const a = next[i], b = main[i] >= 0 ? main[i] : i;
    px[i] = 0.5 * px[i] + 0.25 * (px[a] + px[b]);
    pz[i] = 0.5 * pz[i] + 0.25 * (pz[a] + pz[b]);
  }
  const drawn = new Uint8Array(size);
  for (const i of paths) {
    const j = next[i], gathered = area[i], x = px[i], z = pz[i];
    // It spreads where the ground lies flat and narrows where it falls, and
    // swells and pinches along its way. An even width looks like a footpath.
    const flat = 1 - smoothstep(land[i] - land[j], 0.03, 0.3);
    const swell = 0.55 + 0.75 * flat + 0.75 * noise(x * 0.045 + 57, z * 0.045) + 0.45 * noise(x * 0.17, z * 0.17 + 23);
    const wide = broad * Math.max(0.35, Math.min(3.6, 0.115 * Math.pow(gathered, 0.31) * swell));
    const strength = 255 * (1 - smoothstep(land[i], top - 4, top)) * (0.35 + 0.65 * smoothstep(gathered, least, 5 * least)), out = 2 * wide;
    const ax = px[i], az = pz[i], dx = px[j] - ax, dz = pz[j] - az, long = dx * dx + dz * dz || 1;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, px[j]) - out)), x1 = Math.min(n - 1, Math.floor(Math.max(ax, px[j]) + out));
    const z0 = Math.max(0, Math.ceil(Math.min(az, pz[j]) - out)), z1 = Math.min(n - 1, Math.floor(Math.max(az, pz[j]) + out));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / long));
      const u = x - ax - t * dx, w = z - az - t * dz, away = Math.sqrt(u * u + w * w) / out, c = z * n + x;
      if (strength * (1 - 0.7 * away) <= drawn[c]) continue;
      // Banks crumble unevenly.
      const v = strength * (1 - away * (1 + 0.75 * noise(x * 0.31 + 71, z * 0.31)));
      if (v > drawn[c]) drawn[c] = Math.min(255, v);
    }
  }
  return drawn;
}
