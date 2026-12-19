// Match the scored 256² farm rules: visible water within ten cells keeps a field damp.
const WATER_DEPTH = 0.3;
const REACH = 10;
const BANK_HEIGHT = 2;
const MAX_BONUS = 0.5;

/**
 * Call once after warmup, before any digging or farm flattening. Each original
 * water cell contributes up to +50%, fading linearly with horizontal distance
 * and with vertical distance from its surface. This favours low banks over
 * cliffs and submerged beds. Keep the strongest bonus, so a broad lake cannot
 * stack bonuses. The returned multipliers are independent and in [1, 1.5].
 */
export function fertilityMap(n: number, terrain: Float32Array, depth: Float32Array): Float32Array {
  if (!Number.isInteger(n) || n <= 0 || terrain.length !== n * n || depth.length !== n * n) {
    throw new RangeError("Expected two n × n grids");
  }
  const fertility = new Float32Array(n * n).fill(1);
  for (let i = 0; i < depth.length; i++) {
    if (depth[i] < WATER_DEPTH) continue;
    const cx = i % n, cy = Math.floor(i / n);
    const surface = terrain[i] + depth[i];
    for (let y = Math.max(0, cy - REACH); y <= Math.min(n - 1, cy + REACH); y++) {
      for (let x = Math.max(0, cx - REACH); x <= Math.min(n - 1, cx + REACH); x++) {
        const j = y * n + x;
        const height = Math.abs(terrain[j] - surface);
        if (height >= BANK_HEIGHT) continue;
        const distance = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (distance >= REACH) continue;
        const bonus = MAX_BONUS * (1 - distance / REACH) * (1 - height / BANK_HEIGHT);
        fertility[j] = Math.max(fertility[j], 1 + bonus);
      }
    }
  }
  return fertility;
}

/** Multiply one farm's contribution after the game has applied health and moisture. */
export function farmYield(baseHarvest: number, fertility: Float32Array, n: number, x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= n || y < 0 || y >= n || fertility.length !== n * n) {
    throw new RangeError("Expected a farm centre inside the fertility grid");
  }
  return baseHarvest * fertility[y * n + x];
}
