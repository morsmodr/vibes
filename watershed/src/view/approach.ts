export type Valley = { key: number; basin: boolean; bearing: number; pitch: number; balance: number; warmth: number; elevation?: number };
export type Frame = { width: number; height: number; inset: number; cssWidth: number; cssHeight: number; start: number };

// The first drop and the slower approach share one continuous path.
// Keep covering ground on a slow connection as the cloud deck clears.
const pitch = 1.01, distance = 422;
export const overscan = 1.22;
function path(ms: number) {
  const drop = ms / (ms + 820), travel = ms / (ms + 15500);
  return { tilt: pitch - .173 * drop - .34 * travel, radius: distance - 78 * drop - 206 * travel };
}

// The wet survey and the live camera fly over the same point at the
// same instant, even if the renderer arrives many seconds after the river.
export type Course = { yaw: number; tilt: number; x: number; z: number; distance: number };
export function course(eye: { x: number; y: number; z: number }, target: typeof eye): Course {
  const dx = eye.x - target.x, dz = eye.z - target.z;
  const height = eye.y - target.y;
  return {
    yaw: Math.atan2(dx, dz), tilt: Math.atan2(height, Math.hypot(dx, dz)),
    x: target.x, z: target.z, distance: Math.hypot(dx, height, dz),
  };
}

export function eyeAt(ms: number, route?: Course) {
  if (!route) {
    const { tilt, radius } = path(ms);
    return { x: Math.sin(.064) * Math.cos(tilt) * radius, y: 12 + Math.sin(tilt) * radius,
      z: Math.cos(.064) * Math.cos(tilt) * radius, cx: 0, cy: 12, cz: 0 };
  }
  const { yaw } = route;
  const seconds = ms / 1000;
  // Uncover the far pass first. Spend the remaining altitude on the
  // approach to the houses, with no minimum-distance plateau.
  const slope = .24 * Math.exp(-seconds / 1.65) + .76 * Math.exp(-seconds / 5.65);
  const tilt = route.tilt + (pitch - route.tilt) * slope;
  const remaining = .21 * Math.exp(-seconds / .94) + .79 * Math.exp(-seconds / 10.8);
  const range = route.distance + (Math.max(distance, route.distance * 1.12) - route.distance) * remaining;
  // Look upstream first. Drift past the near bank, then follow the
  // channel down to the home pivot. The heading stays fixed throughout.
  const bend = seconds / 10;
  const side = 36 * bend * Math.exp(1 - 1.49 * bend) * Math.sin(3.18 * bend);
  const focus = 1 - .52 * remaining;
  const cx = route.x * focus + Math.cos(yaw) * side;
  const cy = 29 - 17 * slope;
  const cz = route.z * focus - Math.sin(yaw) * side - 42 * slope;
  const back = Math.cos(tilt) * range;
  return { x: Math.sin(yaw) * back, y: cy + Math.sin(tilt) * range, z: Math.cos(yaw) * back, cx, cy, cz };
}
// Reproject the y=12 plane of the shaded grid through the moving lens.
// This lets the compositor carry the pitch through compilation without
// submitting another WebGL draw every frame. The live mesh adds parallax.
export function projection(ms: number, height: number) {
  const { tilt, radius } = path(ms);
  const zoom = distance / radius;
  const x = overscan * zoom, y = x * Math.sin(tilt) / Math.sin(pitch);
  const w = overscan * (Math.cos(pitch) - zoom * Math.cos(tilt)) / (.9813 * height * Math.sin(pitch));
  return `matrix3d(${x},0,0,0,0,${y},0,${w},0,0,1,0,0,0,0,1)`;
}

export type Surface = { heights: Float32Array; depth?: Float32Array; homes?: { x: number; y: number }[] };
