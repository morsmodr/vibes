import { nearestWater } from "../nearestWater.ts";
import type { Surface, Valley } from "./approach.ts";
import { seededRandom } from "../random.ts";
import { forest, forestLimit, lay, thinned, type Fir } from "./forest.ts";

type Place = (index: number, x: number, y: number, z: number,
  width: number, height: number, length: number, rx: number, ry: number, rz: number, tint: number) => void;

export const treeLimit = (basin: boolean) => basin ? 415 : 1340;
export const borderLimit = 240;

// Reproduce the same stands at both levels of detail. Return the generator
// at the first shrub so later batches keep the original random sequence.
export function* woodlandAsync(key: number, basin: boolean, n: number, cell: number, heights: Float32Array,
    depth: Float32Array, distance: Float32Array, surface: Float32Array, place: Place) {
  const random = seededRandom(key ^ 0x523ec8);
  const half = (n - 1) / 2, limit = treeLimit(basin);
  let count = 0;
  const occupied = new Uint8Array(n * n);

  // Start stands on the wet side of the divide, then let them thin out at
  // the treeline, on scree, and away from the water table in the dry basin.
  function stand(random: () => number, x: number, y: number, limit: number) {
    const center = y * n + x;
    if (!Number.isFinite(distance[center]) || heights[center] > (basin ? 29 : 28)) return;
    const vigor = random();
    for (let k = 0; k < 27 && count < limit; k++) {
      const span = Math.sqrt(k) * (0.58 + 0.82 * vigor);
      const u = x + Math.round((2 * random() - 1) * span);
      const v = y + Math.round((2 * random() - 1) * span);
      if (u < 1 || v < 1 || u > n - 2 || v > n - 2) continue;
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
      const width = size * (0.62 + 0.57 * random());
      place(i, (u - half + jitterX) * cell, h - 0.5 * (jitterX * dx + jitterZ * dz),
        (v - half + jitterZ) * cell, width, size, width * (0.75 + vigor * 0.41),
        random() * 0.12, random() * Math.PI * 2, random() * 0.12 - 0.06, 0.08 + random() * vigor * 0.76);
      count++;
      occupied[i] = 1;
    }
  }
  for (let j = 0; j < 800 && count < limit; j++) {
    if (j && j % 100 === 0) yield;
    stand(random, 9 + Math.floor(random() * (n - 18)), 9 + Math.floor(random() * (n - 18)), limit);
  }
  yield;
  // Those stands keep clear of the border. Fill the ring they leave, as
  // densely, from a sequence of its own, so the rest stay where they were.
  const border = seededRandom(key ^ 0x1d72f5);
  const most = count + borderLimit;
  for (let j = 0; j < 800 && count < most; j++) {
    const x = 1 + Math.floor(border() * (n - 2)), y = 1 + Math.floor(border() * (n - 2));
    if (Math.min(x, y, n - 1 - x, n - 1 - y) < 9) stand(border, x, y, most);
  }
  if (!basin) {
    const firs: Fir[] = [];
    for (const fir of forest(key, half * cell - 1, (x, z) => {
      const u = x / cell + half, v = z / cell + half, i = Math.round(v) * n + Math.round(u);
      if (occupied[i] || depth[i] > 0.018 || distance[i] < 1.8) return;
      const a = Math.round(u), b = Math.round(v), step = Math.round(lay / cell);
      const west = Math.max(0, a - step), east = Math.min(n - 1, a + step), north = Math.max(0, b - step), south = Math.min(n - 1, b + step);
      return { height: heights[i], dx: (heights[b * n + east] - heights[b * n + west]) / ((east - west) * cell),
        dz: (heights[south * n + a] - heights[north * n + a]) / ((south - north) * cell) };
    })) {
      if (fir) firs.push(fir);
      else yield;
    }
    let placed = 0;
    for (const { x, z, tall, wide, turn, tint } of thinned(firs, forestLimit)) {
      if (placed && placed % 128 === 0) yield;
      placed++;
      const u = x / cell + half, v = z / cell + half, i = Math.round(v) * n + Math.round(u);
      const dx = (heights[i + 1] - heights[i - 1]) / 2, dz = (heights[i + n] - heights[i - n]) / 2;
      const y = heights[i] + (u - Math.round(u)) * dx + (v - Math.round(v)) * dz;
      place(i, x, y - 0.03 * tall, z, wide, tall, wide, 0, turn, 0, tint);
    }
  }
  return random;
}

