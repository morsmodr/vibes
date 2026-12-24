// Receiving valley. Each of the playable grid's four edges is an
// interior row of faces in the extended solve. The same flux leaves one
// cell and enters the next, including when a downstream pool backs up.
import { WaterSim, type Spring } from "../sim.ts";
import { DT, type CarvedRivers } from "../game.ts";
import { brush, carveRivers, generateTerrain } from "../terrain.ts";
import { WEATHER, type PhaseKind } from "../weather.ts";

export interface CatchmentSnapshot {
  terrain: Float32Array;
  depth: Float32Array;
  fluxL: Float32Array;
  fluxR: Float32Array;
  fluxT: Float32Array;
  fluxB: Float32Array;
  evaporationLoss: number;
  springs: Spring[];
  lips: { index: number; crest: number; side: Side }[];
  out: Float64Array;
  input: number;
  initial: number;
}

export const size = 256,
  pad = 16,
  width = size + 2 * pad;
export const at = (x: number, z: number) => (z + pad) * width + x + pad;
export type Side = 0 | 1 | 2 | 3;
export const sides = [0, 1, 2, 3] as const;
export function face(side: Side, j: number, r = 0) {
  if (side < 2) return at(side === 0 ? -r : 255 + r, j);
  return at(j, side === 2 ? -r : 255 + r);
}

// A free overfall discharges only above its crest. The receiving water
// beyond the control is assumed lower. No pump or prescribed inflow.
export function spill(head: number, available: number, dt: number) {
  return head > 0 ? Math.min(available, 1.55 * head * Math.sqrt(head) * dt) : 0;
}

