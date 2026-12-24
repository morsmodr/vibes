import { waterOnHome, type Home } from "../houses.ts";
import { updateFarms, type Farm } from "../farms.ts";
import { DT } from "../game.ts";
import type { Loss } from "../contract.ts";
import { HOME, RULE_STEPS, SANDBAGS, SEASON_STEPS } from "../tuning.ts";
import { forecast, phaseAt, rainAt, SEASON_SECONDS, SEASONS, WEATHER } from "../weather.ts";
import { withSurveyKernel } from "../sim.ts";
import { act, createYear, N, STEPS_PER_RUN_SECOND, type YearRun } from "../year.ts";
import { couple, PlayableWater } from "./year.ts";
import type { CatchmentSnapshot } from "./domain.ts";
import type { PreparedSurveyBase, Survey } from "./survey.ts";
import type { Kernel } from "./kernel.ts";
import { action, index, point, valid, type Cell, type Match, type Score, type Site, type Start } from "./plan.ts";

export type Cottage = Home & { raised: boolean; light: number };
export type Field = Farm & { id: number; grain: number };
export interface State {
  homes: Cottage[];
  farms: Field[];
  losses: Loss[];
  sandbags: number;
  mode: "planning" | "playing" | "over";
  season: number;
  time: number;
  ended: boolean;
  harvest: number;
  result: Score | null;
}
export type Kernels = { survey: Kernel; live: Kernel };
export function warmYear(seed: number, kernels?: Kernels) {
  return withSurveyKernel(kernels?.survey, () => createYear(seed, { skipFertility: true }));
}
type Warmup = { year: YearRun; fine?: Float32Array; mesh?: Survey; preparedSurvey?: PreparedSurveyBase };
export function surveyYear(seed: number, kernels?: Kernels, warm?: Warmup) {
  const year = warm?.year ?? warmYear(seed, kernels);
  if (year.seed !== seed) throw Error("Valley seed mismatch");
  const { sim, mesh } = couple(year, undefined, kernels?.live, undefined, warm?.fine, warm?.mesh, warm?.preparedSurvey);
  return { year, sim, mesh: mesh! };
}
export function plant(year: YearRun, cell: Cell) {
  const result = act(year, { type: "plant", x: cell.x, y: cell.y });
  return !("problem" in result);
}
export function prepare(m: Match, kernels?: Kernels, warm?: Warmup) {
  const world = surveyYear(m.level.seed, kernels, warm);
  const { year } = world;
  if (
    m.level.farms.length !== 5 ||
    year.game.homes.length !== 5 ||
    !year.game.homes.every((h, i) => h.id === m.level.homes[i]?.id && index(h) === index(m.level.homes[i])) ||
    !m.level.farms.every((f) => plant(year, f))
  )
    throw Error("Valley survey mismatch");
  return { ...world, run: makeRun(m, year, world.sim) };
}
export function makeRun(match: Match, year: YearRun, sim: PlayableWater) {
  const game: State = {
    homes: (year.game.homes as Home[]).map((h) => ({ ...h, raised: false, light: 0 })),
    // Render-only row bearings come from atan2. Canonicalize its last bit
    // across JS engines at the same precision as the vertex positions.
    farms: year.game.farms.map((f, id) => ({
      ...f,
      id,
      grain: 0,
      plot: f.plot && { ...f.plot, angle: Math.fround(f.plot.angle) },
    })),
    season: 0,
    mode: "planning",
    time: 0,
    ended: false,
    result: null,
    harvest: 0,
    losses: [],
    sandbags: SANDBAGS.count,
  };
  return {
    match,
    game,
    sim,
    phases: year.phases,
    played: 0,
    bed: sim.terrain.slice(),
    record: undefined as Start | undefined,
    site: undefined as Site | undefined,
  };
}
export interface SpringSnapshot {
  catchment: CatchmentSnapshot;
  homes: Cottage[];
  farms: Field[];
}

export function snapshotRun(run: Run): SpringSnapshot {
  if (run.game.mode !== "planning") throw new Error("Spring snapshot requires planning state");
  return {
    catchment: run.sim.reach.snapshot(),
    homes: run.game.homes.map((h) => ({ ...h })),
    farms: run.game.farms.map((f) => ({ ...f, plot: f.plot && { ...f.plot } })),
  };
}

