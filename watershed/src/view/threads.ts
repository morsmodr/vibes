// The path each river takes from the last playable row to the outer controls.
// The receiving floor spreads water far wider than the river that feeds it,
// so its depth alone does not say where to draw the channel.
import { at, face, pad, sides, size, width } from "../reach/constants.ts";
import type { Catchment } from "../reach/domain.ts";
import { outfalls, type Outlet } from "../reach/outfalls.ts";
import { displayDepth } from "./channel.ts";

const shallow = 0.06, film = 0.12;
// A mouth with no water yet has a negative depth: its bed stands just clear.
const standing = 0.3;
// `later` marks a river still on its way when the year begins.
export type Mouth = { center: number; radius: number; depth: number; later?: boolean };
// Rows of x, z, surface level, half width and depth, in cells of the play area.
export const stride = 5;
// A river that sinks before the controls is drawn on from its own row
// `sinks`, `head` below the water in the last playable row.
export type Thread = { outlet?: Outlet; path: Float32Array; sinks?: number; head?: number; later?: boolean };
// `banks` is each margin cell's distance past the nearest river's waterline,
// and `washes` marks the cells whose nearest river has no water yet.
// `drawn` reads the finished land, once there is some, and `finished` waits for it.
type Survey = {
  bed: Float32Array; depth?: Float32Array; threads: Thread[]; lift?: Float32Array; settled: boolean;
  banks: Float32Array; washes: Uint8Array; drawn?: (x: number, z: number) => number; finished?: () => Iterable<void>;
};

const surveys = new WeakMap<Outlet[], Survey>();
const mouths = new WeakMap<Outlet, Mouth[]>();

export function surveyMouths(outlets: Outlet[], bed: Float32Array) {
  surveys.set(outlets, { bed, threads: [], settled: false, banks: new Float32Array(width * width).fill(1e3), washes: new Uint8Array(width * width) });
}
export const surveyed = (outlets: Outlet[]) => surveys.get(outlets);
/** What another thread needs to build the same land. The outlets must travel in
 *  the same message, so that the threads still point at them. */
export type Rivers = { threads: Thread[]; depth?: Float32Array; lift?: Float32Array; mouths: Mouth[][] };
export function riversOf(outlets: Outlet[]): Rivers | undefined {
  const survey = surveys.get(outlets);
  return survey && { threads: survey.threads, depth: survey.depth, lift: survey.lift, mouths: outlets.map(mouthsOf) };
}
export function adoptRivers(outlets: Outlet[], bed: Float32Array, { threads, depth, lift, mouths: own }: Rivers) {
  if (surveys.get(outlets)?.settled) return;
  surveyMouths(outlets, bed);
  Object.assign(surveys.get(outlets)!, { threads, depth, lift, settled: true });
  for (const [k, o] of outlets.entries()) mouths.set(o, own[k]);
}
/** Every river that leaves the valley, for drawing only. The survey of outfalls
 *  reads the solver's depth, and misses a river that crosses as a thin film. */
export function leaving(reach: Catchment, depth = reach.sim.depth.map((_, i) => displayDepth(reach.sim, i))) {
  const { sim } = reach, outlets = outfalls(reach);
  surveyMouths(outlets, sim.terrain);
  settleMouths(outlets, depth, fronts(sim, depth));
  return { outlets, rivers: riversOf(outlets)! };
}
/** Where an outlet's rivers cross the outer controls. */
export function mouthsOf(o: Outlet): Mouth[] {
  let own = mouths.get(o);
  if (!own) {
    own = o.mouths.map((m) => ({ center: m.center, radius: Math.min(5, Math.max(2.3, m.radius * 0.45)), depth: 0.8 }));
    mouths.set(o, own);
  }
  return own;
}

// Beyond this cost a crossing reaches nothing, so the search need not go on.
const far = 320;
// The first water is traced inside one frame. A flat binary heap keeps that
// short: a list of pairs spent most of the time on memory.
let heapCost = new Float64Array(1 << 14), heapCell = new Int32Array(1 << 14);

