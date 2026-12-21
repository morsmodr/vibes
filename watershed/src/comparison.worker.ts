import { loadKernels } from "./reach/kernel.ts";
import { advance, control, prepare } from "./reach/season.ts";
import { resolve } from "./reach/calendar.ts";
import type { Score } from "./reach/plan.ts";
import type { Loss } from "./contract.ts";
import type { Trace } from "./hud/runoff.ts";

export type UntouchedLoss = Loss & { trace?: Trace };
export type Comparison = Score & { challenge: string; losses: UntouchedLoss[] };
let yieldUntil = 0;
self.onmessage = async ({ data }: MessageEvent<{ request: number; practice: boolean } | "yield">) => {
  if (data === "yield") {
    yieldUntil = performance.now() + 120;
    return;
  }
  try {
    const m = resolve(data.request, data.practice);
    const { run } = prepare(m, await loadKernels());
    control(run);
    while (!run.game.ended) {
      advance(run, 120);
      do {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, yieldUntil - performance.now())));
      } while (performance.now() < yieldUntil);
    }
    self.postMessage({ ...run.game.result!, challenge: m.id, losses: run.game.losses } satisfies Comparison);
  } catch {
    self.postMessage(null);
  }
};
