// Play the untouched valley off both the render thread and the live simulation.
import { loadKernel } from "./reach/kernel.ts";
import { couple } from "./reach/year.ts";
import { act, advanceYear, createYear, type leftAlone } from "./year.ts";
import { RULE_STEPS } from "./tuning.ts";
import { recordRunoff, type Trace } from "./hud/runoff.ts";
import type { Loss } from "./contract.ts";

export type UntouchedLoss = Loss & { trace?: Trace };
export interface Comparison extends ReturnType<typeof leftAlone> {
  losses: UntouchedLoss[];
}

self.onmessage = async ({ data }: MessageEvent<number | {seed: number; bed: Float32Array}>) => {
  const seed = typeof data === "number" ? data : data.seed;
  // Play leftAlone's three starts once, sampling at rule ticks while the
  // incoming pipes are still available. The final depths can't tell us this.
  const year = createYear(seed);
  if (typeof data !== "number") couple(year, data.bed, await loadKernel());
  const { game } = year;
  const runoff = recordRunoff();
  while (game.mode !== "over") {
    if (game.mode === "planning") {
      act(year, { type: "start" });
      runoff.start();
    }
    advanceYear(year, RULE_STEPS);
    runoff.sample(year);
  }
  const traces = runoff.traces();
  const losses = game.losses.filter(l => l.kind === "home").map(loss => {
    const home = game.homes.find(h => h.x === loss.x && h.y === loss.y)!;
    return { ...loss, trace: traces[home.id] };
  });
  self.postMessage({ homesSaved: game.result!.homesSaved, losses } satisfies Comparison);
};
