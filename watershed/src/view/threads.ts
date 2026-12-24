// The path each river takes from the last playable row to the outer controls.
// The receiving floor spreads water far wider than the river that feeds it,
// so its depth alone does not say where to draw the channel.
import { at, face, pad, sides, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";

const shallow = 0.06, film = 0.12;
// A mouth with no water yet has a negative depth: its bed stands just clear.
const standing = 0.3;
export type Mouth = { center: number; radius: number; depth: number };
// Rows of x, z, surface level, half width and depth, in cells of the play area.
export const stride = 5;
export type Thread = { outlet?: Outlet; path: Float32Array };
// `banks` is each margin cell's distance past the nearest river's waterline,
// and `washes` marks the cells whose nearest river has no water yet.
// `drawn` reads the finished land, once there is some, and `finished` waits for it.
type Survey = {
  bed: Float32Array; threads: Thread[]; lift?: Float32Array; settled: boolean;
  banks: Float32Array; washes: Uint8Array; drawn?: (x: number, z: number) => number; finished?: () => Iterable<void>;
};

const surveys = new WeakMap<Outlet[], Survey>();
const mouths = new WeakMap<Outlet, Mouth[]>();

export function surveyMouths(outlets: Outlet[], bed: Float32Array) {
  surveys.set(outlets, { bed, threads: [], settled: false, banks: new Float32Array(width * width).fill(1e3), washes: new Uint8Array(width * width) });
}
export const settled = (outlets: Outlet[]) => surveys.get(outlets)?.settled ?? true;
export const surveyed = (outlets: Outlet[]) => surveys.get(outlets);
/** What another thread needs to build the same land. The outlets must travel in
 *  the same message, so that the threads still point at them. */
export type Rivers = { threads: Thread[]; lift?: Float32Array; mouths: Mouth[][] };
export function riversOf(outlets: Outlet[]): Rivers | undefined {
  const survey = surveys.get(outlets);
  return survey && { threads: survey.threads, lift: survey.lift, mouths: outlets.map(mouthsOf) };
}
export function adoptRivers(outlets: Outlet[], bed: Float32Array, { threads, lift, mouths: own }: Rivers) {
  if (surveys.get(outlets)?.settled) return;
  surveyMouths(outlets, bed);
  Object.assign(surveys.get(outlets)!, { threads, lift, settled: true });
  for (const [k, o] of outlets.entries()) mouths.set(o, own[k]);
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

// Cost to every margin cell from one crossing. Deep water is cheap, dry
// ground is dear, and climbing is worse, so the path stays in the river.
function spread(starts: number[], bed: Float32Array, depth: Float32Array) {
  const cost = new Float64Array(width * width).fill(Infinity);
  const from = new Int32Array(width * width).fill(-1);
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

/** Trace once from the first frame of water. Without one, keep the estimate. */
export function settleMouths(outlets: Outlet[], depth?: Float32Array) {
  const survey = surveys.get(outlets);
  if (!survey || survey.settled) return;
  survey.settled = true;
  if (!depth) return;
  const { bed, threads } = survey;
  const ends = new Map<Outlet, Mouth[]>();
  function trace(starts: number[], radius: number, goals: Outlet[], wash?: Outlet["mouths"][number]) {
    const dry = !!wash;
    const { cost, from } = spread(starts, bed, depth!);
    let best = -1, outlet: Outlet | undefined, least = Infinity;
    for (const o of goals) for (let j = o.first + 1; j < o.last; j++) {
      const i = face(o.side, j, pad);
      if (depth![i] <= shallow || (wash && Math.abs(j - wash.center) > wash.radius)) continue;
      const c = cost[i] - 3 * depth![i];
      if (c < least) { least = c; best = i; outlet = o; }
    }
    // A stream that sinks into the margin still needs its own bed there.
    if (least > far) {
      let reached = 0;
      outlet = undefined; best = -1;
      if (dry || starts.every((i) => depth![i] < film)) return;
      for (let i = 0; i < cost.length; i++)
        if (depth![i] > shallow && cost[i] < 24 && cost[i] > reached) { reached = cost[i]; best = i; }
    }
    if (best < 0) return;
    // Its own pool can stand a little above the outlet's shared level.
    const clear = -standing - (outlet ? Math.max(0, bed[best] + depth![best] - outlet.level) : 0);
    const cells: number[] = [];
    for (let i = best; i >= 0; i = from[i]) cells.push(i);
    cells.reverse();
    if (cells.length < 2) return;
    // Straighten the eight-way steps, but hold both ends.
    let x = cells.map((i) => i % width - pad), z = cells.map((i) => Math.floor(i / width) - pad);
    const soften = (a: number[]) => a.map((v, k) => k && k < a.length - 1 ? (a[k - 1] + 2 * v + a[k + 1]) / 4 : v);
    for (let k = 0; k < 6; k++) { x = soften(x); z = soften(z); }
    const path = new Float32Array(cells.length * stride);
    let level = Infinity;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      level = Math.min(level, bed[i] + depth![i]);
      path.set([x[k], z[k], level, radius, dry ? clear : Math.max(0.12, depth![i])], k * stride);
    }
    threads.push({ outlet, path });
    if (!outlet) return;
    const center = outlet.side < 2 ? z.at(-1)! : x.at(-1)!;
    const own = ends.get(outlet) ?? [];
    ends.set(outlet, own);
    // Threads that already share a bed leave as one river.
    const near = own.find((c) => Math.abs(c.center - center) < c.radius + radius + 2);
    if (near) {
      const share = radius * radius / (radius * radius + near.radius * near.radius);
      near.center += (center - near.center) * share;
      near.radius = Math.min(7, Math.hypot(near.radius, 0.6 * radius));
      near.depth = Math.max(near.depth, dry ? clear : depth![best]);
    } else own.push({ center, radius, depth: dry ? clear : Math.max(0.2, depth![best]) });
  }
  const runs: { starts: number[]; deep: number; radius: number; goals: Outlet[] }[] = [];
  for (const side of sides) {
    // Two outlets can share a corner, so also offer the neighbouring sides.
    const goals = outlets.filter((o) => o.side === side || (o.side < 2) !== (side < 2));
    for (let j = 0; j < size;) {
      if (depth[face(side, j)] <= shallow) { j++; continue; }
      const first = j, starts: number[] = [];
      let deep = 0;
      for (; j < size && depth[face(side, j)] > shallow; j++) deep = Math.max(deep, depth[face(side, j)]);
      for (let k = first; k < j; k++) if (depth[face(side, k)] > deep * 0.7) starts.push(face(side, k));
      runs.push({ starts, deep, radius: Math.min(7, Math.max(1.6, (j - first) / 2 + 0.3)), goals });
    }
  }
  // Rivers first. A film of water beside one is no river of its own.
  runs.sort((a, b) => b.deep - a.deep);
  for (const { starts, deep, radius, goals } of runs) if (deep >= film) trace(starts, radius, goals);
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
    trace([low], 3.4, [o], m);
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
