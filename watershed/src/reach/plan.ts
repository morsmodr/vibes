import type { Challenge } from "../daily.ts";

export const version = { plan: 1, solver: "weathered-reach-2/stoplogs-1", scoring: "homes-grain-1" } as const;
export type Cell = { x: number; y: number };
export type Mark = Cell & { id: number; mark: number; standing: number; above: number };
/** What a short survey of drought and storm says is in danger: homes, and each field from 0 to 2. */
export type Forecast = { houses: number[]; fields: { dry: number; flood: number }[] };
export type Site = Cell & Forecast & {
  id: number;
  field: number;
  dx: number;
  dy: number;
  length: number;
  crest: number;
  direction: number;
  // Sparse sampled fringes from the independent drought and shower.
  pool: number[];
  exposed: number[];
};
export type Level = {
  seed: number;
  farms: Cell[];
  homes: Mark[];
  allowance: 1 | 2;
  alone: Forecast; // with no dam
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
/** The survey for the chosen dam, or for the valley with none. */
export const forecast = (level: Level, p: Plan): Forecast => level.sites.find((s) => s.id === p.site) ?? level.alone;
/**
 * What the player should expect under this plan: 0 no trouble forecast, 1 at risk, 2 likely lost.
 * How often each came true across 66 valleys is in DESIGN.md, "What first-time players misread".
 */
export function outlook(level: Level, p: Plan, kind: "home" | "field", id: number): 0 | 1 | 2 {
  const water = forecast(level, p);
  if (kind === "field") {
    const { dry, flood } = water.fields[id];
    return flood === 2 || dry === 2 ? 2 : dry || flood ? 1 : 0;
  }
  const h = level.homes[id];
  if (p.raised.includes(id)) return h.standing >= 5 ? 1 : 0;
  return water.houses.includes(id) ? 2 : h.mark ? 1 : 0;
}
/** What a dam does to the fields, against the same valley with no dam. */
export function effect(level: Level, p: Plan) {
  const { fields } = forecast(level, p);
  const count = (better: (now: Forecast["fields"][0], before: Forecast["fields"][0]) => boolean) =>
    fields.filter((f, i) => better(f, level.alone.fields[i])).length;
  const some = (n: number) => n + (n === 1 ? " field" : " fields");
  const eased = count((f, b) => f.dry < b.dry),
    drier = count((f, b) => f.dry > b.dry),
    drained = count((f, b) => f.flood < b.flood),
    wetter = count((f, b) => f.flood > b.flood),
    better = count((f, b) => f.dry < b.dry || f.flood < b.flood),
    worse = count((f, b) => f.dry > b.dry || f.flood > b.flood);
  // At most two lines: what gets better, then what gets worse.
  return (
    [
      better && (!drained ? "Eases drought" : !eased ? "Less flooding" : "Less drought or flooding") + " at " + some(better),
      worse && (!wetter ? "More drought" : !drier ? "More flooding" : "More drought or flooding") + " at " + some(worse),
    ].filter(Boolean).join("\n") || "Changes little at the fields"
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
