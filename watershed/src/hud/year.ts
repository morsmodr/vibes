// The year as one curve: water arriving rises above the line, water leaving falls below it.
// Drawn from the rates the rules use, so the picture cannot disagree with the game.

import { RUN_SECONDS, SEASON_RAIN, SEASON_SECONDS, WEATHER, type Phase } from "../weather.ts";

export const YEAR_WIDTH = RUN_SECONDS; // one unit across per run second
export const YEAR_HEIGHT = 58;
export const YEAR_BASE = 41; // the line: 40 units of room above for rain, 16 below for drying

const UP = 40;
const EASE = 2.2; // run seconds the curve takes to turn into the next weather

export const MAX_RAIN = WEATHER.storm.rain * Math.max(...SEASON_RAIN);

/** -1 to 1. Square-root scale, so drying stays readable beside a storm. */
function level({ start, kind }: Phase) {
  const { rain, evaporation } = WEATHER[kind];
  const net = rain * SEASON_RAIN[Math.floor(start / SEASON_SECONDS)] - evaporation;
  return Math.sign(net) * Math.sqrt(Math.abs(net) / MAX_RAIN);
}

/** The filled outline above the line (sign 1) or below it (sign -1). */
function outline(phases: Phase[], sign: 1 | -1) {
  let d = `M0 ${YEAR_BASE}`;
  let prev = YEAR_BASE;
  for (const p of phases) {
    const y = +(YEAR_BASE - Math.max(0, level(p) * sign) * UP * sign).toFixed(2);
    const a = +p.start.toFixed(2);
    const ease = Math.min(EASE, (p.end - p.start) / 2);
    d += ` C${a + ease} ${prev} ${a + ease} ${y} ${a + ease * 2} ${y} L${+p.end.toFixed(2)} ${y}`;
    prev = y;
  }
  return `${d} L${YEAR_WIDTH} ${YEAR_BASE} Z`;
}

export function yearPaths(phases: Phase[]) {
  // A shower that continues across a planning pause changes rate at that boundary.
  const parts = phases.flatMap(p => {
    const end = (Math.floor(p.start / SEASON_SECONDS) + 1) * SEASON_SECONDS;
    return end < p.end ? [{ ...p, end }, { ...p, start: end }] : [p];
  });
  return { wet: outline(parts, 1), dry: outline(parts, -1) };
}
