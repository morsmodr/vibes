// node --experimental-strip-types checks/integrated.mjs [b42 a42 ...]
// The reference and accelerated instances never share mutable state.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { act, advanceYear, createYear } from "../src/year.ts";
import { SEASON_STEPS } from "../src/tuning.ts";
import { couple, replayReach } from "../src/reach/year.ts";
import { withSurveyKernel } from "../src/sim.ts";
import { gridGeometry } from "../src/view/grid.ts";
import { wetTiles } from "../src/view/wetTiles.ts";
import { at, Catchment, width } from "../src/reach/domain.ts";
import { kernel } from "../src/reach/kernel.ts";
import { packReach, reachFrame } from "../src/reach/frame.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
const wasm = new WebAssembly.Module(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
const accelerated = () => kernel(wasm);
function compare(key) {
  const js = new Catchment(key);
  const live = accelerated();
  const fast = new Catchment(key, undefined, live);
  const reference = reachFrame(), packed = reachFrame();
  const grid = gridGeometry(width, 1);
  const indices = grid.getIndex().array;
  const update = wetTiles(grid, width);
  function checkWater() {
    packReach(fast.sim, reference.depth.buffer);
    live.pack(packed.packed);
    assert.deepEqual(packed.packed, reference.packed);
    update(packed.tiles);
    // Conservative tiles may keep dry faces, but must never skip a wet
    // corner or change the grid diagonal, vertex IDs or submission order.
    const d = packed.river;
    let j = 0;
    for (let i = 0; i < width * (width - 1); i++) {
      if ((i + 1) % width === 0) continue;
      const below = i + width;
      if (j < grid.drawRange.count && indices[j] === i) {
        for (const v of [i, below, i + 1, below, below + 1, i + 1]) assert.equal(indices[j++], v);
      } else {
        assert(Math.max(d[i], d[below], d[i + 1], d[below + 1]) <= 0.06);
      }
    }
    assert.equal(j, grid.drawRange.count);
  }
  for (const w of ["calm", "storm", "drought"]) {
    for (const reach of [js, fast]) {
      reach.gates[3] = w === "storm" ? 2 : 0;
      reach.weather(w);
      reach.edit(100, 252, w === "storm" ? 1 : -0.5);
      reach.run(600);
    }
    checkWater();
    assert.deepEqual(fast.sim.depth, js.sim.depth);
    assert.deepEqual(fast.balance(), js.balance());
    for (let y = 0; y < 288; y += 5)
      for (let x = 0; x < 288; x += 3)
        for (let k = 0; k < 4; k++) assert.equal(fast.sim.inflow(x, y, k), js.sim.inflow(x, y, k));
  }
  // Newly wet corners shared by four tiles and at the final partial tile.
  fast.sim.depth.fill(0);
  checkWater();
  for (const i of [0, 8 * width + 8, width ** 2 - 1]) {
    fast.sim.depth[i] = 0.061;
    checkWater();
  }
}
function verify(id) {
  const seed = landscapeSeed(+id.slice(1), id.startsWith("b") ? "basin" : "alpine");
  if (id.endsWith("42")) compare(seed);
  const year = createYear(seed),
    homes = structuredClone(year.game.homes);
  const surveyed = withSurveyKernel(kernel(wasm, true), () => createYear(seed));
  assert.deepEqual(surveyed.sim.depth, year.sim.depth);
  assert.deepEqual(surveyed.game, year.game);
  assert.deepEqual(surveyed.natural, year.natural);
  assert.deepEqual(surveyed.fertility, year.fertility);
  const { mesh, sim } = couple(year, undefined, accelerated());
  assert.deepEqual(year.game.homes, homes);
  const domain = sim.reach,
    frame = reachFrame();
  for (let i = 0; i < sim.depth.length; i++) {
    assert.equal(sim.terrain[i], mesh.position[3 * i + 1]);
    assert.equal(domain.sim.depth[at(i % 256, i >> 8)], sim.depth[i]);
  }
  assert(mesh.position.every(Number.isFinite) && mesh.normal.every(Number.isFinite));
  let changed = 0;
  for (const type of ["dig", "fill"]) {
    const action = { type, x: 127, y: 150, radius: 3, amount: 0.22 };
    while ("problem" in act(year, action)) {
      action.x += 7;
      assert(action.x < 240);
    }
    changed++;
    const k = action.y * 256 + action.x;
    assert.equal(sim.terrain[k], domain.sim.terrain[at(action.x, action.y)]);
  }
  assert.equal(year.record.actions.length, changed);
  let peak = 0;
  for (let season = 0; season < (process.env.YEAR ? 3 : 1); season++) {
    assert(!("problem" in act(year, { type: "start" })));
    while (year.game.mode === "playing") {
      advanceYear(year, 237);
      const b = domain.balance();
      peak = Math.max(peak, Math.abs(b.residual));
      assert(Math.abs(b.residual) < 0.00001 * (b.input + b.initial));
      assert(domain.sim.depth.every((d) => Number.isFinite(d) && d >= 0));
    }
    assert.equal(year.played, (season + 1) * SEASON_STEPS);
    packReach(domain.sim, frame.depth.buffer);
    for (let i = 0; i < frame.bed.length; i++)
      assert(Math.abs(frame.bed[i] + frame.river[i] - domain.sim.terrain[i] - domain.sim.depth[i]) < 0.00001);
  }
  console.log(
    id,
    year.played,
    mesh.indices.length / 3,
    "faces, max balance residual",
    peak,
    "release",
    domain.balance().release,
  );
  if (process.env.REPLAY) {
    const replay = replayReach(structuredClone(year.record));
    assert.deepEqual(year.game, replay.game);
    assert.deepEqual(sim.depth, replay.sim.depth);
    assert.deepEqual(domain.balance(), replay.sim.reach.balance());
    console.log(id, "replayed exactly");
  }
}
for (const id of process.argv.length > 2 ? process.argv.slice(2) : ["b42", "a42"]) verify(id);
