import assert from "node:assert/strict";
import test from "node:test";
import { footpaths, treadSize, type Trodden } from "../src/view/footpaths.ts";

const n = 256;
// Gentle ground with a river down the middle, a homestead on either side of a
// wood, and a third across the water.
function valley(): Trodden {
  const heights = Float32Array.from({ length: n * n }, (_, i) => 4 + 0.04 * Math.abs((i % n) - 128));
  const depth = Float32Array.from({ length: n * n }, (_, i) => +(Math.abs((i % n) - 128) < 5));
  const cover = new Uint8Array(4 * n * n);
  for (let y = 2 * 95; y < 2 * 125; y++) for (let x = 2 * 50; x < 2 * 90; x++) cover[y * 2 * n + x] = 220;
  const homes = [{ x: 70, y: 80 }, { x: 70, y: 140 }, { x: 180, y: 110 }];
  return { n, heights, depth, cover, homes, doors: homes.map(({ x, y }) => ({ x, y: y + 3.4 })), fields: [{ x: 95, y: 170 }, { x: 205, y: 150 }] };
}
const land = valley(), wear = footpaths(land);
const at = (x: number, y: number) => wear[Math.round(y / (n - 1) * treadSize) * treadSize + Math.round(x / (n - 1) * treadSize)];
const worn = (test: (x: number, y: number) => boolean) => {
  let count = 0;
  for (let i = 0; i < wear.length; i++) if (wear[i] > 60 && test((i % treadSize) / treadSize * (n - 1), Math.floor(i / treadSize) / treadSize * (n - 1))) count++;
  return count;
};
const near = (p: { x: number; y: number }, r: number) => worn((x, y) => Math.hypot(x - p.x, y - p.y) < r);

test("neighbours and fields are joined, and the same land always wears the same way", () => {
  assert.deepEqual(wear, footpaths(valley()));
  for (const door of land.doors) assert.ok(near(door, 2) > 4, "a door with no path");
  for (const field of land.fields) assert.ok(near(field, 6) > 4, "a field nobody walks to");
  assert.ok(worn((x, y) => x < 120 && Math.abs(y - 110) < 0.5) > 1, "no way between the neighbours");
});

test("nobody wades, walks through a wall or pushes through a wood", () => {
  assert.equal(worn((x) => Math.abs(x - 128) < 3.5), 0);
  for (const home of land.homes) assert.equal(near(home, 1.5), 0);
  assert.equal(at(70, 110), 0);
  assert.equal(worn((x, y) => x > 53 && x < 87 && y > 98 && y < 122), 0);
});

test("no path runs out to the border of the map", () => {
  assert.equal(worn((x, y) => Math.max(Math.abs(x - 127.5), Math.abs(y - 127.5)) > 113.5), 0);
});