export function woodland(key: number, basin: boolean, n: number, cell: number, heights: Float32Array,
    depth: Float32Array, distance: Float32Array, surface: Float32Array, place: Place) {
  const gen = woodlandAsync(key, basin, n, cell, heights, depth, distance, surface, place);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

// The opening needs silhouettes at hillside scale, before the branch
// textures and architectural meshes arrive. Work once per wet grid.
export function silhouettes({ key, basin, pitch, bearing }: Valley, { heights, depth, homes = [] }: Surface & { depth: Float32Array }) {
  const n = Math.sqrt(heights.length), half = (n - 1) / 2, cell = 256 / n;
  const { distance, surface } = nearestWater(n, heights, depth, basin ? 18 : 21);
  const cover = new Uint8ClampedArray(4 * heights.length);
  const points: number[] = [];
  // Keep shallow water across cell boundaries. Distance is in simulation cells.
  for (let i = 0; i < heights.length; i++) {
    const d = distance[i], rise = heights[i] - surface[i];
    if (Number.isFinite(d)) {
      cover[i*4+1] = 255 * Math.max(0, 1-d/10) * Math.max(0, 1-Math.max(0,rise)/2);
      cover[i*4+2] = 255 * Math.max(0, 1-d/2);
    }
    cover[i*4+3] = depth[i] * 153;
  }
  function shadow(x: number, z: number, height: number) {
    const reach = height / pitch;
    for (let step = 0; step <= reach; step += .75) {
      const u = Math.round((x - bearing*step)/cell + half);
      const v = Math.round((z + step)/cell + half);
      const j = 4 * (v*n + u);
      cover[j] = Math.max(cover[j], 245 - 94 * step/reach);
    }
  }
  function triangle(x: number, y: number, z: number, w: number, h: number, side: number, tone: number) {
    // Crossed, tapered crowns retain their width around a bend.
    points.push(x-w, y, z-side, tone, x+w, y, z+side, tone*.81, x, y+h, z, tone*1.25);
  }
  woodland(key, basin, n, cell, heights, depth, distance, surface,
    (index, x, y, z, width, height, _length, _rx, ry, _rz, tint) => {
      if (homes.some(h => Math.hypot(index % n - h.x, Math.floor(index/n) - h.y) < 5.5)) return;
      const tone = .36 + tint * .63;
      const spread = width * (basin ? .36 : .24);
      const a = spread*Math.cos(ry), b = spread*Math.sin(ry);
      triangle(x,y-.12,z,a,height,b,tone);
      triangle(x,y-.12,z,-b,height,a,tone*.83);
      if (basin) triangle(x,y+height*.77,z,-b,-height*.63,a,tone);
      shadow(x, z, height);
    });
  // Gabled roofs and shaded walls at the actual home anchors. Negative
  // values identify the two materials in the survey vertex stream.
  for (const home of homes) {
    const x = (home.x-half)*cell, z = (home.y-half)*cell, y = heights[home.y*n+home.x];
    function strip(u: number, v: number, a: number, b: number, h: number, k: number, tone: number) {
      const left = [x+u, y+h, z+v, tone], right = [x-u, y+h, z+v, tone];
      const high = [x+a, y+k, z+b, tone], end = [x-a, y+k, z+b, tone];
      points.push(...left,...right,...high,...right,...end,...high);
    }
    for (const side of [-1,1]) {
      strip(1.4,side,1.4,side,-.42,1.25,-.5);
      strip(1.65,1.24*side,1.65,0,1.24,2.13,side>0?-1.3:-1.75);
      const u=x+1.4*side;
      points.push(u,y-.42,z-1,-.33,u,y-.42,z+1,-.33,u,y+1.24,z-1,-.33,
        u,y-.42,z+1,-.33,u,y+1.24,z+1,-.33,u,y+1.24,z-1,-.33,
        u,y+1.24,z-1,-.46,u,y+1.24,z+1,-.46,u,y+2.13,z,-.46);
      shadow(x+side*.68,z,2);
    }
  }
  return { cover: new Uint8Array(cover.buffer), vertices: Float32Array.from(points) };
}
