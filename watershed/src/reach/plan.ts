import type { Challenge } from "../daily.ts";

export const version = { plan: 1, solver: "weathered-reach-2/stoplogs-1", scoring: "homes-grain-1" } as const;
export type Cell = { x: number; y: number };
export type Mark = Cell & { id: number; mark: number; standing: number; above: number };
export type Site = Cell & {
  id: number;
  field: number;
  dx: number;
  dy: number;
  length: number;
  crest: number;
  direction: number;
  houses: number[];
  fields: { dry: number; flood: number }[];
  // Sparse sampled fringes from the independent drought and shower.
  pool: number[];
  exposed: number[];
};
export type Level = {
  seed: number;
  farms: Cell[];
  homes: Mark[];
  allowance: 1 | 2;
  sites: Site[];
};
export type Match = { id: string; level: Level; daily: Challenge | null };
export type Plan = { site: number | null; raised: number[] };
export type Start = Plan & typeof version & { type: "start"; challenge: string; seed: number };
export type Score = { homesSaved: number; harvest: number };
export const compare = (a: Score, b: Score) => b.homesSaved - a.homesSaved || b.harvest - a.harvest;
export function match(level: Level, daily: Challenge | null): Match {
  return {
    id: [version.plan, version.solver, version.scoring, daily?.day ?? "practice", level.seed].join("/"),
    level,
    daily,
  };
}
export function action(m: Match, p: Plan): Start {
  return {
    ...version,
    type: "start",
    challenge: m.id,
    seed: m.level.seed,
    site: p.site,
    raised: [...p.raised].sort((a, b) => a - b),
  };
}
export function valid(m: Match, a: Start) {
  return (
    a?.type === "start" &&
    a.plan === version.plan &&
    a.solver === version.solver &&
    a.scoring === version.scoring &&
    a.challenge === m.id &&
    a.seed === m.level.seed &&
    m.level.sites.some((s) => s.id === a.site) &&
    Array.isArray(a.raised) &&
    a.raised.length <= m.level.allowance &&
    new Set(a.raised).size === a.raised.length &&
    Array.from(a.raised).every((id) => m.level.homes.some((h) => h.id === id))
  );
}
export function change(level: Level, p: Plan, kind: "home" | "site", id: number): Plan {
  if (kind === "site") return level.sites.some((s) => s.id === id) ? { ...p, site: p.site === id ? null : id } : p;
  if (!level.homes.some((h) => h.id === id)) return p;
  if (p.raised.includes(id)) return { ...p, raised: p.raised.filter((i) => i !== id) };
  return p.raised.length < level.allowance ? { ...p, raised: [...p.raised, id] } : p;
}
export function point(s: Site, i: number): Cell {
  return { x: s.x + i * s.dx, y: s.y + i * s.dy };
}
export function centre(s: Site) {
  return point(s, (s.length - 1) / 2);
}
export const index = (c: Cell) => c.y * 256 + c.x;
