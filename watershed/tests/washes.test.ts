import assert from "node:assert/strict";
import test from "node:test";
import { washes } from "../src/view/washes.ts";

const n = 256, half = 63.5, margin = 18;
const sway = (x: number, z: number) => Math.sin(x * 1.7 + 0.4 * Math.sin(z)) * Math.cos(z * 1.3);
const rim = () => Uint8Array.from({ length: n * n }, (_, i) => +(i < n || i >= n * n - n || i % n === 0 || i % n === n - 1));
// A plain falling south into a shallow valley down its middle.
const plain = () => Float32Array.from({ length: n * n }, (_, i) => 20 - 0.05 * Math.floor(i / n) + 0.03 * Math.abs(i % n - 128));
const strongest = (sand: Uint8Array, z: number, from = 20, to = n - 20) => {
  let best = from;
  for (let x = from; x < to; x++) if (sand[z * n + x] > sand[z * n + best]) best = x;
  return { x: best, value: sand[z * n + best] };
};

test("storm water gathers down the valley and crosses the border without a gap", () => {
  const sand = washes(plain(), n, rim(), sway, half, margin);
  assert.deepEqual(sand, washes(plain(), n, rim(), sway, half, margin));
  // The border lies at row 191. Follow the main wash over it.
  let x = strongest(sand, 170, 100, 156).x;
  for (let z = 171; z < 235; z++) {
    const here = strongest(sand, z, x - 4, x + 5);
    assert.ok(here.value > 140, `lost at row ${z}`);
    x = here.x;
  }
});

test("a river takes the water, and no wash is drawn past its share", () => {
  const sinks = rim();
  for (let x = 0; x < n; x++) for (let z = 120; z < 124; z++) sinks[z * n + x] = 1;
  const count = (sand: Uint8Array) => { let c = 0; for (let i = 124 * n; i < 150 * n; i++) c += +(sand[i] > 128); return c; };
  assert.ok(count(washes(plain(), n, sinks, sway, half, margin)) < count(washes(plain(), n, rim(), sway, half, margin)));
});
