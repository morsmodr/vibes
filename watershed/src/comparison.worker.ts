// Play the untouched valley off both the render thread and the live simulation.
import { withSurveyKernel } from "./sim.ts";
import { loadKernels } from "./reach/kernel.ts";
import { couple } from "./reach/year.ts";
import { act, advanceYear, createYear, type leftAlone } from "./year.ts";
import { RULE_STEPS } from "./tuning.ts";
import { recordRunoff, type Trace } from "./hud/runoff.ts";
import type { Loss } from "./contract.ts";

export type UntouchedLoss = Loss & { trace?: Trace };
export interface Comparison extends ReturnType<typeof leftAlone> {
  losses: UntouchedLoss[];
}

// Keep the optional result comparison from competing with a late live
// river. Hints expire even if a tab is hidden or a season has finished.
let yieldUntil = 0;
self.onmessage = async ({ data }: MessageEvent<{ seed: number; bed: Float32Array } | "yield">) => {
  if (data === "yield") {
    yieldUntil = performance.now() + 120;
    return;
  }
  const { seed, bed } = data;
  // Play leftAlone's three starts once, sampling at rule ticks while the
  // incoming pipes are still available. The final depths can't tell us this.
  const kernels = await loadKernels();
  const year = withSurveyKernel(kernels?.survey, () => createYear(seed));
  couple(year, bed, kernels?.live);
  const { game } = year;
  const runoff = recordRunoff();
  let nextYield = performance.now() + 40;
  while (game.mode !== "over") {
    if (game.mode === "planning") {
      act(year, { type: "start" });
      runoff.start();
    }
    advanceYear(year, RULE_STEPS);
    runoff.sample(year);
    if (performance.now() >= nextYield) {
      // Give queued pressure hints a chance to arrive. Only wall time
      // changes here. Rules and traces still sample every rule tick.
      await new Promise(resolve => setTimeout(resolve, 0));
      while (performance.now() < yieldUntil)
        await new Promise(resolve => setTimeout(resolve, yieldUntil - performance.now()));
      nextYield = performance.now() + 40;
    }
  }
  const traces = runoff.traces();
  const losses = game.losses.filter(l => l.kind === "home").map(loss => {
    const home = game.homes.find(h => h.x === loss.x && h.y === loss.y)!;
    return { ...loss, trace: traces[home.id] };
  });
  self.postMessage({ homesSaved: game.result!.homesSaved, losses } satisfies Comparison);
};
