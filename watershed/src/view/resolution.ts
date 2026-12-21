import type { WebGPURenderer } from "three/webgpu";

// A backing-store resize can interrupt an otherwise smooth drag. Keep
// the current buffer through the stroke and its last worker response.
let holdUntil = 0;
export function holdBrushResolution(now: number) {
  holdUntil = now + 300;
}

// Respond to sustained frame pressure, not a single shader compile,
// resize, GC pause, or tab switch. The canvas size is independent of
// the HUD, ray casting, simulation resolution and the shadow cache.
export function frameBudget(renderer: WebGPURenderer, limit = 1_024_000, conservative = limit <= 1_024_000) {
  const scales = [1, 0.92, 0.86, 0.78, 0.71];
  let level = 0,
    base = 1,
    frames = 0,
    start = 0,
    good = 0;
  function apply() {
    renderer.setPixelRatio(base * scales[level]);
    frames = good = start = 0;
  }
  function resize() {
    base = Math.min(devicePixelRatio, Math.sqrt(limit / (innerWidth * innerHeight)));
    // Start at full budgeted resolution on WebGPU where GPU culling sustains
    // 60 FPS; keep the conservative head-start on WebGL2's smaller budget.
    level = conservative && base * base * innerWidth * innerHeight > 850_000 ? 2 : 0;
    apply();
  }
  function sample(now: number) {
    if (now < holdUntil) {
      start = frames = 0;
      return;
    }
    if (!start || now - start > 1200) {
      start = now;
      frames = 0;
      return;
    }
    frames++;
    const elapsed = now - start;
    if (elapsed < 480) return;
    const ms = elapsed / frames;
    start = now;
    frames = 0;
    if (ms > 17.55 && level < scales.length - 1) {
      level += ms > 21 && level < scales.length - 2 ? 2 : 1;
      apply();
    } else if (level > 0 && ms < 16.98) {
      // Several seconds of headroom before increasing detail again.
      if (++good === 8) {
        level--;
        apply();
      }
    } else good = 0;
  }
  return { resize, sample };
}
