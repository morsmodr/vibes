// node --experimental-strip-types --no-warnings checks/river-ends.mjs [b42 a42 ...]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { at, face, pad, width, sides } from "../src/reach/domain.ts";
import { kernel } from "../src/reach/kernel.ts";
import { outfalls } from "../src/reach/outfalls.ts";
import { couple } from "../src/reach/year.ts";
import { withSurveyKernel } from "../src/sim.ts";
import { extendWater, riverbedMask, valleyFloor } from "../src/view/downstream.ts";
import { gridGeometry } from "../src/view/grid.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { wetTiles } from "../src/view/wetTiles.ts";
import { createYear } from "../src/year.ts";

const wasm = new WebAssembly.Module(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
function check(id) {
  const seed = landscapeSeed(+id.slice(1), id.startsWith("b") ? "basin" : "alpine");
  const year = withSurveyKernel(kernel(wasm, true), () => createYear(seed));
  const original = year.natural;
  const { sim: { reach } } = couple(year, undefined, kernel(wasm));
  const { sim } = reach;
  const outlets = outfalls(reach);
  const pools = [];
  for (const { index } of sim.springs) {
    const x = index % width, z = Math.floor(index / width);
    assert.equal(at(x - pad, z - pad), index);
    assert(sim.terrain[index] < original[(z - pad) * 256 + x - pad]);
    let pool = 0;
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) if (sim.depth[index + i + j * width] > 0.2) pool++;
    pools.push(pool);
    assert(pool >= 4, id + " isolated spring " + index);
    assert(sides.some(side => sim.inflow(x, z, side) < 0), id + " stagnant spring " + index);
  }
  const grid = gridGeometry(width, 1);
  const updateOutlets = extendWater(grid, outlets);
  const update = wetTiles(grid, width);
  const { position, sourceCell } = grid.attributes;
  const prefix = grid.index.count - 6 * (width - 1) ** 2;
  const fixed = grid.index.array.slice(0, prefix);
  const tiles = new Uint8Array((width / 8) ** 2);
  for (const state of [0, 1, 0]) {
    update(tiles.fill(state));
    assert.equal(grid.drawRange.count, state ? grid.index.count : prefix);
    assert.deepEqual(grid.index.array.subarray(0, prefix), fixed);
  }
  for (const i of fixed) assert(i < position.count && sourceCell.getX(i) < width ** 2);
  for (let i = 0; i < prefix; i += 3) {
    const a = fixed[i], b = fixed[i + 1], c = fixed[i + 2];
    const dx = position.getX(b) - position.getX(a), dz = position.getZ(b) - position.getZ(a);
    const area = dz * (position.getX(c) - position.getX(a)) - dx * (position.getZ(c) - position.getZ(a));
    assert(area > 0, id + " folded water triangle " + i);
  }
  assert.equal(position.count, sourceCell.count);
  assert(position.array.every(Number.isFinite));
  for (const o of outlets) {
    assert(reach.lips.some(l => l.index === o.control && l.side === o.side && l.crest < o.level));
    assert(fixed.includes(o.control));
    assert(fixed.includes(face(o.side, o.first, pad)));
    // A full row switching to the same source at the same distance
    // painted a straight depth break even in a single unbranched river.
    const along = i => (o.side < 2 ? position.getX(i) : position.getZ(i)) * (o.side % 2 ? 1 : -1);
    let first = width ** 2;
    while (first < position.count && (sourceCell.getX(first) !== o.control || along(first) <= (width - 1) / 2 + 4)) first++;
    assert(first < position.count, "missing downstream samples");
    const row = Array.from({ length: o.last - o.first + 1 }, (_, i) => along(first + i));
    assert(Math.max(...row) > Math.min(...row), id + " straight transition to shared depth");
    // Each permanent mouth must carry its gravel through the six-unit
    // fade of the simulated sheet, even with a dry divide or a tall hill.
    for (const { center } of o.mouths) {
      const bank = new Uint8Array(1);
      const level = new Float32Array(1);
      for (const distance of [0, 2, 3, 4, 6]) {
        const axis = (o.side % 2 ? 1 : -1) * ((width - 1) / 2 + distance);
        const cross = center - 127.5;
        const [x, z] = o.side < 2 ? [axis, cross] : [cross, axis];
        level[0] = -Infinity;
        const floor = valleyFloor(outlets, x, z, 22, bank, 0, level);
        assert.equal(floor, valleyFloor(outlets, x, z, 22, bank, 0), "material changed the bed");
        assert.equal(riverbedMask(level[0], floor), distance ? 1 : 0, id + " discontinuous bed at " + distance);
        assert.equal(riverbedMask(level[0], o.level + 1), 0, "wet hill above outlet");
      }
    }
  }
  // Trace each of the three wet throats across the surrounding terrain.
  // A distant lake alone must not hide a land bridge at its near shore.
  if (id === "a42") {
    const group = outlets.find(o => o.side === 3 && o.mouths.length >= 3);
    assert(group, "missing common receiving lake");
    assert(!outlets.some(o => o.mouths.some(m => m.center > 240)), "isolated fringe pool carved a distant river");
    // The two divides should reach different distances into open water.
    // Check a low base plane so that the channel model must form the banks.
    const tips = [];
    for (let i = 1; i < group.mouths.length; i++) {
      const x = (group.mouths[i - 1].center + group.mouths[i].center) / 2 - 127.5;
      const bank = new Uint8Array(1);
      let d = 12;
      while (d <= 36 && valleyFloor(outlets, x, 143.5 + d, 1, bank, 0) > group.level - 0.024 * 12) d++;
      assert(d >= 16 && d <= 36, "missing headland or disconnected lake");
      tips.push(d);
    }
    assert(Math.max(...tips) - Math.min(...tips) >= 3, "straight lake edge between mouths");
    // Recession can dry the initially strongest branch while another
    // control still feeds the lake. Only downstream source IDs can move.
    const other = group.controls.find(i => i !== group.control);
    assert(other !== undefined);
    const depth = new Float32Array(width ** 2);
    depth[group.control] = 0.11;
    depth[other] = 0.56;
    const from = sourceCell.array.slice();
    updateOutlets(depth);
    let changed = 0;
    for (let i = 0; i < sourceCell.count; i++) {
      if (sourceCell.getX(i) === from[2 * i]) continue;
      assert.equal(from[2 * i], group.control);
      assert.equal(sourceCell.getX(i), other);
      assert(position.getZ(i) > 147.5);
      changed++;
    }
    assert(changed > 0);
    for (const mouth of group.mouths) {
      const bank = new Uint8Array(1);
      let path = new Set([Math.round(mouth.center - 127.5)]);
      for (let d = 2; d <= 38; d++) {
        const next = new Set();
        for (const u of path) {
          for (let x = u - 1; x <= u + 1; x++) {
            const floor = valleyFloor(outlets, x, 143.5 + d, 22, bank, 0);
            if (floor < group.level - Math.min(d, 12) * 0.024) next.add(x);
          }
        }
        assert(next.size, "dry saddle at " + mouth.center + " distance " + d);
        path = next;
      }
    }
  }
  if (id === "b42") {
    const river = outlets.find(o => o.side === 3 && o.first < 110 && o.last > 110);
    assert(river, "missing downstream control at the reverse-camera cutoff");
    const bank = new Uint8Array(1);
    for (let d = 6; d <= 75; d++) {
      let open = false;
      for (let x = -50; x < 16; x++)
        if (valleyFloor(outlets, x, 143.5 + d, 60, bank, 0) < river.level - 0.024 * d) open = true;
      assert(open, "closed river at distance " + d);
    }
  }
  console.log(id, "wet cells near springs", pools, "outlet sides", outlets.map(o => o.side));
}
for (const id of process.argv.length > 2 ? process.argv.slice(2) :
  ["b42", "a42", "b3", "a9", "b5", "a5", "b777", "a777", "b913", "a913"]) check(id);
