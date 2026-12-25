// Pure downstream channel floor and riverbed mask math (zero Three.js WebGPU dependency)
// so ranges.worker.ts can build outer terrain off the main thread without pulling in Three.
import { clamp, lerp, smoothstep } from "three/src/math/MathUtils.js";
import { pad, size, width } from "../reach/constants.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { cellAt, coverAt, mouthsOf, stride, surveyed, type Mouth } from "./threads.ts";

const edge = (width - 1) / 2;
const half = (size - 1) / 2;

type Channel = { axis: number; width: number; deep: number; later?: boolean };
type Course = {
  channels: Mouth[];
  middle: number; phase: number; joined: boolean; long: boolean;
  end: number; merge: number; trunk: number; drop: number;
};
const courses = new WeakMap<Outlet, Course>();
export function course(o: Outlet): Course {
  const known = courses.get(o);
  const channels = mouthsOf(o);
  if (known?.channels === channels) return known;
  const middle = channels.reduce((sum, c) => sum + c.center, 0) / channels.length - half;
  const phase = o.side * 1.7 + (o.first + o.last) * 0.087 + o.level * 0.13;
  const joined = channels.length > 1, long = o.side === 3;
  const apart = Math.max(...channels.map((m) => Math.abs(m.center - half - middle)));
  const trunk = Math.min(10, 1.2 + Math.hypot(...channels.map((c) => c.radius)));
  // The country falls towards the front, so only those rivers run on out
  // of sight. The others end in a hill lake.
  // A dry wash fades into the meadow.
  const dry = channels.every((c) => c.depth < 0);
  const end = dry ? 34 + 6 * Math.sin(phase) : long ? 318 + 26 * Math.sin(phase) : 104 + 19 * Math.sin(phase);
  const result = { channels, middle, phase, joined, long, end, trunk,
    merge: joined ? Math.min(Math.max(20, end - 30), 48 + 1.1 * apart) : 40,
    drop: Math.min(long ? 170 : end - 12, 40 + 1.6 * o.level) };
  courses.set(o, result);
  return result;
}

// Separate rivers wander, lean together and share one bed below the join.
export function channelAt(o: Outlet, k: number, d: number): Channel {
  const { channels, middle, phase, merge, trunk, long, end } = course(o);
  const mouth = channels[k];
  const free = smoothstep(d, 2, 58);
  const bend = free * (7 * Math.sin(d * 0.055 + phase) + 13 * Math.sin(d * 0.027 - phase));
  const line = lerp(middle, long ? -24 : middle, smoothstep(d, 70, 300)) + bend;
  const own = 3.6 * Math.sin(d * 0.092 + phase + 2.1 * k) * smoothstep(d, 3, 24) * (1 - smoothstep(d, merge * 0.5, merge));
  const axis = lerp(mouth.center - half, line, smoothstep(d, 4, merge)) + own;
  const lake = long ? 1 : 1 + (1.2 + 0.4 * Math.cos(phase)) * smoothstep(d, end - 44, end - 7);
  const width = lerp(mouth.radius, trunk, smoothstep(d, merge * 0.55, merge * 1.1))
    * (1 + 0.16 * Math.sin(d * 0.085 + phase + k) * free) * lake;
  // Water leaves the map as shallow as it arrived, then gathers depth.
  // A dry wash stays dry until a flowing river joins it.
  const full = channels.some((c) => c.depth > 0) ? 1.8 : mouth.depth;
  // A narrow brook still needs a bed that shows its gravel.
  const deep = mouth.depth > 0 ? lerp(Math.max(mouth.depth, 0.55 / mouth.radius), 1.8, smoothstep(d, 0, 52))
    : lerp(mouth.depth, full, smoothstep(d, merge * 0.7, merge * 1.1));
  return { axis, width, deep, later: mouth.later };
}
const fallAt = (o: Outlet, d: number) => 0.024 * Math.min(d, 60) + Math.max(0, o.level - 3) * smoothstep(d, 0, course(o).drop);

