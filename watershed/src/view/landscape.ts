import { forecast } from "../weather.ts";

// A practice key carries the landscape through the existing worker and replay
// seed. UTC date seeds and ordinary uint32 practice keys are unchanged.
const BASIN = 2 ** 32;
export type Landscape = "alpine" | "basin";

export function landscapeOf(seed: number): Landscape {
  return seed >= BASIN && seed < 2 * BASIN ? "basin" : "alpine";
}

export function landscapeSeed(seed: number, landscape: string | null) {
  if (landscape === "alpine") return landscapeOf(seed) === "basin" ? seed >>> 0 : seed;
  if (landscape !== "basin" || landscapeOf(seed) === "basin") return seed;
  // Select a dry, storm-punctuated year from the existing rule forecasts.
  // Save its exact key, so a replay needs no browser or query parameters.
  let best = -Infinity, key = 0;
  for (let k = 0; k < 12; k++) {
    const candidate = BASIN + (Math.imul(seed, 2654435761) + Math.imul(k, 2246822519) >>> 0);
    let score = 0;
    for (const phase of forecast(candidate)) {
      const duration = phase.end - phase.start;
      if (phase.kind === "drought") score += duration;
      if (phase.kind === "rain") score -= duration;
      if (phase.kind === "storm") score += 16 - duration;
    }
    if (score > best) { best = score; key = candidate; }
  }
  return key;
}
