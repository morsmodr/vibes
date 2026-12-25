/** The ground people have worn between their doors, their fields and the river. */

export type Spot = { x: number; y: number };
export interface Trodden {
  /** Cells to a side, then one height and one calm water depth a cell. */
  n: number;
  heights: Float32Array;
  depth: Float32Array;
  /** What stands on the ground, two samples a cell: trunks, scrub and stones. */
  cover: Uint8Array;
  homes: Spot[];
  /** Where each home's own stones end. */
  doors: Spot[];
  fields: Spot[];
}

/** Bytes a side, spread over the cells' centres as the yards are. */
export const treadSize = 1024;
const margin = 15, yardReach = 2.7, plotReach = 4.6, plotEdge = 5.8;
const steps = [-2, -1, 0, 1, 2].flatMap((y) => [-2, -1, 0, 1, 2].map((x) => [x, y]))
  .filter(([x, y]) => (Math.abs(x) | Math.abs(y)) === 1 || Math.abs(x * y) === 2);
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (v: number, a: number, b: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function wander(x: number, y: number) {
  return Math.sin(x * 0.21 + 1.7 * Math.sin(y * 0.13)) * Math.cos(y * 0.19 - 1.3 * Math.sin(x * 0.11));
}

/** Least effort over the grid, spreading from a door until `there` says stop. */
function spread({ n, heights }: Trodden, price: Float32Array, from: number, limit: number, there?: (cell: number) => boolean) {
  const cost = new Float32Array(n * n).fill(Infinity), back = new Int32Array(n * n).fill(-1);
  const queue: number[] = [from], rank: number[] = [0];
  cost[from] = 0;
  const put = (cell: number, r: number) => {
    let i = queue.length;
    for (; i > 0; ) {
      const up = (i - 1) >> 1;
      if (rank[up] <= r) break;
      queue[i] = queue[up]; rank[i] = rank[up]; i = up;
    }
    queue[i] = cell; rank[i] = r;
  };
  const take = () => {
    const cell = queue[0], last = queue.pop()!, r = rank.pop()!, size = queue.length;
    if (size) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= size) break;
        if (down + 1 < size && rank[down + 1] < rank[down]) down++;
        if (rank[down] >= r) break;
        queue[i] = queue[down]; rank[i] = rank[down]; i = down;
      }
      queue[i] = last; rank[i] = r;
    }
    return cell;
  };
  const done = new Uint8Array(n * n);
  while (queue.length) {
    const at = take();
    if (done[at]) continue;
    done[at] = 1;
    if (there?.(at)) return { cost, back, end: at };
    const x = at % n, y = (at - x) / n;
    for (const [dx, dy] of steps) {
      const to = (y + dy) * n + x + dx;
      if (done[to] || price[to] === Infinity) continue;
      // A long stride must not clear a corner of water.
      const mid = (y + Math.trunc(dy / 2)) * n + x + Math.trunc(dx / 2);
      const side = (y + dy - Math.trunc(dy / 2)) * n + x + dx - Math.trunc(dx / 2);
      if (price[mid] === Infinity || price[side] === Infinity) continue;
      const far = Math.hypot(dx, dy), climb = Math.abs(heights[to] - heights[at]) / far;
      if (climb > 0.62) continue;
      const total = cost[at] + far * (price[at] + price[to]) * 0.5 * (1 + (climb / 0.15) ** 2);
      if (total < cost[to] && total < limit) { cost[to] = total; back[to] = at; put(to, total); }
    }
  }
  return { cost, back, end: -1 };
}

/** How hard each cell is to cross. Nobody wades, or walks through a crop. */
function going(land: Trodden) {
  const { n, depth, cover, homes, fields } = land;
  const price = new Float32Array(n * n).fill(Infinity);
  for (let y = margin; y < n - margin; y++)
    for (let x = margin; x < n - margin; x++) {
      const i = y * n + x;
      if (depth[i] > 0.03) continue;
      // Growth is cleared off a field and its margins, sooner or later.
      const open = fields.some((field) => Math.max(Math.abs(field.x - x), Math.abs(field.y - y)) < 12);
      let wet = 0, held = 0;
      for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) if (depth[i + v * n + u] > 0.03) wet++;
      if (!open) for (let v = -1; v <= 2; v++) for (let u = -1; u <= 2; u++) held = Math.max(held, cover[(2 * y + v) * 2 * n + 2 * x + u]);
      price[i] = 1.25 + 0.45 * wander(x, y) + Math.min(2.2, wet * 0.25) + held / 32;
    }
  const shut = ({ x, y }: Spot, reach: number) => {
    for (let v = Math.ceil(y - reach); v <= y + reach; v++)
      for (let u = Math.ceil(x - reach); u <= x + reach; u++)
        if (Math.hypot(u - x, v - y) <= reach) price[v * n + u] = Infinity;
  };
  for (const home of homes) shut(home, yardReach);
  for (const field of fields) shut(field, plotReach);
  return price;
}

