// The run's weather: a seeded sequence of phases the player can see coming on the forecast bar.

import { seededRandom } from "./random.ts";

export type PhaseKind = "calm" | "rain" | "storm" | "drought";

export interface Phase {
  kind: PhaseKind;
  start: number; // run seconds
  end: number;
}

export const RUN_SECONDS = 300;
export const SEASON_SECONDS = 100;
export const SEASONS = ["Spring", "Summer", "Autumn"];
const OPENING_CALM = 30; // time to place farms before the first weather

/**
 * Rain and evaporation in depth units per sim second. Dryness is how fast fields away from
 * water wither (0: rain waters every field).
 */
export const WEATHER: Record<PhaseKind, { label: string; rain: number; evaporation: number; dryness: number }> = {
  calm: { label: "Calm", rain: 0, evaporation: 0.0004, dryness: 0.6 },
  rain: { label: "Rain", rain: 0.004, evaporation: 0.0002, dryness: 0 },
  storm: { label: "Storm", rain: 0.014, evaporation: 0, dryness: 0 },
  drought: { label: "Drought", rain: 0, evaporation: 0.002, dryness: 2.5 },
};

/**
 * Rain in each season, times WEATHER's rate. Spring's rain is gentle so the first storm shows
 * where water goes without deciding the year; autumn's storm is the real test.
 */
export const SEASON_RAIN = [0.6, 1, 1];

/** Rain falling at run second t, in depth units per sim second. */
export function rainAt(phases: Phase[], t: number): number {
  const season = Math.min(SEASONS.length - 1, Math.max(0, Math.floor(t / SEASON_SECONDS)));
  return WEATHER[phases[phaseAt(phases, t)].kind].rain * SEASON_RAIN[season];
}

// How likely each kind is in each season: a wet spring, a dry summer, a stormy autumn.
const ODDS: Record<PhaseKind, number>[] = [
  { calm: 2, rain: 4, storm: 2, drought: 0.5 },
  { calm: 2, rain: 1, storm: 1, drought: 4 },
  { calm: 1, rain: 3, storm: 3, drought: 1 },
];

export function forecast(seed: number): Phase[] {
  const rand = seededRandom(seed * 104729 + 3);
  const phases: Phase[] = [{ kind: "calm", start: 0, end: OPENING_CALM }];
  let t = OPENING_CALM;
  while (t < RUN_SECONDS) {
    const odds = { ...ODDS[Math.min(SEASONS.length - 1, Math.floor(t / SEASON_SECONDS))] };
    odds[phases[phases.length - 1].kind] = 0; // never the same weather twice in a row
    const total = Object.values(odds).reduce((a, b) => a + b, 0);
    let pick = rand() * total;
    const season = Math.floor(t / SEASON_SECONDS);
    const seasonEnd = (season + 1) * SEASON_SECONDS;
    const stormYet = phases.some((p) => p.kind === "storm" && p.start >= season * SEASON_SECONDS);
    if (season === SEASONS.length - 1 && !stormYet && seasonEnd - t < 40) pick = Infinity; // autumn always brings a storm
    let kind: PhaseKind = "calm";
    for (const k of Object.keys(odds) as PhaseKind[]) {
      pick -= odds[k];
      if (pick <= 0) { kind = k; break; }
    }
    if (pick === Infinity) kind = "storm";
    const length = kind === "storm" ? 8 + rand() * 8 : 12 + rand() * 20;
    const end = Math.min(RUN_SECONDS, t + length);
    phases.push({ kind, start: t, end: RUN_SECONDS - end < 6 ? RUN_SECONDS : end });
    t = phases[phases.length - 1].end;
  }
  return phases;
}

export function phaseAt(phases: Phase[], t: number): number {
  for (let i = 0; i < phases.length; i++) if (t < phases[i].end) return i;
  return phases.length - 1;
}
