// Revisit shallow channel flags on the original and coupled solvers. A
// directed path is evidence of instantaneous transfer, not parcel tracking.
import { Catchment, pad } from "../src/reach/domain.ts";
import { createWorld, DT } from "../src/game.ts";
import { brush } from "../src/terrain.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { WEATHER } from "../src/weather.ts";
import { displayDepth } from "../src/view/channel.ts";
import assert from "node:assert/strict";
function routes(sim, offset, mode) {
  const n = sim.n,
    seen = new Uint8Array(n * n),
    q = [];
  const wet = (i) =>
    mode === 0 ? sim.depth[i] > 0.00001 : mode === 1 ? sim.depth[i] > 0.06 : displayDepth(sim, i) > 0.06;
  for (const sp of sim.springs)
    if (wet(sp.index)) {
      q.push(sp.index);
      seen[sp.index] = 1;
    }
  const exits = [0, 0, 0, 0];
  for (let k = 0; k < q.length; k++) {
    const i = q[k],
      x = i % n,
      y = Math.floor(i / n);
    for (const [side, j] of [i - 1, i + 1, i - n, i + n].entries()) {
      const rate = -sim.inflow(x, y, side);
      if (rate <= 1e-5) continue;
      if ([x - offset, 255 + offset - x, y - offset, 255 + offset - y][side] === 0) exits[side] += rate;
      else if (!seen[j] && wet(j)) {
        seen[j] = 1;
        q.push(j);
      }
    }
  }
  return exits;
}
for (const id of process.argv.slice(2)) {
  const seed = landscapeSeed(+id.slice(1), id[0] === "b" ? "basin" : "alpine");
  const old = createWorld(256, seed).sim;
  const c = new Catchment(seed);
  c.warm();
  let x = 128;
  for (let i = 8; i < 248; i++) if (old.depth[170 * 256 + i] > old.depth[170 * 256 + x]) x = i;
  for (const [phase, weather, count] of [
    ["warm", "calm", 0],
    ["flow", "calm", 600],
    ["storm", "storm", 480],
    ["recession", "drought", 900],
    ["fill", "calm", 240],
    ["dig", "calm", 240],
  ]) {
    if (phase === "fill" || phase === "dig") {
      const delta = phase === "fill" ? 2.5 : -3.4;
      brush(old.terrain, 256, x, 170, 4, delta);
      c.edit(x, 170, delta);
    }
    c.weather(weather);
    c.run(count);
    old.rain = WEATHER[weather].rain;
    old.evaporation = WEATHER[weather].evaporation;
    old.step(DT, count);
    for (const [sim, offset] of [
      [old, 0],
      [c.sim, pad],
    ]) {
      const [signed, visible, film] = [0, 1, 2].map((mode) => routes(sim, offset, mode));
      const sum = (a) => a.reduce((a, b) => a + b, 0);
      if (id === "a5" && !offset && phase === "flow") {
        const f = 209 * 256 + 23;
        assert(sim.depth[f] < 0.06 && displayDepth(sim, f) > 0.06);
        assert(sim.inflow(23, 209, 0) > 0.5 && sim.inflow(23, 209, 3) < -0.5);
      }
      console.log(
        JSON.stringify({
          id,
          phase,
          offset,
          signed,
          shown: sum(visible),
          corrected: sum(film),
          physical: sum(signed),
        }),
      );
    }
  }
}