export function restoreRun(match: Match, snap: SpringSnapshot, kernel?: Kernel) {
  const sim = PlayableWater.fromSnapshot(snap.catchment, kernel);
  const game: State = {
    homes: snap.homes.map(({ sandbag: _, ...h }) => ({ ...h, raised: false, light: 0, loss: null, wet: 0 })),
    farms: snap.farms.map(({ cause: _, ...f }, id) => ({
      ...f,
      id,
      grain: 0,
      plot: f.plot && { ...f.plot, angle: Math.fround(f.plot.angle) },
    })),
    season: 0,
    mode: "planning",
    time: 0,
    ended: false,
    result: null,
    harvest: 0,
    losses: [],
    sandbags: SANDBAGS.count,
  };
  const run: Run = {
    match,
    game,
    sim,
    phases: forecast(match.level.seed),
    played: 0,
    bed: sim.terrain.slice(),
    record: undefined as Start | undefined,
    site: undefined as Site | undefined,
  };
  return { run, sim };
}
export type Run = ReturnType<typeof makeRun>;
export function section(s: Site) {
  return { x0: s.x, y0: s.y, w: 1 + s.dx * (s.length - 1), h: 1 + s.dy * (s.length - 1) };
}
// A single row of removable stoplogs. Raising the sill displaces no mass
// from the solve. Existing water and momentum redistribute under gravity.
export function barrier(run: Run, site: Site, closed: boolean) {
  for (let j = 0; j < site.length; j++) {
    const i = index(point(site, j));
    run.sim.terrain[i] = closed ? site.crest : run.bed[i];
  }
  run.sim.terrainChanged(section(site));
}
export function start(run: Run, a: Start) {
  if (run.game.mode !== "planning" || !valid(run.match, a)) return false;
  const site = run.match.level.sites.find((s) => s.id === a.site)!;
  run.record = action(run.match, a);
  run.site = site;
  barrier(run, site, true);
  for (const h of run.game.homes) h.raised = a.raised.includes(h.id);
  run.game.mode = "playing";
  return true;
}
// Only the comparison worker uses this entry. It has the same planted
// survey, weather and automatic protection, with no wall or foundations.
export function control(run: Run) {
  if (run.game.mode !== "planning") throw Error("Year already running");
  run.game.mode = "playing";
}
const seconds = RULE_STEPS / STEPS_PER_RUN_SECOND;
export const threshold = (h: Cottage) => HOME.floodDepth + Number(h.raised) + (h.sandbag ?? 0);
export function exposure(h: Cottage, d: number, end: boolean) {
  if (h.loss) return false;
  const limit = threshold(h);
  h.wet = d >= limit ? h.wet + seconds : Math.max(0, h.wet - seconds);
  const x = Math.max(0, Math.min(1, (d / limit - 0.25) / 0.75));
  const risk = Math.sqrt(x * x * (3 - 2 * x));
  h.light = end ? 0 : risk + (h.light - risk) * Math.exp(-(risk > h.light ? 18 : 5) / 60);
  return h.wet >= HOME.floodSeconds - 1e-9;
}
export function protect(g: Pick<State, "homes" | "sandbags">, tick: number) {
  if (!g.sandbags || tick % 15 || tick % (SEASON_STEPS / RULE_STEPS) === 0) return;
  const home = g.homes.find((h) => !h.loss && !h.sandbag && h.light >= 0.9);
  if (home) {
    home.sandbag = SANDBAGS.height;
    g.sandbags--;
  }
}
export function advance(run: Run, count: number, sample?: (run: Run) => void) {
  const { sim, game: g, phases } = run;
  if (count !== Infinity && !Number.isSafeInteger(count)) throw Error("Invalid water steps");
  while (count > 0 && g.mode === "playing") {
    const steps = Math.min(count, RULE_STEPS - (run.played % RULE_STEPS));
    const weather = WEATHER[phases[phaseAt(phases, g.time)].kind];
    sim.rain = rainAt(phases, g.time);
    sim.evaporation = weather.evaporation;
    sim.step(DT, steps);
    run.played += steps;
    count -= steps;
    if (run.played % RULE_STEPS) continue;
    const end = run.played % SEASON_STEPS === 0;
    g.time = run.played / STEPS_PER_RUN_SECOND;
    // A storm can cover a field after drought killed it, so say which came first.
    const season = (g.time - g.season * SEASON_SECONDS <= SEASON_SECONDS / 2 ? "early " : "late ") + SEASONS[g.season].toLowerCase();
    for (const f of g.farms) {
      if (f.cause) continue;
      const earned = updateFarms(sim, [f], seconds, weather.dryness);
      f.grain += earned;
      g.harvest += earned;
      if (f.cause)
        g.losses.push({
          kind: "field",
          x: f.x,
          y: f.y,
          atSec: g.time,
          reason: `Field ${f.cause === "withered" ? "dried out" : "under water too long"} in ${season}`,
        });
    }
    for (const h of g.homes) {
      if (!exposure(h, waterOnHome(h, N, sim.depth), end)) continue;
      const reason = `${h.raised ? "Raised home" : "Home"} flooded in ${season}`;
      h.loss = { atSec: g.time, reason };
      g.losses.push({ kind: "home", x: h.x, y: h.y, ...h.loss });
    }
    protect(g, run.played / RULE_STEPS);
    sample?.(run);
    if (!end) continue;
    if (g.season === 2) {
      g.mode = "over";
      g.ended = true;
      g.result = { homesSaved: g.homes.filter((h) => !h.loss).length, harvest: g.harvest };
    } else if (++g.season === 2 && run.site) barrier(run, run.site, false);
  }
}
export function replay(m: Match, a: Start, kernels?: Kernels, batch = Infinity) {
  if (!valid(m, a) || !(batch > 0)) throw Error("Unsupported or invalid recording");
  const { run } = prepare(m, kernels);
  start(run, a);
  while (!run.game.ended) advance(run, batch);
  return run;
}
