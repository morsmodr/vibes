// The survey already traverses the drainage graph. Reuse that answer
// only for the same unedited snapshot, never across games.
export const surveyed = new WeakMap<Float32Array, { x: number; y: number }>();

/**
 * Shared vertical camera shift (CSS px) keeping the valley above the bottom
 * HUD bank. Pure geometry so the preview worker and live PerspectiveCamera
 * match bit-for-bit before style.css even finishes loading.
 */
export function viewShiftPx(height: number) {
  return Math.min(height * 0.12, height <= 490 ? 30 : 60);
}

// Anchor the approach on the same flowing reach as the playable mesh.
export function riverCell(n: number, focusX: number, waterDepth: Float32Array) {
  const half = (n - 1) / 2;
  let best = Infinity, target = -1;
  for (let i = 0; i < waterDepth.length; i++) {
    const x = i % n, y = Math.floor(i / n);
    if (waterDepth[i] < 0.35 || y < n * 0.48 || y > n * 0.74) continue;
    const cost = (x - half) ** 2 + 8 * (y - 0.61 * n) ** 2 + 0.42 * (x - focusX) ** 2;
    if (cost < best) { best = cost; target = i; }
  }
  return target;
}
