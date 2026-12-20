import type { YearRun } from "./year.ts";
import { FIELD, FIELD_HOME_DISTANCE } from "./tuning.ts";
import { fieldSite, FARM_RADIUS } from "./farms.ts";
import { earthCost, patch } from "./earthworks.ts";
import { seededRandom } from "./random.ts";
import { SEASON_SECONDS } from "./weather.ts";
import { landscapeOf } from "./view/landscape.ts";
import type { Crop, Plot } from "./view/plot.ts";

export interface Proposal {
  x: number;
  y: number;
  plot: Plot;
  fertility: number;
  watered: boolean;
  outlook: string;
}

// Current moisture follows the simulation, even if the river has moved
// since fertility was recorded. Look for low, exposed banks separately.
function waterAt({ sim }: YearRun, x: number, y: number, level: number) {
  const { n, terrain, depth } = sim;
  const r = FIELD.WET_RADIUS;
  let watered = false, exposed = false;
  for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) {
    if (u*u + v*v > r*r || x+u < 0 || x+u >= n || y+v < 0 || y+v >= n) continue;
    const i = (y+v)*n + x+u;
    if (depth[i] < FIELD.WET_DEPTH) continue;
    watered = true;
    if (level - (terrain[i] + depth[i]) < 1.25) exposed = true;
  }
  return { watered, exposed };
}

function outlook(year: YearRun, watered: boolean, exposed: boolean) {
  const from = year.game.time, to = (year.game.season + 1) * SEASON_SECONDS;
  const phases = year.phases.filter(p => p.end > from && p.start < to);
  const storm = phases.some(p => p.kind === "storm");
  const dry = phases.some(p => p.kind === "drought");
  if (exposed && dry) return storm ? "Storm and drought · Flood and drying risk" : "Low bank · Flood and drought risk";
  if (exposed) return storm ? "Storm ahead · Flood risk on this bank" : "Low bank · Harvest at risk if water rises";
  if (dry) return watered ? "Drought may cut the water supply" : "Drought ahead · Bring water closer";
  if (watered) return "Good outlook while water stays close";
  const rain = storm || phases.some(p => p.kind === "rain");
  return rain ? "Rain will help · Dry spells may cut yield" : "Poor outlook · Bring water closer";
}

export function planField(year: YearRun, x: number, y: number) {
  const { sim, game, seed } = year;
  const { n, depth, terrain } = sim;
  const { level, dx, dy, grade, problem } = fieldSite(sim, game.farms, x, y);
  const fertility = year.fertility[y*n+x];
  const { watered, exposed } = waterAt(year, x, y, level);
  const key = Math.imul(seed, 0x85ebca6b) ^ Math.imul(x, 7919) ^ Math.imul(y, 65537);
  const random = seededRandom(key);
  // Rows run across the slope. On flats, choose a stable orientation.
  const angle = grade < .025 ? random() * Math.PI : Math.atan2(dx, -dy);
  const flat = Math.max(0, 1 - grade * 3);
  const rich = Math.min(1, (fertility - 1) * 6);
  const sunny = Math.min(1, Math.max(0, .5 + dy * 2));
  const choices: [Crop, number][] = landscapeOf(seed) === "basin"
    ? [["maize", .35 + .55*rich], ["chile", .18 + .42*flat + (exposed ? 0 : .21)],
       ["alfalfa", .24*flat + (watered ? .43 : -.8) + (exposed ? .23 : 0)]]
    : [["rye", .42 + grade], ["hay", .26 + .32*flat + (watered ? .2 : 0)],
       ["vines", sunny * .64 + .24*flat - (exposed || grade > .32 ? .65 : 0)]];
  let best = -Infinity, crop = choices[0][0];
  for (const [kind, fit] of choices) {
    const repeats = game.farms.filter(f => f.plot?.crop === kind).length;
    const score = fit + random() * .36 - .31 * repeats;
    if (score > best) { best = score; crop = kind; }
  }
  const field: Proposal = { x, y, plot: { crop, angle, seed: key }, fertility, watered, outlook: outlook(year, watered, exposed) };
  if (problem) return { problem, field };
  if (game.homes.some(h => Math.hypot(h.x-x, h.y-y) < FIELD_HOME_DISTANCE))
    return { problem: "Move farther from the house", field };

  // Preserve gentle slopes. Ease short bumps toward the fitted plane and
  // feather the outer two cells. Keep wet cells and their banks intact.
  const r = FARM_RADIUS + 1, size = 2*r+1;
  const rect = { x0: x-r, y0: y-r, w: size, h: size };
  const before = patch(terrain, n, rect), after = before.slice();
  for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) {
    const fade = Math.min(1, (r - Math.hypot(u, v)) / 2);
    if (fade <= 0) continue;
    const i = (y+v)*n + x+u;
    if (Math.max(depth[i], depth[i-1], depth[i+1], depth[i-n], depth[i+n]) >= .05) continue;
    const j = (v+r)*size + u+r;
    const delta = level + dx*u + dy*v - before[j];
    if (Math.abs(delta) > .95) continue;
    after[j] += delta * .72 * fade * fade * (3 - 2*fade);
  }
  // An uphill seam at the edge of a cut can be worse than the field itself.
  for (let j = size; j < after.length-size; j++) {
    if (after[j] === before[j]) continue;
    for (const k of [j-1, j+1, j-size, j+size]) {
      if (Math.abs(after[j]-after[k]) > .95)
        return { problem: "Unsupported edge · Move back from the drop", field };
    }
  }
  return { field, rect, after, cost: earthCost(before, after) };
}
