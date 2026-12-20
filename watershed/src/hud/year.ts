// The year as one curve: water arriving rises above the line, water leaving falls below it.
// Drawn from the rates the rules use, so the picture cannot disagree with the game.

import { RUN_SECONDS, WEATHER, type Phase, type PhaseKind } from "../weather.ts";

export const YEAR_WIDTH = RUN_SECONDS; // one unit across per run second
export const YEAR_HEIGHT = 58;
export const YEAR_BASE = 41; // the line: 40 units of room above for rain, 16 below for drying

const UP = 40;
const EASE = 2.2; // run seconds the curve takes to turn into the next weather

const net = (kind: PhaseKind) => WEATHER[kind].rain - WEATHER[kind].evaporation;
const WETTEST = Math.max(...(Object.keys(WEATHER) as PhaseKind[]).map(net));

/** -1 to 1. Square-root scale, so drying stays readable beside a storm. */
const level = (kind: PhaseKind) => Math.sign(net(kind)) * Math.sqrt(Math.abs(net(kind)) / WETTEST);

/** The filled outline above the line (sign 1) or below it (sign -1). */
function outline(phases: Phase[], sign: 1 | -1) {
  let d = `M0 ${YEAR_BASE}`;
  let prev = YEAR_BASE;
  for (const p of phases) {
    const y = +(YEAR_BASE - Math.max(0, level(p.kind) * sign) * UP * sign).toFixed(2);
    const a = +p.start.toFixed(2);
    d += ` C${a + EASE} ${prev} ${a + EASE} ${y} ${a + EASE * 2} ${y} L${+p.end.toFixed(2)} ${y}`;
    prev = y;
  }
  return `${d} L${YEAR_WIDTH} ${YEAR_BASE} Z`;
}

export const yearPaths = (phases: Phase[]) => ({ wet: outline(phases, 1), dry: outline(phases, -1) });
