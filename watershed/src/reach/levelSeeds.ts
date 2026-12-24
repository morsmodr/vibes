// Tiny (~1 kB) synchronous seed index mirroring src/reach/levels.json so index.html
// can resolve the valley seed and Alpine/Basin palette at t = 0 ms without blocking
// firstPaint() behind the 203 kB full levels.json download. Verified by tests/coldload.test.ts.
import { challengeOfSeed } from "../daily.ts";
import { landscapeOf } from "../view/landscape.ts";

export const LEVEL_SEEDS: readonly number[] = [
  42, 7668520166, 20261220, 20270102, 20280101, 20280102, 20280106, 20280111, 20280115, 20280116,
  20280125, 20280130, 20280203, 20280207, 20280304, 20280318, 20280330, 20280403, 20280417, 20280419,
  20280422, 20280430, 20280507, 20280510, 91943, 5126274832, 92029, 92031, 92262, 5537154924,
  92541, 92748, 5651935502, 92778, 92782, 6851177710, 92819, 92897, 92940, 6876729681,
  93002, 93020, 7257725019, 93030, 20280515, 7286179801, 20280523, 20280524, 20280606, 7381880492,
  20280612, 20280613, 7383416725, 20280617, 20280619, 7613760140, 20280623, 20280625, 20280627, 7786997829,
  20280630, 20280709, 7820617955, 20280714, 20280723, 7848241954, 20280724, 20280725, 20280726, 7935756915,
  20280730, 20280731, 7974887675, 20280802, 20280811, 8008681335, 20280813, 20280818, 20280824, 8075441751,
  20280908, 20280913, 8165977098, 20280920, 20280926, 8358311645, 20281005, 20281006, 20281009, 8376811092,
  20281011, 20281012, 8395304882, 20281019, 20281020, 8406098435, 20281103, 20281106, 20281111, 8473450605,
  20281121, 20281123, 8478548676, 20281207, 20281222, 8490408162, 20281223, 20281225, 20281229, 8532979306,
  20281231,
];

// Mirrors calendar.ts FIXED & FIRST constants identically.
const FIXED: Record<number, number> = { 1: 20261220, 2: 20270102, 3: 20280101, 4: 20280102, 5: 20280106, 15: 42 };
const FIRST = 24;

export function resolveSeed(request: number, practice: boolean): number {
  const daily = practice ? null : challengeOfSeed(request);
  if (!practice && !daily) throw Error("Invalid UTC day");
  const region = LEVEL_SEEDS.filter((s) => landscapeOf(s) === landscapeOf(request));
  const seed = daily ? FIXED[daily.year] : request;
  const choice =
    LEVEL_SEEDS.find((s) => s === seed) ??
    (daily
      ? LEVEL_SEEDS[(FIRST + daily.year - (daily.year > 15 ? 7 : 6)) % LEVEL_SEEDS.length]
      : region[Math.abs(request) % region.length]);
  if (choice === undefined) throw Error("No validated crossing");
  return choice;
}
