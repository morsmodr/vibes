// Trees and scrub past the map's border, by the rules the valley's own stands
// follow (woodland.ts), so the forest never stops along a line. Pure, so the
// ranges worker can plant them on the land it has just built.
import { smoothstep } from "three/src/math/MathUtils.js";
import { nearestWater } from "../nearestWater.ts";
import { seededRandom } from "../random.ts";
import { at, pad, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { forest, lay, thinned, type Fir } from "./forest.ts";
import { channelAt, course, profile } from "./downstreamFloor.ts";
import { surveyed } from "./threads.ts";

/** Per plant: position, scale, rotation and tint. */
export const planted = 10;
export const outskirtsLimit = { trees: 2600, scrub: 450 };
export type Outskirts = { trees: Float32Array; scrub: Float32Array };

const half = (size - 1) / 2, edge = (width - 1) / 2;
// Beyond this the stands are too small to see from anywhere the camera goes.
const reach = 170;

export function plantOutskirts(key: number, basin: boolean, outlets: Outlet[], ground: (x: number, z: number) => number): Outskirts {
  const survey = surveyed(outlets), random = seededRandom(key ^ 0x3b1f07);
  const range = basin ? 18 : 21;
  // The solver's water near the border, without the pools the land now covers.
  const near = survey?.depth && nearestWater(width, survey.bed,
    survey.depth.map((d, i) => {
      const u = i % width - pad, v = Math.floor(i / width) - pad;
      return (u >= 0 && v >= 0 && u < size && v < size) || survey.banks[i] < 0 ? d : 0;
    }), range);
  const water = { distance: Infinity, level: 0 };
  function measure(x: number, z: number) {
    water.distance = Infinity;
    const u = Math.round(x + half), v = Math.round(z + half);
    if (u >= -pad && v >= -pad && u < size + pad && v < size + pad) {
      const i = at(u, v);
      if (near) { water.distance = near.distance[i]; water.level = near.surface[i]; }
      if (survey && !survey.washes[i] && survey.banks[i] < water.distance) {
        water.distance = survey.banks[i];
        water.level = ground(x, z) - 0.2 * Math.max(0, water.distance);
      }
    }
    for (const o of outlets) {
      const along = o.side < 2 ? z : x, d = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - edge;
      if (d <= 0 || d > course(o).end) continue;
      const { center, span, fall } = profile(o, d);
      if (Math.abs(along - center) - span > range) continue;
      for (let k = 0; k < course(o).channels.length; k++) {
        const c = channelAt(o, k, d), bank = Math.abs(along - c.axis) - c.width;
        if (c.deep > 0 && bank < water.distance) { water.distance = bank; water.level = o.level - fall; }
      }
    }
    return water.distance;
  }
  const outside = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) - half;
  const spot = () => (2 * random() - 1) * (half + reach);
  const slope = { dx: 0, dz: 0, grade: 0 };
  function lie(x: number, z: number) {
    slope.dx = (ground(x + 1, z) - ground(x - 1, z)) / 2;
    slope.dz = (ground(x, z + 1) - ground(x, z - 1)) / 2;
    return (slope.grade = slope.dx ** 2 + slope.dz ** 2);
  }
  const trees: number[] = [], scrub: number[] = [];
  // As many tries for each cell as the valley has, thinning into the distance.
  const area = (2 * (half + reach)) ** 2 / 238 ** 2;
  for (let j = 0; j < 800 * area && trees.length < outskirtsLimit.trees * planted; j++) {
    const x = spot(), z = spot(), vigor = random(), thin = random(), d = outside(x, z);
    if (d < 0 || thin < 0.93 * smoothstep(d, 8, 110)) continue;
    if (measure(x, z) > range || ground(x, z) > (basin ? 29 : 28)) continue;
    const taken = new Set<number>();
    for (let k = 0; k < 27; k++) {
      const span = Math.sqrt(k) * (0.58 + 0.82 * vigor);
      const u = Math.round(x + (2 * random() - 1) * span), v = Math.round(z + (2 * random() - 1) * span);
      if (taken.has(1024 * u + v) || outside(u, v) < 0.6) continue;
      const away = measure(u, v), h = ground(u, v);
      if (away < 1.5 || away > range || h - water.level > (basin ? 2.8 : 8) || h > 28 + 4 * vigor) continue;
      const grade = lie(u, v);
      if (grade > 0.68 || (!basin && grade < 0.085 && (away > 5 || random() < 0.79))) continue;
      if (vigor < away * (basin ? 0.084 : 0.026) || (away < 3 && random() < 0.5)) continue;
      const tall = (basin ? 1.09 : 1.07) + (basin ? 2.96 : 3.36) * vigor * random();
      const jx = random() * 0.76 - 0.38, jz = random() * 0.76 - 0.38, wide = tall * (0.62 + 0.57 * random());
      trees.push(u + jx, h + jx * slope.dx + jz * slope.dz - 0.06, v + jz, wide, tall, wide * (0.75 + vigor * 0.41),
        random() * 0.12, random() * Math.PI * 2, random() * 0.12 - 0.06, 0.08 + random() * vigor * 0.76);
      taken.add(1024 * u + v);
    }
  }
  if (!basin) {
    const firs: Fir[] = [];
    // The woods open out with distance, never at once.
    const thin = (x: number, z: number) => 0.8 * smoothstep(outside(x, z), 6, 0.8 * reach);
    for (const fir of forest(key, half + reach, (x, z) => {
      const height = ground(x, z);
      if (height > 36 || measure(x, z) < 1.8) return;
      return { height, dx: (ground(x + lay, z) - ground(x - lay, z)) / (2 * lay), dz: (ground(x, z + lay) - ground(x, z - lay)) / (2 * lay) };
    }, (x, z) => outside(x, z) < 0 ? Infinity : thin(x, z))) {
      if (fir) firs.push({ ...fir, rank: fir.rank - thin(fir.x, fir.z) });
    }
    for (const { x, z, tall, wide, turn, tint } of thinned(firs, Math.max(0, outskirtsLimit.trees - trees.length / planted))) {
      trees.push(x, ground(x, z) - 0.03 * tall, z, wide, tall, wide, 0, turn, 0, tint);
    }
  }
  // Scrub is lost to sight sooner than trees, and has no coarser shape to switch to.
  for (let j = 0; j < 1450 * area && scrub.length < outskirtsLimit.scrub * planted; j++) {
    const x = spot(), z = spot(), large = 0.45 + random() * 0.55, thin = random(), d = outside(x, z);
    if (d < 0 || thin < smoothstep(d, 10, 75)) continue;
    if (measure(x, z) > range || ground(x, z) - water.level > 3.8) continue;
    for (let k = 0; k < 19; k++) {
      const span = Math.sqrt(k) * (0.27 + 0.9 * random());
      const u = x + (random() * 2 - 1) * span, v = z + (random() * 2 - 1) * span;
      if (outside(u, v) < 0.6) continue;
      const away = measure(u, v), h = ground(u, v), rise = h - water.level;
      if (away < 0.6 || away > (basin ? range : 6) || rise > 3.3 || lie(u, v) > 0.29) continue;
      const scale = large * (0.56 + random() * 0.76);
      scrub.push(u, h - 0.05, v, scale, scale * (0.47 + random() * 0.68), scale * (0.57 + large * 0.8),
        0, random() * Math.PI * 2, 0, smoothstep(rise, 0, 2.8) * 0.6 + random() * 0.33);
    }
  }
  // The last stand may run past the limit, and the meshes keep room for no more.
  return {
    trees: Float32Array.from(trees.slice(0, outskirtsLimit.trees * planted)),
    scrub: Float32Array.from(scrub.slice(0, outskirtsLimit.scrub * planted)),
  };
}
