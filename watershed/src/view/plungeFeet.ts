// Pure waterfall landing detection (zero Three.js dependency) so sim.worker.ts
// can compute the <=18 plunge-mist anchor points off the main thread.

export interface PlungeFoot {
  drop: number;
  x: number;
  z: number;
  from: number;
}

const FEET = 18;

export function findPlungeFeet(n: number, bed: Float32Array, depth: Float32Array): PlungeFoot[] {
  const around = Array.from(
    { length: 16 },
    (_, a) => Math.round(3 * Math.cos((a * Math.PI) / 8)) * n + Math.round(3 * Math.sin((a * Math.PI) / 8)),
  );
  const found: PlungeFoot[] = [];
  for (let z = 18; z < n - 18; z++) {
    for (let x = 18; x < n - 18; x++) {
      const i = z * n + x;
      if (depth[i] < 0.1) continue;
      const si = bed[i] + depth[i];
      let drop = 0, from = i;
      for (let k = 0; k < 16; k++) {
        const j = i + around[k];
        if (depth[j] > 0.08) {
          const d = bed[j] + depth[j] - si;
          if (d > drop) { drop = d; from = j; }
        }
      }
      // Spray belongs to the landing, where the river has levelled again.
      let below = 0;
      for (const j of [i - 2, i + 2, i - 2 * n, i + 2 * n]) {
        if (depth[j] > 0.08) {
          const d = si - (bed[j] + depth[j]);
          if (d > below) below = d;
        }
      }
      if (drop > 2.6 && below < 0.6) found.push({ drop, x, z, from });
    }
  }
  found.sort((a, b) => b.drop - a.drop);
  const kept: PlungeFoot[] = [];
  for (const f of found) {
    if (kept.length === FEET) break;
    if (kept.every((k) => Math.hypot(k.x - f.x, k.z - f.z) > 6)) kept.push(f);
  }
  return kept;
}
