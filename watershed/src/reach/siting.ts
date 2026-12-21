// Offline bank survey. No search or forecast simulations in browser startup.
import { nearestWater } from "../houses.ts";
import { planField } from "../planting.ts";
import { N, type YearRun } from "../year.ts";
import type { PlayableWater } from "./year.ts";
import { centre, index, point, type Cell, type Site } from "./plan.ts";
import { plant } from "./season.ts";

const distance = (a: Cell, b: Cell) => Math.hypot(a.x - b.x, a.y - b.y);
export function riverFields(year: YearRun) {
  const { sim, game } = year;
  const water = nearestWater(N, sim.terrain, sim.depth, 60);
  const cells: Cell[] = [];
  // Keep the original river bot's three-cell sampling and rank, but require
  // real circular root access as well as the eight-neighbour distance.
  for (let y = 10; y < N - 10; y += 3)
    for (let x = 10; x < N - 10; x += 3) {
      const i = y * N + x;
      if (water.distance[i] >= 3 && water.distance[i] <= 8 && year.fertility[i] > 1) cells.push({ x, y });
    }
  cells.sort(
    (a, b) =>
      year.fertility[index(b)] - year.fertility[index(a)] || water.distance[index(a)] - water.distance[index(b)],
  );
  for (const c of cells) {
    if (game.farms.length === 5) break;
    const p = planField(year, c.x, c.y);
    if (!p.problem && p.field.watered) plant(year, c);
  }
  return water;
}
export function crossings(year: YearRun, sim: PlayableWater) {
  const { farms, homes } = year.game;
  const { terrain, depth } = sim;
  const options: { site: Site; score: number }[] = [];
  for (const [field, f] of farms.entries()) {
    for (let x = Math.max(3, f.x - 19); x <= Math.min(252, f.x + 19); x++)
      for (let y = Math.max(3, f.y - 19); y <= Math.min(252, f.y + 19); y++) {
        const k = y * N + x;
        if (depth[k] < 0.3 || distance(f, { x, y }) > 19) continue;
        const u = sim.inflow(x, y, 0) - sim.inflow(x, y, 1),
          v = sim.inflow(x, y, 2) - sim.inflow(x, y, 3);
        const dy = Number(Math.abs(u) > Math.abs(v)),
          dx = 1 - dy;
        const direction = Math.sign(dy ? u : v);
        const downstream = direction * (dy ? x - f.x : y - f.y);
        if (downstream < 3 || downstream > 14) continue;
        const crest = terrain[k] + depth[k] + 0.45;
        const bank = (sign: number) => {
          for (let j = 1; j < 18; j++) {
            const a = x + sign * j * dx,
              b = y + sign * j * dy;
            if (Math.min(a, b, 255 - a, 255 - b) < 2) break;
            if (terrain[b * N + a] >= crest) return j;
          }
          return 0;
        };
        const left = bank(-1),
          right = bank(1),
          length = left + right - 1;
        if (!left || !right || length < 3 || length > 18) continue;
        const site: Site = {
          field,
          x: x - dx * (left - 1),
          y: y - dy * (left - 1),
          dx,
          dy,
          length,
          crest,
          direction,
          id: 0,
          houses: [],
          fields: [],
          pool: [],
          exposed: [],
        };
        site.id = index(site) * 2 + dy;
        let flux = 0,
          legal = true;
        for (let i = -1; i <= length; i++) {
          const p = point(site, i);
          if (
            crest - terrain[index(p)] > 4 ||
            farms.some((a) => distance(a, p) < 6) ||
            homes.some((a) => distance(a, p) < 4)
          ) {
            legal = false;
            break;
          }
          if (i >= 0 && i < length) flux += sim.inflow(p.x, p.y, dy ? 0 : 2) - sim.inflow(p.x, p.y, dy ? 1 : 3);
        }
        if (legal && flux * direction >= 0.1)
          options.push({ site, score: Math.abs(flux) / (length + 4) / (10 + distance(f, { x, y })) });
      }
  }
  options.sort((a, b) => b.score - a.score || a.site.id - b.site.id);
  const sites: Site[] = [];
  for (const { site } of options) {
    if (sites.every((s) => s.field !== site.field && distance(centre(s), centre(site)) >= 24)) sites.push(site);
    if (sites.length === 3) break;
  }
  return sites;
}
