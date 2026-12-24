import assert from "node:assert/strict";
import test from "node:test";
import { boggy, bogs } from "../src/view/bogs.ts";

const n = 32, at = (x: number, y: number) => y * n + x;

test("isolated puddles become bog, while rivers and their shallow edges keep gravel", () => {
  const depth = new Float32Array(n * n);
  depth[at(5, 5)] = 0.1;
  for (let y = 0; y < n; y++) {
    depth[at(20, y)] = 1.4;
    depth[at(21, y)] = 0.09;
  }
  const mask = bogs(n, depth, new Uint8Array(n * n));
  assert.equal(mask[at(5, 5)], 1);
  assert.equal(mask[at(20, 9)], 0);
  assert.equal(mask[at(21, 9)], 0);
  assert.equal(mask.reduce((a, b) => a + b), 1);
});

test("a long shallow stream is not a bog, and a puddle at the rim stays inside the map", () => {
  const depth = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 14; x < 18; x++) depth[at(x, y)] = 0.12;
  depth[at(n - 1, 3)] = depth[at(0, 4)] = 0.1;
  const mask = bogs(n, depth, new Uint8Array(n * n).fill(1));
  assert.equal(mask[at(15, 10)], 0);
  // The two rim cells are at opposite sides of the map, not neighbours.
  assert.equal(mask[at(n - 1, 3)] + mask[at(0, 4)], 2);
});

test("a bog the player floods is a pond with a real bank", () => {
  assert.equal(boggy(1, 0.1), true);
  assert.equal(boggy(1, 0.8), false);
  assert.equal(boggy(0, 0.1), false);
});
