import type { Water } from "../game.ts";
import { WaterSim } from "../sim.ts";

// One transferable snapshot. The depth remains full precision for picking,
// homes and soil. The last two bytes per cell are display-only velocity.
export function waterFrame(count: number, buffer = new ArrayBuffer(count * 6)) {
  return {
    depth: new Float32Array(buffer, 0, count),
    current: new Uint8Array(buffer, count * 4, count * 2),
  };
}

export function packCurrent(sim: Water, out: Uint8Array) {
  out.fill(128);
  if (!(sim instanceof WaterSim)) return;
  const { depth, n } = sim;
  const width = Math.sqrt(sim.cellArea);
  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      const d = depth[i];
      if (d <= 0.06) continue;
      // Mei et al. (2007). Average the signed face discharges and
      // divide by wetted area. Bound visual drift as v / (2.7 + |v|)
      // without changing direction or amplifying a vanishing film.
      const u = sim.inflow(x, y, 0) - sim.inflow(x, y, 1);
      const v = sim.inflow(x, y, 2) - sim.inflow(x, y, 3);
      const gain = 127 / (2 * width * Math.max(d, 0.14) * 2.7 + Math.sqrt(u * u + v * v));
      out[i * 2] = Math.round(128 + u * gain);
      out[i * 2 + 1] = Math.round(128 + v * gain);
    }
  }
}