// The sheet of water starts bank to bank, then only has to cover its channels.
// The land decides where it shows.
export function profile(o: Outlet, d: number) {
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < course(o).channels.length; k++) {
    const { axis, width } = channelAt(o, k, d);
    lo = Math.min(lo, axis - width - 8);
    hi = Math.max(hi, axis + width + 8);
  }
  // A river can be wider than the gap it leaves by. Open to it at once there,
  // or the sheet's straight side shows inside the channel.
  const t = smoothstep(d, 2, 22), wide = smoothstep(d, 0, 4), first = o.first - half, last = o.last - half;
  lo = Math.min(lerp(first, lo, t), lerp(first, Math.min(first, lo + 5), wide));
  hi = Math.max(lerp(last, hi, t), lerp(last, Math.max(last, hi - 5), wide));
  const { end } = course(o);
  // Rows laid out for a river that proved dry close up behind its wash.
  const span = (hi - lo) / 2 * (d > end + 12 ? 0.001 : 1);
  return { center: (lo + hi) / 2, span, fall: fallAt(o, d), end };
}

// One cross section for both sides of the outer controls. The deeper the cut,
// the farther back its walls stand. `bank` is the distance past the waterline.
const wobble = (along: number, d: number) => Math.sin(d * 0.31 + along * 0.17) + 0.6 * Math.sin(along * 0.35 - d * 0.21);
function section(height: number, level: number, bank: number, deep: number, shore: number, close = 0) {
  const cut = level - Math.min(deep, 0) - Math.max(deep, 0) * clamp(-bank / 3.6, 0, 1) + Math.max(0, bank) * (0.49 + 0.07 * shore) + close;
  const wall = 9 + 0.9 * Math.max(0, height - level) + 2 * shore;
  // A bank never stands above the land it is cut into, and a dry wash is
  // only ever a shallow one.
  const bed = bank > 0 ? Math.min(cut, Math.max(height, level - Math.min(deep, 0))) : cut;
  const reach = deep < 0 ? 1 - smoothstep(height - level, 1.2, 4) : 1;
  return { bed, amount: reach * (1 - smoothstep(bank, 1.5, Math.min(66, Math.max(3, wall)))) };
}

// How far past the map the lowland keeps the solver's own floor, and how far
// a flood spreads before it soaks away. Uneven, so neither ever ends in a line.
export const uneven = (x: number, z: number) => clamp(0.5 + 0.27 * Math.sin(x * 0.079 + z * 0.083 + 1.3)
  + 0.2 * Math.sin(z * 0.137 - x * 0.121) + 0.12 * Math.sin((x + z) * 0.31 + 2.1), 0, 1);
// The hills take over from that floor at an uneven distance, on either side of
// the outer controls. Rising in step with them ended every flood in a line.
const rising = (x: number, z: number, d: number) => {
  const from = 3 + 14 * uneven(x, z);
  return smoothstep(d, from, from + 7);
};

