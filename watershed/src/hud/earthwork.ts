import type { YearState } from "../contract.ts";
import { FARM_RADIUS } from "../farms.ts";
import type { Cell, Trace } from "./runoff.ts";

export const DETAIL_RADIUS = 4;
export type Stroke = "fill" | "dig";
export type Ground = {
  n: number;
  height(x: number, y: number): number;
  depth(x: number, y: number): number;
};

// Suggestions are brush centres. Keep the whole brush off buildings and
// crops, and never suggest cutting through a river to drain a home.
export function suggest(home: Cell, trace: Trace | undefined, game: YearState, ground: Ground) {
  const { height, depth, n } = ground;
  const at = (a: number, r: number) => ({ x: home.x + Math.cos(a) * r, y: home.y + Math.sin(a) * r });
  const level = (p: Cell) => height(p.x, p.y);
  const base = level(home);
  const legal = (p: Cell) =>
    Math.min(p.x, p.y, n - 1 - p.x, n - 1 - p.y) >= DETAIL_RADIUS &&
    game.homes.every(h => Math.hypot(h.x - p.x, h.y - p.y) >= DETAIL_RADIUS + 2) &&
    game.farms.every(f => Math.hypot(f.x - p.x, f.y - p.y) >= DETAIL_RADIUS + FARM_RADIUS);
  function wet(p: Cell, radius: number) {
    for (let y = Math.ceil(p.y - radius); y <= p.y + radius; y++) {
      for (let x = Math.ceil(p.x - radius); x <= p.x + radius; x++) {
        if ((x - p.x) ** 2 + (y - p.y) ** 2 <= radius ** 2 && depth(x, y) >= .25) return true;
      }
    }
    return false;
  }
  const dropX = height(home.x + 11, home.y) - height(home.x - 11, home.y);
  const dropY = height(home.x, home.y + 11) - height(home.x, home.y - 11);
  const slope = Math.atan2(dropY, dropX);
  const entry = trace?.path.slice().reverse().find(p => Math.hypot(p.x - home.x, p.y - home.y) >= 8);
  const approach = entry ? Math.atan2(entry.y - home.y, entry.x - home.x) : slope;
  const result: Record<Stroke, Cell[]> = { fill: [], dig: [] };
  let bankScore = -Infinity, drainScore = -Infinity;
  for (let i = 0; i < 32; i++) {
    const angle = i * Math.PI / 16;
    const uphill = Math.cos(angle - slope);
    // A crescent across the uphill approach, always open below.
    if (uphill > .4 && level(at(angle, 11)) > base) {
      const arc: Cell[] = [];
      // Shorten either end to stop before a field, building or channel.
      for (const sign of [-1, 1]) for (let k = sign < 0 ? 0 : 1; k <= 10; k++) {
        const p = at(angle + sign * k * .115, 8.5);
        if (!legal(p) || wet(p, 1.5)) break;
        if (sign < 0) arc.unshift(p);
        else arc.push(p);
      }
      const score = uphill + (entry ? 1.5 * Math.cos(angle - approach) : 0) + arc.length / 20;
      if (score > bankScore && arc.length >= 11) {
        result.fill = arc;
        bankScore = score;
      }
    }
    if (uphill >= 0) continue;
    // Seek a lower, dry outlet. Penalize intervening ridges and avoid
    // directing water at another building or cutting into the mapped inflow.
    const line: Cell[] = [];
    let rise = 0;
    for (let r = 6.5; r <= 19; r++) {
      const p = at(angle, r);
      if (!legal(p) || wet(p, DETAIL_RADIUS + .5)) break;
      if (game.homes.some(h => (h.x !== home.x || h.y !== home.y) && Math.hypot(h.x - p.x, h.y - p.y) < 10)) break;
      if (trace?.path.some(q => Math.hypot(q.x - p.x, q.y - p.y) < DETAIL_RADIUS)) break;
      const drop = base - level(p);
      rise = Math.max(rise, -drop);
      if (rise > 1.5) break;
      line.push(p);
      const score = drop / r - rise * .2 - uphill * .1;
      if (line.length >= 6 && drop > .4 && level(p) < level(line[0]) && score > drainScore) {
        result.dig = line.slice();
        drainScore = score;
      }
    }
  }
  return result;
}