export class Catchment {
  readonly sim: WaterSim;
  readonly lips: { index: number; crest: number; side: Side }[] = [];
  readonly out = new Float64Array(4);
  readonly gates = new Float64Array(4);
  input = 0;
  initial: number;
  constructor(
    seed: number,
    surveyed?: Float32Array,
    kernel?: import("./kernel.ts").Kernel,
    carved?: CarvedRivers,
    restored?: CatchmentSnapshot,
  ) {
    if (restored) {
      this.sim = new WaterSim(width, restored.terrain.slice(), restored.depth.slice(), { span: width, sealed: true, kernel });
      this.sim.restoreFluxes(restored);
      this.sim.evaporationLoss = restored.evaporationLoss;
      this.sim.springs = restored.springs.map((sp) => ({ index: sp.index, rate: sp.rate }));
      for (const lip of restored.lips) this.lips.push({ index: lip.index, crest: lip.crest, side: lip.side });
      this.out.set(restored.out);
      this.input = restored.input;
      this.initial = restored.initial;
      return;
    }
    let inner: Float32Array;
    let springs: number[];
    let water: Float32Array;
    if (surveyed && carved) {
      inner = surveyed.slice();
      springs = carved.springs;
      water = carved.water;
    } else {
      inner = generateTerrain(size, seed);
      ({ springs, water } = carveRivers(inner, size, seed));
      if (surveyed) inner.set(surveyed);
    }
    const bed = new Float32Array(width * width),
      depth = bed.slice();
    for (let j = 0; j < size; j++) {
      bed.set(inner.subarray(j * size, j * size + size), at(0, j));
      depth.set(water.subarray(j * size, j * size + size), at(0, j));
    }
    // Continue every potential outlet, including initially dry benches.
    // Widen low cross sections into a floodplain, retaining high divides.
    // A slight adverse grade at the end creates drainable shallow pools.
    for (const side of sides) {
      for (let j = 0; j < size; j++) {
        const bank = bed[face(side, j)];
        let shelf = bank;
        for (let i = Math.max(0, j - 15); i <= Math.min(255, j + 15); i++)
          shelf = Math.min(shelf, bed[face(side, i)] + 0.095 * Math.abs(j - i));
        for (let r = 1; r <= pad; r++) {
          const f = r / pad;
          const receiving = bank - Math.min(bank - shelf, 3) * f * (2 - f) - 0.051 * r - 0.24 * Math.sin(Math.PI * f);
          // On the live bed, carry dry shoulders diagonally into the
          // surrounding hills. Extruding a high bank straight out sixteen
          // times left a flat-sided wall. Keep every low outlet open.
          const divide = Math.min(1, Math.max(0, (bank - shelf - 0.45) / 4));
          let height = receiving;
          if (surveyed && divide > 0) {
            const offset = (127.5 - j) * r / (127.5 + r);
            const u = j + offset * (1.45 + 0.38 * Math.sin(j * 0.063 + side));
            const a = Math.floor(u), b = Math.max(1, Math.round(r * 0.63));
            const start = bed[face(side, a, -b)];
            const slope = start + (bed[face(side, a + 1, -b)] - start) * (u - a);
            const blend = f * (2 - f) * divide;
            height += (Math.max(shelf - 0.051 * r, slope) - height) * blend;
          }
          bed[face(side, j, r)] = height;
        }
      }
      for (let j = 0; j < size; j++) {
        const index = face(side, j, pad);
        let low = bed[index];
        for (let i = Math.max(0, j - 14); i <= Math.min(255, j + 14); i++)
          low = Math.min(low, bed[face(side, i, pad)]);
        if (bed[index] <= low + 0.65) this.lips.push({ index, crest: bed[index] + 0.07, side });
      }
    }
    // Watershed divides at the corners slope into the receiving reaches.
    for (const j of [0, 255])
      for (const k of [0, 255]) {
        for (let a = 1; a <= pad; a++)
          for (let b = 1; b <= pad; b++) {
            bed[at(j ? j + a : -a, k ? k + b : -b)] = bed[at(j, k)] + (a + b) * 0.2;
          }
      }
    this.sim = new WaterSim(width, bed, depth, { span: width, sealed: true, kernel });
    this.sim.springs = springs.map((i) => ({ index: at(i % size, i >> 8), rate: 18 }));
    this.initial = this.sim.volume();
  }
  weather(kind: PhaseKind) {
    const w = WEATHER[kind];
    this.sim.evaporation = w.evaporation;
    this.sim.rain = w.rain;
  }
  run(count: number) {
    const { sim, lips, out, gates } = this;
    const source = sim.springs.reduce((v, sp) => v + sp.rate, sim.rain * width * width);
    for (let t = 0; t < count; t++) {
      sim.step(DT);
      this.input += source * DT;
      for (let k = 0; k < lips.length; k++) {
        const { index, crest, side } = lips[k];
        const head = sim.terrain[index] + sim.depth[index] - crest - gates[side];
        const release = spill(head, sim.depth[index], DT);
        sim.depth[index] -= release;
        out[side] += release;
      }
    }
  }
  warm() {
    this.run(600);
    for (const spring of this.sim.springs) spring.rate = 6;
  }
  edit(x: number, z: number, amount: number) {
    const bed = this.sim.terrain;
    const inner = new Float32Array(size * size);
    for (let j = 0; j < size; j++) inner.set(bed.subarray(at(0, j), at(0, j) + size), size * j);
    brush(inner, size, x, z, 4, amount);
    for (let j = 0; j < size; j++) bed.set(inner.subarray(j * size, j * size + size), at(0, j));
  }
  snapshot(): CatchmentSnapshot {
    const flux = this.sim.snapshotFluxes();
    return {
      terrain: this.sim.terrain.slice(),
      depth: this.sim.depth.slice(),
      fluxL: flux.fluxL,
      fluxR: flux.fluxR,
      fluxT: flux.fluxT,
      fluxB: flux.fluxB,
      evaporationLoss: this.sim.evaporationLoss,
      springs: this.sim.springs.map((sp) => ({ index: sp.index, rate: sp.rate })),
      lips: this.lips.map((lip) => ({ index: lip.index, crest: lip.crest, side: lip.side })),
      out: this.out.slice(),
      input: this.input,
      initial: this.initial,
    };
  }
  static fromSnapshot(snap: CatchmentSnapshot, kernel?: import("./kernel.ts").Kernel) {
    return new Catchment(0, undefined, kernel, undefined, snap);
  }
  balance() {
    const storage = this.sim.volume(),
      release = this.out.reduce((a, b) => a + b);
    const loss = this.sim.evaporationLoss;
    return {
      initial: this.initial,
      input: this.input,
      storage,
      release,
      loss,
      residual: this.initial + this.input - storage - release - loss,
    };
  }
}