// Shape the bed and banks, and mark them for local edge splits.
export function valleyFloor(outlets: Outlet[], x: number, z: number, height: number, banks: Uint8Array, index: number, bedLevel?: Float32Array) {
  const outside = Math.max(Math.abs(x), Math.abs(z)) - edge;
  if (outside <= 0 || outside >= 385) return height;
  const survey = outside < 8 ? surveyed(outlets) : undefined;
  let low = 0, floor = 0;
  if (survey) {
    const hold = (v: number) => clamp(v + half, -pad, 2 * half + pad), under = survey.bed[cellAt(hold(x), hold(z))];
    low = smoothstep(height - under, -1.5, 0) * (1 - rising(x, z, outside + pad));
    floor = Math.max(under - 0.015 * outside, coverAt(survey, x + half, z + half));
  }
  const ground = lerp(height, Math.min(height, floor), low);
  let cutBed = ground, bankTop = ground, open = 0;
  for (const o of outlets) {
    // Project each channel into its own local frame. Its banks may
    // cross the diagonal at a corner, so never switch on the nearest side.
    const along = o.side < 2 ? z : x;
    const d = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - edge;
    if (d <= 0) continue;
    const co = course(o);
    const { end } = co;
    if (d >= end + 35) continue;
    // Compute profile bounds and nearest bank in a single channelAt pass (eliminates 2x trig work).
    const shore = wobble(along, d);
    const bankScale = 0.9 + 0.075 * shore;
    let lo = Infinity, hi = -Infinity;
    let bank = Infinity, across = 0, width = 1, deep = 1.8, later: boolean | undefined;
    const chCount = co.channels.length;
    for (let k = 0; k < chCount; k++) {
      const c = channelAt(o, k, d);
      const cLo = c.axis - c.width - 8;
      const cHi = c.axis + c.width + 8;
      if (cLo < lo) lo = cLo;
      if (cHi > hi) hi = cHi;
      const dx = Math.abs(along - c.axis);
      const b = dx - c.width * bankScale;
      if (b < bank) { bank = b; across = dx; width = c.width; deep = c.deep; later = c.later; }
    }
    const t = smoothstep(d, 2, 22), wide = smoothstep(d, 0, 4), first = o.first - half, last = o.last - half;
    lo = Math.min(lerp(first, lo, t), lerp(first, Math.min(first, lo + 5), wide));
    hi = Math.max(lerp(last, hi, t), lerp(last, Math.max(last, hi - 5), wide));
    const span = ((hi - lo) / 2) * (d > end + 12 ? 0.001 : 1);
    const center = (lo + hi) / 2;
    const beside = Math.abs(along - center) - span;
    if (beside >= 70) continue;
    const fall = fallAt(o, d);
    const level = o.level - fall;
    // Record the resting waterline only within the rendered strip. The
    // smoothed floor will decide which shelves and islands sit above it.
    // A bed still waiting for its river keeps its grass.
    if (bedLevel && !later && beside <= 0 && d <= end + 10) bedLevel[index] = Math.max(bedLevel[index], level + (deep < 0 && bank < 0 ? 0.6 : 0));
    if (bank < 7 && bank > -12 && d < end + 8) banks[index] = 1;
    // Dry ground stands above the sheet wherever the sheet passes under it.
    const cover = (1 - smoothstep(beside, 0, 18)) * (1 - smoothstep(d, end + 4, end + 35));
    let natural = lerp(height, Math.max(height, level + 0.9 + 0.22 * shore + 0.035 * clamp(bank, 0, 14)), cover);
    // At rest the river's own sheet must still find the ground beside it dry.
    natural = lerp(natural, Math.min(natural, Math.max(floor, level + 0.2 - 3 * (1 - cover * smoothstep(d, 0, 4)))), low);
    const cap = Math.min(across, width);
    const cut = section(natural, level, bank, deep, shore,
      Math.max(0, d - end + 0.32 * cap * cap / width + shore * 2) * 0.55);
    const result = lerp(natural, cut.bed, cut.amount * (1 - smoothstep(d, end + 4, end + 35)));
    // At a confluence the deepest channel wins. Combine raised shoulders
    // separately so they cannot close a neighbouring watercourse.
    open = Math.max(open, (1 - smoothstep(bank, 0, 8))
      * (1 - smoothstep(d, end, end + 29)) * smoothstep(ground - result, 0, 0.4));
    cutBed = Math.min(cutBed, result);
    bankTop = Math.max(bankTop, result);
  }
  return cutBed + (bankTop - ground) * (1 - open);
}

export function soaking(x: number, z: number, bank: number, dry: boolean) {
  const dx = Math.abs(x) - half, dz = Math.abs(z) - half;
  // Nothing is drawn past the corner of the margin, so stop short of it.
  const corner = smoothstep(Math.min(dx, dz), -14, 4);
  const limit = lerp(9 + 17 * uneven(x, z), 8 + 7 * uneven(x, z), corner);
  const spent = smoothstep(Math.hypot(Math.max(0, dx), Math.max(0, dz)), limit - 8, limit);
  // Water only shows in a dry wash once some has come down it.
  return lerp(dry ? -0.15 : -1, spent, smoothstep(bank, 2, 9 + 9 * uneven(z, x)));
}

