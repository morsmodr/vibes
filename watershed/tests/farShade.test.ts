import assert from "node:assert/strict";
import test from "node:test";
import { farShade } from "../src/view/farShade.ts";

const n = 256, half = 40;
const out = (i: number) => Math.max(Math.abs(i % n - 127.5), Math.abs(Math.floor(i / n) - 127.5)) - half;
const land = (wall: (x: number, z: number) => boolean) =>
  Float32Array.from({ length: n * n }, (_, i) => wall(i % n, Math.floor(i / n)) ? 40 : 0);
const at = (x: number, z: number) => z * n + x;

test("open land stands in full sun", () => {
  const lit = farShade(land(() => false), n, out, 0.4, 0.6);
  assert.ok(lit.every((v) => v === 1));
});

test("a mountain outside shades the land behind it but never the valley", () => {
  const lit = farShade(land((_, z) => z > 70 && z < 75), n, out, 0, 0.6);
  for (let i = 0; i < lit.length; i++) if (out(i) <= 0) assert.equal(lit[i], 1);
  // The sun comes over the first rows: dark behind the wall, lit in front of it.
  assert.ok(lit[at(10, 90)] < 0.1);
  assert.equal(lit[at(10, 60)], 1);
  // 40 high at a slope of 0.6 reaches some 67 on.
  assert.equal(lit[at(10, 170)], 1);
});

test("the valley's own shadows carry on past its border", () => {
  const lit = farShade(land((x, z) => z > 155 && z < 165 && x > 90 && x < 165), n, out, 0, 0.6);
  assert.ok(lit[at(128, 175)] < 0.1);
});
