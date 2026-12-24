import pool from "./levels.json" with { type: "json" };
import { challengeOfSeed } from "../daily.ts";
import { landscapeOf } from "../view/landscape.ts";
import { match, version, type Level } from "./plan.ts";

if (Object.entries(version).some(([k, v]) => pool.version[k as keyof typeof version] !== v))
  throw Error("Outdated survey");
export const levels = pool.levels as Level[];
// Days with a fixed valley: those played before the calendar grew, and the January demo.
const FIXED: Record<number, number> = { 1: 20261220, 2: 20270102, 3: 20280101, 4: 20280102, 5: 20280106, 15: 42 };
// The first valley added when the calendar grew. The older ones have their turn again after the new ones.
const FIRST = 24;
// Keep the selected survey stable for the whole run, even over midnight.
export function resolve(request: number, practice: boolean) {
  const daily = practice ? null : challengeOfSeed(request);
  if (!practice && !daily) throw Error("Invalid UTC day");
  const region = levels.filter((l) => landscapeOf(l.seed) === landscapeOf(request));
  const seed = daily ? FIXED[daily.year] : request;
  const choice =
    levels.find((l) => l.seed === seed) ??
    // Every other day takes the next valley in order, so none repeats until all have had a day.
    (daily
      ? levels[(FIRST + daily.year - (daily.year > 15 ? 7 : 6)) % levels.length]
      : region[Math.abs(request) % region.length]);
  if (!choice) throw Error("No validated crossing");
  return match(choice, daily);
}
