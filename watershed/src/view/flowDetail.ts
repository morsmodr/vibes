import { riverWaves } from "./river-waves.ts";
import { wakeField, type Body, type Flow } from "./high-water/wake.ts";
import type { Site } from "../reach/plan.ts";
import { SEASON_STEPS } from "../tuning.ts";
import { STEPS_PER_SECOND } from "../reach/constants.ts";
import { mergeWake, unpack, type Detail } from "./flowUnpack.ts";
export { mergeWake, unpack, type Detail };

export const interval = STEPS_PER_SECOND / 30;
// At 240 Hz this samples every other gameplay rule tick. The worker keeps
// only the newest packet, independent of the renderer's buffer returns.
export function surface(n:number, seed:number, bodies:Body[], gate:Site) {
  const waves = riverWaves(n,seed);
  const wake = wakeField(n,seed,bodies,gate);
  return (frame:Flow, tick:number): Detail => {
    const fraction = Math.min(1, Math.max(0, (tick - 2*SEASON_STEPS + 1)/108));
    return {tick, waves:waves.advance(frame,1), wake:wake.advance(frame,1,false,fraction)};
  };
}