let held = 0;
function push(c: number, i: number) {
  if (held === heapCost.length) {
    const costs = new Float64Array(2 * held), cells = new Int32Array(2 * held);
    costs.set(heapCost); cells.set(heapCell);
    heapCost = costs; heapCell = cells;
  }
  let k = held++;
  while (k) {
    const up = (k - 1) >> 1;
    if (heapCost[up] <= c) break;
    heapCost[k] = heapCost[up]; heapCell[k] = heapCell[up];
    k = up;
  }
  heapCost[k] = c; heapCell[k] = i;
}
function drop() {
  const c = heapCost[--held], i = heapCell[held];
  let k = 0;
  for (;;) {
    let next = 2 * k + 1;
    if (next >= held) break;
    if (next + 1 < held && heapCost[next + 1] < heapCost[next]) next++;
    if (c <= heapCost[next]) break;
    heapCost[k] = heapCost[next]; heapCell[k] = heapCell[next];
    k = next;
  }
  heapCost[k] = c; heapCell[k] = i;
}

// Cost to every margin cell from one crossing. Deep water is cheap, dry
// ground is dear, and climbing is worse, so the path stays in the river.
function spread(starts: number[], bed: Float32Array, depth: Float32Array) {
  const cost = new Float64Array(width * width).fill(Infinity);
  const from = new Int32Array(width * width).fill(-1);
  held = 0;
  for (const i of starts) { cost[i] = 0; push(0, i); }
  while (held) {
    const c = heapCost[0], i = heapCell[0];
    drop();
    if (c > cost[i]) continue;
    // Goals are scored with up to three times their depth taken off.
    if (c > far + 100) break;
    const x = i % width, z = Math.floor(i / width);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const u = x + dx, v = z + dz;
      if ((!dx && !dz) || u < 0 || v < 0 || u >= width || v >= width) continue;
      // Stay in the margin. The playable reach is drawn already.
      if (u > pad && v > pad && u < pad + size - 1 && v < pad + size - 1) continue;
      const j = v * width + u;
      const climb = Math.max(0, bed[j] + depth[j] - bed[i] - depth[i] - 0.02);
      const step = (dx && dz ? Math.SQRT2 : 1) * (depth[j] > shallow ? 1 + 0.5 / (depth[j] + 0.1) : 14) + climb * 40;
      if (c + step < cost[j]) { cost[j] = c + step; from[j] = i; push(c + step, j); }
    }
  }
  return { cost, from };
}

const leaves = (i: number) => {
  const u = i % width - pad, v = Math.floor(i / width) - pad;
  return u <= 0 || v <= 0 || u >= size - 1 || v >= size - 1;
};
// Where rivers still on their way down the valley have come to. First the foot
// of each spring's water that has not reached the border, then single arms of
// the others: a front takes in water from behind and passes little of it on.
function fronts(sim: Catchment["sim"], depth: Float32Array) {
  const { terrain, springs, depth: own } = sim;
  const found: { foot: number; most: number }[] = [], seen = new Uint8Array(width * width);
  const level = (i: number) => terrain[i] + own[i];
  for (const { index } of springs) {
    const wet: number[] = [];
    const visit = (i: number) => { if (!seen[i] && depth[i] > shallow) { seen[i] = 1; wet.push(i); } };
    for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) visit(index + v * width + u);
    let out = !wet.length;
    for (let k = 0; k < wet.length; k++) {
      if (leaves(wet[k])) { out = true; continue; }
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) visit(wet[k] + v * width + u);
    }
    if (!out) found.push({ foot: wet.reduce((a, b) => (level(b) < level(a) ? b : a)), most: Infinity });
  }
  const r = 5;
  for (let v = r + 1; v < size - r - 1; v++) for (let u = r + 1; u < size - r - 1; u++) {
    const foot = at(u, v);
    if (depth[foot] <= shallow) continue;
    let lowest = true;
    for (let k = 0; k < 9 && lowest; k++) {
      const j = foot + (k % 3) - 1 + (Math.floor(k / 3) - 1) * width;
      lowest = j === foot || depth[j] <= shallow || level(j) > level(foot);
    }
    if (!lowest) continue;
    let comes = 0, goes = 0;
    for (let k = -r; k <= r; k++) for (const side of sides) {
      const flow = side < 2 ? sim.inflow(u + pad + (side ? r : -r), v + pad + k, side) : sim.inflow(u + pad + k, v + pad + (side === 3 ? r : -r), side);
      if (flow > 0) comes += flow; else goes -= flow;
    }
    if (comes - goes > 1.5 && goes < comes / 2) found.push({ foot, most: 70 });
  }
  return found;
}
/** Where water will leave the map from there: it fills each hollow and runs on
 *  from the lowest point of the rim. An arm must have a short, dry way out. */
