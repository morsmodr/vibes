// Lightweight outer-range ring layout & binary-searched surface elevation lookup.
// Kept separate from ranges.build.ts so live gameplay does not bundle the 55 kB
// CPU range/outskirts/rim builder into engine-main.
import { clamp, lerp } from "three/src/math/MathUtils.js";
import { pad } from "../reach/constants.ts";

export interface Ring {
  d: number;
  side: number;
  start: number;
}

/** Height of the built surface at a point past the map, read from its rings via binary search. */
export function surfaceAt(rings: Ring[], half: number, pos: ArrayLike<number>, x: number, z: number) {
  const d = Math.max(Math.abs(x), Math.abs(z)) - half,
    scale = 1 / (half + d);
  let lo = 0,
    hi = rings.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rings[mid].d <= d) lo = mid;
    else hi = mid - 1;
  }
  const k = lo;
  const on = ({ start, side }: Ring) => {
    const right = x * scale,
      down = z * scale;
    const a =
      down <= -1 + 1e-9
        ? right
        : right >= 1 - 1e-9
          ? 2 + down
          : down >= 1 - 1e-9
            ? 4 - right
            : 6 - down;
    const j = ((a + 1) / 2) * side,
      i = Math.floor(j + 1e-6),
      t = Math.max(0, j - i);
    return lerp(pos[3 * (start + (i % (4 * side))) + 1], pos[3 * (start + ((i + 1) % (4 * side))) + 1], t);
  };
  return lerp(on(rings[k]), on(rings[k + 1]), clamp((d - rings[k].d) / (rings[k + 1].d - rings[k].d), 0, 1));
}

// Square rings share the exact vertex spacing of the outermost playable row.
// As a ring widens, keep its perimeter spacing close to its radial
// step. This avoids long spokes at high zoom and saves distant vertices.
export function layRings(n: number, cell: number, hasOuterBed: boolean) {
  const half = ((n - 1) * cell) / 2;
  const step = (d: number) => (hasOuterBed && d <= pad ? cell : cell + 0.036 * d);
  const rings: Ring[] = [];
  let count = 0;
  for (let d = 0; ; d += step(d)) {
    const side = Math.round((2 * (half + d)) / step(d));
    rings.push({ d, side, start: count });
    count += 4 * side;
    if (d >= 1250) break;
  }
  return { rings, count, outerHalf: half + rings.at(-1)!.d };
}
