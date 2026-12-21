// node --experimental-strip-types --no-warnings checks/river-ends.mjs [b42 a42 ...]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { at, face, pad, width, sides } from "../src/reach/domain.ts";
import { kernel } from "../src/reach/kernel.ts";
import { outfalls } from "../src/reach/outfalls.ts";
import { couple } from "../src/reach/year.ts";
import { withSurveyKernel } from "../src/sim.ts";
import { extendWater, valleyFloor } from "../src/view/downstream.ts";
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
  assert.equal(position.count, sourceCell.count);
  assert(position.array.every(Number.isFinite));
  for (const o of outlets) {
    assert(reach.lips.some(l => l.index === o.control && l.side === o.side && l.crest < o.level));
    assert(fixed.includes(o.control));
    assert(fixed.includes(face(o.side, o.first, pad)));
  }
  // Trace each of the three wet throats across the surrounding terrain.
  // A distant lake alone must not hide a land bridge at its near shore.
  if (id === "a42") {
    const group = outlets.find(o => o.side === 3 && o.mouths.length >= 3);
    assert(group, "missing common receiving lake");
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
