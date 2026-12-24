// Rain leaves puddles a few centimetres deep all over an Alpine meadow. Drawn
// with the river's own gravel margin, each one looked like a spill of rubble.
// Find the small shallow pools that touch no channel, so they can stay green.
const film = 0.02, shallow = 0.6, most = 90;

export function bogs(n: number, depth: ArrayLike<number>, into: Uint8Array) {
  into.fill(0);
  const seen = new Uint8Array(n * n), pool: number[] = [];
  for (let start = 0; start < n * n; start++) {
    if (seen[start] || depth[start] < film) continue;
    pool.length = 0;
    pool.push(start);
    seen[start] = 1;
    let deepest = 0;
    for (let next = 0; next < pool.length; next++) {
      const i = pool[next], x = i % n, y = (i - x) / n;
      deepest = Math.max(deepest, depth[i]);
      for (let v = Math.max(0, y - 1); v <= Math.min(n - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(n - 1, x + 1); u++) {
          const j = v * n + u;
          if (seen[j] || depth[j] < film) continue;
          seen[j] = 1;
          pool.push(j);
        }
    }
    if (pool.length <= most && deepest < shallow) for (const i of pool) into[i] = 1;
  }
  return into;
}

/** The player may dig or dam a bog into a real pond, so its depth is checked again. */
export const boggy = (marked: number, depth: number) => marked > 0 && depth < shallow;
