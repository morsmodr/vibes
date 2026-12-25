import assert from "node:assert/strict";
import test from "node:test";
import { erode } from "../src/view/erosion.ts";
import { rightTriangles } from "../src/view/rightTriangles.ts";

const side = 128;
const hills = () => Float32Array.from({ length: side * side }, (_, i) => {
  const x = i % side, z = (i - x) / side;
  return 30 + x * 0.3 + 6 * Math.sin(x * 0.11) * Math.cos(z * 0.07) + 2 * Math.sin(x * 0.5 + z * 0.3);
});
const border = () => Uint8Array.from({ length: side * side }, (_, i) =>
  Number(i < side || i >= side * (side - 1) || i % side === 0 || i % side === side - 1));

test("running water cuts the land without moving its fixed cells", () => {
  const before = hills(), fixed = border(), options = { step: 1, rounds: 8, cut: () => 0.08, hold: () => 1.5, keep: 0.05 };
  const land = before.slice(), again = before.slice();
  erode(land, side, fixed, options);
  erode(again, side, fixed, options);
  assert.deepEqual(land, again);
  let cut = 0, hollows = 0, old = 0;
  const hollow = (h: Float32Array, i: number) => [-side - 1, -side, -side + 1, -1, 1, side - 1, side, side + 1].every((o) => h[i + o] > h[i]);
  for (let i = 0; i < land.length; i++) {
    assert.ok(Number.isFinite(land[i]));
    if (fixed[i]) { assert.equal(land[i], before[i]); continue; }
    if (before[i] - land[i] > 0.5) cut++;
    if (hollow(land, i)) hollows++;
    if (hollow(before, i)) old++;
  }
  assert.ok(cut > land.length / 20, `only ${cut} cells cut`);
  assert.ok(hollows <= old, `${hollows} hollows, ${old} before`);
});

test("right triangles cover the grid without cracks and stay within their error", () => {
  const h = hills(), allowed = 0.4;
  const triangles = rightTriangles(h, side, (_, off) => off / allowed, () => true);
  assert.ok(triangles.length / 3 < side * side, "no saving over a triangle in every half cell");
  const edges = new Map<number, number>();
  let area = 0, worst = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = triangles.subarray(t, t + 3), x = (i: number) => i % side, z = (i: number) => Math.floor(i / side);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(p * side * side + q, (edges.get(p * side * side + q) ?? 0) + 1);
    const twice = (x(b) - x(a)) * (z(c) - z(a)) - (x(c) - x(a)) * (z(b) - z(a));
    area += Math.abs(twice) / 2;
    assert.ok(twice, "a flat triangle");
    for (let v = Math.min(z(a), z(b), z(c)); v <= Math.max(z(a), z(b), z(c)); v++)
      for (let u = Math.min(x(a), x(b), x(c)); u <= Math.max(x(a), x(b), x(c)); u++) {
        const s = ((u - x(a)) * (z(c) - z(a)) - (x(c) - x(a)) * (v - z(a))) / twice;
        const r = ((x(b) - x(a)) * (v - z(a)) - (u - x(a)) * (z(b) - z(a))) / twice;
        if (s < 0 || r < 0 || s + r > 1) continue;
        worst = Math.max(worst, Math.abs(h[v * side + u] - (h[a] + s * (h[b] - h[a]) + r * (h[c] - h[a]))));
      }
  }
  assert.equal(area, (side - 1) ** 2);
  for (const [key, uses] of edges) {
    const q = key % (side * side), p = (key - q) / (side * side), x = p % side, u = q % side, z = (p - x) / side, v = (q - u) / side;
    assert.equal(uses, 1);
    const onBorder = (x === u && (x === 0 || x === side - 1)) || (z === v && (z === 0 || z === side - 1));
    assert.ok(onBorder || edges.has(q * side * side + p), `open edge at ${x},${z}`);
  }
  // Errors of nested triangles add up, so a point may lie somewhat past the limit for one.
  assert.ok(worst < 2.5 * allowed, `off by ${worst}`);
});
