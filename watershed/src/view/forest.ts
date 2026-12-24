// The Alpine woods on the valley's shoulders. Each tree is settled by where
// it stands and nothing else, so the valley and the land past its border can
// plant the same woods apart, and no line shows where one takes over.
import { smoothstep } from "three/src/math/MathUtils.js";

export const forestLimit = 3400;
/** Position, height, breadth, turn and tint of one tree. */
export type Fir = { x: number; z: number; tall: number; wide: number; turn: number; tint: number; rank: number };
type Lie = { height: number; dx: number; dz: number };

const spacing = 1.55;
/** How far to either side to read the slope a wood lies on. A shorter reach
 *  takes every low bank for a hillside and plants it with a row of trees. */
export const lay = 4;

/** Where the woods run past the budget, thin them evenly from the rims. */
export function thinned(firs: Fir[], most: number) {
  return firs.length > most ? firs.sort((a, b) => b.rank - a.rank).slice(0, most) : firs;
}

/** A steady number in [0, 1) for a place on a lattice. */
function roll(key: number, u: number, v: number, k: number) {
  let h = Math.imul(u, 0x27d4eb2d) ^ Math.imul(v, 0x165667b1) ^ Math.imul(k + 1, 0x9e3779b1) ^ key;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function patches(key: number, x: number, z: number, span: number, k: number) {
  const u = x / span, v = z / span, i = Math.floor(u), j = Math.floor(v);
  const a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b);
  return (roll(key, i, j, k) * (1 - s) + roll(key, i + 1, j, k) * s) * (1 - t)
    + (roll(key, i, j + 1, k) * (1 - s) + roll(key, i + 1, j + 1, k) * s) * t;
}

/** Every fir whose foot is inside the square of this half-width. `lie` gives the ground, or nothing where none can
 *  stand, and `least` the rank a place asks for. */
export function* forest(key: number, reach: number, lie: (x: number, z: number) => Lie | undefined,
    least: (x: number, z: number) => number = () => 0): Generator<Fir | undefined> {
  const most = Math.ceil(reach / spacing);
  for (let v = -most; v <= most; v++) {
    if ((v & 7) === 0) yield undefined;
    for (let u = -most; u <= most; u++) {
      const x = (u + 0.5 * (v & 1) + 0.8 * roll(key, u, v, 0) - 0.4) * spacing;
      const z = (v + 0.8 * roll(key, u, v, 1) - 0.4) * spacing;
      if (Math.max(Math.abs(x), Math.abs(z)) > reach) continue;
      // Broad woods with ragged edges and small glades.
      // Most places fail on the best the ground could make of them, before
      // the finer patches or the ground itself are asked.
      const luck = 0.75 * roll(key, u, v, 6) ** 1.6, floor = least(x, z), need = 0.44 + (floor + 0.7 * luck) / 4.49;
      if (need > 1) continue;
      let wood = 0.58 * patches(key, x, z, 41, 2);
      if (wood + 0.42 <= need) continue;
      wood += 0.27 * patches(key, x, z, 15, 3);
      if (wood + 0.15 <= need) continue;
      wood += 0.15 * patches(key, x, z, 5.5, 4);
      if (wood <= need) continue;
      const here = lie(x, z);
      if (!here) continue;
      const { height, dx, dz } = here, grade = dx * dx + dz * dz;
      // Woods keep to the slopes, above the hay meadows and below the bare
      // fell, and grow thicker on the side turned from the sun.
      const steep = smoothstep(grade, 0.01, 0.085) * (1 - smoothstep(grade, 0.62, 1.15));
      const line = 1 - smoothstep(height + 9 * (patches(key, x, z, 19, 5) - 0.5), 25, 34);
      const shade = Math.max(-1, Math.min(1, 1.6 * dz));
      const rank = (wood - 0.44) * 3.4 * steep * line * (1 + 0.32 * shade) - luck * (1 - 0.3 * steep);
      if (rank <= floor) continue;
      // Tall in the heart of the wood, young and stunted at its rim and by the treeline.
      const age = Math.min(1, rank * 2.1), size = roll(key, u, v, 7);
      const tall = (1.25 + 3.1 * age * (0.55 + 0.45 * size)) * (0.55 + 0.45 * line);
      yield { x, z, tall, wide: tall * (0.56 + 0.3 * roll(key, u, v, 8)), turn: roll(key, u, v, 9) * Math.PI * 2,
        tint: 0.05 + 0.62 * roll(key, u, v, 10) ** 2 * (1.15 - 0.6 * age), rank };
    }
  }
}
