// Floodplain distance & nearest water surface elevation BFS.
// Extracted from houses.ts so approach.worker.ts does not bundle home placement/rules.

const WATER = 0.3; // depth that reads as water

/**
 * For every cell within reach of water: the distance to the nearest water cell (8-neighbour
 * steps) and that water's surface height. Infinity where no water is within reach.
 */
export function* nearestWaterAsync(n: number, terrain: Float32Array, depth: Float32Array, reach: number) {
  const distance = new Float32Array(n * n).fill(Infinity);
  const surface = new Float32Array(n * n);
  let queue: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (depth[i] >= WATER) {
      distance[i] = 0;
      surface[i] = terrain[i] + depth[i];
      queue.push(i);
    }
  }
  yield;
  for (let d = 1; d <= reach && queue.length; d++) {
    if (d % 3 === 0) yield;
    const next: number[] = [];
    for (const i of queue) {
      const x = i % n, y = (i - x) / n;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
          const j = yy * n + xx;
          if (distance[j] !== Infinity) continue;
          distance[j] = d;
          surface[j] = surface[i];
          next.push(j);
        }
      }
    }
    queue = next;
  }
  return { distance, surface };
}

export function nearestWater(n: number, terrain: Float32Array, depth: Float32Array, reach: number) {
  const gen = nearestWaterAsync(n, terrain, depth, reach);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}