// Between the last playable row and the outer controls the water still
// follows the solver. Stand the land over its flooded margins, so the river
// that leaves the valley keeps the width it arrived with.
export function throat(outlets: Outlet[], bed: Float32Array) {
  const survey = surveyed(outlets);
  // Returns the drawn height for a cell of the margin, given dry land there.
  const drawn = { height: 0, channel: 0 };
  // Boxes around short stretches of each river, so a cell only measures the
  // stretches that could be nearest.
  const stretches = (survey?.threads ?? []).flatMap(({ outlet, path, later }) => {
    const parts = [];
    for (let from = 0; from + stride < path.length; from += 6 * stride) {
      const to = Math.min(path.length - stride, from + 6 * stride);
      const box = { outlet, later, path, from, to, u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, wide: 0 };
      for (let k = from; k <= to; k += stride) {
        box.u0 = Math.min(box.u0, path[k]); box.u1 = Math.max(box.u1, path[k]);
        box.v0 = Math.min(box.v0, path[k + 1]); box.v1 = Math.max(box.v1, path[k + 1]);
        box.wide = Math.max(box.wide, path[k + 3]);
      }
      parts.push(box);
    }
    return parts;
  });
  return (x: number, z: number, land: number) => {
    const u = x + half, v = z + half;
    const d = Math.max(Math.abs(x), Math.abs(z)) - half;
    const i = cellAt(u, v), out = d - pad;
    let bank = Infinity, level = 0, deep = 1, wide = 1, shore = 0, grassy: boolean | undefined;
    for (const { outlet, later, path, from, to, u0, u1, v0, v1, wide: most } of stretches) {
      if (Math.hypot(Math.max(0, u0 - u, u - u1), Math.max(0, v0 - v, v - v1)) - 1.02 * most >= Math.min(bank, 80)) continue;
      const own = wobble(outlet ? (outlet.side < 2 ? z : x) : x + z, out);
      for (let k = from + stride; k <= to; k += stride) {
        const a = k - stride, dx = path[k] - path[a], dz = path[k + 1] - path[a + 1];
        const t = clamp(((u - path[a]) * dx + (v - path[a + 1]) * dz) / Math.max(1e-6, dx * dx + dz * dz), 0, 1);
        const b = Math.hypot(u - path[a] - t * dx, v - path[a + 1] - t * dz) - path[k + 3] * (0.9 + 0.075 * own);
        if (b >= bank) continue;
        bank = b; shore = own; grassy = later; wide = path[k + 3];
        level = lerp(path[a + 2], path[k + 2], t);
        deep = lerp(path[a + 4], path[k + 4], t);
      }
    }
    // Beside the controls, meet the same bank the outer country uses.
    let dry = Math.max(land, coverAt(survey, u, v));
    const covered = dry;
    const floor = Math.max(bed[i], coverAt(survey, u, v));
    for (const o of outlets) {
      const along = o.side < 2 ? z : x;
      const away = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - edge;
      if (away < -pad || away > 0.5) continue;
      const beside = Math.max(o.first - half - along, along - o.last + half);
      const own = wobble(along, away);
      let near = Infinity;
      for (const c of mouthsOf(o)) near = Math.min(near, Math.abs(along - c.center + half) - c.radius * (0.9 + 0.075 * own));
      const outer = lerp(covered, Math.max(covered, o.level + 0.9 + 0.22 * own + 0.035 * clamp(near, 0, 14)), 1 - smoothstep(beside, 0, 18));
      dry = lerp(dry, outer, smoothstep(away, -8, 0) * (1 - smoothstep(beside, 18, 30)));
    }
    const start = smoothstep(d, 0, 4);
    if (survey && Math.abs(u - Math.round(u)) + Math.abs(v - Math.round(v)) < 1e-4) {
      survey.banks[i] = bank;
      survey.washes[i] = +(deep < 0);
    }
    drawn.channel = grassy ? 0 : 1 - smoothstep(bank, 0, 2.2);
    // A flood runs straight on over low ground, so keep to the solver's floor
    // there and let the hills take over at an uneven distance.
    dry = lerp(dry, Math.min(dry, floor), smoothstep(land - bed[i], -1.5, 0) * (1 - rising(x, z, d)));
    drawn.height = lerp(land, dry, start);
    if (bank === Infinity) return drawn;
    const cut = section(dry, level, bank, deep, shore);
    // Slope from the banks to the solver's floor. Taken straight down at the
    // waterline, it made every river a box with dark walls.
    const under = lerp(deep < 0 ? cut.bed : Math.min(cut.bed, bed[i]), cut.bed, Math.max(smoothstep(bank, -Math.min(4, 0.95 * wide), 0.5), smoothstep(out, -6, 0)));
    // The river may cut a corner over a bump in the solver's floor.
    const open = lerp(bed[i], deep < 0 ? bed[i] : Math.min(bed[i], cut.bed), smoothstep(d, 0, 1.5));
    drawn.height = lerp(lerp(open, land, smoothstep(bank, -1, 3)), lerp(dry, under, cut.amount), start);
    return drawn;
  };
}

// A mineral bed can remain exposed at low flow. Only the water mesh
// shows current inundation. Keep raised divides between mouths dry.
export function riverbedMask(level: number, floor: number) {
  return smoothstep(level - floor, -0.12, 0.15);
}
