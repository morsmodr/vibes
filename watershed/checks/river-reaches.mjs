// Reproducible hydraulic probes. Run from watershed/ with Node type stripping.
// Use the real spring warm-up, followed by a fixed stress hydrograph so
// discharge is comparable even when the rolled forecasts differ.
import { channels, displayDepth } from "../src/view/channel.ts";
import { createWorld, DT } from "../src/game.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { brush } from "../src/terrain.ts";
import { WEATHER } from "../src/weather.ts";
import { strict as assert } from "node:assert";
const n = 256,
  last = n - 1;
function fluxes(sim) {
  const edges = [0, 0, 0, 0];
  for (let j = 0; j < n; j++) {
    edges[0] -= sim.inflow(0, j, 0);
    edges[1] -= sim.inflow(last, j, 1);
    edges[2] -= sim.inflow(j, 0, 2);
    edges[3] -= sim.inflow(j, last, 3);
  }
  return edges;
}
function trace(sim, threshold, springs = sim.springs, rendered = sim.depth) {
  const seen = new Uint8Array(n * n),
    q = [];
  for (const sp of springs) {
    if (rendered[sp.index] > threshold && !seen[sp.index]) {
      seen[sp.index] = 1;
      q.push(sp.index);
    }
  }
  const outlets = [0, 0, 0, 0];
  let end = 0,
    critical = -1,
    most = 0;
  for (let k = 0; k < q.length; k++) {
    const i = q[k],
      x = i % n,
      z = i >> 8;
    end = Math.max(end, z);
    for (const [side, j] of [i - 1, i + 1, i - n, i + n].entries()) {
      if ((side === 0 && !x) || (side === 1 && x === last) || j < 0 || j >= n * n) {
        outlets[side] -= sim.inflow(x, z, side);
        continue;
      }
      if (seen[j]) continue;
      if (rendered[j] <= threshold) {
        const out = -sim.inflow(x, z, side);
        if (out > most) {
          most = out;
          critical = j;
        }
      } else {
        q.push(j);
        seen[j] = 1;
      }
    }
  }
  return { end, count: q.length, outlets, critical, most };
}
function probe(id) {
  const { sim } = createWorld(n, landscapeSeed(+id.slice(1), id[0] === "b" ? "basin" : "alpine"));
  const supply = sim.springs.reduce((v, p) => v + p.rate, 0);
  const rows = [];
  let cx = 128;
  for (const [stage, weather, ticks] of [
    ["warm", "calm", 0],
    ["flow", "calm", 600],
    ["flood", "storm", 480],
    ["recession", "drought", 900],
    ["fill", "calm", 240],
    ["dig", "calm", 240],
  ]) {
    if (stage === "flow")
      for (let x = 8; x < 248; x++) if (sim.depth[170 * n + x] > sim.depth[170 * n + cx]) cx = x;
    if (stage === "fill" || stage === "dig") brush(sim.terrain, n, cx, 170, 4, stage === "fill" ? 2.5 : -3.4);
    const { rain, evaporation } = WEATHER[weather];
    sim.rain = rain;
    sim.evaporation = evaporation;
    const initial = sim.volume(),
      out = [0, 0, 0, 0];
    let evaporated = 0;
    for (let t = 0; t < ticks; t++) {
      sim.step(DT);
      const rates = fluxes(sim);
      for (let j = 0; j < 4; j++) out[j] += rates[j] * DT;
      // Dry cells clamp to zero. Films drying in the last step contribute to
      // the residual along with floating point round-off.
      if (evaporation > 0) for (let i = 0; i < n * n; i++) if (sim.depth[i] > 0) evaporated += evaporation * DT;
    }
    const storage = sim.volume() - initial,
      add = ticks * DT * (supply + rain * n * n);
    const residual = add - storage - out.reduce((a, b) => a + b, 0) - evaporated;
    assert(Number.isFinite(residual));
    assert(Math.abs(residual) < Math.max(1, 0.005 * add), id + " " + stage + " balance " + residual);
    const rates = fluxes(sim),
      visible = trace(sim, 0.06),
      physical = trace(sim, 0);
    const view = sim.depth.slice();
    let shown = 0;
    for (let k = 0; k < view.length; k++) {
      view[k] = displayDepth(sim, k);
      if (view[k] !== sim.depth[k]) {
        assert(sim.depth[k] > 0.012 && sim.depth[k] <= 0.18);
        if (sim.depth[k] <= 0.06) shown++;
      }
    }
    const springs = sim.springs.map((sp) => {
      const physical = trace(sim, 0, [sp]),
        old = trace(sim, 0.06, [sp]),
        newView = trace(sim, 0.06, [sp], view);
      const sum = (route) => route.outlets.reduce((x, y) => x + y, 0);
      assert(newView.count >= old.count);
      return {
        index: sp.index,
        level: sim.terrain[sp.index] + sim.depth[sp.index],
        depth: sim.depth[sp.index],
        physical: sum(physical),
        before: sum(old),
        after: sum(newView),
        end: physical.end,
      };
    });
    if (stage === "flow" && id === "a5") {
      // At this ford a shallow cell has through-flow across two faces.
      // The current threshold cuts off the route to the outlet.
      const i = 209 * n + 23;
      assert(sim.depth[i] > 0 && sim.depth[i] < 0.06);
      assert(view[i] > 0.06);
      assert(springs[0].physical > 0 && springs[0].after > 0);
    }
    const exits = channels(sim);
    if (stage === "warm" && id === "b42") {
      assert(exits.some((c) => c.side === 2 && c.discharge > 50));
      assert(exits.some((c) => c.side === 3 && c.discharge > 10));
    }
    if (stage === "warm" && id === "a42") assert.equal(exits.filter((c) => c.side === 1).length, 1);
    if (stage === "flood") assert(storage > 0);
    if (stage === "recession") assert(storage < 0);
    const peaks = [0, 1, 2, 3].map((side) => {
      let at = 0,
        peak = 0;
      for (let i = 0; i < n; i++) {
        const q = -sim.inflow(side < 2 ? side * last : i, side < 2 ? i : (side - 2) * last, side);
        if (q > peak) {
          peak = q;
          at = i;
        }
      }
      return [at, peak];
    });
    rows.push({
      stage,
      cx,
      initial,
      storage,
      add,
      evaporated,
      out,
      residual,
      rates,
      peaks,
      visible,
      physical,
      springs,
      shown,
      exits,
    });
  }
  console.log(JSON.stringify({ id, rows }));
}
for (const id of process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["b42", "a42", "b3", "a9", "b777", "a777", "b5", "a5", "b913", "a913"])
  probe(id);
