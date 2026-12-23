// Five homes that belong to the valley (issue 13). The seed places them on dry, level ground a
// flood can reach, the same for everyone. A home is lost when water stands on it long enough.

import { seededRandom } from "./random.ts";
import { HOME } from "./tuning.ts";

export interface Home {
  id: number;
  x: number; // cell
  y: number;
  name: string; // how the loss sentence names it, from what the player sees: "far riverside"
  wet: number; // run seconds of standing water, draining away while the home is dry
  loss: { atSec: number; reason: string } | null;
  sandbag?: number; // extra depth the doorstep holds back, once sandbagged
}

const COUNT = 5;
const ORDER: Record<number, string[]> = {
  2: ["far", "near"],
  3: ["far", "middle", "near"],
  4: ["far", "second", "third", "near"],
  5: ["far", "second", "third", "fourth", "near"],
};
const WATER = 0.3; // depth that reads as water

/**
 * For every cell within reach of water: the distance to the nearest water cell (8-neighbour
 * steps) and that water's surface height. Infinity where no water is within reach.
 */
export function* nearestWaterAsync(n: number, terrain: Float32Array, depth: Float32Array, reach: number) {
  const distance = new Float32Array(n * n).fill(Infinity);
  const surface = new Float32Array(n * n);
  let queue: number[] = [];
  for (let i = 0; i < n * n; i++) if (depth[i] >= WATER) { distance[i] = 0; surface[i] = terrain[i] + depth[i]; queue.push(i); }
  yield;
  for (let d = 1; d <= reach && queue.length; d++) {
    if (d % 3 === 0) yield;
    const next: number[] = [];
    for (const i of queue) {
      const x = i % n, y = (i - x) / n;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const j = yy * n + xx;
        if (distance[j] !== Infinity) continue;
        distance[j] = d;
        surface[j] = surface[i];
        next.push(j);
      }
    }
    queue = next;
  }
  return { distance, surface };
}

export function nearestWater(n: number, terrain: Float32Array, depth: Float32Array, reach: number) {
  const gen = nearestWaterAsync(n, terrain, depth, reach);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

/** Range of ground height and deepest water within radius r of a cell. */
function around(n: number, terrain: Float32Array, depth: Float32Array, cx: number, cy: number, r: number) {
  let lo = Infinity, hi = -Infinity, wet = 0;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    const i = y * n + x;
    lo = Math.min(lo, terrain[i]);
    hi = Math.max(hi, terrain[i]);
    wet = Math.max(wet, depth[i]);
  }
  return { relief: hi - lo, wet };
}

/** How a home or field is named in a loss sentence, from its setting. */
export function setting(distanceToWater: number, heightAboveWater: number): string {
  if (distanceToWater <= HOME.riversideDistance) return "riverside";
  return heightAboveWater >= HOME.hillsideHeight ? "hillside" : "lowland";
}

/**
 * Places five homes, the same for everyone on this seed. Call after warm-up, before any edits.
 * Candidates are dry, level cells near water and a little above it. Sorted by height above the
 * water they are split into five bands, from most to least exposed, and the seed picks one home
 * from each band, spaced apart. If a band has nothing far enough from the homes already placed,
 * the rest come from any band, then at half the spacing, then from other supported shelves. Never build on a cliff.
 */
export function placeHomes(seed: number, n: number, terrain: Float32Array, depth: Float32Array): Home[] {
  const { distance, surface } = nearestWater(n, terrain, depth, HOME.maxDistance);
  const rand = seededRandom(seed * 7919 + 17);
  const margin = HOME.margin;
  const candidates: { x: number; y: number; above: number; distance: number }[] = [];
  const dry: { x: number; y: number; above: number; distance: number }[] = [];
  for (let y = margin; y < n - margin; y++) for (let x = margin; x < n - margin; x++) {
    const i = y * n + x;
    const near = around(n, terrain, depth, x, y, 2);
    if (near.wet >= HOME.dryDepth) continue;
    const above = terrain[i] - surface[i];
    const spot = { x, y, above: distance[i] === Infinity ? Infinity : above, distance: distance[i] };
    if (near.relief > HOME.maxRelief) continue;
    dry.push(spot);
    if (distance[i] < HOME.minDistance || distance[i] > HOME.maxDistance) continue;
    if (above >= HOME.minHeight && above <= HOME.maxHeight) candidates.push(spot);
  }
  candidates.sort((a, b) => a.above - b.above || a.y - b.y || a.x - b.x);

  const shuffle = <T,>(list: T[]) => {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  };
  const chosen: typeof candidates = [];
  const take = (pool: typeof candidates, spacing: number) => {
    for (const c of shuffle(pool)) {
      if (chosen.length >= COUNT) return;
      // Check the foundation after shuffling to preserve supported addresses.
      if (around(n, terrain, depth, c.x, c.y, 1).relief > .92) continue;
      if (chosen.every((h) => Math.hypot(h.x - c.x, h.y - c.y) >= spacing)) { chosen.push(c); return; }
    }
  };
  for (let band = 0; band < COUNT; band++) {
    take(candidates.slice(Math.floor((band * candidates.length) / COUNT), Math.floor(((band + 1) * candidates.length) / COUNT)), HOME.spacing);
  }
  for (const [pool, spacing] of [[candidates, HOME.spacing], [candidates, HOME.spacing / 2], [dry, HOME.spacing / 2]] as const) {
    while (chosen.length < COUNT) {
      const before = chosen.length;
      take(pool, spacing);
      if (chosen.length === before) break;
    }
  }

  // Name each home by its setting; homes that share one are told apart from far to near.
  const homes: Home[] = chosen.map((c, id) => ({ id, x: c.x, y: c.y, name: setting(c.distance, c.above), wet: 0, loss: null }));
  for (const name of new Set(homes.map((h) => h.name))) {
    const same = homes.filter((h) => h.name === name).sort((a, b) => a.y - b.y);
    if (same.length < 2) continue;
    same.forEach((h, k) => (h.name = `${ORDER[same.length][k]} ${name}`));
  }
  return homes;
}

/** Mean water depth on a home's footprint, the 3×3 cells around it. */
export function waterOnHome(home: Home, n: number, depth: Float32Array): number {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += depth[(home.y + dy) * n + home.x + dx];
  return sum / 9;
}

/**
 * Advances one home by dt run seconds. Standing water adds to how long it has been wet; dry
 * ground drains that away at the same rate, so a brief splash is survivable. Returns true the
 * moment the home is lost. The caller writes the loss, since it knows the weather.
 */
export function soakHome(home: Home, n: number, depth: Float32Array, dt: number): boolean {
  if (home.loss) return false;
  home.wet = waterOnHome(home, n, depth) >= HOME.floodDepth + (home.sandbag ?? 0) ? home.wet + dt : Math.max(0, home.wet - dt);
  return home.wet >= HOME.floodSeconds - 1e-9; // so time split into many ticks adds up
}
