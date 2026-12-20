export type Valley = { key: number; basin: boolean; bearing: number; pitch: number };
export type Frame = { width: number; height: number; inset: number };

// The first drop and the slower approach share one continuous path.
// Keep covering ground on a slow connection as the cloud deck clears.
const pitch = 1.01, distance = 422;
export const overscan = 1.22;
function path(ms: number) {
  const drop = ms / (ms + 820), travel = ms / (ms + 5050);
  return { tilt: pitch - .21 * drop - .09 * travel, radius: distance - 78 * drop - 101 * travel };
}

export function eyeAt(ms: number) {
  const { tilt, radius } = path(ms);
  const back = Math.cos(tilt) * radius;
  return { x: Math.sin(.064) * back, y: 12 + Math.sin(tilt) * radius, z: Math.cos(.064) * back };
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

export type Surface = { heights: Float32Array; depth?: Float32Array };
