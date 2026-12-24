import { DT, type CarvedRivers } from "../game.ts";
import { WaterSim } from "../sim.ts";
import type { Kernel } from "./kernel.ts";
import { fertilityMap } from "../fertility.ts";
import { act, advanceYear, createYear, type YearRun, type YearRecord } from "../year.ts";
import type { Rect } from "../terrain.ts";
import { at, Catchment, pad, size as n, type CatchmentSnapshot } from "./domain.ts";
import { finishSurvey, survey, type PreparedSurveyBase, type Survey } from "./survey.ts";
import { headwaters } from "./headwaters.ts";

const legacy = "weathered-reach-1";
const version = "weathered-reach-2";
export type ReachRecord = YearRecord & { physics: typeof version | typeof legacy };

// The rules and runoff traces use playable coordinates. Only the full
// solver owns the fluxes, including those crossing the playable boundary.
export class PlayableWater extends WaterSim {
  readonly reach: Catchment;
  constructor(seed: number, bed: Float32Array, kernel?: Kernel, carved?: CarvedRivers, restored?: CatchmentSnapshot) {
    super(n, bed);
    if (restored) {
      this.reach = Catchment.fromSnapshot(restored, kernel);
    } else {
      this.reach = new Catchment(seed, bed, kernel, carved);
      this.reach.warm();
    }
    this.readDepth();
  }
  static fromSnapshot(snap: CatchmentSnapshot, kernel?: Kernel) {
    const bed = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      const k = at(0, y);
      bed.set(snap.terrain.subarray(k, k + n), y * n);
    }
    return new PlayableWater(0, bed, kernel, undefined, snap);
  }
  private readDepth() {
    const from = this.reach.sim.depth;
    for (let y = 0; y < n; y++) {
      const k = at(0, y);
      for (let x = 0; x < n; x++) this.depth[y * n + x] = from[k + x];
    }
  }
  terrainChanged({ x0, y0, w, h }: Rect) {
    for (let y = y0; y < y0 + h; y++)
      this.reach.sim.terrain.set(this.terrain.subarray(y * n + x0, y * n + x0 + w), at(x0, y));
  }
  override inflow(x: number, y: number, side: 0 | 1 | 2 | 3) {
    return this.reach.sim.inflow(x + pad, y + pad, side);
  }
  override step(dt: number, count = 1) {
    if (dt !== DT) throw new Error("Unexpected reach timestep");
    this.reach.sim.rain = this.rain;
    this.reach.sim.evaporation = this.evaporation;
    this.reach.run(count);
    this.readDepth();
  }
}

export function couple(
  year: YearRun,
  bed?: Float32Array,
  kernel?: Kernel,
  physics: ReachRecord["physics"] = version,
  fine?: Float32Array,
  precomputedMesh?: Survey,
  preparedSurvey?: PreparedSurveyBase,
) {
  const { seed } = year;
  const source = !bed && !precomputedMesh && !preparedSurvey && physics === version ? headwaters(year) : undefined;
  const mesh = bed
    ? undefined
    : (precomputedMesh ??
      (preparedSurvey
        ? finishSurvey(preparedSurvey, fine)
        : survey(seed, source?.bed ?? year.natural, source?.mask ?? year.sim.depth, year.game.homes, fine)));
  const terrain = bed ?? Float32Array.from(year.natural, (_, i) => mesh!.position[3 * i + 1]);
  const sim = new PlayableWater(seed, terrain, kernel, year.carved);
  year.sim = sim;
  year.natural = terrain.slice();

  year.fertility = fertilityMap(n, terrain, sim.depth);
  const record: ReachRecord = { ...year.record, physics };
  year.record = record;
  return { sim, mesh };
}
export function replayReach(record: ReachRecord) {
  if (record.physics !== version && record.physics !== legacy) throw new Error("Unknown river version");
  const year = createYear(record.seed);
  couple(year, undefined, undefined, record.physics);
  for (const { step, action } of record.actions) {
    advanceYear(year, step - year.played);
    if (year.played !== step || "problem" in act(year, action)) throw new Error("Invalid reach action");
  }
  advanceYear(year, Infinity);
  return year;
}
