// Cheap screen of the source terrain before village placement and water warmup.
// Rank the third largest minimum drop among four pairs, three cells either side.
// A steep cliff with support along its length should not count as a needle.
import { generateTerrain, carveRivers } from "../src/terrain.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
export function screen(h, water) {
  let pits = 0,
    curves = 0,
    tip = 0,
    x = 0,
    z = 0,
    regular = 0,
    runs = 0;
  for (let j = 24; j < 187; j++) {
    let last = -99,
      period = -99;
    for (let i = 18; i < 238; i++) {
      const q = j * 256 + i,
        y = h[q];
      if (water[q] > 0.001 || y < 9) continue;
      const gaps = [1, 256, 257, 255]
        .map((step) => Math.min(y - h[q + 3 * step], y - h[q - 3 * step]))
        .sort((a, b) => b - a);
      if (gaps[2] > tip) {
        tip = gaps[2];
        x = i;
        z = j;
      }
      if ([1, 256, 257, 255].every((s) => y + 0.035 < Math.min(h[q + s], h[q - s]))) pits++;
      if (Math.abs(4 * y - h[q - 1] - h[q + 1] - h[q - 256] - h[q + 256]) > 3) curves++;
      if (y > h[q + 1] && y >= h[q - 1] && y > h[q + 2] + 0.28 && y > h[q - 2] + 0.28) {
        const dist = i - last;
        if (dist > 3 && dist < 20) {
          if (Math.abs(dist - period) <= 1) regular++;
          runs++;
        }
        period = dist;
        last = i;
      }
    }
  }
  return { tip, x, z, pits, curves, regularity: regular / Math.max(1, runs) };
}
for (const landscape of ["basin", "alpine"]) {
  const result = [];
  for (const seed of new Set([42, 777, 5, 913, ...Array.from({ length: 24 }, (_, i) => i + 1)])) {
    const key = landscapeSeed(seed, landscape),
      h = generateTerrain(256, key);
    const { water } = carveRivers(h, 256, key);
    const report = { landscape, seed, ...screen(h, water) };
    result.push(report);
    console.log(JSON.stringify(report));
  }
}
