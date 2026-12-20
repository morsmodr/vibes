import type { PerspectiveCamera, Vector3 } from "three/webgpu";
import { glide } from "./flyover.ts";

// Send the whole pass to the compositor once. The lettering can still
// travel between scene draws when the main thread misses a frame.
export function passTitle(camera: PerspectiveCamera, landing: Vector3, start: number, duration: number) {
  const word = document.querySelector<HTMLElement>("#dawn.lit span");
  if (!word) return;

  // Follow the sightline and the same travel curve as the approach.
  // Keep the virtual sign clear of the near plane: projecting all the
  // way through it can move the last visible strokes 80px in one frame.
  const travel = camera.worldToLocal(landing.clone());
  const side = travel.x / Math.max(1, travel.length());
  const span = Math.min(.67 * duration, 820);
  const end = glide(span / duration);
  const frames = Array.from({ length: 41 }, (_, i) => {
    const offset = i / 40;
    const u = glide(offset * span / duration) / end;
    const scale = 1 / (1 - .53 * u);
    const x = -.27 * side * u * scale;
    const y = -.68 * u * (.68 + .32 * u);
    const edge = Math.max(0, (u - .46) / .54);
    return {
      offset,
      transform: `translate3d(${100 * x}vh,${100 * y}vh,0) scale(${scale / 2})`,
      opacity: 1 - edge * edge * (3 - 2 * edge),
    };
  });
  word.animate(frames, { duration: span, fill: "both" }).startTime = start;
}
