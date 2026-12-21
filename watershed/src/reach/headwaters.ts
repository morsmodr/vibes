import type { YearRun } from "../year.ts";

// A high point is a good drainage divide but a poor place to expose a
// spring. Cut back into the best-supported shoulder behind the vent. Only
// excavate, so the low side opens onto an existing descent without a dam.
export function headwaters({ natural, sim, game }: YearRun) {
  const { n } = sim;
  const bed = natural.slice(), mask = sim.depth.slice();
  for (const { index } of sim.springs) {
    const x = index % n, z = Math.floor(index / n);
    if (Math.min(x, z, n - 1 - x, n - 1 - z) < 12) continue;
    const level = natural[index];
    let best = -Infinity, dx = 0, dz = 0;
    for (let k = 0; k < 16; k++) {
      const u = Math.cos(k * Math.PI / 8), v = Math.sin(k * Math.PI / 8);
      let support = 0;
      for (let a = 1; a <= 8; a++) {
        for (let b = -3; b <= 3; b++) {
          const i = index + Math.round(a * u - b * v) + n * Math.round(a * v + b * u);
          support += Math.min(0.8, natural[i] - level);
        }
      }
      if (support > best) {
        best = support;
        dx = u;
        dz = v;
      }
    }
    // Offset the hollow upslope so its near rim forms a short spillway.
    // The carve is protected from dry-rock displacement during the survey.
    // No water is assigned here. Only the solver can fill the hollow.
    for (let j = -12; j <= 12; j++) {
      for (let i = -12; i <= 12; i++) {
        const along = i * dx + j * dz, across = j * dx - i * dz;
        const u = (along - 2.4) / 5.5;
        const v = (across - 0.65 * Math.sin(along * 0.7)) / (4 + 0.45 * Math.sin(along));
        const r = u * u + v * v;
        if (r >= 2 || game.homes.some(h => Math.hypot(h.x - x - i, h.y - z - j) < 4)) continue;
        const p = index + j * n + i;
        const cut = Math.min(6, bed[p] - level + 4.5 - 3.8 * r);
        if (cut <= 0) continue;
        bed[p] -= cut * Math.min(1, 2 - r);
        mask[p] = Math.max(mask[p], 0.01);
      }
    }
  }
  return { bed, mask };
}
