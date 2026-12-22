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
    good = 0,
    initialized = false,
    anchorPixels = 0;
  function apply() {
    renderer.setPixelRatio(base * scales[level]);
    frames = good = start = 0;
  }
  function reset() {
    level = 0;
    initialized = false;
    anchorPixels = 0;
    frames = good = start = 0;
  }
  function resize() {
    base = Math.min(devicePixelRatio, Math.sqrt(limit / (innerWidth * innerHeight)));
    const targetPixels = base * base * innerWidth * innerHeight;
    if (!initialized) {
      // Start at full budgeted resolution on WebGPU where GPU culling sustains
      // 60 FPS; keep the conservative head-start on WebGL2's smaller budget.
      level = conservative && targetPixels > 850_000 ? 2 : 0;
      initialized = true;
      anchorPixels = targetPixels;
    } else if (anchorPixels && targetPixels < anchorPixels * 0.75) {
      // Preserve adapted scale across minor resizes (e.g. mobile address bar),
      // but reclaim full sharpness once the viewport has shrunk substantially
      // from the size where adaptation occurred (even across smooth drags).
      level = 0;
      anchorPixels = targetPixels;
    } else if (targetPixels > anchorPixels) {
      anchorPixels = targetPixels;
    }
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
      anchorPixels = base * base * innerWidth * innerHeight;
      apply();
    } else if (level > 0 && ms < 16.98) {
      // Several seconds of headroom before increasing detail again.
      if (++good === 8) {
        level--;
        anchorPixels = base * base * innerWidth * innerHeight;
        apply();
      }
    } else good = 0;
  }
  return { resize, reset, sample, scale: () => scales[level] };
}
