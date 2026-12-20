// The earth budget (issue 12): one allowance for the year. Digging, filling and the ground a
// field flattens all draw from it. Earth is priced by how much ground actually moved, so digging
// and filling both cost, reversing a stroke costs again, and splitting a stroke saves nothing.

import type { Rect } from "./terrain.ts";

export interface SoilBudget {
  limit: number; // world volume (height units × cells at 256²) the player may move this year
  used: number;
}

/** Copies the cells of rect out of an n×n grid, row by row. */
export function patch(grid: Float32Array, n: number, rect: Rect): Float32Array {
  const out = new Float32Array(rect.w * rect.h);
  for (let r = 0; r < rect.h; r++) {
    const from = (rect.y0 + r) * n + rect.x0;
    out.set(grid.subarray(from, from + rect.w), r * rect.w);
  }
  return out;
}

/** Earth moved between two matching patches of ground: the sum of every cell's height change. */
export function earthCost(before: Float32Array, after: Float32Array): number {
  if (before.length !== after.length) throw new RangeError("Patches must match");
  let cost = 0; // a double, so many tiny strokes add up exactly as they moved the ground
  for (let i = 0; i < before.length; i++) cost += Math.abs(after[i] - before[i]);
  return cost;
}

/** The budget after spending cost, or null if it can't be paid for. Does not change its input. */
export function trySpend(budget: SoilBudget, cost: number): SoilBudget | null {
  if (!(cost >= 0) || !Number.isFinite(cost)) throw new RangeError("Cost must be a finite amount of earth");
  const used = budget.used + cost;
  return used <= budget.limit ? { limit: budget.limit, used } : null;
}
