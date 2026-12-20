// Check the actual Float32 heights, including almost-flat edges that would
// round to a tie if we limited incision before subtracting it from the bed.
import assert from "node:assert/strict";
import { incision, supportedCuts } from "../src/view/cuts.ts";

const n = 57;
const faces = [];
for (let j = 0; j < n - 1; j++) {
  for (let i = 0; i < n - 1; i++) {
    const a = i + n * j;
    faces.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
}
const nearFlat = Float32Array.from({ length: n * n }, (_, i) => 18 + i * 2 ** -19);
const hills = Float32Array.from(nearFlat, (_, i) => 23 + 3 * Math.cos((i % n) / 4) + Math.sin(Math.floor(i / n) / 2));
const neighbours = Array.from(hills, () => new Set());
for (let k = 0; k < faces.length; k += 3) {
  for (let j = 0; j < 3; j++) {
    const a = faces[k + j], b = faces[k + (j + 1) % 3];
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
}
for (const basin of [false, true]) {
  for (const seed of [3, 9, 42, 777, 913]) {
    for (const y of [nearFlat, hills]) {
      const cuts = Float32Array.from(y, (h, i) => {
        if (i % n < 4) return 0;
        return incision(basin, seed, (i % n) / 4, Math.floor(i / n) / 4, h, 0.2, 1.2, 0.8, 0.6, 0, h, 22);
      });
      const result = supportedCuts(y, faces, cuts);
      assert(result.some((h, i) => h < y[i]));
      for (let i = 0; i < y.length; i++) {
        assert(Number.isFinite(result[i]) && result[i] <= y[i]);
        if (i % n < 4) assert.equal(result[i], y[i]);
        const adj = [...neighbours[i]];
        for (const sign of [-1, 1]) {
          const hasRoute = (field) => adj.some(j => sign * (field[j] - field[i]) > 0);
          if (hasRoute(y)) assert(hasRoute(result), 'lost a direction at vertex ' + i);
        }
      }
    }
  }
}
console.log('Passed 20 slope support cases.');