function crossingOf(foot: number, most: number, bed: Float32Array, depth: Float32Array) {
  const from = new Int32Array(width * width).fill(-1);
  held = 0;
  from[foot] = foot;
  push(bed[foot] + depth[foot], foot);
  while (held) {
    const level = heapCost[0], end = heapCell[0];
    drop();
    if (leaves(end)) {
      let steps = 0, wet = 0;
      for (let i = end; i !== foot; i = from[i]) if (steps++ < 12 && depth[i] > shallow) wet++;
      return most === Infinity || (steps < most && wet < 3) ? end : -1;
    }
    for (const j of [end - 1, end + 1, end - width, end + width]) {
      if (from[j] >= 0) continue;
      from[j] = end;
      push(Math.max(level, bed[j] + depth[j]), j);
    }
  }
  return -1;
}

/** Trace once from the first water, and add an outlet for each river without one. */
export function settleMouths(outlets: Outlet[], depth: Float32Array, arriving: { foot: number; most: number }[] = []) {
  const survey = surveys.get(outlets);
  if (!survey || survey.settled) return;
  survey.settled = true;
  survey.depth = depth;
  const { bed, threads } = survey;
  const ends = new Map<Outlet, Mouth[]>();
  const crossing = (o: Outlet, j: number) => face(o.side, j, pad);
  // Outlets stay in order along their side, because the sheet is laid between them.
  function add(o: Outlet) {
    const after = outlets.findIndex((p) => p.side > o.side || (p.side === o.side && p.first >= o.last));
    outlets.splice(after < 0 ? outlets.length : after, 0, o);
    return o;
  }
  // The wet controls around one cell, joined to a neighbour at the same level
  // as the survey of outfalls does.
  function open(side: Outlet["side"], j: number) {
    let first = j, last = j;
    while (first >= 0 && depth[face(side, first, pad)] > shallow) first--;
    while (last < size && depth[face(side, last, pad)] > shallow) last++;
    const controls: number[] = [];
    let control = face(side, j, pad);
    for (let k = first + 1; k < last; k++) {
      const i = face(side, k, pad);
      controls.push(i);
      if (depth[i] > depth[control]) control = i;
    }
    const level = bed[control] + depth[control];
    const mouth = { center: (first + last) / 2, radius: (last - first) / 2 };
    const beside = outlets.find((o) => {
      const from = Math.min(o.last, last), to = Math.max(o.first, first);
      if (o.side !== side || sunk.has(o) || to - from >= 48 || Math.abs(level - o.level) >= 1.1) return false;
      for (let k = from; k <= to; k++) if (bed[crossing(o, k)] >= level + 3) return false;
      return true;
    });
    if (!beside) return add({ side, first, last, control, controls, level, mouths: [mouth], low: -Infinity, high: Infinity });
    beside.first = Math.min(beside.first, first);
    beside.last = Math.max(beside.last, last);
    beside.mouths.push(mouth);
    beside.controls.push(...controls);
    return beside;
  }
  const sunk = new Set<Outlet>();
  function trace(starts: number[], radius: number, near: readonly Outlet["side"][], wash?: Outlet["mouths"][number], only?: Outlet, later = false, run?: [number, number]) {
    const dry = !!wash;
    const { cost, from } = spread(starts, bed, depth);
    const goals = only ? [only] : outlets.filter((o) => near.includes(o.side) && !sunk.has(o));
    let best = -1, outlet: Outlet | undefined, least = Infinity;
    for (const o of goals) for (let j = o.first + 1; j < o.last; j++) {
      const i = crossing(o, j);
      if (depth[i] <= shallow || (wash && Math.abs(j - wash.center) > wash.radius)) continue;
      const c = cost[i] - 3 * depth[i];
      if (c < least) { least = c; best = i; outlet = o; }
    }
    let sinks = false;
    if (least > far) {
      if (dry) return;
      // It crosses too thinly to count as an outfall, or sinks on the way.
      outlet = undefined; best = -1;
      let side = near[0], mouth = 0;
      for (const wet of [true, false]) {
        least = wet ? far : Infinity;
        for (const s of wet ? near : near.slice(0, 1)) for (let j = 1; j < size - 1; j++) {
          const i = face(s, j, pad), c = cost[i];
          if (wet && depth[i] <= shallow) continue;
          if (c < least) { least = c; best = i; side = s; mouth = j; sinks = !wet; }
        }
        if (best >= 0) break;
      }
      if (best < 0) return;
      if (sinks || later) {
        sinks = true;
        const control = starts.reduce((a, b) => (depth[b] > depth[a] ? b : a)), reach = radius + 6;
        outlet = add({ side, first: Math.floor(mouth - reach), last: Math.ceil(mouth + reach), control, controls: [control],
          level: bed[best], mouths: [{ center: mouth, radius }], low: -Infinity, high: Infinity });
        sunk.add(outlet);
      } else outlet = open(side, mouth);
    }
    if (best < 0 || !outlet) return;
    // Its own pool can stand a little above the outlet's shared level.
    const clear = -standing - Math.max(0, bed[best] + depth[best] - outlet.level);
    const cells: number[] = [];
    for (let i = best; i >= 0; i = from[i]) cells.push(i);
    cells.reverse();
    if (cells.length < 2) return;
    // Straighten the eight-way steps, but hold both ends.
    let x = cells.map((i) => i % width - pad), z = cells.map((i) => Math.floor(i / width) - pad);
    const soften = (a: number[]) => a.map((v, k) => k && k < a.length - 1 ? (a[k - 1] + 2 * v + a[k + 1]) / 4 : v);
    for (let k = 0; k < 6; k++) { x = soften(x); z = soften(z); }
    // The cheapest way out can begin beside one bank. Begin in the middle of
    // the river instead, or its banks jump sideways at the border.
    if (run) {
      const line = near[0] < 2 ? z : x, from = line[0], room = radius - 0.3;
      const middle = run[1] - run[0] <= 2 * room ? (run[0] + run[1]) / 2 : Math.min(run[1] - room, Math.max(run[0] + room, from));
      for (let k = 0; k < line.length; k++) { const t = Math.max(0, 1 - k / 12); line[k] += (middle - from) * t * t * (3 - 2 * t); }
    }
    const path = new Float32Array(cells.length * stride);
    let level = Infinity, wet = 0;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      level = Math.min(level, bed[i] + (later ? Math.max(0.15, depth[i]) : depth[i]));
      if (depth[i] > shallow) wet = k;
      path.set([x[k], z[k], level, radius, dry ? clear : Math.max(k > wet ? 0.3 : 0.12, depth[i])], k * stride);
    }
    const thread: Thread = { outlet, path, later };
    threads.push(thread);
    if (sinks) {
      outlet.level = level;
      thread.sinks = wet;
      thread.head = bed[outlet.control] + Math.max(later ? 0.3 : 0, depth[outlet.control]) - level;
    }
    const center = outlet.side < 2 ? z.at(-1)! : x.at(-1)!;
    const own = ends.get(outlet) ?? [];
    ends.set(outlet, own);
    // Threads that already share a bed leave as one river.
    const shared = own.find((c) => Math.abs(c.center - center) < c.radius + radius + 2);
    if (shared) {
      const share = radius * radius / (radius * radius + shared.radius * shared.radius);
      shared.center += (center - shared.center) * share;
      shared.radius = Math.min(7, Math.hypot(shared.radius, 0.6 * radius));
      shared.depth = Math.max(shared.depth, dry ? clear : depth[best]);
    } else own.push({ center, radius, depth: dry ? clear : Math.max(0.2, depth[best]), later: later && sinks });
  }
  const runs: { starts: number[]; deep: number; radius: number; near: Outlet["side"][]; run: [number, number] }[] = [];
  for (const side of sides) {
    // Two outlets can share a corner, so also offer the neighbouring sides.
    const near = [side, ...sides.filter((s) => (s < 2) !== (side < 2))];
    for (let j = 0; j < size;) {
      if (depth[face(side, j)] <= shallow) { j++; continue; }
      const first = j, starts: number[] = [];
      let deep = 0;
      for (; j < size && depth[face(side, j)] > shallow; j++) deep = Math.max(deep, depth[face(side, j)]);
      for (let k = first; k < j; k++) if (depth[face(side, k)] > deep * 0.7) starts.push(face(side, k));
      runs.push({ starts, deep, radius: Math.min(7, Math.max(1.6, (j - first) / 2 + 0.3)), near, run: [first, j - 1] });
    }
  }
  // Rivers first. A film of water beside one is no river of its own.
  runs.sort((a, b) => b.deep - a.deep);
  for (const { starts, deep, radius, near, run } of runs) if (deep >= film) trace(starts, radius, near, undefined, undefined, false, run);
  // Then the rivers still on their way down the valley. Without a bed to
  // receive them they stopped dead at the border when they came. Of two close
  // together, the water takes the lower. Up on the hills nobody sees it stop,
  // and a bed there would need a bank as high as a wall.
  const coming = arriving.map(({ foot, most }) => ({ i: crossingOf(foot, most, bed, depth), most })).filter(({ i }) => i >= 0 && bed[i] < 12);
  coming.sort((a, b) => bed[a.i] + depth[a.i] - bed[b.i] - depth[b.i]);
  for (const { i, most } of coming) {
    const u = i % width - pad, v = Math.floor(i / width) - pad;
    if (threads.some(({ path, later }) => Math.hypot(path[0] - u, path[1] - v) < path[3] + (later || most < Infinity ? 11 : 6))) continue;
    const side = v >= size - 1 ? 3 : v <= 0 ? 2 : u <= 0 ? 0 : 1;
    trace([i], 3, [side, ...sides.filter((s) => (s < 2) !== (side < 2))], undefined, undefined, true);
  }
  // A mouth no river reaches yet can carry one after a storm. Keep a dry
  // wash there, from the lowest gap in the last row.
  for (const o of outlets) for (const m of o.mouths) {
    const reach = m.radius + 6;
    if (ends.get(o)?.some((c) => Math.abs(c.center - m.center) < reach)) continue;
    let low = face(o.side, Math.min(size - 1, Math.round(m.center)));
    for (let j = Math.max(0, Math.floor(m.center - reach)); j <= Math.min(size - 1, m.center + reach); j++)
      if (bed[face(o.side, j)] < bed[low]) low = face(o.side, j);
    // Beside other rivers, a wash needs a stream that nearly reaches it.
    const [col, row] = [low % width, Math.floor(low / width)];
    let near = 0;
    for (let r = 0; r <= 20; r++) for (let k = -12; k <= 12; k++) {
      const u = o.side < 2 ? col + (o.side ? -r : r) : col + k, v = o.side < 2 ? row + k : row + (o.side === 3 ? -r : r);
      if (u >= pad && v >= pad && u < pad + size && v < pad + size) near = Math.max(near, depth[v * width + u]);
    }
    if (ends.has(o) && near < 0.15) continue;
    trace([low], 3.4, [], m, o);
  }
  for (const [o, own] of ends) mouths.set(o, own.sort((a, b) => a.center - b.center));
  // Lead every thread into the mouth it shares, at that mouth's width.
  for (const { outlet, path } of threads) {
    if (!outlet) continue;
    const across = outlet.side < 2 ? 1 : 0, last = path.length - stride;
    const end = path[last + across];
    const mouth = ends.get(outlet)!.reduce((a, b) => (Math.abs(b.center - end) < Math.abs(a.center - end) ? b : a));
    const shift = mouth.center - end, radius = path[3], deep = path[last + 4];
    for (let k = 0; k <= last; k += stride) {
      const t = Math.min(1, Math.max(0, (k / last - 0.25) / 0.75)), s = t * t * (3 - 2 * t);
      path[k + across] += shift * s;
      path[k + 3] = radius + (mouth.radius - radius) * s;
      path[k + 4] += (mouth.depth - deep) * s;
      path[k + 2] += (outlet.level - path[last + 2]) * s * (k < last ? 1 : 0);
    }
    path[last + 2] = outlet.level;
  }
  // Stand land over the rest of the flooded margin. Its sides are steep, so
  // a high stream never lifts the lower ground around it.
  const lift = new Float32Array(width * width).fill(-Infinity);
  for (let i = 0; i < lift.length; i++) if (depth[i] > 0.02) lift[i] = bed[i] + depth[i] + 0.35;
  // A river still on its way will raise a level pool in the margin about this
  // far above the bed it crosses. The cover eases in from the border, unevenly, and runs
  // out into the ground beside the pool.
  for (const { path, later } of threads) if (later) {
    const u = Math.round(path[0]), v = Math.round(path[1]), pool = bed[at(u, v)] + 1.2, reach = 48;
    for (let z = Math.max(-pad, v - reach); z < Math.min(size + pad, v + reach); z++)
      for (let x = Math.max(-pad, u - reach); x < Math.min(size + pad, u + reach); x++) {
        const i = at(x, z), out = Math.max(-x, -z, x - size + 1, z - size + 1);
        const ease = 13 + 2.6 * Math.sin(0.24 * x + 0.17 * z + u) + 1.5 * Math.sin(0.15 * z - 0.55 * x);
        const top = pool - 0.1 * Math.max(0, ease - out) - 0.08 * Math.max(0, Math.hypot(x - u, z - v) - 20);
        if (bed[i] < top && bed[i] > pool - 3.2) lift[i] = Math.max(lift[i], top);
      }
  }
  const slope = 1.1, last = width - 1;
  for (const [from, step] of [[0, 1], [last, -1]]) for (let b = 0; b < width; b++) for (let a = 0; a < width; a++) {
    const x = from + a * step, z = from + b * step, i = z * width + x;
    let top = lift[i];
    if (a) top = Math.max(top, lift[i - step] - slope);
    if (b) {
      const row = i - step * width;
      top = Math.max(top, lift[row] - slope);
      if (x) top = Math.max(top, lift[row - 1] - slope * Math.SQRT2);
      if (x < last) top = Math.max(top, lift[row + 1] - slope * Math.SQRT2);
    }
    lift[i] = top;
  }
  survey.lift = lift;
}
/** Height of the land that covers flooded ground, carried on past the controls. */
export function coverAt(survey: Survey | undefined, u: number, v: number) {
  const hold = (p: number) => Math.min(size - 1 + pad, Math.max(-pad, p));
  const a = hold(u), b = hold(v), i = Math.min(size + pad - 2, Math.floor(a)), j = Math.min(size + pad - 2, Math.floor(b));
  if (!survey?.lift) return -Infinity;
  const { lift } = survey, k = at(i, j), s = a - i, t = b - j;
  const beyond = Math.max(Math.abs(u - a), Math.abs(v - b));
  const height = (lift[k] * (1 - s) + lift[k + 1] * s) * (1 - t) + (lift[k + width] * (1 - s) + lift[k + width + 1] * s) * t;
  // The thin fringe runs out within 22 units.
  return Number.isFinite(height) ? height - 0.015 * beyond - 0.3 * Math.max(0, beyond - 24) : -Infinity;
}
export const cellAt = (u: number, v: number) => at(Math.round(u), Math.round(v));
