// node --experimental-strip-types --no-warnings checks/river-ends.mjs [b42 a42 ...]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { at, face, pad, width, sides } from "../src/reach/domain.ts";
import { kernel } from "../src/reach/kernel.ts";
import { outfalls } from "../src/reach/outfalls.ts";
import { packReach, reachFrame } from "../src/reach/frame.ts";
import { couple } from "../src/reach/year.ts";
import { withSurveyKernel } from "../src/sim.ts";
import { extendWater, riverbedMask, throat, valleyFloor } from "../src/view/downstream.ts";
import { coverAt, leaving, mouthsOf, stride, surveyed } from "../src/view/threads.ts";
import { horizon } from "../src/view/horizon.ts";
import { seededRandom } from "../src/random.ts";
import { gridGeometry } from "../src/view/grid.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { wetTiles } from "../src/view/wetTiles.ts";
import { createYear } from "../src/year.ts";

const wasm = new WebAssembly.Module(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
function unfolded(id, position, index, count) {
  for (let i = 0; i < count; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (a === b && b === c) continue; // never seen, so folded up
    const dx = position.getX(b) - position.getX(a), dz = position.getZ(b) - position.getZ(a);
    const area = dz * (position.getX(c) - position.getX(a)) - dx * (position.getZ(c) - position.getZ(a));
    assert(area > 0, id + " folded water triangle " + i);
  }
}

// The sixteen cells between the last playable row and the outer controls. The
// land drawn there is not the solver's floor, so hold the two together.
function margin(id, seed, sim, outlets, river) {
  const bed = sim.terrain, half = 127.5, basin = id.startsWith("b");
  const random = seededRandom(seed ^ 0x82af99);
  random();
  const balance = random() * 2 - 1, bearing = -0.166 + 0.25 * random();
  random();
  const inner = new Float32Array(256 * 256);
  for (let j = 0; j < 256; j++) inner.set(bed.subarray(at(0, j), at(0, j) + 256), 256 * j);
  const { ridgeHeight } = horizon({ key: seed, basin, bearing, balance, warmth: random() }, inner, 256, inner);
  // The game builds the sheet before the land it lies on.
  const grid = gridGeometry(width, 1), early = extendWater(grid, outlets);
  early(river);
  const survey = surveyed(outlets), carve = throat(outlets, bed);
  const land = new Float32Array(width ** 2), drawn = new Float32Array(width ** 2);
  for (let v = -pad; v < 256 + pad; v++) for (let u = -pad; u < 256 + pad; u++) {
    const d = Math.max(Math.abs(u - half), Math.abs(v - half)) - half, i = at(u, v);
    land[i] = d <= 0 ? bed[i] : ridgeHeight(u - half, v - half, d);
    drawn[i] = d <= 0 ? bed[i] : carve(u - half, v - half, land[i]).height;
  }
  assert(drawn.every(Number.isFinite), id + " broken margin");
  survey.drawn = (x, z) => drawn[at(Math.min(255 + pad, Math.max(-pad, Math.round(x + half))), Math.min(255 + pad, Math.max(-pad, Math.round(z + half))))];
  early(river);
  if (survey.finished) for (const _ of survey.finished());
  const { position } = grid.attributes;
  assert(position.array.every(Number.isFinite), id + " broken sheet");
  unfolded(id, position, grid.index.array, grid.index.count - 6 * (width - 1) ** 2);
  // Every river keeps an open bed all the way out.
  const { array: source } = grid.attributes.sourceCell, faces = grid.index.array;
  // The highest sheet drawn past the map over a point, fed by one cell.
  const sheet = (x, z, cell) => {
    let top = -Infinity;
    for (let i = 0; i < grid.index.count - 6 * (width - 1) ** 2; i += 3) {
      const [a, b, c] = faces.subarray(i, i + 3);
      if (a === b) continue;
      if (source[2 * a] !== cell || source[2 * b] !== cell || source[2 * c] !== cell) continue;
      const [ax, az, bx, bz, cx, cz] = [a, b, c].flatMap((v) => [position.getX(v), position.getZ(v)]);
      const all = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      const p = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / all, q = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / all;
      if (p < -1e-3 || q < -1e-3 || p + q > 1.001) continue;
      if (p * source[2 * a + 1] + q * source[2 * b + 1] + (1 - p - q) * source[2 * c + 1] > 0.9) continue;
      top = Math.max(top, bed[cell] + river[cell] + p * position.getY(a) + q * position.getY(b) + (1 - p - q) * position.getY(c));
    }
    return top;
  };
  for (const { path, outlet, sinks, head } of survey.threads) {
    assert(outlets.includes(outlet), id + " river stops at the border at " + path.subarray(0, 2));
    // One that sinks in the solver is drawn on to the controls and past them.
    // Its first rows still fade in over the solver's own water.
    if (head !== undefined) for (let k = Math.max(sinks, 5) * stride; k < path.length; k += stride) {
      const [x, z, level] = path.subarray(k, k + stride), top = sheet(x - half, z - half, outlet.control);
      assert(Math.abs(top - level) < 0.25, id + " no water in the river at " + [x, z] + ": " + top + " for " + level);
      assert(drawn[at(Math.round(x), Math.round(z))] < top + 0.1, id + " river under the ground at " + [x, z]);
    }
    for (let k = 0; k < path.length; k += stride) {
      const [x, z, level, , deep] = path.subarray(k, k + stride);
      assert(Number.isFinite(level), id + " broken river");
      // The land is read at the nearest cell, so allow for the fall across one.
      if (deep > 0 && k > 2 * stride) assert(drawn[at(Math.round(x), Math.round(z))] < level + 0.1 + 0.5 * Math.max(0, path[k - stride + 2] - level), id + " blocked river at " + [x, z]);
    }
  }
  for (const side of sides) for (let j = 0; j < 256;) {
    let from = j, deep = 0;
    for (; j < 256 && river[face(side, j)] > 0.06; j++) deep = Math.max(deep, river[face(side, j)]);
    if (from === j) { j++; continue; }
    if (deep < 0.12) continue;
    const [u, v] = [face(side, from), face(side, j - 1)].map((i) => [i % width - pad, Math.floor(i / width) - pad]);
    assert(survey.threads.some(({ path: [x, z, , , d] }) => d > 0 && x >= u[0] - 1 && x <= v[0] + 1 && z >= u[1] - 1 && z <= v[1] + 1),
      id + " river without a course at " + u);
  }
  const drawnOn = new Set(survey.threads.filter((t) => t.head !== undefined).map((t) => t.outlet));
  for (const o of outlets) for (const m of drawnOn.has(o) ? [] : mouthsOf(o)) {
    let wet = 0;
    for (let j = Math.floor(m.center - m.radius - 1); j <= m.center + m.radius + 1; j++)
      if (j >= 0 && j < 256) wet = Math.max(wet, river[face(o.side, j, pad)]);
    assert(m.depth < 0 || wet > 0.06, id + " mouth away from its water at " + m.center);
    // The sheet opens to the whole channel, even through a narrower gap.
    let from = Infinity, to = -Infinity;
    for (let i = width ** 2; i < position.count; i++) {
      const [across, along] = o.side < 2 ? [position.getZ(i), position.getX(i)] : [position.getX(i), position.getZ(i)];
      if (along * (o.side % 2 ? 1 : -1) !== (width - 1) / 2 + 4) continue;
      const cell = grid.attributes.sourceCell.getX(i);
      if (cell < face(o.side, o.first, pad) || cell > face(o.side, o.last, pad)) continue;
      from = Math.min(from, across + half); to = Math.max(to, across + half);
    }
    assert(from <= m.center - m.radius && to >= m.center + m.radius, id + " sheet narrower than its river at " + m.center);
  }
  // Dry land far from any water is not raised to hide it.
  let hidden = 0, open = 0, wall = 0;
  const near = (u, v) => {
    for (let b = -8; b <= 8; b++) for (let a = -8; a <= 8; a++) {
      const x = u + a, z = v + b;
      if (x >= -pad && z >= -pad && x < 256 + pad && z < 256 + pad && sim.depth[at(x, z)] > 0.02) return true;
    }
  };
  for (const side of sides) for (let r = 1; r <= pad; r++) {
    let run = 0;
    for (let j = 0; j < 256; j++) {
      const i = face(side, j, r), u = i % width - pad, v = Math.floor(i / width) - pad;
      const back = face(side, j, r - 1), before = face(side, j, Math.max(0, r - 2));
      if (drawn[i] > Math.max(land[i], bed[i]) + 6) assert(near(u, v), id + " raised dry land at " + [u, v]);
      // A cliff that keeps to one row for long is the map's edge showing.
      const step = Math.abs(drawn[i] - drawn[back]) - Math.max(Math.abs(drawn[back] - drawn[before]), Math.abs(land[i] - land[back]), Math.abs(bed[i] - bed[back]));
      run = step > 3 ? run + 1 : 0;
      wall = Math.max(wall, run);
      // A flood crossing low ground must still find low ground outside.
      if (r === 3 && land[i] > bed[i]) {
        open++;
        if (drawn[i] > bed[i] + 1.4 && !near(u, v)) hidden++;
      }
    }
  }
  // Low ground carries a flood on past the map, and the hills that stop it
  // must not rise along one line.
  let line = 0;
  for (const side of sides) {
    let rises = [];
    for (let j = 0; j < 256; j++) {
      let rise = 0;
      for (let r = 1; r < 30 && !rise; r++) {
        const i = face(side, j, Math.min(r, pad)), axis = (half + r) * (side % 2 ? 1 : -1);
        const [x, z] = side < 2 ? [axis, j - half] : [j - half, axis];
        const top = r <= pad ? drawn[i] : valleyFloor(outlets, x, z, Math.max(ridgeHeight(x, z, r), coverAt(survey, x + half, z + half)), new Uint8Array(1), 0);
        if (top > bed[i] + 0.7) rise = r;
      }
      rises = rise > 2 ? [...rises, rise] : [];
      while (rises.length && Math.max(...rises) - Math.min(...rises) > 1) rises.shift();
      line = Math.max(line, rises.length);
    }
  }
  assert(line < 40, id + " floods stop along a line of " + line + " cells");
  assert(wall < 12, id + " straight wall of " + wall + " cells");
  assert(hidden <= open * 0.12, id + " floods meet a hillside at " + hidden + " of " + open);
  // The sheet lies on the land. It may dip to it, but never rises.
  for (let i = 0; i < width ** 2; i++) assert(position.getY(i) <= 1e-6, id + " raised sheet");
  return { wall, hidden: +(hidden / Math.max(1, open)).toFixed(3) };
}
function check(id) {
  const seed = landscapeSeed(+id.slice(1), id.startsWith("b") ? "basin" : "alpine");
  const year = withSurveyKernel(kernel(wasm, true), () => createYear(seed));
  const original = year.natural;
  const { sim: { reach } } = couple(year, undefined, kernel(wasm));
  const { sim } = reach;
  // The rivers as they are drawn: thin running water is shown a little deeper
  // than the solver has it, and the solver's depth hid that some never left.
  const { outlets } = leaving(reach);
  const frame = reachFrame();
  packReach(sim, frame.depth.buffer);
  const sunk = new Set(surveyed(outlets).threads.filter((t) => t.head !== undefined).map((t) => t.outlet));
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
  unfolded(id, position, fixed, prefix);
  assert.equal(position.count, sourceCell.count);
  assert(position.array.every(Number.isFinite));
  const solved = outfalls(reach);
  for (const o of outlets) {
    if (!sunk.has(o)) {
      // The solver holds water back where its edge has no weir. A river drawn
      // on from there is none of its outfalls.
      const known = solved.some(s => s.side === o.side && s.controls.some(c => o.controls.includes(c)));
      assert(sim.depth[o.control] > 0.06, id + " outlet on dry ground " + o.control);
      assert(!known || reach.lips.some(l => l.index === o.control && l.side === o.side), id + " outlet without a weir " + o.control);
      assert(fixed.includes(o.control));
      assert(fixed.includes(face(o.side, o.first, pad)));
    }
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
    for (const { center, depth, later } of mouthsOf(o)) {
      if (depth < 0) continue; // a dry wash
      const bank = new Uint8Array(1);
      const level = new Float32Array(1);
      for (const distance of [0, 2, 3, 4, 6]) {
        const axis = (o.side % 2 ? 1 : -1) * ((width - 1) / 2 + distance);
        const cross = center - 127.5;
        const [x, z] = o.side < 2 ? [axis, cross] : [cross, axis];
        level[0] = -Infinity;
        const floor = valleyFloor(outlets, x, z, 22, bank, 0, level);
        assert.equal(floor, valleyFloor(outlets, x, z, 22, bank, 0), "material changed the bed");
        // A narrow brook has a shallow bed, so its gravel may fall just short of full.
        const gravel = riverbedMask(level[0], floor);
        // The bed of a river still on its way keeps its grass until it comes.
        assert(distance && !later ? gravel > 0.95 : gravel === 0, id + " discontinuous bed at " + distance);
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
    // The rivers leave apart, with dry land between them, and share one bed
    // farther down the valley.
    const rivers = mouthsOf(group);
    assert(rivers.length >= 3, "rivers merged before leaving the valley");
    const running = rivers.filter((m) => m.depth > 0);
    const openAt = (d) => {
      let count = 0, wet = false;
      for (let x = -110; x <= 110; x++) {
        const open = valleyFloor(outlets, x, 143.5 + d, 1, new Uint8Array(1), 0) < group.level - 0.024 * Math.min(d, 60);
        if (open && !wet) count++;
        wet = open;
      }
      return count;
    };
    assert(running.length >= 2, "rivers merged before leaving the valley");
    assert.equal(openAt(4), running.length, "missing dry land between the mouths");
    assert.equal(openAt(240), 1, "rivers never join");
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
    for (const mouth of running) {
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
  console.log(id, "wet cells near springs", pools, "outlet sides", outlets.map(o => o.side), "margin", margin(id, seed, sim, outlets, frame.river));
}
for (const id of process.argv.length > 2 ? process.argv.slice(2) :
  ["b42", "a42", "b3", "a9", "b5", "a5", "b777", "a777", "b913", "a913",
  "b7668520166", "a20280203", "a20280422", "a20280125",
  // Rivers that cross as a film, and rivers that sink before the controls.
  "a91943", "b205907", "a20280623", "b126717"]) check(id);