export function footpaths(land: Trodden): Uint8Array {
  const { n, depth, doors, fields } = land, wear = new Uint8Array(treadSize * treadSize);
  const price = going(land), scale = (n - 1) / treadSize;
  const cellAt = ({ x, y }: Spot) => Math.round(y) * n + Math.round(x);
  // A doorstep is always worth leaving, whatever grows beside it.
  for (const door of doors) price[cellAt(door)] = 1;
  const beside = (cell: number, spot: Spot) => Math.hypot(cell % n - spot.x, Math.floor(cell / n) - spot.y) <= plotEdge;
  const shore = (cell: number) => [-n, n, -1, 1].some((d) => depth[cell + d] > 0.03);

  type Way = { from: number; there: (cell: number) => boolean; cost: number; use: number; fades: boolean; into?: Spot };
  const ways: Way[] = [], reached = doors.map((door) => spread(land, price, cellAt(door), 300).cost);
  // Neighbours first: the shortest set of walks that joins everyone who can be joined.
  const group = doors.map((_, i) => i), pairs: [number, number, number][] = [];
  doors.forEach((_, i) => doors.forEach((to, j) => { if (j > i) pairs.push([reached[i][cellAt(to)], i, j]); }));
  for (const [cost, i, j] of pairs.sort((a, b) => a[0] - b[0])) {
    if (cost === Infinity || group[i] === group[j]) continue;
    const old = group[j], goal = cellAt(doors[j]);
    group.forEach((g, k) => { if (g === old) group[k] = group[i]; });
    ways.push({ from: i, there: (cell) => cell === goal, cost, use: 0.92, fades: false });
  }
  const nearest = (i: number, there: (cell: number) => boolean) => {
    let best = Infinity;
    reached[i].forEach((cost, cell) => { if (cost < best && there(cell)) best = cost; });
    return best;
  };
  for (const field of fields) {
    const there = (cell: number) => beside(cell, field), costs = doors.map((_, i) => nearest(i, there));
    const from = costs.indexOf(Math.min(...costs));
    if (costs[from] < 270) ways.push({ from, there, cost: costs[from], use: 1, fades: false, into: field });
  }
  // Water is carried up by hand, but only from close by.
  doors.forEach((_, i) => {
    const cost = nearest(i, shore);
    if (cost < 60) ways.push({ from: i, there: shore, cost, use: 0.8, fades: true });
  });

  for (const { from, there, use, fades, into } of ways.sort((a, b) => a.cost - b.cost)) {
    const { back, end } = spread(land, price, cellAt(doors[from]), 300, there);
    if (end < 0) continue;
    let line: Spot[] = [];
    for (let at = end; at >= 0; at = back[at]) line.push({ x: at % n, y: Math.floor(at / n) });
    line.reverse();
    line[0] = doors[from];
    // On to the first row, under the crop's own edge.
    if (into) for (const near of [0.3, 0.55]) line.push({ x: line[line.length - 1].x + (into.x - line[line.length - 1].x) * near, y: line[line.length - 1].y + (into.y - line[line.length - 1].y) * near });
    // Feet round off the corners of a grid.
    for (let pass = 0; pass < 5; pass++)
      line = line.map((p, i) => {
        const a = line[i - 1], b = line[i + 1];
        return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 } : p;
      });
    let total = 0;
    for (let i = 1; i < line.length; i++) total += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    let gone = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], far = Math.hypot(b.x - a.x, b.y - a.y), count = Math.ceil(far / 0.22);
      for (let k = 0; k < count; k++) {
        const x = a.x + (b.x - a.x) * k / count, y = a.y + (b.y - a.y) * k / count;
        const left = total - gone - far * k / count;
        // Some stretches are kept by many feet and others half grown over.
        const kept = 0.8 + 0.2 * Math.sin(x * 0.37 + 2 * Math.sin(y * 0.29));
        stamp(wear, x / scale - 0.5, y / scale - 0.5, scale, use * kept * (fades ? smoothstep(left, 0, 3) : 1), 0.62 + 0.14 * Math.sin(x * 0.6 - y * 0.8));
        const cell = Math.round(y) * n + Math.round(x);
        if (price[cell] < Infinity) price[cell] = Math.min(price[cell], 0.45);
      }
      gone += far;
    }
  }
  return wear;
}

function stamp(wear: Uint8Array, cx: number, cy: number, scale: number, use: number, wide: number) {
  const r = Math.ceil((wide + 0.35) / scale);
  for (let j = Math.max(0, Math.floor(cy) - r); j <= Math.min(treadSize - 1, cy + r); j++)
    for (let i = Math.max(0, Math.floor(cx) - r); i <= Math.min(treadSize - 1, cx + r); i++) {
      const u = i * scale, v = j * scale, d = Math.hypot(i - cx, j - cy) * scale;
      const grit = Math.sin(5 * u + 2 * v) * 0.08 + Math.cos(7 * v - u) * 0.05;
      const value = 255 * use * (1 - smoothstep(d + grit, wide * 0.3, wide + 0.15));
      const k = j * treadSize + i;
      if (value > wear[k]) wear[k] = value;
    }
}
