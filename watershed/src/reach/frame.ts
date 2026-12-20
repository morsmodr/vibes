import { width, size } from "./domain.ts";
import { packCurrent } from "../view/current.ts";
import { displayDepth } from "../view/channel.ts";
import type { WaterSim } from "../sim.ts";

// Start with the ordinary playable depth so the flyover, markers and
// picking keep full hydraulic precision. The renderer also needs the
// receiving valley, including moving sheets too shallow for its cutoff.
const cells = width * width,
  offset = size * size * 4;
export const tileSpan = 8;
const columns = width / tileSpan;
export function reachFrame(buffer = new ArrayBuffer(offset + cells * 10 + columns ** 2)) {
  return {
    depth: new Float32Array(buffer, 0, size * size),
    packed: new Uint8Array(buffer, offset),
    tiles: new Uint8Array(buffer, offset + cells * 10, columns ** 2),
    river: new Float32Array(buffer, offset, cells),
    bed: new Float32Array(buffer, offset + 4 * cells, cells),
    current: new Uint8Array(buffer, offset + 8 * cells, 2 * cells),
  };
}
export function packReach(sim: WaterSim, buffer: ArrayBuffer) {
  const { river, bed, current, tiles } = reachFrame(buffer);
  tiles.fill(0);
  for (let i = 0; i < cells; i++) {
    const d = displayDepth(sim, i);
    river[i] = d;
    if (river[i] > 0.06) {
      const x = i % width, y = Math.floor(i / width);
      const k = Math.floor(y / tileSpan) * columns + Math.floor(x / tileSpan);
      tiles[k] = 1;
      const edge = x > 0 && x % tileSpan === 0;
      if (edge) tiles[k - 1] = 1;
      if (y && y % tileSpan === 0) {
        tiles[k - columns] = 1;
        if (edge) tiles[k - columns - 1] = 1;
      }
    }
    bed[i] = sim.terrain[i] + (sim.depth[i] - d);
  }
  packCurrent(sim, current);
}
