import { face, pad, sides, size, spill, width, type Catchment, type Side } from "./domain.ts";

export type Outlet = {
  side: Side;
  first: number;
  last: number;
  control: number;
  controls: number[];
  level: number;
  mouths: { center: number; radius: number }[];
  low: number;
  high: number;
};

// Survey actual discharging controls after warm-up. A wet cell against a
// sealed divide, or a film of rain, isn't a permanent river.
export function outfalls({ lips, sim }: Catchment) {
  const flow = new Float32Array(width * width);
  for (const { index, crest } of lips) {
    flow[index] = spill(sim.terrain[index] + sim.depth[index] - crest, Infinity, 1);
  }
  const outlets: Outlet[] = [];
  for (const side of sides) {
    const at = (j: number) => face(side, j, pad);
    for (let j = 0; j < size;) {
      if (sim.depth[at(j)] <= 0.06) {
        j++;
        continue;
      }
      const first = j - 1;
      const controls: number[] = [];
      let total = 0, control = at(j);
      while (j < size && sim.depth[at(j)] > 0.06) {
        const i = at(j++);
        if (flow[i] > 0) controls.push(i);
        if (flow[i] > flow[control]) control = i;
        total += flow[i];
      }
      if (total <= 0.25) continue;
      // A little water can collect at the outer weirs without a river
      // reaching them from the valley. Keep the ordinary short runout
      // for those pools instead of carving long channels up the hills.
      let fed = false;
      for (let k = Math.max(0, first - 4); k <= Math.min(size - 1, j + 4); k++) {
        if (sim.depth[face(side, k, Math.floor(pad / 4))] > 0.06) {
          fed = true;
          break;
        }
      }
      if (!fed && total < 1.5) continue;
      // Nearby mouths at a common elevation can share a receiving
      // lake unless a substantial ridge separates their floodplains.
      const mouth = { center: (first + j) / 2, radius: (j - first) / 2 };
      const previous = outlets.at(-1);
      const level = sim.terrain[control] + sim.depth[control];
      if (previous?.side === side && first - previous.last < 48 && Math.abs(level - previous.level) < 1.1) {
        let ridge = -Infinity;
        for (let k = previous.last; k <= first; k++) ridge = Math.max(ridge, sim.terrain[at(k)]);
        if (ridge < level + 3) {
          previous.last = j;
          previous.mouths.push(mouth);
          previous.controls.push(...controls);
          if (flow[control] > flow[previous.control]) {
            previous.control = control;
            previous.level = level;
          }
          continue;
        }
      }
      let low = -Infinity;
      if (previous?.side === side) low = previous.high = (previous.last + first) / 2;
      outlets.push({ side, first, last: j, control, controls, level, mouths: [mouth], low, high: Infinity });
    }
  }
  return outlets;
}
