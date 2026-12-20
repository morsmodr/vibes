import { width, size } from "./domain.ts";
import { waterFrame, packCurrent } from "../view/current.ts";
import { displayDepth } from "../view/channel.ts";
import type { WaterSim } from "../sim.ts";

// Start with the ordinary playable depth so the flyover, markers and
// picking keep full hydraulic precision. The renderer also needs the
// receiving valley, including moving sheets too shallow for its cutoff.
const cells = width * width,
  offset = size * size * 4;
export function reachFrame(buffer = new ArrayBuffer(offset + cells * 10)) {
  return {
    ...waterFrame(size * size, buffer),
    river: new Float32Array(buffer, offset, cells),
    bed: new Float32Array(buffer, offset + 4 * cells, cells),
    current: new Uint8Array(buffer, offset + 8 * cells, 2 * cells),
  };
}
export function packReach(sim: WaterSim, buffer: ArrayBuffer) {
  const { river, bed, current } = reachFrame(buffer);
  for (let i = 0; i < cells; i++) {
    const d = displayDepth(sim, i);
    river[i] = d;
    bed[i] = sim.terrain[i] + (sim.depth[i] - d);
  }
  packCurrent(sim, current);
}
