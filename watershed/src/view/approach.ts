export type Valley = { key: number; basin: boolean; bearing: number; pitch: number; balance: number; warmth: number };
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
export type Course = { yaw: number; x: number; z: number; distance: number };
export function course(eye: { x: number; y: number; z: number }, target: typeof eye): Course {
  const dx = eye.x - target.x, dz = eye.z - target.z;
  return { yaw: Math.atan2(dx, dz), x: target.x, z: target.z, distance: Math.hypot(dx, eye.y - target.y, dz) };
}

export function eyeAt(ms: number, route?: Course) {
  const { tilt, radius } = path(ms);
  const yaw = route?.yaw ?? .064;
  const along = Math.min(1, Math.max(0, (ms - 1100) / 30000));
  const t = along * (1.35 - .35 * along);
  // Run diagonally over the catchment, banking around the near ridge.
  // Keep enough distance in reserve for the final five-roof composition.
  const focus = .6 + .4 * t;
  const side = 24 * Math.sin(t * Math.PI * 2.1);
  const forward = -23 * Math.sin(t * Math.PI * 1.3);
  const cx = (route?.x ?? 0) * focus + Math.cos(yaw) * side - Math.sin(yaw) * forward;
  const cz = (route?.z ?? 0) * focus - Math.sin(yaw) * side - Math.cos(yaw) * forward;
  const range = route ? Math.max(radius, route.distance + 16) : radius;
  const back = Math.cos(tilt) * range;
  return { x: Math.sin(yaw) * back, y: 12 + Math.sin(tilt) * range, z: Math.cos(yaw) * back, cx, cz };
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
