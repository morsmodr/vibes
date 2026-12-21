// Solve each spring once at the original fixed timestep. Only numerical
// state is passed to the renderer. No pixels, camera poses or textures here.
import { act, advanceYear, createYear, STEPS_PER_RUN_SECOND, type RuleAction } from "../../year.ts";
import type { YearState } from "../../contract.ts";
import { packCurrent } from "../current.ts";
import { landscapeOf } from "../landscape.ts";
import { start, end, forecastTime } from "./timing.ts";

export type Sample = { game: YearState; depth: Float32Array; current: Uint8Array };
export type Message =
  | { type: "land"; terrain: Float32Array; initial: Sample; edits: Float32Array[] }
  | { type: "flow"; sample: Sample; progress: number };

self.onmessage = ({ data: seed }: MessageEvent<number>) => {
  const basin = landscapeOf(seed) === "basin";
  const year = createYear(seed);
  const { sim, game } = year;
  function apply(action: RuleAction) {
    const result = act(year, action);
    if ("problem" in result) throw Error(result.problem);
  }
  function sample(): Sample {
    const current = new Uint8Array(sim.depth.length * 2);
    packCurrent(sim, current);
    return { game, depth: sim.depth.slice(), current };
  }
  if (basin) apply({ type: "plant", x: 158, y: 230 });
  const initial = sample();
  const terrain = sim.terrain.slice();
  const edits: Float32Array[] = [];
  if (!basin) {
    const h = game.homes[1];
    for (let k = 0; k < 26; k++) {
      const a = .16 + k * .126;
      apply({ type: "fill", x: h.x + 7.5 * Math.cos(a), y: h.y + 7.5 * Math.sin(a), radius: 4, amount: .7 });
      edits.push(sim.terrain.slice());
    }
  }
  self.postMessage({ type: "land", terrain, initial, edits } satisfies Message);
  apply({ type: "start" });
  const first = start(basin)*10, last = end(basin)*10;
  for (let tick = first; tick <= last; tick++) {
    const target = forecastTime(basin, tick/10);
    advanceYear(year, Math.round(target * STEPS_PER_RUN_SECOND) - year.played);
    const state = sample();
    self.postMessage({ type: "flow", sample: state, progress: (tick-first)/(last-first) } satisfies Message,
      { transfer: [state.depth.buffer, state.current.buffer] });
  }
  self.close();
};
